// forge_sensor_smoke: Phase 1B lab harness and owner demonstration tool (Linux only).
//
// Loads the ForgeSensor process programs through LibbpfProcessSource, runs the 1A pipeline
// (parser, normalizer with the static cgroup resolver, sequencer, bounded queue, sink) with the
// Linux clock, and stops on SIGINT, SIGTERM or the duration limit, detaching everything.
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
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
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
#include <signal.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/utsname.h>
#include <sys/vfs.h>
#include <unistd.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/linux/capabilities.hpp"
#include "agentforge/sensor/linux/libbpf_process_source.hpp"
#include "agentforge/sensor/linux/linux_clock.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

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

std::optional<Options> parse_options(std::span<char*> arguments) {
  Options options;
  bool probe_role_given = false;
  for (std::size_t index = 1; index < arguments.size(); ++index) {
    const std::string_view name{arguments[index]};
    auto value = [&]() -> std::optional<std::string_view> {
      if (index + 1 >= arguments.size()) {
        std::cerr << "forge_sensor_smoke: " << name << " needs a value\n";
        return std::nullopt;
      }
      return std::string_view{arguments[++index]};
    };
    auto bounded = [&](std::uint64_t low, std::uint64_t high) -> std::optional<std::uint64_t> {
      const auto text = value();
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
    };
    auto path = [&]() -> std::optional<std::filesystem::path> {
      const auto text = value();
      if (!text.has_value() || text->empty()) {
        return std::nullopt;
      }
      return std::filesystem::path{std::string{*text}};
    };

    if (name == "--confirm-host") {
      const auto text = value();
      if (!text) {
        return std::nullopt;
      }
      options.confirm_host = std::string{*text};
    } else if (name == "--collector-id") {
      const auto text = value();
      if (!text) {
        return std::nullopt;
      }
      options.collector_id = std::string{*text};
    } else if (name == "--cgroup-id") {
      const auto number = bounded(1, UINT64_MAX);
      if (!number) {
        return std::nullopt;
      }
      options.cgroups.push_back(CgroupId{*number});
    } else if (name == "--cgroup-path") {
      auto dir = path();
      if (!dir) {
        return std::nullopt;
      }
      options.cgroup_paths.push_back(std::move(*dir));
    } else if (name == "--workload-id") {
      const auto text = value();
      if (!text) {
        return std::nullopt;
      }
      options.workload_id = std::string{*text};
    } else if (name == "--synthetic-workload") {
      options.synthetic_workload = true;
    } else if (name == "--format") {
      const auto text = value();
      if (!text) {
        return std::nullopt;
      }
      if (*text == "json") {
        options.format = Format::json_lines;
      } else if (*text == "pretty") {
        options.format = Format::pretty;
      } else {
        std::cerr << "forge_sensor_smoke: --format is json or pretty\n";
        return std::nullopt;
      }
    } else if (name == "--events-out") {
      if (!(options.events_out = path())) {
        return std::nullopt;
      }
    } else if (name == "--health-out") {
      if (!(options.health_out = path())) {
        return std::nullopt;
      }
    } else if (name == "--report-out") {
      if (!(options.report_out = path())) {
        return std::nullopt;
      }
    } else if (name == "--summary-out") {
      if (!(options.summary_out = path())) {
        return std::nullopt;
      }
    } else if (name == "--ready-file") {
      if (!(options.ready_file = path())) {
        return std::nullopt;
      }
    } else if (name == "--lock-file") {
      if (!(options.lock_file = path())) {
        return std::nullopt;
      }
    } else if (name == "--probe-object") {
      if (!(options.probe_object = path())) {
        return std::nullopt;
      }
    } else if (name == "--probe-required" || name == "--probe-optional") {
      options.probe_required = name == "--probe-required";
      probe_role_given = true;
    } else if (name == "--duration-s") {
      const auto number = bounded(1, 3600);
      if (!number) {
        return std::nullopt;
      }
      options.duration = std::chrono::seconds{*number};
    } else if (name == "--ring-bytes") {
      const auto number = bounded(4096, 1U << 30U);
      if (!number) {
        return std::nullopt;
      }
      options.ring_bytes = static_cast<std::uint32_t>(*number);
    } else if (name == "--pause-consumer-ms") {
      const auto number = bounded(0, 60000);
      if (!number) {
        return std::nullopt;
      }
      options.pause_consumer = std::chrono::milliseconds{*number};
    } else if (name == "--health-interval-ms") {
      const auto number = bounded(100, 60000);
      if (!number) {
        return std::nullopt;
      }
      options.health_interval = std::chrono::milliseconds{*number};
    } else if (name == "--allow-sys-admin") {
      options.allow_sys_admin = true;
    } else if (name == "--help" || name == "-h") {
      usage(std::cout);
      std::exit(kExitOk);  // NOLINT(concurrency-mt-unsafe): single-threaded at this point
    } else {
      std::cerr << "forge_sensor_smoke: unknown option " << name << "\n";
      return std::nullopt;
    }
  }
  if (options.confirm_host.empty()) {
    std::cerr << "forge_sensor_smoke: --confirm-host is required\n";
    return std::nullopt;
  }
  if (options.cgroups.empty() && options.cgroup_paths.empty()) {
    std::cerr << "forge_sensor_smoke: at least one --cgroup-id or --cgroup-path is required\n";
    return std::nullopt;
  }
  if (options.probe_object.has_value() != probe_role_given) {
    std::cerr << "forge_sensor_smoke: --probe-object needs exactly one of --probe-required or "
                 "--probe-optional\n";
    return std::nullopt;
  }
  if (options.format == Format::json_lines &&
      (!options.events_out || !options.health_out || !options.summary_out)) {
    std::cerr << "forge_sensor_smoke: --format json needs --events-out, --health-out and "
                 "--summary-out\n";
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
  return {names.release, names.machine};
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

std::string decode_wait_status(std::int32_t raw) {
  const auto status = static_cast<std::uint32_t>(raw);
  if ((status & 0x7fU) == 0) {
    return "exited(" + std::to_string((status >> 8U) & 0xffU) + ")";
  }
  return "signaled(" + std::to_string(status & 0x7fU) + ((status & 0x80U) != 0 ? ",core)" : ")");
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
      const ProcessEventV1& event = normalized.event;
      std::ostringstream line;
      line << '[' << to_string(event.source_kind) << "] #" << event.sequence << ' '
           << (event.event_type == EventType::process_exec ? "EXEC" : "EXIT")
           << " pid=" << event.process.pid;
      if (event.parent.has_value()) {
        line << " ppid=" << event.parent->pid;
      } else {
        line << " ppid=?";
      }
      line << " uid=" << event.process.uid << " comm=" << event.process.comm.value_or("?");
      if (event.exit_code.has_value()) {
        line << " status=" << decode_wait_status(*event.exit_code);
      }
      line << " cgroup=" << (event.cgroup_id.has_value() ? to_decimal(*event.cgroup_id) : "?")
           << " start_ns=" << event.process.start_time_ns << " mono_ns=" << event.monotonic_ns
           << " utc=" << event.observed_time_utc.value_or("unknown");
      if (normalized.time_uncertainty_ns.has_value()) {
        line << " (+/-" << (*normalized.time_uncertainty_ns / 1000) << "us)";
      }
      std::cout << line.str() << '\n';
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
      const bool changed =
          snapshot.kernel_counters != last_kernel_ || snapshot.state != last_state_;
      if (!changed) {
        return;
      }
      last_kernel_ = snapshot.kernel_counters;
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
      line << " | received=" << snapshot.counters.source.received
           << " sequenced=" << snapshot.counters.sequenced
           << " sink_accepted=" << snapshot.counters.sink.accepted;
      std::cerr << line.str() << '\n';
    } catch (...) {
      // Reporting must never throw; a lost status line is acceptable in the demonstration.
    }
  }

 private:
  std::mutex mutex_;
  std::optional<KernelCounters> last_kernel_;
  std::optional<HealthState> last_state_;
};

json hooks_json(const std::vector<HookReport>& hooks) {
  json array = json::array();
  for (const auto& hook : hooks) {
    array.push_back(
        {{"name", hook.name}, {"status", to_string(hook.status)}, {"detail", hook.detail}});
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

}  // namespace

int main(int argc, char** argv) {
  const auto parsed = parse_options(std::span<char*>(argv, static_cast<std::size_t>(argc)));
  if (!parsed.has_value()) {
    usage(std::cerr);
    return kExitUsage;
  }
  Options options = *parsed;

  // Host guard: the lab only.
  const std::string host = hostname();
  if (host != options.confirm_host) {
    std::cerr << "forge_sensor_smoke: refusing: this host is '" << host << "', not '"
              << options.confirm_host << "'\n";
    return kExitRefused;
  }

  // Privilege policy (ADR-0014): never root, never CAP_SYS_ADMIN unless explicitly allowed.
  const auto capability_sets = read_own_capabilities();
  if (!capability_sets.has_value()) {
    std::cerr << "forge_sensor_smoke: cannot read own capabilities: "
              << capability_sets.error().message << "\n";
    return kExitRefused;
  }
  const CapabilitySets& caps = capability_sets.value();
  std::cerr << "forge_sensor_smoke: uid=" << ::getuid() << " euid=" << ::geteuid()
            << " effective capabilities: " << describe_effective(caps) << "\n";
  if (::geteuid() == 0 || ::getuid() == 0) {
    std::cerr << "forge_sensor_smoke: refusing to run as root; use the narrow setpriv command "
                 "that keeps only CAP_BPF and CAP_PERFMON for the non-root user\n";
    return kExitRefused;
  }
  if (has_capability(caps.effective, kCapSysAdmin) && !options.allow_sys_admin) {
    std::cerr << "forge_sensor_smoke: refusing to run with CAP_SYS_ADMIN (pass --allow-sys-admin "
                 "only for a documented test)\n";
    return kExitRefused;
  }
  const bool expected_caps =
      has_capability(caps.effective, kCapBpf) && has_capability(caps.effective, kCapPerfmon);
  if (!expected_caps) {
    std::cerr << "forge_sensor_smoke: warning: CAP_BPF and CAP_PERFMON are not both effective; "
                 "the kernel will refuse to load the programs\n";
  }

  // Single instance per lock file.
  std::filesystem::path lock_path =
      options.lock_file.value_or(std::filesystem::path{"/run/user"} / std::to_string(::getuid()) /
                                 "agentforge-forge-sensor.lock");
  const int lock_fd = ::open(lock_path.c_str(), O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW, 0600);
  if (lock_fd < 0 || ::flock(lock_fd, LOCK_EX | LOCK_NB) != 0) {
    std::cerr << "forge_sensor_smoke: refusing: cannot take the lock " << lock_path
              << " (another instance running, or the directory does not exist)\n";
    return kExitRefused;
  }

  // Scope: explicit IDs plus the IDs of the given cgroup v2 directories.
  for (const auto& directory : options.cgroup_paths) {
    const auto id = cgroup_id_of(directory);
    if (!id.has_value()) {
      std::cerr << "forge_sensor_smoke: " << directory
                << " is not a cgroup v2 directory under /sys/fs/cgroup\n";
      return kExitUsage;
    }
    options.cgroups.push_back(*id);
  }
  std::sort(options.cgroups.begin(), options.cgroups.end());
  options.cgroups.erase(std::unique(options.cgroups.begin(), options.cgroups.end()),
                        options.cgroups.end());

  auto clock_result = LinuxClock::create();
  if (!clock_result.has_value()) {
    std::cerr << "forge_sensor_smoke: " << clock_result.error().message << "\n";
    return kExitRuntime;
  }
  const LinuxClock& clock = *clock_result.value();

  std::vector<WorkloadMapping> mappings;
  if (options.workload_id.has_value()) {
    for (const CgroupId cgroup : options.cgroups) {
      mappings.push_back(WorkloadMapping{cgroup, *options.workload_id, options.synthetic_workload});
    }
  }
  StaticWorkloadResolver resolver(mappings, options.cgroups);
  const std::string config_version = "lab-smoke-1";
  ProcessNormalizer normalizer(clock, resolver, config_version);

  LibbpfProcessSourceOptions source_options;
  source_options.ring_buffer_bytes = options.ring_bytes;
  source_options.probe_object = options.probe_object;
  source_options.probe_required = options.probe_required;
  LibbpfProcessSource kernel_source(source_options);
  PausedFirstPollSource paused(kernel_source, options.pause_consumer);
  EventSource& source = options.pause_consumer.count() > 0
                            ? static_cast<EventSource&>(paused)
                            : static_cast<EventSource&>(kernel_source);

  std::ofstream events_file;
  std::ofstream health_file;
  std::unique_ptr<EventSink> sink;
  std::unique_ptr<HealthReporter> reporter;
  if (options.events_out.has_value()) {
    events_file.open(*options.events_out, std::ios::binary | std::ios::trunc);
  }
  if (options.health_out.has_value()) {
    health_file.open(*options.health_out, std::ios::binary | std::ios::trunc);
  }
  if ((options.events_out && !events_file) || (options.health_out && !health_file)) {
    std::cerr << "forge_sensor_smoke: cannot open an output file\n";
    return kExitRuntime;
  }
  if (options.format == Format::pretty) {
    sink = std::make_unique<PrettySink>();
    reporter = std::make_unique<PrettyHealthReporter>();
  } else {
    sink = std::make_unique<JsonLinesSink>(events_file);
    reporter = std::make_unique<LogHealthReporter>(health_file);
  }

  PipelineOptions pipeline_options;
  pipeline_options.collector_id = options.collector_id;
  pipeline_options.config_version = config_version;
  pipeline_options.health_interval = options.health_interval;
  pipeline_options.source_options.cgroup_allowlist = options.cgroups;
  auto pipeline_result = SensorPipeline::create(
      pipeline_options, SensorPipeline::Parts{source, normalizer, *sink, clock, *reporter});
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

  const KernelIdentity kernel = kernel_identity();
  const auto started = pipeline.start();
  const std::vector<HookReport> start_hooks = source.capabilities().hooks;

  json report{{"schema", kCapabilityReportSchema},
              {"schema_version", "1.0"},
              {"collector_id", options.collector_id},
              {"generated_by", "forge_sensor_smoke"},
              {"host_confirmed", true},
              {"kernel_release", kernel.release},
              {"architecture", kernel.machine},
              {"boot_id", clock.boot_id().to_string()},
              {"btf_present", ::access("/sys/kernel/btf/vmlinux", R_OK) == 0},
              {"source_kind", to_string(source.kind())},
              {"hooks", hooks_json(start_hooks)},
              {"map_types", json::array({"ringbuf", "hash", "percpu_array"})},
              {"ring_buffer_bytes", options.ring_bytes},
              {"cgroup_allowlist_size", options.cgroups.size()},
              {"capabilities",
               {{"uid", ::getuid()},
                {"euid", ::geteuid()},
                {"effective", names_json(caps.effective)},
                {"permitted", names_json(caps.permitted)},
                {"inheritable", names_json(caps.inheritable)},
                {"ambient", names_json(caps.ambient)},
                {"bounding_has_sys_admin", has_capability(caps.bounding, kCapSysAdmin)}}},
              {"libbpf_version", LibbpfProcessSource::libbpf_version()},
              {"skeleton_bpftool_version", AGENTFORGE_BPFTOOL_VERSION},
              {"start", started.has_value() ? "ok" : "failed"},
              {"start_error", started.has_value() ? json(nullptr) : json(started.error().message)}};
  const std::string report_line = report.dump() + "\n";
  if (options.report_out.has_value()) {
    static_cast<void>(write_text_file(*options.report_out, report_line));
  }

  if (!started.has_value()) {
    std::cerr << "forge_sensor_smoke: FAILED CLOSED: " << started.error().message << "\n";
    for (const auto& hook : start_hooks) {
      std::cerr << "  hook " << hook.name << ": " << to_string(hook.status) << " (" << hook.detail
                << ")\n";
    }
    const std::string log = kernel_source.start_log();
    if (!log.empty()) {
      std::cerr << "--- libbpf log (bounded) ---\n" << log << "--- end of libbpf log ---\n";
    }
    std::cerr << "forge_sensor_smoke: no events were produced; nothing was substituted\n";
    std::cerr << "forge_sensor_smoke: BPF descriptors left in this process: "
              << open_bpf_descriptors() << "\n";
    if (options.summary_out.has_value()) {
      json summary{{"schema", kSummarySchema},
                   {"schema_version", "1.0"},
                   {"result", "start_failed"},
                   {"error", started.error().message},
                   {"hooks", hooks_json(start_hooks)},
                   {"bpf_descriptors_after_stop", open_bpf_descriptors()},
                   {"boot_id", clock.boot_id().to_string()}};
      static_cast<void>(write_text_file(*options.summary_out, summary.dump() + "\n"));
    }
    return kExitStartFailed;
  }

  if (options.format == Format::pretty) {
    std::cerr << "ForgeSensor live kernel collection (Phase 1B lab demonstration)\n"
              << "  host=" << host << " kernel=" << kernel.release << " arch=" << kernel.machine
              << "\n  boot_id=" << clock.boot_id().to_string()
              << "\n  source=" << to_string(source.kind())
              << " libbpf=" << LibbpfProcessSource::libbpf_version()
              << " capabilities=" << describe_effective(caps) << "\n  cgroup allowlist:";
    for (const CgroupId cgroup : options.cgroups) {
      std::cerr << ' ' << cgroup.value;
    }
    std::cerr << "\n";
    for (const auto& hook : start_hooks) {
      std::cerr << "  hook " << hook.name << ": " << to_string(hook.status) << " (" << hook.detail
                << ")\n";
    }
    std::cerr << "  Collecting for at most " << options.duration.count()
              << " s. Press Ctrl-C to stop and detach.\n";
  } else {
    std::cerr << "forge_sensor_smoke: attached; collecting for at most " << options.duration.count()
              << " s\n";
  }

  if (options.ready_file.has_value() &&
      !write_text_file(*options.ready_file, "pid=" + std::to_string(::getpid()) + "\n")) {
    std::cerr << "forge_sensor_smoke: cannot write the ready file\n";
    pipeline.stop();
    return kExitRuntime;
  }

  // Wait for a stop signal or the duration limit.
  std::string stop_reason = "duration";
  const auto deadline = std::chrono::steady_clock::now() + options.duration;
  while (std::chrono::steady_clock::now() < deadline) {
    timespec wait{0, 200'000'000};
    const int signal_number = sigtimedwait(&stop_signals, nullptr, &wait);
    if (signal_number == SIGINT) {
      stop_reason = "SIGINT";
      break;
    }
    if (signal_number == SIGTERM) {
      stop_reason = "SIGTERM";
      break;
    }
  }

  pipeline.stop();  // stops the source: ring buffer freed, hooks detached, objects closed
  const HealthSnapshot final_snapshot = pipeline.snapshot();
  const std::size_t remaining_bpf_fds = open_bpf_descriptors();
  const auto kernel_counters = kernel_source.kernel_counters();
  const StageCounters& stages = final_snapshot.counters;
  const bool kernel_reconciles = kernel_counters.has_value() && kernel_counters->reconciles();
  const std::uint64_t undelivered = kernel_source.undelivered_at_stop();
  const bool delivery_reconciles =
      kernel_counters.has_value() &&
      kernel_counters->emitted == stages.source.received + stages.source.malformed + undelivered;
  const bool pipeline_reconciles =
      stages.source.received == stages.parser.rejected + stages.parser.accepted &&
      stages.parser.accepted ==
          stages.normalizer.filtered + stages.normalizer.failed + stages.normalizer.normalized &&
      stages.normalizer.normalized == stages.sequenced + stages.sequence_exhausted_drops &&
      stages.queue.popped == stages.sink.submitted &&
      stages.sink.submitted == stages.sink.accepted + stages.sink.rejected;

  json summary{
      {"schema", kSummarySchema},
      {"schema_version", "1.0"},
      {"result", final_snapshot.error.has_value() ? "pipeline_failed" : "completed"},
      {"stop_reason", stop_reason},
      {"host_confirmed", true},
      {"kernel_release", kernel.release},
      {"architecture", kernel.machine},
      {"boot_id", final_snapshot.boot_id.to_string()},
      {"collector_id", options.collector_id},
      {"stream_epoch", to_decimal(final_snapshot.stream_epoch)},
      {"source_kind", to_string(final_snapshot.source_kind)},
      {"effective_capabilities", names_json(caps.effective)},
      {"hooks", hooks_json(start_hooks)},
      {"kernel_counters", kernel_json(kernel_counters)},
      {"kernel_seq_gaps", to_decimal(kernel_source.kernel_seq_gaps())},
      {"undelivered_at_stop", to_decimal(undelivered)},
      {"source_counters",
       {{"received", to_decimal(stages.source.received)},
        {"dropped_at_source", to_decimal(stages.source.dropped_at_source)},
        {"malformed", to_decimal(stages.source.malformed)}}},
      {"pipeline",
       {{"parser_accepted", to_decimal(stages.parser.accepted)},
        {"parser_rejected", to_decimal(stages.parser.rejected)},
        {"filtered", to_decimal(stages.normalizer.filtered)},
        {"normalize_failed", to_decimal(stages.normalizer.failed)},
        {"sequenced", to_decimal(stages.sequenced)},
        {"queue_dropped", to_decimal(stages.queue.dropped_newest + stages.queue.dropped_oldest +
                                     stages.queue.block_timeouts + stages.queue.cleared)},
        {"sink_accepted", to_decimal(stages.sink.accepted)},
        {"sink_rejected", to_decimal(stages.sink.rejected)}}},
      {"last_sequence", final_snapshot.last_sequence.has_value()
                            ? json(to_decimal(*final_snapshot.last_sequence))
                            : json(nullptr)},
      {"final_state", to_string(final_snapshot.state)},
      {"degraded_reasons", json::array()},
      {"reconciliation",
       {{"kernel", kernel_reconciles},
        {"kernel_to_userspace", delivery_reconciles},
        {"pipeline", pipeline_reconciles}}},
      {"bpf_descriptors_after_stop", remaining_bpf_fds},
      {"cgroup_allowlist", json::array()}};
  for (const auto reason : final_snapshot.degraded_reasons) {
    summary["degraded_reasons"].push_back(to_string(reason));
  }
  for (const CgroupId cgroup : options.cgroups) {
    summary["cgroup_allowlist"].push_back(to_decimal(cgroup.value));
  }

  bool ok = !final_snapshot.error.has_value() && remaining_bpf_fds == 0 && kernel_reconciles &&
            delivery_reconciles && pipeline_reconciles;
  if (options.summary_out.has_value() &&
      !write_text_file(*options.summary_out, summary.dump() + "\n")) {
    std::cerr << "forge_sensor_smoke: cannot write the summary\n";
    ok = false;
  }

  std::cerr << "forge_sensor_smoke: stopped (" << stop_reason << "); hooks detached; BPF "
            << "descriptors left in this process: " << remaining_bpf_fds << "\n";
  if (kernel_counters.has_value()) {
    std::cerr << "  kernel: seen=" << kernel_counters->seen
              << " filtered=" << kernel_counters->filtered
              << " thread_exits_ignored=" << kernel_counters->thread_exits_ignored
              << " emitted=" << kernel_counters->emitted
              << " rb_reserve_failed=" << kernel_counters->rb_reserve_failed
              << " read_errors=" << kernel_counters->read_errors << "\n";
  }
  std::cerr << "  userspace: received=" << stages.source.received
            << " sequenced=" << stages.sequenced << " sink_accepted=" << stages.sink.accepted
            << " kernel_seq_gaps=" << kernel_source.kernel_seq_gaps()
            << " undelivered_at_stop=" << undelivered
            << " last_sequence=" << final_snapshot.last_sequence.value_or(0) << "\n"
            << "  reconciliation: kernel=" << (kernel_reconciles ? "ok" : "MISMATCH")
            << " kernel_to_userspace=" << (delivery_reconciles ? "ok" : "MISMATCH")
            << " pipeline=" << (pipeline_reconciles ? "ok" : "MISMATCH") << "\n";
  return ok ? kExitOk : kExitRuntime;
}
