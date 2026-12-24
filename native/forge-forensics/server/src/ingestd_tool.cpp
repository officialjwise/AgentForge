#include "ingestd_tool.hpp"

#include <algorithm>
#include <condition_variable>
#include <csignal>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <optional>
#include <system_error>
#include <thread>
#include <tuple>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/local_file_anchor.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "arguments.hpp"
#include "opened_vault.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonArray;
using evidence::JsonValue;
using evidence::to_decimal;
using std::chrono::milliseconds;

constexpr std::uint64_t kLongestRunSeconds = std::uint64_t{7} * 24 * 60 * 60;
constexpr std::uint64_t kLongestHelloWaitMs = 600'000;
constexpr milliseconds kStopPoll{50};

/// Set by the signal handler, which may touch nothing else.
std::atomic<bool> signal_received{false};  // NOLINT(*-avoid-non-const-global-variables)
static_assert(std::atomic<bool>::is_always_lock_free);
extern "C" void note_signal(int /*number*/) { signal_received.store(true); }

/// Stops the service when `stop` is set or the time is over.
class StopWatcher {
 public:
  StopWatcher(Service& service, const std::atomic<bool>& stop, std::chrono::seconds run_for)
      : service_(&service), stop_(&stop) {
    if (run_for.count() > 0) {
      deadline_ = std::chrono::steady_clock::now() + run_for;
    }
    thread_ = std::thread([this] { watch(); });
  }
  StopWatcher(const StopWatcher&) = delete;
  StopWatcher& operator=(const StopWatcher&) = delete;
  StopWatcher(StopWatcher&&) = delete;
  StopWatcher& operator=(StopWatcher&&) = delete;
  ~StopWatcher() {
    {
      const std::lock_guard lock(mutex_);
      finished_ = true;
    }
    changed_.notify_all();
    thread_.join();
  }

 private:
  void watch() {
    std::unique_lock lock(mutex_);
    while (!changed_.wait_for(lock, kStopPoll, [this] { return finished_; })) {
      const bool over = deadline_.has_value() && std::chrono::steady_clock::now() >= *deadline_;
      if (stop_->load() || over) {
        service_->stop();
        return;
      }
    }
  }

  Service* service_;
  const std::atomic<bool>* stop_;
  std::optional<std::chrono::steady_clock::time_point> deadline_;
  std::mutex mutex_;
  std::condition_variable changed_;
  bool finished_ = false;
  std::thread thread_;
};

[[nodiscard]] JsonValue describe(const VaultError& error) {
  return JsonValue::object({{"code", to_string(error.code)}, {"detail", error.detail}});
}

[[nodiscard]] JsonValue describe(const std::vector<MovedEnd>& moved) {
  JsonArray ends;
  for (const auto& end : moved) {
    ends.push_back(JsonValue::object(
        {{"log_id", end.log_id}, {"kind", end.kind}, {"bytes", to_decimal(end.bytes)}}));
  }
  return ends;
}

[[nodiscard]] JsonValue describe(const std::string& tenant_id, const TenantRecovery& recovery) {
  return JsonValue::object({
      {"tenant_id", tenant_id},
      {"moved", describe(recovery.moved)},
      {"aborted_batch", recovery.aborted_batch},
      {"checkpoint_recorded", recovery.checkpoint_recorded},
      {"acquisitions_recorded", to_decimal(recovery.acquisitions_recorded)},
      {"changes_recorded", to_decimal(recovery.changes_recorded)},
      {"dispositions_completed", to_decimal(recovery.dispositions_completed)},
      {"disposed_originals_removed", to_decimal(recovery.disposed_originals_removed)},
      {"releases_closed", to_decimal(recovery.releases_closed)},
      {"orphans_listed", to_decimal(recovery.orphans_listed)},
      {"temporary_files", to_decimal(recovery.temporary_files)},
  });
}

[[nodiscard]] JsonValue describe_blocked(const Ingestor& ingestor) {
  JsonArray blocked;
  for (const auto& [tenant_id, error] : ingestor.blocked()) {
    blocked.push_back(JsonValue::object({{"tenant_id", tenant_id}, {"error", describe(error)}}));
  }
  return blocked;
}

/// Written aside and renamed, so that whoever waits for the file finds the whole number in it.
[[nodiscard]] bool write_port_file(const std::string& path, std::uint16_t port) {
  const std::string part = path + ".part";
  {
    std::ofstream file(part, std::ios::trunc);
    file << port << '\n';
    if (!file.flush()) {
      return false;
    }
  }
  std::error_code failed;
  std::filesystem::rename(part, path, failed);
  return !failed;
}

[[nodiscard]] VaultResult<void> read_tls_files(const Arguments& arguments,
                                               IngestdOptions& options) {
  const auto directory = arguments.text("--tls-dir");
  options.ca_file = arguments.text("--ca", directory.empty() ? "" : directory + "/ca.crt");
  options.certificate_file =
      arguments.text("--cert", directory.empty() ? "" : directory + "/receiver.crt");
  options.key_file = arguments.text("--key", directory.empty() ? "" : directory + "/receiver.key");
  if (options.ca_file.empty() || options.certificate_file.empty() || options.key_file.empty()) {
    return vault_fail<void>(VaultErrorCode::invalid_argument,
                            "--tls-dir is required, or all of --ca, --cert and --key");
  }
  return VaultResult<void>::success();
}

template <typename T>
[[nodiscard]] VaultResult<void> read_limit(const Arguments& arguments, std::string_view name,
                                           std::uint64_t low, std::uint64_t high, T& target) {
  const auto number = arguments.number(name, target, low, high);
  if (!number) {
    return VaultResult<void>::failure(number.error());
  }
  target = static_cast<T>(number.value());
  return VaultResult<void>::success();
}

[[nodiscard]] VaultResult<void> read_limits(const Arguments& arguments, IngestdOptions& options) {
  auto& session = options.service.session;
  auto hello_ms = static_cast<std::uint64_t>(session.hello_timeout.count());
  auto run_seconds = static_cast<std::uint64_t>(options.run_for.count());
  for (auto read : {
           read_limit(arguments, "--max-frame-bytes", transport::kMinFrameLengthLimit,
                      transport::kMaxFrameLength, session.limits.max_frame_bytes),
           read_limit(arguments, "--max-batch-bytes", transport::kMinBatchBytes,
                      transport::kMaxFrameLength - 1, session.limits.max_batch_bytes),
           read_limit(arguments, "--max-batch-events", 1, transport::kMaxBatchEventsCeiling,
                      session.limits.max_batch_events),
           read_limit(arguments, "--heartbeat-interval-ms", transport::kMinHeartbeatIntervalMs,
                      transport::kMaxHeartbeatIntervalMs, session.limits.heartbeat_interval_ms),
           read_limit(arguments, "--hello-timeout-ms", 1, kLongestHelloWaitMs, hello_ms),
           read_limit(arguments, "--run-seconds", 0, kLongestRunSeconds, run_seconds),
       }) {
    if (!read) {
      return read;
    }
  }
  session.hello_timeout = milliseconds(hello_ms);
  options.run_for = std::chrono::seconds(run_seconds);
  return validate(session);
}

}  // namespace

VaultResult<IngestdOptions> parse_ingestd(std::span<const std::string_view> given) {
  using Parsed = VaultResult<IngestdOptions>;
  const auto parsed = Arguments::parse(
      given, {.options = {"--root", "--listen", "--tls-dir", "--ca", "--cert", "--key",
                          "--port-file", "--run-seconds", "--max-frame-bytes", "--max-batch-bytes",
                          "--max-batch-events", "--heartbeat-interval-ms", "--hello-timeout-ms"},
              .repeated = {},
              .flags = {"--evaluate-wider-answers", "--serve-process-crash-only"}});
  if (!parsed) {
    return Parsed::failure(parsed.error());
  }
  const auto& arguments = parsed.value();
  if (!arguments.words().empty()) {
    return vault_fail<IngestdOptions>(VaultErrorCode::invalid_argument,
                                      "only options are expected");
  }
  IngestdOptions options;
  auto root = arguments.required("--root");
  if (!root) {
    return Parsed::failure(root.error());
  }
  options.root = std::move(root).value();
  const auto address = parse_host_and_port(arguments.text("--listen", "127.0.0.1:0"));
  if (!address) {
    return Parsed::failure(address.error());
  }
  std::tie(options.listen_host, options.listen_port) = address.value();
  options.port_file = arguments.text("--port-file");
  options.serve_process_crash_only = arguments.has("--serve-process-crash-only");
  if (arguments.has("--evaluate-wider-answers")) {
    options.service.session.answers = AnswerRules::evaluation;
  }
  for (const auto& read : {read_tls_files(arguments, options), read_limits(arguments, options)}) {
    if (!read) {
      return Parsed::failure(read.error());
    }
  }
  return Parsed::success(std::move(options));
}

std::string ingestd_usage() {
  return R"(forge-ingestd - development ingestion service of the evidence vault, transport 1.0.

Usage: forge-ingestd --root DIR --tls-dir DIR [options]

  --root DIR                  the vault, made by "forge-evidence vault init"
  --tls-dir DIR               ca.crt, receiver.crt and receiver.key, as forge-dev-pki writes them
  --ca, --cert, --key FILE    these files one by one
  --listen HOST:PORT          a numeric loopback address (default 127.0.0.1:0; with port 0 the
                              system chooses)
  --port-file FILE            write the port here once the service listens
  --run-seconds N             stop after N seconds; 0 runs until SIGINT or SIGTERM (default)
  --max-frame-bytes N         largest frame (default 1048576)
  --max-batch-bytes N         largest batch, below --max-frame-bytes (default 524288)
  --max-batch-events N        most events of a batch (default 1000)
  --heartbeat-interval-ms N   1000 to 60000 (default 10000)
  --hello-timeout-ms N        close a connection that sends no HELLO (default 10000)
  --evaluate-wider-answers    for compatibility tests only: also use the three wider answers of
                              ADR-0040 section 14. Never against a collector whose evidence counts
  --serve-process-crash-only  for test volumes only: serve a vault that was made with
                              --process-crash-only. It does not flush against a loss of power,
                              and collectors are told that their batches are durable all the same
  --help

Each line on standard output is one JSON object. Exit status: 0 ok, 2 usage, 3 vault or settings,
4 listener, 5 the service ended with an error.
)";
}

ExitStatus run_ingestd(const IngestdOptions& options, const ListenerFactory& make_listener,
                       const std::atomic<bool>& stop, std::ostream& out, std::ostream& err) {
  const auto complain = [&err](std::string_view what, const VaultError& error) {
    err << kIngestdName << ": " << what << ": " << to_string(error.code) << ": " << error.detail
        << '\n';
    return ExitStatus::configuration;
  };
  SystemSources sources;
  evidence::SystemClock log_clock;
  ServiceLog log(out, log_clock);

  const auto opened = open_vault(options.root, sources.get(), this_tool(kIngestdName));
  if (!opened) {
    return complain("cannot open the vault", opened.error());
  }
  // A collector deletes from its spool what the service calls durable. A vault in this mode does
  // not flush against a loss of power, so it is served only when the operator says so.
  if (opened.value().vault->config().sync_mode == SyncMode::process_crash_only &&
      !options.serve_process_crash_only) {
    err << kIngestdName
        << ": this vault flushes for the death of a process only (vault init "
           "--process-crash-only), and a collector deletes what the service calls durable. It is "
           "for test volumes. To serve it all the same, start with --serve-process-crash-only\n";
    return ExitStatus::configuration;
  }
  auto ingestor = Ingestor::open(*opened.value().vault);
  if (!ingestor) {
    return complain("cannot open the vault", ingestor.error());
  }
  for (const auto& [tenant_id, recovery] : ingestor.value()->recovered()) {
    log.write("tenant_recovered", describe(tenant_id, recovery));
  }
  auto created = Service::create(std::move(ingestor).value(), options.service, log);
  if (!created) {
    return complain("cannot serve this vault", created.error());
  }
  auto& service = *created.value();

  const auto listener = make_listener(options);
  if (!listener) {
    err << kIngestdName << ": cannot listen: " << listener.error().message << '\n';
    return ExitStatus::listener;
  }
  const auto port = listener.value()->port();
  if (!options.port_file.empty() && !write_port_file(options.port_file, port)) {
    err << kIngestdName << ": cannot write the port file\n";
    return ExitStatus::configuration;
  }
  const auto& config = opened.value().vault->config();
  log.write("serving", JsonValue::object({
                           {"vault_id", config.vault_id},
                           {"host", options.listen_host},
                           {"port", static_cast<std::int64_t>(port)},
                           {"flush", to_string(config.sync_mode)},
                           {"unsigned_batches", config.accept_unsigned},
                           {"answers", to_string(options.service.session.answers)},
                           {"moved", describe(opened.value().moved)},
                       }));

  auto ran = VaultResult<void>::success();
  {
    const StopWatcher watcher(service, stop, options.run_for);
    ran = service.run(*listener.value());
  }
  listener.value()->close();
  const auto blocked = describe_blocked(service.ingestor());
  log.write("stopped", JsonValue::object({{"totals", service.status().to_json()},
                                          {"blocked", blocked},
                                          {"error", ran ? JsonValue() : describe(ran.error())}}));
  return ran ? ExitStatus::ok : ExitStatus::run;
}

ExitStatus ingestd_main(std::span<const std::string_view> arguments,
                        const ListenerFactory& make_listener, std::ostream& out,
                        std::ostream& err) {
  if (std::ranges::find(arguments, "--help") != arguments.end()) {
    out << ingestd_usage();
    return ExitStatus::ok;
  }
  const auto options = parse_ingestd(arguments);
  if (!options) {
    err << kIngestdName << ": " << options.error().detail << "\n\n" << ingestd_usage();
    return ExitStatus::usage;
  }
  for (const int number : {SIGINT, SIGTERM}) {
    if (std::signal(number, note_signal) == SIG_ERR) {
      err << kIngestdName << ": cannot handle signals\n";
      return ExitStatus::run;
    }
  }
  return run_ingestd(options.value(), make_listener, signal_received, out, err);
}

}  // namespace agentforge::forensics
