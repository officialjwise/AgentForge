// forge_sensor_smoke: lab harness and owner demonstration tool (Linux only; Phase 1B, 1C).
//
// Loads the ForgeSensor process programs through LibbpfProcessSource, runs the 1A pipeline
// (parser, normalizer with the static cgroup resolver, sequencer, bounded queue, sink) with the
// Linux clock, and stops on SIGINT, SIGTERM or the duration limit, detaching everything.
//
// Phase 1C: --file-hooks and --network-hooks load the file and network programs too (both are
// off by default, which is the Phase 1B behavior). Every requested path goes through the
// redaction policy of --redaction-policy; without one every path is written as "<redacted>".
// --raw-capture-out keeps a bounded number of raw kernel records of a synthetic workload for
// parser regression tests (DEC-1C-06, DEC-1C-16); see tools/lab_tools.hpp for what is kept.
//
// Phase 1D: --delivery-config sends the events, instead of --events-out, through the encrypted
// spool and the sender over TLS 1.3 with mutual authentication to a receiver (the collector
// delivery composition). The configuration 1.3 file gives the spool and delivery sections and the
// pipeline's lifecycle settings; its collector_id must equal --collector-id. The ring buffer, the
// queue and every other default stay those of the tool. After the stop the tool waits up to
// --drain-timeout-s for the spool to drain; records still pending then stay in the spool (not lost:
// the next run sends them) and the run fails with exit code 5.
//
// It is meant to run only inside the authorized validation lab, through the narrow privileged
// command of native/forge-sensor/tests/lab/run-exec-exit-smoke.sh or docs/operations/
// linux-validation.md (sudo setpriv keeping CAP_BPF and CAP_PERFMON for the non-root user). It
// refuses to run as root, with CAP_SYS_ADMIN (unless --allow-sys-admin), on another host than
// --confirm-host, or while another instance holds the lock.
//
// Exit codes: 0 success; 2 usage; 3 refused by policy (host, privileges, lock); 4 the source
// failed to start (fail closed, no synthetic fallback); 5 runtime failure (pipeline failed, BPF
// descriptors left behind, or output could not be written).

#include <algorithm>
#include <array>
#include <atomic>
#include <cerrno>
#include <charconv>
#include <chrono>
#include <csignal>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <sstream>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>
#include <utility>
#include <vector>

#include <fcntl.h>
#include <nlohmann/json.hpp>
#include <pthread.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/utsname.h>
#include <sys/vfs.h>
#include <unistd.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/collector/delivery_runtime.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/coverage_report.hpp"
#include "agentforge/sensor/delivery_metrics.hpp"
#include "agentforge/sensor/digest.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/linux/capabilities.hpp"
#include "agentforge/sensor/linux/libbpf_process_source.hpp"
#include "agentforge/sensor/linux/linux_clock.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "agentforge/sensor/sender/sender.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "agentforge/sensor/transport/batcher.hpp"
#include "agentforge/sensor/workload_resolver.hpp"
#include "delivery_latency.hpp"
#include "lab_tools.hpp"

#ifndef AGENTFORGE_BPFTOOL_VERSION
#define AGENTFORGE_BPFTOOL_VERSION "unknown"
#endif

namespace {

using namespace agentforge::sensor;                 // NOLINT(google-build-using-namespace)
using namespace agentforge::sensor::linux_adapter;  // NOLINT(google-build-using-namespace)
using json = nlohmann::ordered_json;

constexpr int kExitOk = 0;
constexpr int kExitUsage = 2;
constexpr int kExitRefused = 3;
constexpr int kExitStartFailed = 4;
constexpr int kExitRuntime = 5;

constexpr std::string_view kCapabilityReportSchema = "agentforge.sensor.capability_report";
constexpr std::string_view kSummarySchema = "agentforge.sensor.lab_smoke_summary";

enum class Format : std::uint8_t { json_lines, pretty };

struct Options {
  std::string confirm_host;
  std::string collector_id{"lab-forge-sensor"};
  std::vector<CgroupId> cgroups;
  std::vector<std::filesystem::path> cgroup_paths;
  std::optional<std::string> workload_id;
  bool synthetic_workload{false};
  Format format{Format::json_lines};
  std::optional<std::filesystem::path> events_out;
  std::optional<std::filesystem::path> health_out;
  std::optional<std::filesystem::path> report_out;
  std::optional<std::filesystem::path> summary_out;
  std::optional<std::filesystem::path> ready_file;
  std::optional<std::filesystem::path> lock_file;
  std::optional<std::filesystem::path> probe_object;
  bool probe_required{false};
  std::uint32_t ring_bytes{256U * 1024U};
  std::chrono::seconds duration{60};
  std::chrono::milliseconds pause_consumer{0};
  std::chrono::milliseconds health_interval{1000};
  bool allow_sys_admin{false};
  bool probe_role_given{false};
  // Phase 1C.
  HookGroupMode file_group{HookGroupMode::off};
  HookGroupMode network_group{HookGroupMode::off};
  FileOpenMode file_open_mode{FileOpenMode::all};
  std::optional<std::filesystem::path> redaction_policy;
  std::optional<std::filesystem::path> raw_capture_out;
  std::size_t raw_capture_max{64};
  // Phase 1D.
  std::optional<std::filesystem::path> delivery_config;
  std::chrono::seconds drain_timeout{30};
  // 1D-P: the times of every durable ACK, one JSON line each (delivery mode only).
  std::optional<std::filesystem::path> latency_out;

  [[nodiscard]] bool groups_on() const noexcept {
    return file_group != HookGroupMode::off || network_group != HookGroupMode::off;
  }
};

void usage(std::ostream& out) {
  out << "usage: forge_sensor_smoke --confirm-host <hostname> (--cgroup-id <id> | --cgroup-path "
         "<dir>)...\n"
         "         [--workload-id <id> [--synthetic-workload]] [--collector-id <id>]\n"
         "         [--format json|pretty] [--events-out <file>] [--health-out <file>]\n"
         "         [--report-out <file>] [--summary-out <file>] [--ready-file <file>]\n"
         "         [--lock-file <file>] [--duration-s <1..3600>] [--ring-bytes <n>]\n"
         "         [--pause-consumer-ms <0..60000>] [--health-interval-ms <100..60000>]\n"
         "         [--probe-object <file.bpf.o> (--probe-required | --probe-optional)]\n"
         "         [--file-hooks off|optional|required] [--network-hooks off|optional|required]\n"
         "         [--file-open-mode all|write_intent_only] [--redaction-policy <file>]\n"
         "         [--raw-capture-out <file> [--raw-capture-max <1..256>]]\n"
         "         [--delivery-config <file> [--drain-timeout-s <0..3600>]\n"
         "          [--latency-out <file>]]\n"
         "         [--allow-sys-admin]\n"
         "Lab only (agentforge-lab). Needs CAP_BPF and CAP_PERFMON; refuses root and "
         "CAP_SYS_ADMIN.\n";
}

template <typename Integer>
std::optional<Integer> parse_integer(std::string_view text) {
  Integer value{};
  const auto* end = text.data() + text.size();
  const auto [pointer, error] = std::from_chars(text.data(), end, value);
  if (error != std::errc{} || pointer != end || text.empty()) {
    return std::nullopt;
  }
  return value;
}

// Walks argv; reports a missing or out-of-range value with the option's name.
class ArgumentCursor {
 public:
  explicit ArgumentCursor(std::span<char*> arguments) : arguments_(arguments) {}

  [[nodiscard]] bool done() const noexcept { return index_ >= arguments_.size(); }
  std::string_view next() noexcept { return std::string_view{arguments_[index_++]}; }

  std::optional<std::string_view> value(std::string_view name) {
    if (done()) {
      std::cerr << "forge_sensor_smoke: " << name << " needs a value\n";
      return std::nullopt;
    }
    return next();
  }

  std::optional<std::uint64_t> bounded(std::string_view name, std::uint64_t low,
                                       std::uint64_t high) {
    const auto text = value(name);
    if (!text.has_value()) {
      return std::nullopt;
    }
    const auto number = parse_integer<std::uint64_t>(*text);
    if (!number.has_value() || *number < low || *number > high) {
      std::cerr << "forge_sensor_smoke: " << name << " must be an integer from " << low << " to "
                << high << "\n";
      return std::nullopt;
    }
    return number;
  }

  std::optional<std::filesystem::path> path(std::string_view name) {
    const auto text = value(name);
    if (!text.has_value() || text->empty()) {
      return std::nullopt;
    }
    return std::filesystem::path{std::string{*text}};
  }

 private:
  std::span<char*> arguments_;
  std::size_t index_{1};
};

enum class Parsed : std::uint8_t { not_mine, ok, error };

Parsed parse_path_option(std::string_view name, ArgumentCursor& cursor, Options& options) {
  using PathMember = std::optional<std::filesystem::path> Options::*;
  static constexpr std::array<std::pair<std::string_view, PathMember>, 11> kPathOptions{{
      {"--events-out", &Options::events_out},
      {"--health-out", &Options::health_out},
      {"--report-out", &Options::report_out},
      {"--summary-out", &Options::summary_out},
      {"--ready-file", &Options::ready_file},
      {"--lock-file", &Options::lock_file},
      {"--probe-object", &Options::probe_object},
      {"--redaction-policy", &Options::redaction_policy},
      {"--raw-capture-out", &Options::raw_capture_out},
      {"--delivery-config", &Options::delivery_config},
      {"--latency-out", &Options::latency_out},
  }};
  for (const auto& [option, member] : kPathOptions) {
    if (name == option) {
      auto path = cursor.path(name);
      if (!path.has_value()) {
        return Parsed::error;
      }
      options.*member = std::move(*path);
      return Parsed::ok;
    }
  }
  return Parsed::not_mine;
}

struct NumberOption {
  std::string_view name;
  std::uint64_t low;
  std::uint64_t high;
  void (*apply)(Options&, std::uint64_t);
};

constexpr std::array<NumberOption, 7> kNumberOptions{{
    {"--cgroup-id", 1, UINT64_MAX,
     [](Options& options, std::uint64_t number) { options.cgroups.push_back(CgroupId{number}); }},
    {"--duration-s", 1, 3600,
     [](Options& options, std::uint64_t number) {
       options.duration = std::chrono::seconds{number};
     }},
    {"--ring-bytes", 4096, 1U << 30U,
     [](Options& options, std::uint64_t number) {
       options.ring_bytes = static_cast<std::uint32_t>(number);
     }},
    {"--pause-consumer-ms", 0, 60000,
     [](Options& options, std::uint64_t number) {
       options.pause_consumer = std::chrono::milliseconds{number};
     }},
    {"--health-interval-ms", 100, 60000,
     [](Options& options, std::uint64_t number) {
       options.health_interval = std::chrono::milliseconds{number};
     }},
    {"--raw-capture-max", 1, lab::kRawCaptureLimit,
     [](Options& options, std::uint64_t number) {
       options.raw_capture_max = static_cast<std::size_t>(number);
     }},
    {"--drain-timeout-s", 0, 3600,
     [](Options& options, std::uint64_t number) {
       options.drain_timeout = std::chrono::seconds{number};
     }},
}};

Parsed parse_number_option(std::string_view name, ArgumentCursor& cursor, Options& options) {
  for (const auto& option : kNumberOptions) {
    if (name == option.name) {
      const auto number = cursor.bounded(name, option.low, option.high);
      if (!number.has_value()) {
        return Parsed::error;
      }
      option.apply(options, *number);
      return Parsed::ok;
    }
  }
  return Parsed::not_mine;
}

Parsed parse_text_option(std::string_view name, ArgumentCursor& cursor, Options& options) {
  if (name != "--confirm-host" && name != "--collector-id" && name != "--workload-id" &&
      name != "--format") {
    return Parsed::not_mine;
  }
  const auto text = cursor.value(name);
  if (!text.has_value()) {
    return Parsed::error;
  }
  if (name == "--confirm-host") {
    options.confirm_host = std::string{*text};
  } else if (name == "--collector-id") {
    options.collector_id = std::string{*text};
  } else if (name == "--workload-id") {
    options.workload_id = std::string{*text};
  } else if (*text == "json") {
    options.format = Format::json_lines;
  } else if (*text == "pretty") {
    options.format = Format::pretty;
  } else {
    std::cerr << "forge_sensor_smoke: --format is json or pretty\n";
    return Parsed::error;
  }
  return Parsed::ok;
}

// Phase 1C: which hook groups to load and which opens the file programs report.
Parsed parse_group_option(std::string_view name, ArgumentCursor& cursor, Options& options) {
  if (name != "--file-hooks" && name != "--network-hooks" && name != "--file-open-mode") {
    return Parsed::not_mine;
  }
  const auto text = cursor.value(name);
  if (!text.has_value()) {
    return Parsed::error;
  }
  if (name == "--file-open-mode") {
    const auto mode = parse_file_open_mode(*text);
    if (!mode.has_value()) {
      std::cerr << "forge_sensor_smoke: --file-open-mode is all or write_intent_only\n";
      return Parsed::error;
    }
    options.file_open_mode = *mode;
    return Parsed::ok;
  }
  const auto mode = parse_hook_group_mode(*text);
  if (!mode.has_value()) {
    std::cerr << "forge_sensor_smoke: " << name << " is off, optional or required\n";
    return Parsed::error;
  }
  (name == "--file-hooks" ? options.file_group : options.network_group) = *mode;
  return Parsed::ok;
}

Parsed parse_flag_option(std::string_view name, Options& options) {
  if (name == "--synthetic-workload") {
    options.synthetic_workload = true;
  } else if (name == "--probe-required" || name == "--probe-optional") {
    options.probe_required = name == "--probe-required";
    options.probe_role_given = true;
  } else if (name == "--allow-sys-admin") {
    options.allow_sys_admin = true;
  } else if (name == "--help" || name == "-h") {
    usage(std::cout);
    std::exit(kExitOk);  // NOLINT(concurrency-mt-unsafe): single-threaded at this point
  } else {
    return Parsed::not_mine;
  }
  return Parsed::ok;
}

bool valid_options(const Options& options) {
  if (options.confirm_host.empty()) {
    std::cerr << "forge_sensor_smoke: --confirm-host is required\n";
    return false;
  }
  if (options.cgroups.empty() && options.cgroup_paths.empty()) {
    std::cerr << "forge_sensor_smoke: at least one --cgroup-id or --cgroup-path is required\n";
    return false;
  }
  if (options.probe_object.has_value() != options.probe_role_given) {
    std::cerr << "forge_sensor_smoke: --probe-object needs exactly one of --probe-required or "
                 "--probe-optional\n";
    return false;
  }
  if (options.format == Format::json_lines && ((!options.events_out && !options.delivery_config) ||
                                               !options.health_out || !options.summary_out)) {
    std::cerr << "forge_sensor_smoke: --format json needs --events-out (or --delivery-config), "
                 "--health-out and --summary-out\n";
    return false;
  }
  if (options.delivery_config.has_value() &&
      (options.format != Format::json_lines || options.events_out.has_value())) {
    std::cerr << "forge_sensor_smoke: --delivery-config sends the events to the spool and the "
                 "receiver: it needs --format json and excludes --events-out\n";
    return false;
  }
  if (options.latency_out.has_value() && !options.delivery_config.has_value()) {
    std::cerr << "forge_sensor_smoke: --latency-out needs --delivery-config\n";
    return false;
  }
  // The capture is for records of an authorized synthetic workload only (DEC-1C-16).
  if (options.raw_capture_out.has_value() &&
      (!options.workload_id.has_value() || !options.synthetic_workload)) {
    std::cerr << "forge_sensor_smoke: --raw-capture-out needs --workload-id and "
                 "--synthetic-workload\n";
    return false;
  }
  return true;
}

std::optional<Options> parse_options(std::span<char*> arguments) {
  Options options;
  ArgumentCursor cursor(arguments);
  while (!cursor.done()) {
    const std::string_view name = cursor.next();
    Parsed parsed = parse_flag_option(name, options);
    if (parsed == Parsed::not_mine) {
      parsed = parse_text_option(name, cursor, options);
    }
    if (parsed == Parsed::not_mine) {
      parsed = parse_group_option(name, cursor, options);
    }
    if (parsed == Parsed::not_mine) {
      parsed = parse_number_option(name, cursor, options);
    }
    if (parsed == Parsed::not_mine) {
      parsed = parse_path_option(name, cursor, options);
    }
    if (parsed == Parsed::not_mine && name == "--cgroup-path") {
      auto directory = cursor.path(name);
      parsed = directory.has_value() ? Parsed::ok : Parsed::error;
      if (directory.has_value()) {
        options.cgroup_paths.push_back(std::move(*directory));
      }
    }
    if (parsed == Parsed::not_mine) {
      std::cerr << "forge_sensor_smoke: unknown option " << name << "\n";
      return std::nullopt;
    }
    if (parsed == Parsed::error) {
      return std::nullopt;
    }
  }
  if (!valid_options(options)) {
    return std::nullopt;
  }
  return options;
}

constexpr std::int64_t kCgroup2SuperMagic = 0x63677270;  // CGROUP2_SUPER_MAGIC

// A cgroup v2 directory's inode number is its cgroup ID. The directory must be on the cgroup2
// file system under /sys/fs/cgroup.
std::optional<CgroupId> cgroup_id_of(const std::filesystem::path& directory) {
  std::error_code error;
  const auto canonical = std::filesystem::canonical(directory, error);
  if (error) {
    return std::nullopt;
  }
  const auto relative = canonical.lexically_relative(std::filesystem::path{"/sys/fs/cgroup"});
  if (relative.empty() || *relative.begin() == "..") {
    return std::nullopt;
  }
  struct stat info {};
  struct statfs filesystem {};
  if (::stat(canonical.c_str(), &info) != 0 || !S_ISDIR(info.st_mode) ||
      ::statfs(canonical.c_str(), &filesystem) != 0 ||
      static_cast<std::int64_t>(filesystem.f_type) != kCgroup2SuperMagic) {
    return std::nullopt;
  }
  return CgroupId{static_cast<std::uint64_t>(info.st_ino)};
}

std::string hostname() {
  std::array<char, 256> name{};
  if (::gethostname(name.data(), name.size() - 1) != 0) {
    return {};
  }
  return std::string{name.data()};
}

struct KernelIdentity {
  std::string release;
  std::string machine;
};

KernelIdentity kernel_identity() {
  utsname names{};
  if (::uname(&names) != 0) {
    return {};
  }
  return {static_cast<const char*>(names.release), static_cast<const char*>(names.machine)};
}

// Counts this process's open BPF objects (programs, links, maps) through /proc/self/fd.
std::size_t open_bpf_descriptors() {
  std::size_t count = 0;
  std::error_code error;
  for (const auto& entry : std::filesystem::directory_iterator("/proc/self/fd", error)) {
    std::error_code link_error;
    const auto target = std::filesystem::read_symlink(entry.path(), link_error);
    if (!link_error && target.string().starts_with("anon_inode:bpf")) {
      ++count;
    }
  }
  return count;
}

// Delays the first poll, so that the kernel ring buffer fills (lab overflow runs only).
class PausedFirstPollSource final : public EventSource {
 public:
  PausedFirstPollSource(EventSource& inner, std::chrono::milliseconds pause)
      : inner_(inner), pause_(pause) {}

  Result<void> start(const SourceStartOptions& options) override { return inner_.start(options); }
  Result<std::size_t> poll(std::span<RawRecord> out, std::chrono::milliseconds timeout) override {
    if (!paused_) {
      paused_ = true;
      const auto until = std::chrono::steady_clock::now() + pause_;
      while (!stopped_.load() && std::chrono::steady_clock::now() < until) {
        std::this_thread::sleep_for(std::chrono::milliseconds{20});
      }
    }
    return inner_.poll(out, timeout);
  }
  void stop() noexcept override {
    stopped_.store(true);
    inner_.stop();
  }
  [[nodiscard]] SourceKind kind() const noexcept override { return inner_.kind(); }
  [[nodiscard]] SourceCapabilities capabilities() const override { return inner_.capabilities(); }
  [[nodiscard]] SourceCounters counters() const noexcept override { return inner_.counters(); }
  [[nodiscard]] std::optional<KernelCounters> kernel_counters() const noexcept override {
    return inner_.kernel_counters();
  }
  [[nodiscard]] std::optional<KernelGroupCounters> kernel_group_counters() const noexcept override {
    return inner_.kernel_group_counters();
  }
  [[nodiscard]] std::optional<CoverageReport> coverage() const override {
    return inner_.coverage();
  }

 private:
  EventSource& inner_;
  std::chrono::milliseconds pause_;
  bool paused_{false};
  std::atomic<bool> stopped_{false};
};

// Human-readable events for the owner demonstration. Not a contract.
class PrettySink final : public EventSink {
 public:
  Result<SinkAck> submit(std::span<const NormalizedEvent> events) override {
    for (const auto& normalized : events) {
      std::cout << lab::pretty_event_line(normalized) << '\n';
    }
    std::cout.flush();
    return Result<SinkAck>::success(SinkAck{events.size()});
  }
  Result<void> flush(Deadline /*deadline*/) override {
    std::cout.flush();
    return Result<void>::success();
  }
};

// One status line per change of the kernel counters (owner demonstration).
class PrettyHealthReporter final : public HealthReporter {
 public:
  void report(const HealthSnapshot& snapshot) noexcept override {
    try {
      const std::lock_guard lock(mutex_);
      const bool changed = snapshot.kernel_counters != last_kernel_ ||
                           snapshot.kernel_groups != last_groups_ || snapshot.state != last_state_;
      if (!changed) {
        return;
      }
      last_kernel_ = snapshot.kernel_counters;
      last_groups_ = snapshot.kernel_groups;
      last_state_ = snapshot.state;
      std::ostringstream line;
      line << "  health: state=" << to_string(snapshot.state);
      for (const auto reason : snapshot.degraded_reasons) {
        line << " degraded:" << to_string(reason);
      }
      if (snapshot.kernel_counters.has_value()) {
        const auto& k = *snapshot.kernel_counters;
        line << " | kernel seen=" << k.seen << " filtered=" << k.filtered
             << " thread_exits_ignored=" << k.thread_exits_ignored << " emitted=" << k.emitted
             << " rb_reserve_failed=" << k.rb_reserve_failed << " read_errors=" << k.read_errors;
      }
      if (snapshot.kernel_groups.has_value() && snapshot.kernel_groups->file.has_value()) {
        const auto& f = *snapshot.kernel_groups->file;
        line << " | file calls=" << f.exit_seen << " filtered=" << f.exit_filtered
             << " emitted=" << f.emitted << " rb_reserve_failed=" << f.rb_reserve_failed;
      }
      if (snapshot.kernel_groups.has_value() && snapshot.kernel_groups->network.has_value()) {
        const auto& n = *snapshot.kernel_groups->network;
        line << " | tcp transitions=" << n.seen << " filtered=" << n.filtered
             << " unattributed=" << n.unattributed_transitions << " emitted=" << n.emitted
             << " rb_reserve_failed=" << n.rb_reserve_failed;
      }
      line << " | received=" << snapshot.counters.source.received
           << " dropped_by_policy=" << snapshot.counters.normalizer.dropped_by_policy
           << " sequenced=" << snapshot.counters.sequenced
           << " sink_accepted=" << snapshot.counters.sink.accepted;
      std::cerr << line.str() << '\n';
    } catch (...) {  // NOLINT(bugprone-empty-catch): report() is noexcept by contract
      // Reporting must never throw; a lost status line is acceptable in the demonstration.
    }
  }

 private:
  std::mutex mutex_;
  std::optional<KernelCounters> last_kernel_;
  std::optional<KernelGroupCounters> last_groups_;
  std::optional<HealthState> last_state_;
};

// The hooks of the run summary (name, status, detail), or with `state` those of the capability
// report 1.2, which adds the hook state members (DEC-1D-122 D3).
enum class HookFields : std::uint8_t { summary, state };

json hooks_json(const std::vector<HookReport>& hooks, HookFields fields = HookFields::summary) {
  json array = json::array();
  for (const auto& hook : hooks) {
    json entry{{"name", hook.name}, {"status", to_string(hook.status)}, {"detail", hook.detail}};
    if (fields == HookFields::state) {
      entry["attachment_result"] = to_string(hook.status);
      entry["current_state"] = to_string(current_state(hook));
      entry["monitoring_active"] = monitoring_active(hook);
      entry["detach_reason"] = hook.detach_reason.has_value()
                                   ? json(std::string{to_string(*hook.detach_reason)})
                                   : json(nullptr);
    }
    array.push_back(std::move(entry));
  }
  return array;
}

json names_json(std::uint64_t mask) {
  json array = json::array();
  for (const auto& name : capability_names(mask)) {
    array.push_back(name);
  }
  return array;
}

json kernel_json(const std::optional<KernelCounters>& kernel) {
  if (!kernel.has_value()) {
    return nullptr;
  }
  return {{"seen", to_decimal(kernel->seen)},
          {"filtered", to_decimal(kernel->filtered)},
          {"thread_exits_ignored", to_decimal(kernel->thread_exits_ignored)},
          {"emitted", to_decimal(kernel->emitted)},
          {"rb_reserve_failed", to_decimal(kernel->rb_reserve_failed)},
          {"read_errors", to_decimal(kernel->read_errors)}};
}

bool write_text_file(const std::filesystem::path& path, const std::string& text) {
  const auto temporary = std::filesystem::path{path.string() + ".tmp"};
  {
    std::ofstream output(temporary, std::ios::binary | std::ios::trunc);
    output << text;
    if (!output) {
      return false;
    }
  }
  std::error_code error;
  std::filesystem::rename(temporary, path, error);
  return !error;
}

// Privilege policy (ADR-0014): never root, never CAP_SYS_ADMIN unless explicitly allowed.
// Returns true when refusing.
bool privileges_refused(const Options& options, const CapabilitySets& caps) {
  std::cerr << "forge_sensor_smoke: uid=" << ::getuid() << " euid=" << ::geteuid()
            << " effective capabilities: " << describe_effective(caps) << "\n";
  if (::geteuid() == 0 || ::getuid() == 0) {
    std::cerr << "forge_sensor_smoke: refusing to run as root; use the narrow setpriv command "
                 "that keeps only CAP_BPF and CAP_PERFMON for the non-root user\n";
    return true;
  }
  if (has_capability(caps.effective, kCapSysAdmin) && !options.allow_sys_admin) {
    std::cerr << "forge_sensor_smoke: refusing to run with CAP_SYS_ADMIN (pass --allow-sys-admin "
                 "only for a documented test)\n";
    return true;
  }
  if (!has_capability(caps.effective, kCapBpf) || !has_capability(caps.effective, kCapPerfmon)) {
    std::cerr << "forge_sensor_smoke: warning: CAP_BPF and CAP_PERFMON are not both effective; "
                 "the kernel will refuse to load the programs\n";
  }
  return false;
}

// Single instance per lock file. The descriptor stays open, and the lock held, until exit.
bool take_instance_lock(const Options& options) {
  const std::filesystem::path lock_path =
      options.lock_file.value_or(std::filesystem::path{"/run/user"} / std::to_string(::getuid()) /
                                 "agentforge-forge-sensor.lock");
  // open(2) takes the mode as a variadic argument.
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg)
  const int lock_fd = ::open(lock_path.c_str(), O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW, 0600);
  if (lock_fd < 0 || ::flock(lock_fd, LOCK_EX | LOCK_NB) != 0) {
    std::cerr << "forge_sensor_smoke: refusing: cannot take the lock " << lock_path
              << " (another instance running, or the directory does not exist)\n";
    return false;
  }
  return true;
}

// Scope: explicit IDs plus the IDs of the given cgroup v2 directories, sorted and unique.
bool resolve_cgroups(Options& options) {
  for (const auto& directory : options.cgroup_paths) {
    const auto id = cgroup_id_of(directory);
    if (!id.has_value()) {
      std::cerr << "forge_sensor_smoke: " << directory
                << " is not a cgroup v2 directory under /sys/fs/cgroup\n";
      return false;
    }
    options.cgroups.push_back(*id);
  }
  std::sort(options.cgroups.begin(), options.cgroups.end());
  options.cgroups.erase(std::unique(options.cgroups.begin(), options.cgroups.end()),
                        options.cgroups.end());
  return true;
}

// The sink and health reporter, with the files they write to. Not movable: the JSON sinks keep
// references to the streams.
struct Outputs {
  std::ofstream events_file;
  std::ofstream health_file;
  std::unique_ptr<EventSink> sink;
  std::unique_ptr<HealthReporter> reporter;
};

bool open_outputs(const Options& options, Outputs& outputs) {
  if (options.events_out.has_value()) {
    outputs.events_file.open(*options.events_out, std::ios::binary | std::ios::trunc);
  }
  if (options.health_out.has_value()) {
    outputs.health_file.open(*options.health_out, std::ios::binary | std::ios::trunc);
  }
  if ((options.events_out && !outputs.events_file) ||
      (options.health_out && !outputs.health_file)) {
    std::cerr << "forge_sensor_smoke: cannot open an output file\n";
    return false;
  }
  if (options.format == Format::pretty) {
    outputs.sink = std::make_unique<PrettySink>();
    outputs.reporter = std::make_unique<PrettyHealthReporter>();
  } else {
    // In delivery mode the sink is the delivery runtime's (collect()).
    if (!options.delivery_config.has_value()) {
      outputs.sink = std::make_unique<JsonLinesSink>(outputs.events_file);
    }
    outputs.reporter = std::make_unique<LogHealthReporter>(outputs.health_file);
  }
  return true;
}

json capabilities_json(const CapabilitySets& caps) {
  return {{"uid", ::getuid()},
          {"euid", ::geteuid()},
          {"effective", names_json(caps.effective)},
          {"permitted", names_json(caps.permitted)},
          {"inheritable", names_json(caps.inheritable)},
          {"ambient", names_json(caps.ambient)},
          {"bounding_has_sys_admin", has_capability(caps.bounding, kCapSysAdmin)}};
}

struct StartView {
  const Options* options;
  const CapabilitySets* caps;
  const KernelIdentity* kernel;
  BootId boot_id;
  SourceKind source_kind;
  std::vector<HookReport> hooks;
  std::optional<std::string> error;  // empty when the start succeeded
  // Phase 1C: what the source observes, and the version of the redaction policy in force.
  std::optional<CoverageReport> coverage;
  std::string redaction_policy_version;
};

json coverage_json(const std::optional<CoverageReport>& coverage) {
  if (!coverage.has_value()) {
    return nullptr;
  }
  json parsed = json::parse(to_json(*coverage), nullptr, false);
  return parsed.is_discarded() ? json(nullptr) : parsed;
}

json hook_groups_json(const Options& options) {
  return {{"file", to_string(options.file_group)}, {"network", to_string(options.network_group)}};
}

// Null unless the file group is configured: only file events carry a path.
json policy_version_json(const StartView& view) {
  return view.options->file_group != HookGroupMode::off ? json(view.redaction_policy_version)
                                                        : json(nullptr);
}

json map_types_json(const Options& options) {
  json types = json::array({"ringbuf", "hash", "percpu_array"});
  if (options.groups_on()) {
    types.push_back("lru_hash");
  }
  return types;
}

json capability_report(const StartView& view) {
  return {{"schema", kCapabilityReportSchema},
          {"schema_version", "1.2"},
          {"collector_id", view.options->collector_id},
          {"generated_by", "forge_sensor_smoke"},
          {"host_confirmed", true},
          {"kernel_release", view.kernel->release},
          {"architecture", view.kernel->machine},
          {"boot_id", view.boot_id.to_string()},
          {"btf_present", ::access("/sys/kernel/btf/vmlinux", R_OK) == 0},
          {"source_kind", to_string(view.source_kind)},
          {"hooks", hooks_json(view.hooks, HookFields::state)},
          {"map_types", map_types_json(*view.options)},
          {"ring_buffer_bytes", view.options->ring_bytes},
          {"cgroup_allowlist_size", view.options->cgroups.size()},
          {"capabilities", capabilities_json(*view.caps)},
          {"libbpf_version", LibbpfProcessSource::libbpf_version()},
          {"skeleton_bpftool_version", AGENTFORGE_BPFTOOL_VERSION},
          {"start", view.error.has_value() ? "failed" : "ok"},
          {"start_error", view.error.has_value() ? json(*view.error) : json(nullptr)},
          {"coverage", coverage_json(view.coverage)},
          {"hook_groups", hook_groups_json(*view.options)},
          {"redaction_policy_version", policy_version_json(view)}};
}

void print_coverage(const std::optional<CoverageReport>& coverage) {
  if (!coverage.has_value()) {
    return;
  }
  std::cerr << "  observed operations (file_open_mode=" << to_string(coverage->file_open_mode)
            << "):\n";
  for (const auto& operation : coverage->operations) {
    std::cerr << "    " << operation.operation << " via " << operation.via << ": "
              << to_string(operation.status) << "\n";
  }
  std::cerr << "  never observed:";
  for (const auto& name : coverage->not_observed) {
    std::cerr << ' ' << name;
  }
  std::cerr << "\n";
}

void print_hooks(const std::vector<HookReport>& hooks) {
  for (const auto& hook : hooks) {
    std::cerr << "  hook " << hook.name << ": " << to_string(hook.status) << " (" << hook.detail
              << ")\n";
  }
}

// Fail closed: report what failed, never substitute events.
int report_start_failure(const StartView& view, const std::string& libbpf_log) {
  std::cerr << "forge_sensor_smoke: FAILED CLOSED: " << view.error.value_or("") << "\n";
  print_hooks(view.hooks);
  if (!libbpf_log.empty()) {
    std::cerr << "--- libbpf log (bounded) ---\n" << libbpf_log << "--- end of libbpf log ---\n";
  }
  std::cerr << "forge_sensor_smoke: no events were produced; nothing was substituted\n";
  std::cerr << "forge_sensor_smoke: BPF descriptors left in this process: "
            << open_bpf_descriptors() << "\n";
  if (view.options->summary_out.has_value()) {
    json summary{{"schema", kSummarySchema},
                 {"schema_version", "1.0"},
                 {"result", "start_failed"},
                 {"error", view.error.value_or("")},
                 {"hooks", hooks_json(view.hooks)},
                 {"hook_groups", hook_groups_json(*view.options)},
                 {"coverage", coverage_json(view.coverage)},
                 {"bpf_descriptors_after_stop", open_bpf_descriptors()},
                 {"boot_id", view.boot_id.to_string()}};
    static_cast<void>(write_text_file(*view.options->summary_out, summary.dump() + "\n"));
  }
  return kExitStartFailed;
}

void print_banner(const StartView& view, const std::string& host) {
  const Options& options = *view.options;
  if (options.format != Format::pretty) {
    std::cerr << "forge_sensor_smoke: attached; collecting for at most " << options.duration.count()
              << " s\n";
    return;
  }
  std::cerr << "ForgeSensor live kernel collection (lab demonstration)\n"
            << "  host=" << host << " kernel=" << view.kernel->release
            << " arch=" << view.kernel->machine << "\n  boot_id=" << view.boot_id.to_string()
            << "\n  source=" << to_string(view.source_kind)
            << " libbpf=" << LibbpfProcessSource::libbpf_version()
            << " capabilities=" << describe_effective(*view.caps) << "\n  cgroup allowlist:";
  for (const CgroupId cgroup : options.cgroups) {
    std::cerr << ' ' << cgroup.value;
  }
  std::cerr << "\n";
  print_hooks(view.hooks);
  if (options.groups_on()) {
    std::cerr << "  hook groups: file=" << to_string(options.file_group)
              << " network=" << to_string(options.network_group) << "\n";
    print_coverage(view.coverage);
  }
  if (options.file_group != HookGroupMode::off) {
    std::cerr << "  path redaction policy: " << view.redaction_policy_version << "\n";
  }
  std::cerr << "  Collecting for at most " << options.duration.count()
            << " s. Press Ctrl-C to stop and detach.\n";
}

// Waits for SIGINT, SIGTERM (both blocked by the caller) or the duration limit.
std::string wait_for_stop(const sigset_t& stop_signals, std::chrono::seconds duration) {
  const auto deadline = std::chrono::steady_clock::now() + duration;
  while (std::chrono::steady_clock::now() < deadline) {
    timespec wait{0, 200'000'000};
    const int signal_number = sigtimedwait(&stop_signals, nullptr, &wait);
    if (signal_number == SIGINT) {
      return "SIGINT";
    }
    if (signal_number == SIGTERM) {
      return "SIGTERM";
    }
  }
  return "duration";
}

struct FinalView {
  HealthSnapshot snapshot;
  std::optional<KernelCounters> kernel_counters;
  std::optional<KernelGroupCounters> kernel_groups;
  std::uint64_t kernel_seq_gaps{0};
  std::uint64_t undelivered{0};
  std::size_t remaining_bpf_fds{0};
  lab::RunReconciliation reconciliation;
};

// What the raw record capture did, for the summary; nullopt when no capture was asked for.
struct CaptureView {
  std::size_t captured{0};
  std::size_t max_records{0};
  std::uint64_t not_eligible{0};
  std::uint64_t over_limit{0};
  std::uint64_t not_found{0};
};

FinalView final_view(const SensorPipeline& pipeline, const LibbpfProcessSource& kernel_source) {
  FinalView view;
  view.snapshot = pipeline.snapshot();
  view.remaining_bpf_fds = open_bpf_descriptors();
  view.kernel_counters = kernel_source.kernel_counters();
  view.kernel_seq_gaps = kernel_source.kernel_seq_gaps();
  view.undelivered = kernel_source.undelivered_at_stop();
  view.kernel_groups = kernel_source.kernel_group_counters();
  view.reconciliation = lab::reconcile_run(view.kernel_counters, view.kernel_groups,
                                           view.snapshot.counters, view.undelivered);
  return view;
}

json pipeline_json(const StageCounters& stages) {
  return {{"parser_accepted", to_decimal(stages.parser.accepted)},
          {"parser_rejected", to_decimal(stages.parser.rejected)},
          {"filtered", to_decimal(stages.normalizer.filtered)},
          {"dropped_by_policy", to_decimal(stages.normalizer.dropped_by_policy)},
          {"normalize_failed", to_decimal(stages.normalizer.failed)},
          {"sequenced", to_decimal(stages.sequenced)},
          {"queue_dropped", to_decimal(stages.queue.dropped_newest + stages.queue.dropped_oldest +
                                       stages.queue.block_timeouts + stages.queue.cleared)},
          {"sink_accepted", to_decimal(stages.sink.accepted)},
          {"sink_rejected", to_decimal(stages.sink.rejected)}};
}

// A member of the final health record (contract JSON), so that the summary spells the group
// counters and the coverage exactly as the health contract does. Null when not present.
json health_member(const HealthSnapshot& snapshot, std::string_view key) {
  const json health = json::parse(to_json_line(snapshot), nullptr, false);
  if (!health.is_object()) {
    return nullptr;
  }
  const auto found = health.find(key);
  return found != health.end() ? *found : json(nullptr);
}

json capture_json(const std::optional<CaptureView>& capture) {
  if (!capture.has_value()) {
    return nullptr;
  }
  return {{"captured", capture->captured},
          {"max_records", capture->max_records},
          {"not_eligible", to_decimal(capture->not_eligible)},
          {"over_limit", to_decimal(capture->over_limit)},
          {"not_found", to_decimal(capture->not_found)}};
}

json reconciliation_json(const lab::RunReconciliation& reconciliation) {
  return {{"kernel", reconciliation.process_group},
          {"file_group", reconciliation.file_group},
          {"network_group", reconciliation.network_group},
          {"sequence_allocation", reconciliation.sequence_allocation},
          {"kernel_to_userspace", reconciliation.kernel_to_userspace},
          {"pipeline", reconciliation.pipeline}};
}

json run_summary(const StartView& start, const FinalView& view, const std::string& stop_reason,
                 const std::optional<CaptureView>& capture) {
  const StageCounters& stages = view.snapshot.counters;
  // 1.2 (DC-SEN-038): the 64-bit values and loss counts of "delivery" are decimal strings, as
  // everywhere else in this summary; 1.1 wrote them as JSON numbers. 1.3 (I-3, DC-SEN-026) adds
  // "delivery.spool", the spool's commit-state counters. 1.4 (1D-P) adds "window", "queue" (the
  // running configuration) and "delivery.latency_log"; nothing else changes.
  json summary{{"schema", kSummarySchema},
               {"schema_version", "1.4"},
               {"result", view.snapshot.error.has_value() ? "pipeline_failed" : "completed"},
               {"stop_reason", stop_reason},
               {"host_confirmed", true},
               {"kernel_release", start.kernel->release},
               {"architecture", start.kernel->machine},
               {"boot_id", view.snapshot.boot_id.to_string()},
               {"collector_id", start.options->collector_id},
               {"stream_epoch", to_decimal(view.snapshot.stream_epoch)},
               {"source_kind", to_string(view.snapshot.source_kind)},
               {"effective_capabilities", names_json(start.caps->effective)},
               {"hooks", hooks_json(start.hooks)},
               {"hook_groups", hook_groups_json(*start.options)},
               {"file_open_mode", to_string(start.options->file_open_mode)},
               {"redaction_policy_version", policy_version_json(start)},
               {"coverage", health_member(view.snapshot, "coverage")},
               {"kernel_counters", kernel_json(view.kernel_counters)},
               {"kernel_groups", health_member(view.snapshot, "kernel_groups")},
               {"kernel_seq_gaps", to_decimal(view.kernel_seq_gaps)},
               {"undelivered_at_stop", to_decimal(view.undelivered)},
               {"source_counters",
                {{"received", to_decimal(stages.source.received)},
                 {"dropped_at_source", to_decimal(stages.source.dropped_at_source)},
                 {"malformed", to_decimal(stages.source.malformed)}}},
               {"pipeline", pipeline_json(stages)},
               {"last_sequence", view.snapshot.last_sequence.has_value()
                                     ? json(to_decimal(*view.snapshot.last_sequence))
                                     : json(nullptr)},
               {"final_state", to_string(view.snapshot.state)},
               {"degraded_reasons", json::array()},
               {"reconciliation", reconciliation_json(view.reconciliation)},
               {"raw_capture", capture_json(capture)},
               {"bpf_descriptors_after_stop", view.remaining_bpf_fds},
               {"cgroup_allowlist", json::array()}};
  for (const auto reason : view.snapshot.degraded_reasons) {
    summary["degraded_reasons"].push_back(to_string(reason));
  }
  for (const CgroupId cgroup : start.options->cgroups) {
    summary["cgroup_allowlist"].push_back(to_decimal(cgroup.value));
  }
  return summary;
}

void print_final(const FinalView& view, const std::string& stop_reason) {
  const StageCounters& stages = view.snapshot.counters;
  std::cerr << "forge_sensor_smoke: stopped (" << stop_reason << "); hooks detached; BPF "
            << "descriptors left in this process: " << view.remaining_bpf_fds << "\n";
  if (view.kernel_counters.has_value()) {
    const KernelCounters& kernel = *view.kernel_counters;
    std::cerr << "  kernel: seen=" << kernel.seen << " filtered=" << kernel.filtered
              << " thread_exits_ignored=" << kernel.thread_exits_ignored
              << " emitted=" << kernel.emitted << " rb_reserve_failed=" << kernel.rb_reserve_failed
              << " read_errors=" << kernel.read_errors << "\n";
  }
  if (view.kernel_groups.has_value() && view.kernel_groups->file.has_value()) {
    const FileKernelCounters& file = *view.kernel_groups->file;
    std::cerr << "  kernel file: enter_seen=" << file.enter_seen
              << " enter_filtered=" << file.enter_filtered << " stored=" << file.stored
              << " store_failed=" << file.store_failed << " exit_seen=" << file.exit_seen
              << " exit_filtered=" << file.exit_filtered
              << " exit_without_enter=" << file.exit_without_enter
              << " skipped_by_mode=" << file.skipped_by_mode << " emitted=" << file.emitted
              << " rb_reserve_failed=" << file.rb_reserve_failed
              << " read_errors=" << file.read_errors << " compat_ignored=" << file.compat_ignored
              << "\n";
  }
  if (view.kernel_groups.has_value() && view.kernel_groups->network.has_value()) {
    const NetworkKernelCounters& network = *view.kernel_groups->network;
    std::cerr << "  kernel network: seen=" << network.seen << " filtered=" << network.filtered
              << " unattributed_transitions=" << network.unattributed_transitions
              << " intermediate=" << network.intermediate << " emitted=" << network.emitted
              << " rb_reserve_failed=" << network.rb_reserve_failed
              << " track_failed=" << network.track_failed << " read_errors=" << network.read_errors
              << "\n";
  }
  if (view.kernel_groups.has_value()) {
    std::cerr << "  kernel shared: seq_allocated=" << view.kernel_groups->seq_allocated
              << " recursion_misses=" << view.kernel_groups->recursion_misses << "\n";
  }
  const auto verdict = [](bool holds) { return holds ? "ok" : "MISMATCH"; };
  const lab::RunReconciliation& reconciliation = view.reconciliation;
  std::cerr << "  userspace: received=" << stages.source.received
            << " filtered=" << stages.normalizer.filtered
            << " dropped_by_policy=" << stages.normalizer.dropped_by_policy
            << " sequenced=" << stages.sequenced << " sink_accepted=" << stages.sink.accepted
            << " kernel_seq_gaps=" << view.kernel_seq_gaps
            << " undelivered_at_stop=" << view.undelivered
            << " last_sequence=" << view.snapshot.last_sequence.value_or(0) << "\n"
            << "  reconciliation: kernel=" << verdict(reconciliation.process_group)
            << " file_group=" << verdict(reconciliation.file_group)
            << " network_group=" << verdict(reconciliation.network_group)
            << " sequence_allocation=" << verdict(reconciliation.sequence_allocation)
            << " kernel_to_userspace=" << verdict(reconciliation.kernel_to_userspace)
            << " pipeline=" << verdict(reconciliation.pipeline) << "\n";
}

// The redaction policy of --redaction-policy, or the default that redacts every path. An invalid
// policy is a usage error: the tool never starts with one (DEC-1C-14).
std::optional<RedactionPolicy> lab_redaction_policy(const Options& options) {
  if (!options.redaction_policy.has_value()) {
    return redact_everything_policy();
  }
  auto loaded = load_redaction_policy(*options.redaction_policy);
  if (!loaded.has_value()) {
    for (const auto& error : loaded.error()) {
      std::cerr << "forge_sensor_smoke: redaction policy: "
                << (error.path.empty() ? "document" : error.path) << ": " << to_string(error.code)
                << ": " << error.message << "\n";
    }
    return std::nullopt;
  }
  return std::move(loaded).value();
}

// Names the calling thread by its role (at most 15 characters), so that a CPU measurement can tell
// the threads apart in /proc/<pid>/task (1D-P). A refusal changes nothing.
void name_thread(std::string_view role) {
  static_cast<void>(::pthread_setname_np(::pthread_self(), std::string(role).c_str()));
}

// One moment on both clocks.
json moment_json(const Clock& clock) {
  const std::uint64_t monotonic = clock.monotonic_ns();
  const auto utc = clock.utc_now();
  const auto text = utc.has_value() ? format_rfc3339_utc(*utc) : std::nullopt;
  return {{"utc", text.has_value() ? json(*text) : json(nullptr)},
          {"monotonic_ns", to_decimal(monotonic)}};
}

// Phase 1D delivery mode: the configuration and the delivery runtime with what it uses.
struct DeliveryMode {
  SensorConfig config;
  std::unique_ptr<spool::SpoolFileSystem> file_system = spool::make_posix_file_system();
  transport::RandomBatchIdSource ids;
  transport::OpenSslRandomSource random;
  std::unique_ptr<collector::DeliveryRuntime> runtime;
};

// The running binary's digest, kernel release and architecture (health 1.3, lifecycle events and
// HELLO.binary_sha256).
SensorBuildInfo build_info() {
  SensorBuildInfo build;
  if (auto digest = sha256_file("/proc/self/exe"); digest.has_value()) {
    build.binary_digest = std::move(digest).value();
  }
  const KernelIdentity kernel = kernel_identity();
  build.kernel_release = kernel.release;
  build.architecture = kernel.machine;
  return build;
}

// Loads the configuration at `config_path` and opens the delivery runtime (TLS files, then stream
// epochs and the spool); nullptr, after a message, when anything fails: the tool then does not
// collect.
std::unique_ptr<DeliveryMode> open_delivery(const std::filesystem::path& config_path,
                                            const Options& options, const Clock& clock,
                                            const SensorBuildInfo& build) {
  auto loaded = load_sensor_config(config_path);
  if (!loaded.has_value()) {
    std::cerr << "forge_sensor_smoke: the delivery configuration is not valid\n";
    for (const auto& problem : loaded.error()) {
      std::cerr << "  " << problem.path << ": " << problem.message << "\n";
    }
    return nullptr;
  }
  auto mode = std::make_unique<DeliveryMode>();
  mode->config = std::move(loaded).value();
  if (mode->config.collector_id != options.collector_id) {
    std::cerr << "forge_sensor_smoke: the delivery configuration's collector_id must equal "
                 "--collector-id\n";
    return nullptr;
  }
  collector::DeliveryRuntimeOptions runtime_options;
  constexpr std::string_view kDigestPrefix = "sha256:";
  if (build.binary_digest.has_value() && build.binary_digest->starts_with(kDigestPrefix)) {
    runtime_options.binary_sha256 = build.binary_digest->substr(kDigestPrefix.size());
  }
  runtime_options.on_thread_start = name_thread;
  if (options.latency_out.has_value()) {
    runtime_options.adjust_sender = [](sender::SenderOptions& sender) {
      sender.delivery_samples = lab::kDeliveryLatencySamples;
    };
  }
  auto opened = collector::DeliveryRuntime::open(
      mode->config, {*mode->file_system, clock, mode->ids, mode->random, nullptr}, runtime_options);
  if (!opened.has_value()) {
    std::cerr << "forge_sensor_smoke: delivery: " << opened.error().message << "\n";
    return nullptr;
  }
  mode->runtime = std::move(opened).value();
  return mode;
}

// A 64-bit value as a decimal string (docs/api/conventions.md), or null when it is unknown.
json optional_decimal(const std::optional<std::uint64_t>& value) {
  return value.has_value() ? json(to_decimal(*value)) : json();
}

// The summary's "delivery.spool" member (schema 1.3; I-3, P-d, DC-SEN-026): the spool's
// commit-state counters, cumulative since the spool opened, as decimal strings. Read after the
// sender stopped and before the spool closes, so every durable acknowledgment and quarantine of the
// run is in them. Every durable acknowledgment and every quarantine rewrites the whole commit state
// file with two fsyncs; the out-of-order entries are records settled beyond the contiguous settled
// pointer.
json spool_json(const spool::SpoolUsage& usage) {
  return {{"commit_state_writes", to_decimal(usage.commit_state_writes)},
          {"commit_state_bytes_written", to_decimal(usage.commit_state_bytes_written)},
          {"commit_state_write_failures", to_decimal(usage.commit_state_write_failures)},
          {"commit_state_last_bytes", to_decimal(usage.commit_state_last_bytes)},
          {"commit_state_out_of_order", to_decimal(usage.commit_state_out_of_order)},
          {"commit_state_out_of_order_max", to_decimal(usage.commit_state_out_of_order_max)},
          {"commit_state_reset", usage.commit_state_reset}};
}

// The summary's "delivery" member: the stream, whether the spool drained, the sender's counters and
// the loss and degradation the delivery output reports. The stream epoch, the last sequence and
// the spool and transport loss are decimal strings (schema 1.2, DC-SEN-038); the sender's counters
// are counts within the safe integer range and stay JSON numbers.
json delivery_json(const collector::DeliveryRuntime& runtime, const HealthSnapshot& snapshot,
                   bool drained) {
  const sender::SenderStatus status = runtime.sender_status();
  const DeliveryMetricsProvider& health = runtime.health();
  return {{"stream",
           {{"boot_id", snapshot.boot_id.to_string()},
            {"stream_epoch", to_decimal(snapshot.stream_epoch)},
            {"stream_nonce", runtime.stream_nonce().to_hex()},
            {"last_sequence", optional_decimal(snapshot.last_sequence)}}},
          {"drained", drained},
          {"sender",
           {{"connect_attempts", status.connect_attempts},
            {"sessions", status.sessions},
            {"reconnects", status.reconnects},
            {"batches_sent", status.batches_sent},
            {"loss_batches_sent", status.loss_batches_sent},
            {"durable_acks", status.durable_acks},
            {"non_durable_acks", status.non_durable_acks},
            {"duplicates", status.duplicates},
            {"settled_by_coverage", status.settled_by_coverage},
            {"retryable_rejections", status.retryable_rejections},
            {"quarantined", status.quarantined},
            {"quarantined_events", status.quarantined_events},
            {"unsendable_records", status.unsendable_records},
            {"settle_failures", status.settle_failures},
            {"pending_records", status.pending_records}}},
          {"spool_loss", optional_decimal(health.spool_loss())},
          {"transport_loss", optional_decimal(health.transport_loss())},
          {"degraded_reasons", health.degraded_reasons()},
          {"spool", spool_json(runtime.spool_usage())}};
}

// --delivery-config: opens the delivery mode into `delivery` and the build it reports into
// `build`. Without the option it leaves both empty and succeeds; false (after a message) when the
// delivery mode cannot be opened.
bool open_delivery_mode(const Options& options, const Clock& clock, SensorBuildInfo& build,
                        std::unique_ptr<DeliveryMode>& delivery) {
  if (!options.delivery_config.has_value()) {
    return true;
  }
  const std::filesystem::path& config_path = *options.delivery_config;
  build = build_info();
  delivery = open_delivery(config_path, options, clock, build);
  return delivery != nullptr;
}

// Every allowlisted cgroup mapped to --workload-id, when one is given.
std::vector<WorkloadMapping> workload_mappings(const Options& options) {
  std::vector<WorkloadMapping> mappings;
  if (options.workload_id.has_value()) {
    for (const CgroupId cgroup : options.cgroups) {
      mappings.push_back(WorkloadMapping{cgroup, *options.workload_id, options.synthetic_workload});
    }
  }
  return mappings;
}

// The pipeline's options; in delivery mode with the configuration's lifecycle settings and the
// stream the delivery runtime opened. nullopt (after a message) when the runtime refuses them.
std::optional<PipelineOptions> pipeline_options_for(const Options& options,
                                                    const std::string& config_version,
                                                    DeliveryMode* delivery,
                                                    const SensorBuildInfo& build) {
  PipelineOptions pipeline_options;
  pipeline_options.collector_id = options.collector_id;
  pipeline_options.config_version = config_version;
  pipeline_options.health_interval = options.health_interval;
  pipeline_options.source_options.cgroup_allowlist = options.cgroups;
  pipeline_options.on_thread_start = name_thread;
  if (delivery == nullptr) {
    return pipeline_options;
  }
  pipeline_options.lifecycle_events = delivery->config.pipeline.lifecycle_events;
  pipeline_options.heartbeat_interval = delivery->config.pipeline.heartbeat_interval;
  pipeline_options.build = build;
  auto prepared = delivery->runtime->pipeline_options(pipeline_options);
  if (!prepared.has_value()) {
    std::cerr << "forge_sensor_smoke: delivery: " << prepared.error().message << "\n";
    return std::nullopt;
  }
  // Health 1.4 (D4): the pipeline's stop() drains the delivery before the stopped record.
  prepared.value().stop_drain = delivery->runtime->stop_drain_option(options.drain_timeout);
  return std::move(prepared).value();
}

// Starts the delivery runtime (the sender) before the pipeline; true without delivery.
bool start_delivery(DeliveryMode* delivery) {
  if (delivery == nullptr) {
    return true;
  }
  if (auto running = delivery->runtime->start(); !running.has_value()) {
    std::cerr << "forge_sensor_smoke: delivery: " << running.error().message << "\n";
    return false;
  }
  return true;
}

// --latency-out: writes the sender's samples (after its stop) and returns the summary's
// "latency_log"; null without the option. False in `ok` when the file cannot be written.
json write_latency_log(const DeliveryMode& delivery, const Options& options,
                       const lab::LifecycleNotingSink* noted, bool& ok) {
  if (!options.latency_out.has_value() || noted == nullptr) {
    return nullptr;
  }
  const sender::DeliverySamples samples = delivery.runtime->delivery_samples();
  if (!write_text_file(*options.latency_out,
                       lab::delivery_latency_lines(samples, noted->numbers()))) {
    std::cerr << "forge_sensor_smoke: cannot write the delivery times\n";
    ok = false;
  }
  return {{"samples", samples.samples.size()},
          {"not_kept", samples.not_kept},
          {"lifecycle_numbers_not_kept", noted->not_kept()}};
}

// After the stop, whose stopped record holds the drain outcome (the pipeline drained for up to
// --drain-timeout-s): stops the sender and closes the spool; `view` gets the summary's delivery
// member. False when records remain in the spool or the spool cannot be closed; true without
// delivery.
bool finish_delivery(DeliveryMode* delivery, const Options& options, const HealthSnapshot& snapshot,
                     const lab::LifecycleNotingSink* noted, std::optional<json>& view) {
  if (delivery == nullptr) {
    return true;
  }
  // The pipeline's stop() drained already (stop_drain); its outcome is in the stopped record.
  const bool drained = snapshot.delivery.has_value() &&
                       snapshot.delivery->drain_outcome.has_value() &&
                       snapshot.delivery->drain_outcome->result == DrainResult::drained;
  delivery->runtime->stop();
  view = delivery_json(*delivery->runtime, snapshot, drained);
  bool ok = true;
  (*view)["latency_log"] = write_latency_log(*delivery, options, noted, ok);
  if (auto closed = delivery->runtime->close(); !closed.has_value()) {
    std::cerr << "forge_sensor_smoke: delivery: closing the spool failed: "
              << closed.error().message << "\n";
    ok = false;
  }
  if (!drained) {
    std::cerr << "forge_sensor_smoke: delivery: records remain in the spool after "
              << options.drain_timeout.count() << " s (not lost: the next run sends them)\n";
    ok = false;
  }
  return ok;
}

// Writes the raw record capture, when one was asked for, and returns its view for the summary.
// `ok` becomes false when the capture cannot be written or an eligible record was not in the
// delivered batch.
std::optional<CaptureView> finish_capture(const std::optional<lab::RawCapture>& capture,
                                          const Options& options, bool& ok) {
  if (!capture.has_value() || !options.raw_capture_out.has_value()) {
    return std::nullopt;
  }
  const CaptureView view{capture->captured(), capture->max_records(), capture->not_eligible(),
                         capture->over_limit(), capture->not_found()};
  if (!write_text_file(*options.raw_capture_out, capture->to_json_lines())) {
    std::cerr << "forge_sensor_smoke: cannot write the raw capture\n";
    ok = false;
  }
  // An eligible record that was not in the delivered batch is a harness error, never ignored.
  ok = ok && capture->not_found() == 0;
  std::cerr << "forge_sensor_smoke: raw capture: " << capture->captured() << " of at most "
            << capture->max_records() << " records kept\n";
  return view;
}

// What a run's end needs of its parts besides the pipeline and the source.
struct RunParts {
  const LinuxClock* clock{nullptr};
  DeliveryMode* delivery{nullptr};
  const lab::LifecycleNotingSink* noted{nullptr};
  QueueConfig queue;
};

// After the stop signal: stops the pipeline (detaching everything), drains the delivery, writes
// the capture and the summary, and judges the run.
int finish_run(const Options& options, const StartView& start, const std::string& stop_reason,
               SensorPipeline& pipeline, const LibbpfProcessSource& kernel_source,
               const RunParts& parts, const std::optional<lab::RawCapture>& capture) {
  const json stop_requested = moment_json(*parts.clock);
  pipeline.stop();  // stops the source: ring buffer freed, hooks detached, objects closed
  // stop() returned: everything is drained, or the drain timeout passed.
  const json drain_end = moment_json(*parts.clock);
  const FinalView view = final_view(pipeline, kernel_source);
  bool ok =
      !view.snapshot.error.has_value() && view.remaining_bpf_fds == 0 && view.reconciliation.ok();
  std::optional<json> delivery_view;
  ok = finish_delivery(parts.delivery, options, view.snapshot, parts.noted, delivery_view) && ok;
  const std::optional<CaptureView> capture_view = finish_capture(capture, options, ok);
  json summary = run_summary(start, view, stop_reason, capture_view);
  if (delivery_view.has_value()) {
    summary["delivery"] = std::move(*delivery_view);
  }
  summary["window"] = {{"stop_requested", stop_requested}, {"drain_end", drain_end}};
  summary["queue"] = {{"capacity", parts.queue.capacity},
                      {"policy", to_string(parts.queue.overflow_policy)}};
  if (options.summary_out.has_value() &&
      !write_text_file(*options.summary_out, summary.dump() + "\n")) {
    std::cerr << "forge_sensor_smoke: cannot write the summary\n";
    ok = false;
  }
  print_final(view, stop_reason);
  return ok ? kExitOk : kExitRuntime;
}

// Loads, collects until a stop signal or the duration limit, detaches and reconciles.
int collect(Options& options, const std::string& host, const CapabilitySets& caps) {
  auto clock_result = LinuxClock::create();
  if (!clock_result.has_value()) {
    std::cerr << "forge_sensor_smoke: " << clock_result.error().message << "\n";
    return kExitRuntime;
  }
  const LinuxClock& clock = *clock_result.value();

  std::unique_ptr<DeliveryMode> delivery;
  SensorBuildInfo build;
  if (!open_delivery_mode(options, clock, build, delivery)) {
    return kExitUsage;
  }

  const std::vector<WorkloadMapping> mappings = workload_mappings(options);
  StaticWorkloadResolver resolver(mappings, options.cgroups);
  // In delivery mode the run's configuration is the delivery configuration.
  const std::string config_version =
      delivery != nullptr ? delivery->config.config_version : std::string("lab-smoke-1");
  auto policy = lab_redaction_policy(options);
  if (!policy.has_value()) {
    return kExitUsage;
  }
  const std::string policy_version = policy->policy_version;
  // With both groups off the tool is the Phase 1B tool: the process normalizer alone.
  ProcessNormalizer process_normalizer(clock, resolver, config_version);
  FileNetNormalizer file_net_normalizer(clock, resolver, config_version, std::move(*policy));
  Normalizer* normalizer = options.groups_on() ? static_cast<Normalizer*>(&file_net_normalizer)
                                               : static_cast<Normalizer*>(&process_normalizer);

  LibbpfProcessSourceOptions source_options;
  source_options.ring_buffer_bytes = options.ring_bytes;
  source_options.probe_object = options.probe_object;
  source_options.probe_required = options.probe_required;
  source_options.file_group = options.file_group;
  source_options.network_group = options.network_group;
  source_options.file_open_mode = options.file_open_mode;
  LibbpfProcessSource kernel_source(source_options);
  PausedFirstPollSource paused(kernel_source, options.pause_consumer);
  EventSource* source = options.pause_consumer.count() > 0
                            ? static_cast<EventSource*>(&paused)
                            : static_cast<EventSource*>(&kernel_source);

  // Bounded raw record capture (lab only): wraps the source and the normalizer.
  std::optional<lab::RawCapture> capture;
  std::optional<lab::CapturingSource> capturing_source;
  std::optional<lab::CapturingNormalizer> capturing_normalizer;
  if (options.raw_capture_out.has_value()) {
    capture.emplace(options.raw_capture_max);
    capturing_source.emplace(*source, *capture);
    capturing_normalizer.emplace(*normalizer, *capture);
    source = &*capturing_source;
    normalizer = &*capturing_normalizer;
  }

  Outputs outputs;
  if (!open_outputs(options, outputs)) {
    return kExitRuntime;
  }

  auto pipeline_options = pipeline_options_for(options, config_version, delivery.get(), build);
  if (!pipeline_options.has_value()) {
    return kExitRuntime;
  }
  std::optional<lab::LifecycleNotingSink> noted;
  if (delivery != nullptr && options.latency_out.has_value()) {
    noted.emplace(delivery->runtime->sink());
  }
  EventSink& delivery_or_file = delivery != nullptr ? delivery->runtime->sink() : *outputs.sink;
  EventSink& sink = noted.has_value() ? static_cast<EventSink&>(*noted) : delivery_or_file;
  const RunParts parts{&clock, delivery.get(), noted.has_value() ? &*noted : nullptr,
                       pipeline_options->queue};
  const DeliveryMetricsProvider* delivery_metrics =
      delivery != nullptr ? &delivery->runtime->health() : nullptr;
  auto pipeline_result = SensorPipeline::create(
      std::move(*pipeline_options), SensorPipeline::Parts{*source, *normalizer, sink, clock,
                                                          *outputs.reporter, delivery_metrics});
  if (!pipeline_result.has_value()) {
    std::cerr << "forge_sensor_smoke: " << pipeline_result.error().message << "\n";
    return kExitUsage;
  }
  SensorPipeline& pipeline = *pipeline_result.value();

  // Signals are taken synchronously by this thread only; pipeline threads inherit the mask.
  sigset_t stop_signals;
  sigemptyset(&stop_signals);
  sigaddset(&stop_signals, SIGINT);
  sigaddset(&stop_signals, SIGTERM);
  if (pthread_sigmask(SIG_BLOCK, &stop_signals, nullptr) != 0) {
    std::cerr << "forge_sensor_smoke: cannot block SIGINT and SIGTERM\n";
    return kExitRuntime;
  }

  if (!start_delivery(delivery.get())) {
    return kExitRuntime;
  }
  const KernelIdentity kernel = kernel_identity();
  const auto started = pipeline.start();
  StartView start{&options,       &caps,
                  &kernel,        clock.boot_id(),
                  source->kind(), source->capabilities().hooks,
                  std::nullopt,   source->coverage(),
                  policy_version};
  if (!started.has_value()) {
    start.error = started.error().message;
  }
  if (options.report_out.has_value()) {
    static_cast<void>(write_text_file(*options.report_out, capability_report(start).dump() + "\n"));
  }
  if (start.error.has_value()) {
    return report_start_failure(start, kernel_source.start_log());
  }

  print_banner(start, host);
  if (options.ready_file.has_value() &&
      !write_text_file(*options.ready_file, "pid=" + std::to_string(::getpid()) + "\n")) {
    std::cerr << "forge_sensor_smoke: cannot write the ready file\n";
    pipeline.stop();
    return kExitRuntime;
  }

  const std::string stop_reason = wait_for_stop(stop_signals, options.duration);
  return finish_run(options, start, stop_reason, pipeline, kernel_source, parts, capture);
}

int run(std::span<char*> arguments) {
  auto options = parse_options(arguments);
  if (!options.has_value()) {
    usage(std::cerr);
    return kExitUsage;
  }
  // Host guard: the lab only.
  const std::string host = hostname();
  if (host != options->confirm_host) {
    std::cerr << "forge_sensor_smoke: refusing: this host is '" << host << "', not '"
              << options->confirm_host << "'\n";
    return kExitRefused;
  }
  const auto capability_sets = read_own_capabilities();
  if (!capability_sets.has_value()) {
    std::cerr << "forge_sensor_smoke: cannot read own capabilities: "
              << capability_sets.error().message << "\n";
    return kExitRefused;
  }
  const CapabilitySets& caps = capability_sets.value();
  if (privileges_refused(*options, caps)) {
    return kExitRefused;
  }
  if (!take_instance_lock(*options)) {
    return kExitRefused;
  }
  if (!resolve_cgroups(*options)) {
    return kExitUsage;
  }
  return collect(*options, host, caps);
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(std::span<char*>(argv, static_cast<std::size_t>(argc)));
  } catch (const std::exception& error) {
    std::cerr << "forge_sensor_smoke: unexpected error: " << error.what() << "\n";
  } catch (...) {
    std::cerr << "forge_sensor_smoke: unexpected error\n";
  }
  return kExitRuntime;
}
