#include "agentforge/sensor/receiver/tool.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <ostream>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>
#include <utility>
#include <vector>

#include "agentforge/sensor/receiver/batch_store.hpp"
#include "agentforge/sensor/receiver/enrollment.hpp"
#include "agentforge/sensor/receiver/receiver.hpp"
#include "files.hpp"

namespace agentforge::sensor::receiver {
namespace {

using std::chrono::milliseconds;

constexpr std::uint64_t kMaxRunSeconds = 7ULL * 24 * 60 * 60;
constexpr std::uint64_t kMaxHelloTimeoutMs = 3'600'000;
constexpr std::uint64_t kMaxAckDelayMs = 60'000;
constexpr milliseconds kWatcherPoll{50};
constexpr std::uint64_t kNanosecondsPerSecond = 1'000'000'000;

// Set by the stop-signal handler: a lock-free atomic is the only state a handler may touch.
std::atomic<bool> stop_signal_received{false};  // NOLINT(*-avoid-non-const-global-variables)
static_assert(std::atomic<bool>::is_always_lock_free);

extern "C" void handle_stop_signal(int /*signal_number*/) { stop_signal_received.store(true); }

Result<ParseOutcome> usage_error(std::string message) {
  return fail<ParseOutcome>(ErrorCode::invalid_argument, std::move(message));
}

std::optional<std::uint64_t> parse_unsigned(std::string_view text) noexcept {
  if (text.empty() || text.size() > 20 || (text.size() > 1 && text.front() == '0')) {
    return std::nullopt;
  }
  std::uint64_t value = 0;
  for (const char character : text) {
    if (character < '0' || character > '9') {
      return std::nullopt;
    }
    const auto digit = static_cast<std::uint64_t>(character - '0');
    if (value > (std::numeric_limits<std::uint64_t>::max() - digit) / 10U) {
      return std::nullopt;
    }
    value = value * 10U + digit;
  }
  return value;
}

bool parse_ipv4_loopback(std::string_view host) noexcept {
  std::size_t parts = 0;
  bool first_is_127 = false;
  while (true) {
    const auto dot = host.find('.');
    const std::string_view part(host.data(), std::min(dot, host.size()));
    const auto value = parse_unsigned(part);
    if (!value.has_value() || part.size() > 3 || *value > 255) {
      return false;
    }
    if (parts == 0) {
      first_is_127 = *value == 127;
    }
    ++parts;
    if (dot == std::string_view::npos) {
      break;
    }
    host.remove_prefix(dot + 1);
  }
  return parts == 4 && first_is_127;
}

// host:port, or [host]:port for IPv6.
Result<std::pair<std::string, std::uint16_t>> parse_listen(std::string_view text) {
  using Parsed = Result<std::pair<std::string, std::uint16_t>>;
  std::string_view host;
  std::string_view port;
  if (text.starts_with('[')) {
    const auto close = text.find("]:");
    if (close == std::string_view::npos) {
      return fail<std::pair<std::string, std::uint16_t>>(ErrorCode::invalid_argument,
                                                         "--listen must be HOST:PORT");
    }
    host = text.substr(1, close - 1);
    port = text.substr(close + 2);
  } else {
    const auto colon = text.rfind(':');
    if (colon == std::string_view::npos) {
      return fail<std::pair<std::string, std::uint16_t>>(ErrorCode::invalid_argument,
                                                         "--listen must be HOST:PORT");
    }
    host = text.substr(0, colon);
    port = text.substr(colon + 1);
    if (host.find(':') != std::string_view::npos) {
      // "::1:9000" could also be read as the address ::1:9000; only [::1]:9000 is unambiguous.
      return fail<std::pair<std::string, std::uint16_t>>(
          ErrorCode::invalid_argument,
          "--listen needs brackets around an IPv6 address: [::1]:PORT");
    }
  }
  const auto number = parse_unsigned(port);
  if (!number.has_value() || *number > std::numeric_limits<std::uint16_t>::max()) {
    return fail<std::pair<std::string, std::uint16_t>>(ErrorCode::invalid_argument,
                                                       "--listen has an invalid port");
  }
  if (!is_loopback_address(host)) {
    return fail<std::pair<std::string, std::uint16_t>>(
        ErrorCode::invalid_argument,
        "--listen must name a numeric loopback address (127.0.0.0/8 or [::1])");
  }
  return Parsed::success({std::string(host), static_cast<std::uint16_t>(*number)});
}

std::optional<transport::AckReason> parse_reason(std::string_view text) noexcept {
  for (std::size_t index = 0; index < transport::kAckReasonNames.size(); ++index) {
    if (transport::kAckReasonNames.at(index) == text) {
      return static_cast<transport::AckReason>(index);
    }
  }
  return std::nullopt;
}

// Reads the arguments into name -> value; flags get an empty value.
class ArgumentReader {
 public:
  static constexpr std::array<std::string_view, 2> kFlags{"--help", "--non-durable-acks"};

  Result<void> read(std::span<const std::string_view> arguments) {
    for (std::size_t index = 0; index < arguments.size(); ++index) {
      std::string_view argument = arguments[index];
      if (!argument.starts_with("--")) {
        return bad("unexpected argument '" + printable(argument) + "'");
      }
      std::string name;
      std::string value;
      if (const auto equals = argument.find('='); equals != std::string_view::npos) {
        name = argument.substr(0, equals);
        if (is_flag(name)) {
          // A flag never takes a value: "--non-durable-acks=no" must not switch the hook on.
          return bad(name + " takes no value");
        }
        value = argument.substr(equals + 1);
      } else if (is_flag(argument)) {
        name = argument;
      } else {
        if (index + 1 >= arguments.size()) {
          return bad(std::string(argument) + " needs a value");
        }
        name = argument;
        value = arguments[++index];
      }
      if (!values_.emplace(name, std::move(value)).second) {
        return bad(name + " is given twice");
      }
    }
    return Result<void>::success();
  }

  [[nodiscard]] bool has(std::string_view name) const { return values_.contains(name); }
  std::optional<std::string> take(std::string_view name) {
    const auto found = values_.find(name);
    if (found == values_.end()) {
      return std::nullopt;
    }
    std::string value = std::move(found->second);
    values_.erase(found);
    return value;
  }
  [[nodiscard]] std::optional<std::string> leftover() const {
    return values_.empty() ? std::nullopt : std::optional<std::string>(values_.begin()->first);
  }

  static std::string printable(std::string_view text) {
    std::string out;
    for (const char character : text.substr(0, 64)) {
      out.push_back(character >= 0x20 && character <= 0x7E ? character : '?');
    }
    return out;
  }

 private:
  static bool is_flag(std::string_view name) {
    return std::find(kFlags.begin(), kFlags.end(), name) != kFlags.end();
  }
  static Result<void> bad(std::string message) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, std::move(message)});
  }

  std::map<std::string, std::string, std::less<>> values_;
};

// Reads an unsigned option within [minimum, maximum] into `target` when present.
template <typename T>
Result<void> read_number(ArgumentReader& reader, std::string_view name, std::uint64_t minimum,
                         std::uint64_t maximum, T& target) {
  const auto text = reader.take(name);
  if (!text.has_value()) {
    return Result<void>::success();
  }
  const auto value = parse_unsigned(*text);
  if (!value.has_value() || *value < minimum || *value > maximum) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_argument, std::string(name) + " must be a number from " +
                                               std::to_string(minimum) + " to " +
                                               std::to_string(maximum)});
  }
  target = static_cast<T>(*value);
  return Result<void>::success();
}

Result<void> read_required(ArgumentReader& reader, std::string_view name, std::string& target) {
  auto value = reader.take(name);
  if (!value.has_value() || value->empty()) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_argument, std::string(name) + " is required"});
  }
  target = std::move(*value);
  return Result<void>::success();
}

Result<void> read_paths(ArgumentReader& reader, ToolOptions& options) {
  const std::array<std::pair<std::string_view, std::string*>, 5> required{{
      {"--ca", &options.ca_file},
      {"--cert", &options.cert_file},
      {"--key", &options.key_file},
      {"--enrollment", &options.enrollment_file},
      {"--state-dir", &options.state_directory},
  }};
  for (const auto& [name, target] : required) {
    if (auto read = read_required(reader, name, *target); !read) {
      return read;
    }
  }
  options.summary_file = reader.take("--summary").value_or("");
  options.port_file = reader.take("--port-file").value_or("");
  return Result<void>::success();
}

Result<void> read_limits(ArgumentReader& reader, ToolOptions& options) {
  auto hello_ms = static_cast<std::uint64_t>(options.hello_timeout.count());
  std::uint64_t run_seconds = 0;
  for (auto read : {
           read_number(reader, "--max-sessions", 1, kMaxSessionsLimit, options.max_sessions),
           read_number(reader, "--max-frame-bytes", transport::kMinFrameLengthLimit,
                       transport::kMaxFrameLength, options.limits.max_frame_bytes),
           read_number(reader, "--max-batch-events", 1, transport::kMaxBatchEventsCeiling,
                       options.limits.max_batch_events),
           read_number(reader, "--max-batch-bytes", transport::kMinBatchBytes,
                       transport::kMaxFrameLength - 1, options.limits.max_batch_bytes),
           read_number(reader, "--heartbeat-interval-ms", transport::kMinHeartbeatIntervalMs,
                       transport::kMaxHeartbeatIntervalMs, options.limits.heartbeat_interval_ms),
           read_number(reader, "--hello-timeout-ms", 1, kMaxHelloTimeoutMs, hello_ms),
           read_number(reader, "--max-collector-bytes", kMinLogSegmentBytes,
                       std::numeric_limits<std::uint64_t>::max(), options.max_collector_bytes),
           read_number(reader, "--max-segment-bytes", kMinLogSegmentBytes,
                       std::numeric_limits<std::uint64_t>::max(), options.max_segment_bytes),
           read_number(reader, "--run-seconds", 0, kMaxRunSeconds, run_seconds),
       }) {
    if (!read) {
      return read;
    }
  }
  options.hello_timeout = milliseconds(hello_ms);
  options.run_duration = std::chrono::seconds(run_seconds);
  if (options.limits.max_batch_bytes >= options.limits.max_frame_bytes) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_argument, "--max-batch-bytes must be below --max-frame-bytes"});
  }
  return Result<void>::success();
}

Result<void> read_hooks(ArgumentReader& reader, TestHooks& hooks) {
  const auto bad = [](std::string message) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, std::move(message)});
  };
  std::uint64_t delay_ms = 0;
  if (auto read = read_number(reader, "--ack-delay-ms", 0, kMaxAckDelayMs, delay_ms); !read) {
    return read;
  }
  hooks.ack_delay = milliseconds(delay_ms);
  if (auto read = read_number(reader, "--crash-after-stored", 1,
                              std::numeric_limits<std::uint64_t>::max(), hooks.crash_after_stored);
      !read) {
    return read;
  }
  hooks.crash_mode = CrashMode::exit_process;
  if (const auto mode = reader.take("--crash-mode")) {
    if (*mode == "pause") {
      hooks.crash_mode = CrashMode::pause;
    } else if (*mode != "exit") {
      return bad("--crash-mode must be exit or pause");
    }
  }
  hooks.crash_marker_path = reader.take("--crash-marker").value_or("");
  hooks.non_durable_acks = reader.take("--non-durable-acks").has_value();
  if (const auto reason = reader.take("--reject-next")) {
    hooks.reject_reason = parse_reason(*reason);
    if (!hooks.reject_reason.has_value()) {
      return bad("--reject-next must name an ACK reason (for example storage_unavailable)");
    }
  }
  return read_number(reader, "--reject-count", 1, std::numeric_limits<std::uint64_t>::max(),
                     hooks.reject_count);
}

// Options that only make sense with another one.
Result<void> check_dependencies(const std::set<std::string, std::less<>>& given) {
  const auto requires_option = [&given](std::string_view option, std::string_view needed) {
    return !given.contains(option) || given.contains(needed);
  };
  if (!requires_option("--crash-mode", "--crash-after-stored") ||
      !requires_option("--crash-marker", "--crash-after-stored")) {
    return Result<void>::failure(Error{
        ErrorCode::invalid_argument, "--crash-mode and --crash-marker need --crash-after-stored"});
  }
  if (!requires_option("--reject-count", "--reject-next")) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_argument, "--reject-count needs --reject-next"});
  }
  return Result<void>::success();
}

void print_line(std::ostream& stream, const std::string& line) {
  stream << kToolName << ": " << line << '\n';
  stream.flush();
}

// Stops the receiver when the stop flag is set or the run duration has passed.
class StopWatcher {
 public:
  StopWatcher(Receiver& receiver, const std::atomic<bool>& stop_requested, const Clock& clock,
              std::chrono::seconds duration)
      : receiver_(receiver),
        stop_requested_(stop_requested),
        clock_(clock),
        deadline_ns_(duration.count() == 0
                         ? std::nullopt
                         : std::optional<std::uint64_t>(
                               clock.monotonic_ns() + static_cast<std::uint64_t>(duration.count()) *
                                                          kNanosecondsPerSecond)) {}
  StopWatcher(const StopWatcher&) = delete;
  StopWatcher& operator=(const StopWatcher&) = delete;
  StopWatcher(StopWatcher&&) = delete;
  StopWatcher& operator=(StopWatcher&&) = delete;
  ~StopWatcher() { finish(); }

  void start() {
    thread_ = std::thread([this] { watch(); });
  }

  void finish() {
    {
      const std::lock_guard lock(mutex_);
      finished_ = true;
    }
    changed_.notify_all();
    if (thread_.joinable()) {
      thread_.join();
    }
  }

 private:
  void watch() {
    std::unique_lock lock(mutex_);
    while (!changed_.wait_for(lock, kWatcherPoll, [this] { return finished_; })) {
      const bool duration_passed =
          deadline_ns_.has_value() && clock_.monotonic_ns() >= *deadline_ns_;
      if (stop_requested_.load() || duration_passed) {
        receiver_.stop();
        return;
      }
    }
  }

  Receiver& receiver_;
  const std::atomic<bool>& stop_requested_;
  const Clock& clock_;
  std::optional<std::uint64_t> deadline_ns_;
  std::mutex mutex_;
  std::condition_variable changed_;
  bool finished_{false};
  std::thread thread_;
};

std::string recovery_line(const StoreRecovery& recovery) {
  return "store recovered: " + std::to_string(recovery.collectors) + " collectors, " +
         std::to_string(recovery.segments) + " segments, " + std::to_string(recovery.entries) +
         " entries, " + std::to_string(recovery.torn_entries_truncated) + " torn entries truncated";
}

ReceiverOptions receiver_options(const ToolOptions& options) {
  ReceiverOptions receiver;
  receiver.store.directory = options.state_directory;
  receiver.store.max_segment_bytes = options.max_segment_bytes;
  receiver.store.max_collector_bytes = options.max_collector_bytes;
  receiver.session.limits = options.limits;
  receiver.session.hello_timeout = options.hello_timeout;
  receiver.max_sessions = options.max_sessions;
  receiver.hooks = options.hooks;
  return receiver;
}

}  // namespace

Result<ParseOutcome> parse_command_line(std::span<const std::string_view> arguments) {
  ArgumentReader reader;
  if (auto read = reader.read(arguments); !read) {
    return Result<ParseOutcome>::failure(std::move(read).error());
  }
  ParseOutcome outcome;
  if (reader.has("--help")) {
    outcome.help = true;
    return Result<ParseOutcome>::success(std::move(outcome));
  }
  std::set<std::string, std::less<>> given;
  for (const auto* const name : {"--crash-mode", "--crash-marker", "--crash-after-stored",
                                 "--reject-count", "--reject-next"}) {
    if (reader.has(name)) {
      given.emplace(name);
    }
  }
  if (auto checked = check_dependencies(given); !checked) {
    return Result<ParseOutcome>::failure(std::move(checked).error());
  }
  ToolOptions& options = outcome.options;
  if (const auto listen = reader.take("--listen")) {
    auto parsed = parse_listen(*listen);
    if (!parsed) {
      return Result<ParseOutcome>::failure(std::move(parsed).error());
    }
    options.listen_host = parsed.value().first;
    options.listen_port = parsed.value().second;
  }
  for (auto read : {read_paths(reader, options), read_limits(reader, options),
                    read_hooks(reader, options.hooks)}) {
    if (!read) {
      return Result<ParseOutcome>::failure(std::move(read).error());
    }
  }
  if (const auto unknown = reader.leftover()) {
    return usage_error("unknown option '" + ArgumentReader::printable(*unknown) + "'");
  }
  return Result<ParseOutcome>::success(std::move(outcome));
}

std::string usage() {
  return std::string(kToolName) +
         " - development (loopback test) receiver of the ForgeSensor transport protocol v1.\n"
         "Not an ingestion endpoint: no tenant, no evidence verification, no custody.\n"
         "\n"
         "Usage: " +
         std::string(kToolName) +
         " --ca FILE --cert FILE --key FILE --enrollment FILE --state-dir DIR [options]\n"
         "\n"
         "  --listen HOST:PORT          numeric loopback address only (default 127.0.0.1:0;\n"
         "                              port 0 lets the system choose)\n"
         "  --ca, --cert, --key FILE    PEM files of the TLS 1.3 listener\n"
         "  --enrollment FILE           enrolled collector IDs (README, \"Enrollment file\")\n"
         "  --state-dir DIR             durable batch log, private to this user (0700)\n"
         "  --max-sessions N            sessions at a time, 1-64 (default 4)\n"
         "  --max-frame-bytes N         16384-1048576 (default 1048576)\n"
         "  --max-batch-events N        1-100000 (default 1000)\n"
         "  --max-batch-bytes N         4096 to below --max-frame-bytes (default 524288)\n"
         "  --heartbeat-interval-ms N   1000-60000 (default 10000)\n"
         "  --hello-timeout-ms N        close a connection without HELLO (default 10000)\n"
         "  --max-collector-bytes N     log bytes per collector (default 1 GiB)\n"
         "  --max-segment-bytes N       log segment size (default 16 MiB)\n"
         "  --run-seconds N             stop after N seconds; 0 runs until SIGINT or SIGTERM\n"
         "  --summary FILE              write the JSON summary here at the end (0600)\n"
         "  --port-file FILE            write the listening port here (0600)\n"
         "  --help\n"
         "\n"
         "TEST-ONLY hooks (they break the receiver's guarantees on purpose):\n"
         "  --ack-delay-ms N            wait before each ACK (0-60000)\n"
         "  --crash-after-stored N      stop after the Nth stored batch is durable, before its "
         "ACK\n"
         "  --crash-mode exit|pause     exit: _Exit(86) (default); pause: that session stalls\n"
         "  --crash-marker FILE         written durably when the crash point is reached\n"
         "  --non-durable-acks          answer accepted and duplicate with durable:false\n"
         "  --reject-next REASON        reject the next batch with this ACK reason\n"
         "  --reject-count N            ... the next N batches (default 1)\n"
         "\n"
         "Exit status: 0 ok, 2 usage, 3 configuration or store, 4 listener, 5 run failure,\n"
         "86 crash point reached.\n";
}

bool is_loopback_address(std::string_view host) noexcept {
  if (host == "::1") {
    return true;
  }
  return parse_ipv4_loopback(host);
}

int run_tool(const ToolOptions& options, const ListenerFactory& make_listener,
             const std::atomic<bool>& stop_requested, std::ostream& out, std::ostream& err) {
  auto file_system = spool::make_posix_file_system();
  const SystemClock clock;
  return run_tool(options, make_listener, stop_requested, out, err, *file_system, clock);
}

int run_tool(const ToolOptions& options, const ListenerFactory& make_listener,
             const std::atomic<bool>& stop_requested, std::ostream& out, std::ostream& err,
             spool::SpoolFileSystem& file_system, const Clock& clock) {
  if (!is_loopback_address(options.listen_host)) {
    print_line(err, "the listen address must be a numeric loopback address");
    return kExitConfiguration;
  }
  auto text =
      detail::read_text_file(file_system, options.enrollment_file, Enrollment::kMaxFileBytes);
  if (!text) {
    print_line(err, "cannot read the enrollment file: " + text.error().message);
    return kExitConfiguration;
  }
  auto enrollment = Enrollment::parse(text.value());
  if (!enrollment) {
    print_line(err, enrollment.error().message);
    return kExitConfiguration;
  }
  auto created = Receiver::create(receiver_options(options), std::move(enrollment).value(),
                                  file_system, clock);
  if (!created) {
    print_line(err, "cannot open the receiver: " + created.error().message);
    return kExitConfiguration;
  }
  Receiver& receiver = *created.value();
  print_line(out, recovery_line(receiver.recovery()));
  auto listener = make_listener(options);
  if (!listener) {
    print_line(err, "cannot listen: " + listener.error().message);
    return kExitListener;
  }
  const std::uint16_t port = listener.value()->port();
  if (!options.port_file.empty()) {
    if (auto written = detail::write_file_atomically(file_system, options.port_file,
                                                     std::to_string(port) + "\n");
        !written) {
      print_line(err, "cannot write the port file: " + written.error().message);
      return kExitConfiguration;
    }
  }
  const std::string host = options.listen_host.find(':') == std::string::npos
                               ? options.listen_host
                               : "[" + options.listen_host + "]";
  print_line(out, "listening on " + host + ":" + std::to_string(port));
  Result<void> ran = Result<void>::success();
  try {
    StopWatcher watcher(receiver, stop_requested, clock, options.run_duration);
    watcher.start();
    ran = receiver.run(*listener.value());
    watcher.finish();
  } catch (const std::system_error& error) {
    print_line(err, std::string("cannot start the stop watcher: ") + error.what());
    receiver.stop();
    return kExitRuntime;
  }
  listener.value()->close();
  const std::string summary = receiver.summary_json();
  out << summary << '\n';
  out.flush();
  int status = kExitOk;
  if (!options.summary_file.empty()) {
    if (auto written =
            detail::write_file_atomically(file_system, options.summary_file, summary + "\n");
        !written) {
      print_line(err, "cannot write the summary file: " + written.error().message);
      status = kExitRuntime;
    }
  }
  if (!ran) {
    print_line(err, "the receiver failed: " + ran.error().message);
    return kExitRuntime;
  }
  if (receiver.crash_point_reached()) {
    return kCrashExitCode;
  }
  return status;
}

const std::atomic<bool>* install_stop_signal_handlers() noexcept {
  for (const int signal_number : {SIGINT, SIGTERM}) {
    if (std::signal(signal_number, handle_stop_signal) == SIG_ERR) {
      return nullptr;
    }
  }
  return &stop_signal_received;
}

int tool_main(std::span<const std::string_view> arguments, const ListenerFactory& make_listener,
              std::ostream& out, std::ostream& err) {
  auto parsed = parse_command_line(arguments);
  if (!parsed) {
    print_line(err, parsed.error().message);
    err << usage();
    return kExitUsage;
  }
  if (parsed.value().help) {
    out << usage();
    return kExitOk;
  }
  const std::atomic<bool>* stop = install_stop_signal_handlers();
  if (stop == nullptr) {
    print_line(err, "cannot install the SIGINT and SIGTERM handlers");
    return kExitRuntime;
  }
  return run_tool(parsed.value().options, make_listener, *stop, out, err);
}

}  // namespace agentforge::sensor::receiver
