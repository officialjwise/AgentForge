#include "agentforge/sensor/linux/libbpf_process_source.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <limits>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <system_error>
#include <unordered_set>
#include <utility>
#include <vector>

#include <bpf/bpf.h>
#include <bpf/libbpf.h>
#include <unistd.h>

#include "af_file.skel.h"
#include "af_net.skel.h"
#include "af_process.skel.h"
#include "af_process_abi.h"
#include "agentforge/sensor/linux/bpf_handles.hpp"
#include "agentforge/sensor/wire/raw_event_v1.h"
#include "group_skeletons.hpp"
#include "libbpf_log.hpp"
#include "process_skeleton.hpp"

namespace agentforge::sensor::linux_adapter {
namespace {

constexpr std::uint32_t kMaxRingBytes = 1U << 30U;
// Returned by the ring buffer callback when the caller's buffer is full. libbpf has already
// consumed the record the callback just copied and stops before the next one.
constexpr int kStopConsuming = -ENOBUFS;

// Keys read per call when counting the entries of a bounded map.
constexpr std::uint32_t kOccupancyBatch = 256;

struct SkeletonDeleter {
  void operator()(af_process* skeleton) const noexcept {
    detail::destroy_process_skeleton(skeleton);
  }
};
using SkeletonHandle = std::unique_ptr<af_process, SkeletonDeleter>;

struct FileSkeletonDeleter {
  void operator()(af_file* skeleton) const noexcept { detail::destroy_file_skeleton(skeleton); }
};
using FileSkeletonHandle = std::unique_ptr<af_file, FileSkeletonDeleter>;

struct NetSkeletonDeleter {
  void operator()(af_net* skeleton) const noexcept { detail::destroy_net_skeleton(skeleton); }
};
using NetSkeletonHandle = std::unique_ptr<af_net, NetSkeletonDeleter>;

/// Everything the shared counter map holds, summed over the CPUs.
struct AllCounters {
  KernelCounters process;
  FileKernelCounters file;
  NetworkKernelCounters network;
  std::uint64_t seq_allocated{0};

  [[nodiscard]] std::uint64_t emitted() const noexcept {
    return process.emitted + file.emitted + network.emitted;
  }
  [[nodiscard]] std::uint64_t reserve_failed() const noexcept {
    return process.rb_reserve_failed + file.rb_reserve_failed + network.rb_reserve_failed;
  }
};

/// One CPU's delivered kernel sequence numbers: the highest one and how many arrived.
struct CpuSequence {
  std::uint64_t highest{0};
  std::uint64_t delivered{0};
};

std::string_view role_of(HookGroupMode mode) {
  return mode == HookGroupMode::required ? "required" : "optional";
}

std::string errno_text(int error) {
  return std::error_code(error, std::generic_category()).message() + " (errno " +
         std::to_string(error) + ")";
}

bool valid_ring_size(std::uint32_t bytes) {
  const long page = sysconf(_SC_PAGESIZE);
  if (page <= 0) {
    return false;
  }
  const auto page_bytes = static_cast<std::uint32_t>(page);
  return bytes >= page_bytes && bytes <= kMaxRingBytes && (bytes & (bytes - 1)) == 0 &&
         bytes % page_bytes == 0;
}

/// Why these start options cannot be used, or nothing when they can.
std::optional<std::string> invalid_start_options(const SourceStartOptions& options,
                                                 std::uint32_t ring_bytes) {
  if (options.cgroup_allowlist.empty()) {
    return "the kernel source collects allowlisted cgroups only: the cgroup allowlist is empty";
  }
  if (options.cgroup_allowlist.size() > AF_PROCESS_MAX_CGROUPS) {
    return "more than 1024 cgroups in the allowlist";
  }
  const bool has_zero =
      std::any_of(options.cgroup_allowlist.begin(), options.cgroup_allowlist.end(),
                  [](CgroupId cgroup) { return cgroup.value == 0; });
  if (has_zero) {
    return "cgroup ID 0 is not a valid allowlist entry";
  }
  if (!valid_ring_size(ring_bytes)) {
    return "ring buffer size must be a power of two and a multiple of the page size, at most 1 GiB";
  }
  return std::nullopt;
}

AllCounters& operator+=(AllCounters& total, const af_kernel_counters& cpu) {
  total.process.seen += cpu.seen;
  total.process.filtered += cpu.filtered;
  total.process.thread_exits_ignored += cpu.thread_exits_ignored;
  total.process.emitted += cpu.emitted;
  total.process.rb_reserve_failed += cpu.rb_reserve_failed;
  total.process.read_errors += cpu.read_errors;
  total.seq_allocated += cpu.seq_allocated;
  total.file.enter_seen += cpu.file_enter_seen;
  total.file.enter_filtered += cpu.file_enter_filtered;
  total.file.stored += cpu.file_stored;
  total.file.store_failed += cpu.file_store_failed;
  total.file.exit_seen += cpu.file_exit_seen;
  total.file.exit_filtered += cpu.file_exit_filtered;
  total.file.exit_without_enter += cpu.file_exit_without_enter;
  total.file.skipped_by_mode += cpu.file_skipped_by_mode;
  total.file.emitted += cpu.file_emitted;
  total.file.rb_reserve_failed += cpu.file_rb_reserve_failed;
  total.file.read_errors += cpu.file_read_errors;
  total.file.compat_ignored += cpu.file_compat_ignored;
  total.network.seen += cpu.net_seen;
  total.network.filtered += cpu.net_filtered;
  total.network.unattributed_transitions += cpu.net_unattributed;
  total.network.intermediate += cpu.net_intermediate;
  total.network.emitted += cpu.net_emitted;
  total.network.rb_reserve_failed += cpu.net_rb_reserve_failed;
  total.network.track_failed += cpu.net_track_failed;
  total.network.read_errors += cpu.net_read_errors;
  return total;
}

/// The kernel's count of invocations of this program it skipped because the program was already
/// running on that CPU; 0 when it cannot be read.
std::uint64_t recursion_misses_of(const bpf_program* program) {
  bpf_prog_info info{};
  std::uint32_t length = sizeof(info);
  const int fd = bpf_program__fd(program);
  if (fd < 0 || bpf_obj_get_info_by_fd(fd, &info, &length) != 0) {
    return 0;
  }
  return info.recursion_misses;
}

/// Entries of a bounded hash map, counted by reading its keys in batches. nullopt when the kernel
/// refuses (the count is then unknown, never guessed).
std::optional<MapOccupancy> occupancy_of(const bpf_map* map) {
  const int fd = bpf_map__fd(map);
  const std::uint32_t key_size = bpf_map__key_size(map);
  const std::uint32_t value_size = bpf_map__value_size(map);
  const std::uint32_t capacity = bpf_map__max_entries(map);
  if (fd < 0 || key_size == 0 || value_size == 0) {
    return std::nullopt;
  }
  std::vector<std::byte> keys(static_cast<std::size_t>(key_size) * kOccupancyBatch);
  std::vector<std::byte> values(static_cast<std::size_t>(value_size) * kOccupancyBatch);
  std::uint64_t in_token = 0;
  std::uint64_t out_token = 0;
  std::uint64_t entries = 0;
  bool first = true;
  // A full walk reads each entry once; the bound stops a walk that the map's churn keeps alive.
  for (std::uint32_t round = 0; round <= capacity / kOccupancyBatch + 8; ++round) {
    std::uint32_t count = kOccupancyBatch;
    const int result = bpf_map_lookup_batch(fd, first ? nullptr : &in_token, &out_token,
                                            keys.data(), values.data(), &count, nullptr);
    entries += count;
    if (result != 0) {
      if (errno == ENOENT) {
        return MapOccupancy{entries, capacity};  // the walk is complete
      }
      return std::nullopt;
    }
    in_token = out_token;
    first = false;
  }
  return std::nullopt;
}

}  // namespace

struct LibbpfProcessSource::State {
  explicit State(LibbpfProcessSourceOptions source_options) : options(std::move(source_options)) {}

  LibbpfProcessSourceOptions options;

  // Lock order: poll_mutex, then objects_mutex. poll() holds poll_mutex only; counter reads hold
  // objects_mutex only; start() and stop() hold both.
  mutable std::mutex poll_mutex;
  mutable std::mutex objects_mutex;

  // Guarded by objects_mutex (and poll_mutex for the ring buffer).
  SkeletonHandle skeleton;
  FileSkeletonHandle file_skeleton;
  NetSkeletonHandle net_skeleton;
  RingBufferHandle ring;
  BpfObjectHandle probe_object;
  std::vector<BpfLinkHandle> probe_links;
  std::vector<HookReport> hooks;
  std::string start_log;
  std::optional<AllCounters> last_kernel;
  std::optional<KernelGroupCounters> last_groups;
  // Status of each hook group for the coverage report.
  CoverageStatus process_status{CoverageStatus::not_attempted};
  CoverageStatus file_status{CoverageStatus::not_attempted};
  CoverageStatus network_status{CoverageStatus::not_attempted};
  // Source-side losses of runs that have ended: reservation failures plus records still in the
  // kernel ring buffer when the run stopped.
  std::uint64_t earlier_runs_dropped{0};
  std::uint64_t last_undelivered_at_stop{0};
  std::uint64_t run_received_start{0};
  std::uint64_t run_malformed_start{0};
  int possible_cpus{0};

  std::atomic<bool> running{false};
  std::atomic<std::uint64_t> received{0};
  std::atomic<std::uint64_t> malformed{0};
  std::atomic<std::uint64_t> seq_gaps{0};

  // Used only inside poll(), under poll_mutex.
  std::span<RawRecord> poll_out;
  std::size_t poll_count{0};
  std::vector<CpuSequence> sequence_by_cpu;

  // Requires objects_mutex. nullopt when the map cannot be read.
  [[nodiscard]] std::optional<AllCounters> read_kernel_locked() const {
    if (!skeleton || possible_cpus <= 0) {
      return std::nullopt;
    }
    std::vector<af_kernel_counters> per_cpu(static_cast<std::size_t>(possible_cpus));
    const std::uint32_t key = 0;
    if (bpf_map__lookup_elem(skeleton->maps.af_counters, &key, sizeof(key), per_cpu.data(),
                             per_cpu.size() * sizeof(af_kernel_counters), 0) != 0) {
      return std::nullopt;
    }
    AllCounters total;
    for (const auto& cpu : per_cpu) {
      total += cpu;
    }
    return total;
  }

  // Requires objects_mutex and a loaded process object.
  [[nodiscard]] KernelGroupCounters groups_locked(const AllCounters& all) const {
    KernelGroupCounters groups;
    groups.seq_allocated = all.seq_allocated;
    groups.recursion_misses = recursion_misses_of(skeleton->progs.af_proc_exec) +
                              recursion_misses_of(skeleton->progs.af_proc_exit);
    if (file_skeleton) {
      groups.file = all.file;
      groups.recursion_misses += recursion_misses_of(file_skeleton->progs.af_file_enter) +
                                 recursion_misses_of(file_skeleton->progs.af_file_exit);
      groups.file_calls_map = occupancy_of(file_skeleton->maps.af_file_calls);
    }
    if (net_skeleton) {
      groups.network = all.network;
      groups.recursion_misses += recursion_misses_of(net_skeleton->progs.af_net_state);
      groups.sockets_map = occupancy_of(net_skeleton->maps.af_sockets);
    }
    return groups;
  }

  // Requires both mutexes. Reverse order of creation: ring buffer, probe links and object, then
  // the skeleton, whose destruction detaches the process hooks and closes maps and programs.
  void teardown_locked() noexcept {
    if (skeleton) {
      if (auto kernel = read_kernel_locked(); kernel.has_value()) {
        // Records emitted but never handed out are lost when the ring buffer is freed; they are
        // counted, never dropped silently.
        const std::uint64_t delivered =
            (received.load() - run_received_start) + (malformed.load() - run_malformed_start);
        const std::uint64_t emitted = kernel->emitted();
        last_undelivered_at_stop = emitted > delivered ? emitted - delivered : 0;
        last_groups = groups_locked(*kernel);
        last_kernel = kernel;
        earlier_runs_dropped += kernel->reserve_failed() + last_undelivered_at_stop;
      }
    }
    ring.reset();
    probe_links.clear();
    probe_object.reset();
    // The group objects first: destroying a skeleton detaches its hooks and closes its programs
    // and its references to the shared maps. The process object, which created the maps, last.
    net_skeleton.reset();
    file_skeleton.reset();
    skeleton.reset();
    running.store(false);
  }

  // ---- start() steps. Each requires both mutexes and returns an error message or nothing. ----

  void begin_run() {
    hooks = initial_hooks(options);
    process_status = CoverageStatus::not_attempted;
    file_status = CoverageStatus::not_attempted;
    network_status = CoverageStatus::not_attempted;
    last_groups.reset();
    // received and malformed stay cumulative over restarts (the pipeline subtracts a baseline).
    run_received_start = received.load();
    run_malformed_start = malformed.load();
    last_undelivered_at_stop = 0;
    seq_gaps.store(0);
    last_kernel.reset();
    start_log.clear();
  }

  /// The hooks this configuration will try, before anything is attempted. A group that is off
  /// has no hooks here: the coverage report lists its operations as not_attempted.
  static std::vector<HookReport> initial_hooks(const LibbpfProcessSourceOptions& options) {
    std::vector<HookReport> list{
        HookReport{std::string{kExecHook}, HookStatus::not_attempted, "required"},
        HookReport{std::string{kExitHook}, HookStatus::not_attempted, "required"}};
    if (options.file_group != HookGroupMode::off) {
      const std::string role{role_of(options.file_group)};
      list.push_back(HookReport{std::string{kFileExitHook}, HookStatus::not_attempted, role});
      list.push_back(HookReport{std::string{kFileEnterHook}, HookStatus::not_attempted, role});
    }
    if (options.network_group != HookGroupMode::off) {
      list.push_back(HookReport{std::string{kNetworkStateHook}, HookStatus::not_attempted,
                                std::string{role_of(options.network_group)}});
    }
    return list;
  }

  HookReport* hook_named(std::string_view name) {
    const auto found = std::find_if(hooks.begin(), hooks.end(),
                                    [name](const HookReport& hook) { return hook.name == name; });
    return found == hooks.end() ? nullptr : &*found;
  }

  /// Marks every hook not yet decided (or attached) as failed with `detail`.
  void fail_hooks(HookStatus status, const std::string& detail) {
    for (HookReport& hook : hooks) {
      if (hook.status == HookStatus::not_attempted || hook.status == HookStatus::attached) {
        if (hook.status == HookStatus::attached && !hook.detach_reason.has_value()) {
          hook.detach_reason = HookDetachReason::error;  // health 1.4: detached by the failure
        }
        hook.status = status;
        hook.detail = detail;
      }
    }
    process_status = CoverageStatus::failed;
    if (options.file_group != HookGroupMode::off) {
      file_status = CoverageStatus::failed;
    }
    if (options.network_group != HookGroupMode::off) {
      network_status = CoverageStatus::failed;
    }
  }

  /// A group failed to load or attach: its hooks are `failed`, and a hook of it that was already
  /// attached says that it was detached again (the caller destroys the group's skeleton).
  void fail_group(std::span<const std::string_view> names, HookGroupMode mode,
                  const std::string& what) {
    for (const std::string_view name : names) {
      if (HookReport* hook = hook_named(name)) {
        const bool was_attached = hook->status == HookStatus::attached;
        if (was_attached && !hook->detach_reason.has_value()) {
          hook->detach_reason = HookDetachReason::error;  // health 1.4 (DEC-1D-122 D3)
        }
        hook->status = HookStatus::failed;
        hook->detail = std::string{role_of(mode)} + "; " +
                       (was_attached ? "detached after the group failed: " + what : what);
      }
    }
  }

  /// A failed start leaves nothing attached: no group is reported as observing anything.
  void demote_attached_groups() {
    for (CoverageStatus* status : {&process_status, &file_status, &network_status}) {
      if (*status == CoverageStatus::attached) {
        *status = CoverageStatus::failed;
      }
    }
  }

  /// After a required failure the teardown detaches what was attached; the report says so.
  void mark_detached() {
    for (HookReport& hook : hooks) {
      if (hook.status == HookStatus::attached && !hook.detach_reason.has_value()) {
        hook.detail += "; detached after a required hook failed";
        hook.detach_reason = HookDetachReason::required_hook_failed;  // health 1.4
      }
    }
  }

  std::optional<std::string> open_and_load() {
    possible_cpus = libbpf_num_possible_cpus();
    if (possible_cpus <= 0) {
      fail_hooks(HookStatus::failed, "cannot determine the possible CPUs");
      return "libbpf_num_possible_cpus failed";
    }
    sequence_by_cpu.assign(static_cast<std::size_t>(possible_cpus), CpuSequence{});
    skeleton.reset(detail::open_process_skeleton());
    if (!skeleton) {
      const int error = errno;
      fail_hooks(HookStatus::failed, "open failed: " + errno_text(error));
      return "cannot open the BPF object: " + errno_text(error);
    }
    if (const int error =
            bpf_map__set_max_entries(skeleton->maps.af_events, options.ring_buffer_bytes);
        error != 0) {
      fail_hooks(HookStatus::failed, "ring buffer size rejected: " + errno_text(-error));
      return "cannot set the ring buffer size: " + errno_text(-error);
    }
    if (const int error = detail::load_process_skeleton(skeleton.get()); error != 0) {
      fail_hooks(HookStatus::failed, "load failed: " + errno_text(-error));
      return "the kernel refused to load the BPF programs: " + errno_text(-error) +
             " (see the libbpf log)";
    }
    return std::nullopt;
  }

  std::optional<std::string> fill_allowlist(std::span<const CgroupId> allowlist) {
    const std::uint8_t allowed = 1;
    for (const CgroupId cgroup : allowlist) {
      if (const int error =
              bpf_map__update_elem(skeleton->maps.af_cgroups, &cgroup.value, sizeof(cgroup.value),
                                   &allowed, sizeof(allowed), BPF_ANY);
          error != 0) {
        fail_hooks(HookStatus::failed, "allowlist update failed: " + errno_text(-error));
        return "cannot fill the cgroup allowlist: " + errno_text(-error);
      }
    }
    return std::nullopt;
  }

  std::optional<std::string> open_ring() {
    ring.reset(
        ring_buffer__new(bpf_map__fd(skeleton->maps.af_events), &State::on_sample, this, nullptr));
    if (!ring) {
      const int error = errno;
      fail_hooks(HookStatus::failed, "ring buffer setup failed: " + errno_text(error));
      return "cannot set up the ring buffer consumer: " + errno_text(error);
    }
    return std::nullopt;
  }

  /// Each hook separately, so that the report names the one that failed.
  std::optional<std::string> attach_process_hooks() {
    const std::array<std::pair<bpf_program*, bpf_link**>, 2> process_hooks{
        {{skeleton->progs.af_proc_exec, &skeleton->links.af_proc_exec},
         {skeleton->progs.af_proc_exit, &skeleton->links.af_proc_exit}}};
    for (std::size_t index = 0; index < process_hooks.size(); ++index) {
      bpf_link* link = bpf_program__attach(process_hooks[index].first);
      if (link == nullptr) {
        const int error = errno;
        hooks[index].status = HookStatus::failed;
        hooks[index].detail = "required; attach failed: " + errno_text(error);
        process_status = CoverageStatus::failed;
        mark_detached();
        return "required hook " + hooks[index].name + " failed to attach: " + errno_text(error);
      }
      *process_hooks[index].second = link;  // owned by the skeleton from here on
      hooks[index].status = HookStatus::attached;
      hooks[index].detail = "required";
    }
    process_status = CoverageStatus::attached;
    return std::nullopt;
  }

  // ---- Phase 1C hook groups. A group's failure is an error only when the group is required. ----

  /// Makes a group object use the process object's ring buffer, allowlist and counters instead of
  /// creating its own. Must run before the group object is loaded.
  std::optional<std::string> share_maps(bpf_map* events, bpf_map* cgroups,
                                        bpf_map* counters) const {
    const std::array<std::pair<bpf_map*, bpf_map*>, 3> shared{
        {{events, skeleton->maps.af_events},
         {cgroups, skeleton->maps.af_cgroups},
         {counters, skeleton->maps.af_counters}}};
    for (const auto& [theirs, ours] : shared) {
      if (const int error = bpf_map__reuse_fd(theirs, bpf_map__fd(ours)); error != 0) {
        return std::string{"cannot share map "} + bpf_map__name(ours) + ": " + errno_text(-error);
      }
    }
    return std::nullopt;
  }

  static constexpr std::array<std::string_view, 2> kFileHooks{kFileExitHook, kFileEnterHook};
  static constexpr std::array<std::string_view, 1> kNetworkHooks{kNetworkStateHook};

  /// Why the file object could not be opened and loaded, or nothing.
  std::optional<std::string> load_file_object() {
    file_skeleton.reset(detail::open_file_skeleton());
    if (!file_skeleton) {
      return "open failed: " + errno_text(errno);
    }
    if (auto failure = share_maps(file_skeleton->maps.af_events, file_skeleton->maps.af_cgroups,
                                  file_skeleton->maps.af_counters)) {
      return failure;
    }
    file_skeleton->rodata->af_file_open_mode =
        options.file_open_mode == FileOpenMode::write_intent_only ? AF_FILE_OPEN_MODE_WRITE_INTENT
                                                                  : AF_FILE_OPEN_MODE_ALL;
    if (const int error = detail::load_file_skeleton(file_skeleton.get()); error != 0) {
      return "load failed: " + errno_text(-error) + " (see the libbpf log)";
    }
    return std::nullopt;
  }

  std::optional<std::string> load_net_object() {
    net_skeleton.reset(detail::open_net_skeleton());
    if (!net_skeleton) {
      return "open failed: " + errno_text(errno);
    }
    if (auto failure = share_maps(net_skeleton->maps.af_events, net_skeleton->maps.af_cgroups,
                                  net_skeleton->maps.af_counters)) {
      return failure;
    }
    if (const int error = detail::load_net_skeleton(net_skeleton.get()); error != 0) {
      return "load failed: " + errno_text(-error) + " (see the libbpf log)";
    }
    return std::nullopt;
  }

  /// Records a group's failure. Returns the start error when the group is required.
  std::optional<std::string> group_failed(std::string_view group,
                                          std::span<const std::string_view> names,
                                          HookGroupMode mode, CoverageStatus& status,
                                          const std::string& what) {
    fail_group(names, mode, what);
    status = CoverageStatus::failed;
    if (mode != HookGroupMode::required) {
      return std::nullopt;  // the source runs without the group, visibly degraded
    }
    mark_detached();
    return "required " + std::string{group} + " hook group failed: " + what;
  }

  std::optional<std::string> load_groups() {
    if (options.file_group != HookGroupMode::off) {
      if (auto failure = load_file_object()) {
        file_skeleton.reset();
        if (auto error =
                group_failed("file", kFileHooks, options.file_group, file_status, *failure)) {
          return error;
        }
      }
    }
    if (options.network_group != HookGroupMode::off) {
      if (auto failure = load_net_object()) {
        net_skeleton.reset();
        if (auto error = group_failed("network", kNetworkHooks, options.network_group,
                                      network_status, *failure)) {
          return error;
        }
      }
    }
    return std::nullopt;
  }

  /// Attaches one program of a group and records the hook's status. The link is owned by the
  /// group's skeleton. Returns what failed, or nothing.
  std::optional<std::string> attach_group_hook(bpf_program* program, bpf_link** slot,
                                               std::string_view name, HookGroupMode mode) {
    bpf_link* link = bpf_program__attach(program);
    if (link == nullptr) {
      return std::string{name} + " failed to attach: " + errno_text(errno);
    }
    *slot = link;
    if (HookReport* hook = hook_named(name)) {
      hook->status = HookStatus::attached;
      hook->detail = std::string{role_of(mode)};
    }
    return std::nullopt;
  }

  std::optional<std::string> attach_groups() {
    if (file_skeleton) {
      // The exit half first: once entries are stored, their exits are seen.
      auto failure =
          attach_group_hook(file_skeleton->progs.af_file_exit, &file_skeleton->links.af_file_exit,
                            kFileExitHook, options.file_group);
      if (!failure) {
        failure = attach_group_hook(file_skeleton->progs.af_file_enter,
                                    &file_skeleton->links.af_file_enter, kFileEnterHook,
                                    options.file_group);
      }
      if (failure) {
        file_skeleton.reset();  // detaches whatever of the group was attached
        if (auto error =
                group_failed("file", kFileHooks, options.file_group, file_status, *failure)) {
          return error;
        }
      } else {
        file_status = CoverageStatus::attached;
      }
    }
    if (net_skeleton) {
      if (auto failure =
              attach_group_hook(net_skeleton->progs.af_net_state, &net_skeleton->links.af_net_state,
                                kNetworkStateHook, options.network_group)) {
        net_skeleton.reset();
        if (auto error = group_failed("network", kNetworkHooks, options.network_group,
                                      network_status, *failure)) {
          return error;
        }
      } else {
        network_status = CoverageStatus::attached;
      }
    }
    return std::nullopt;
  }

  /// The test-only probe object (lab attach-failure runs), required or optional.
  std::optional<std::string> attach_probe(const std::filesystem::path& object) {
    const std::string role = options.probe_required ? "required" : "optional";
    probe_object.reset(bpf_object__open_file(object.c_str(), nullptr));
    const int error = probe_object ? bpf_object__load(probe_object.get()) : -errno;
    if (error != 0) {
      hooks.push_back(HookReport{"probe:" + object.filename().string(), HookStatus::failed,
                                 role + " test probe; load failed: " + errno_text(-error)});
      if (!options.probe_required) {
        return std::nullopt;
      }
      mark_detached();
      return "required test probe failed to load: " + errno_text(-error);
    }
    bpf_program* program = nullptr;
    bpf_object__for_each_program(program, probe_object.get()) {
      if (auto failure = attach_probe_program(program, role)) {
        return failure;
      }
    }
    return std::nullopt;
  }

  std::optional<std::string> attach_probe_program(bpf_program* program, const std::string& role) {
    HookReport report{bpf_program__section_name(program), HookStatus::attached,
                      role + " test probe"};
    bpf_link* link = bpf_program__attach(program);
    if (link != nullptr) {
      probe_links.emplace_back(link);
      hooks.push_back(report);
      return std::nullopt;
    }
    const int attach_error = errno;
    report.status = HookStatus::failed;
    report.detail = role + " test probe; attach failed: " + errno_text(attach_error);
    hooks.push_back(report);
    if (!options.probe_required) {
      return std::nullopt;
    }
    mark_detached();
    return "required hook " + report.name + " failed to attach: " + errno_text(attach_error);
  }

  static int on_sample(void* context, void* data, std::size_t size) {
    auto* state = static_cast<State*>(context);
    if (size > AF_RAW_MAX_RECORD_BYTES) {
      state->malformed.fetch_add(1, std::memory_order_relaxed);
      return 0;
    }
    if (state->poll_count >= state->poll_out.size()) {
      // Cannot happen (consumption stops when full); never write past the caller's buffer.
      return kStopConsuming;
    }
    RawRecord& record = state->poll_out[state->poll_count];
    std::memcpy(record.bytes.data(), data, size);
    record.length = static_cast<std::uint32_t>(size);
    ++state->poll_count;
    state->received.fetch_add(1, std::memory_order_relaxed);
    state->track_kernel_seq(record);
    return state->poll_count == state->poll_out.size() ? kStopConsuming : 0;
  }

  void track_kernel_seq(const RawRecord& record) {
    if (record.length < sizeof(af_raw_header)) {
      return;
    }
    af_raw_header header{};
    std::memcpy(&header, record.bytes.data(), sizeof(header));
    if (header.magic != AF_RAW_MAGIC || header.cpu >= sequence_by_cpu.size() ||
        header.kernel_seq == 0) {
      return;  // the parser rejects and counts it
    }
    // Missing numbers of a CPU = its highest delivered number minus how many arrived. This does
    // not depend on the order of arrival: records of one CPU can arrive out of numeric order when
    // the network program interrupts another program between its number and its reservation.
    CpuSequence& cpu = sequence_by_cpu[header.cpu];
    const std::uint64_t before = cpu.highest > cpu.delivered ? cpu.highest - cpu.delivered : 0;
    cpu.highest = std::max(cpu.highest, header.kernel_seq);
    ++cpu.delivered;
    const std::uint64_t after = cpu.highest > cpu.delivered ? cpu.highest - cpu.delivered : 0;
    if (after >= before) {
      seq_gaps.fetch_add(after - before, std::memory_order_relaxed);
    } else {
      seq_gaps.fetch_sub(before - after, std::memory_order_relaxed);
    }
  }
};

LibbpfProcessSource::LibbpfProcessSource(LibbpfProcessSourceOptions options)
    : state_(std::make_unique<State>(std::move(options))) {}

LibbpfProcessSource::~LibbpfProcessSource() { stop(); }

Result<void> LibbpfProcessSource::start(const SourceStartOptions& options) {
  State& s = *state_;
  const std::scoped_lock lock(s.poll_mutex, s.objects_mutex);
  if (s.skeleton) {
    return Result<void>::failure(Error{ErrorCode::invalid_state, "source already started"});
  }
  if (auto invalid = invalid_start_options(options, s.options.ring_buffer_bytes)) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, std::move(*invalid)});
  }
  s.begin_run();
  const detail::LibbpfLogCapture capture;
  // Each step returns an error message or nothing. Scope first: the allowlist is complete before
  // any hook can fire.
  std::optional<std::string> error = s.open_and_load();
  if (!error) {
    error = s.fill_allowlist(options.cgroup_allowlist);
  }
  if (!error) {
    error = s.load_groups();
  }
  if (!error) {
    error = s.open_ring();
  }
  if (!error) {
    error = s.attach_process_hooks();
  }
  if (!error) {
    error = s.attach_groups();
  }
  if (!error && s.options.probe_object.has_value()) {
    error = s.attach_probe(*s.options.probe_object);
  }
  s.start_log = detail::LibbpfLogCapture::text();
  if (error) {
    s.teardown_locked();
    s.last_kernel.reset();
    s.last_groups.reset();
    s.demote_attached_groups();
    return Result<void>::failure(Error{ErrorCode::start_failed, std::move(*error)});
  }
  s.running.store(true);
  return Result<void>::success();
}

Result<std::size_t> LibbpfProcessSource::poll(std::span<RawRecord> out,
                                              std::chrono::milliseconds timeout) {
  State& s = *state_;
  const std::lock_guard lock(s.poll_mutex);
  if (!s.running.load() || !s.ring || out.empty()) {
    return Result<std::size_t>::success(0);
  }
  s.poll_out = out;
  s.poll_count = 0;
  const auto timeout_ms = static_cast<int>(std::clamp<std::chrono::milliseconds::rep>(
      timeout.count(), 0, std::numeric_limits<int>::max()));
  const int result = ring_buffer__poll(s.ring.get(), timeout_ms);
  const std::size_t count = s.poll_count;
  s.poll_out = {};
  s.poll_count = 0;
  if (result < 0 && result != kStopConsuming && result != -EINTR) {
    return fail<std::size_t>(ErrorCode::io_error,
                             "ring buffer poll failed: " + errno_text(-result));
  }
  return Result<std::size_t>::success(count);
}

void LibbpfProcessSource::stop() noexcept {
  State& s = *state_;
  s.running.store(false);
  try {
    const std::scoped_lock lock(s.poll_mutex, s.objects_mutex);
    // Health 1.4 (DEC-1D-122 D3): the teardown detaches every hook still attached; status keeps
    // the attachment result.
    if (s.skeleton) {
      for (HookReport& hook : s.hooks) {
        if (hook.status == HookStatus::attached && !hook.detach_reason.has_value()) {
          hook.detach_reason = HookDetachReason::stop;
        }
      }
    }
    s.teardown_locked();
  } catch (...) {  // NOLINT(bugprone-empty-catch): nothing to do; reason below
    // std::mutex::lock only throws on a system error, and stop() must not throw. The destructors
    // still release everything when the source is destroyed.
  }
}

SourceCapabilities LibbpfProcessSource::capabilities() const {
  const std::lock_guard lock(state_->objects_mutex);
  if (state_->hooks.empty()) {
    return SourceCapabilities{State::initial_hooks(state_->options)};
  }
  return SourceCapabilities{state_->hooks};
}

SourceCounters LibbpfProcessSource::counters() const noexcept {
  const State& s = *state_;
  std::uint64_t reserve_failed = 0;
  try {
    const std::lock_guard lock(s.objects_mutex);
    reserve_failed = s.earlier_runs_dropped;
    if (s.skeleton) {
      if (auto kernel = s.read_kernel_locked(); kernel.has_value()) {
        reserve_failed += kernel->reserve_failed();
      }
    }
  } catch (...) {
    reserve_failed = 0;
  }
  return SourceCounters{s.received.load(), reserve_failed, s.malformed.load()};
}

std::optional<KernelCounters> LibbpfProcessSource::kernel_counters() const noexcept {
  try {
    const std::lock_guard lock(state_->objects_mutex);
    const auto all = state_->skeleton ? state_->read_kernel_locked() : state_->last_kernel;
    if (!all.has_value()) {
      return std::nullopt;
    }
    return all->process;
  } catch (...) {
    return std::nullopt;
  }
}

std::optional<KernelGroupCounters> LibbpfProcessSource::kernel_group_counters() const noexcept {
  try {
    const std::lock_guard lock(state_->objects_mutex);
    if (!state_->skeleton) {
      return state_->last_groups;
    }
    const auto all = state_->read_kernel_locked();
    if (!all.has_value()) {
      return std::nullopt;
    }
    return state_->groups_locked(*all);
  } catch (...) {
    return std::nullopt;
  }
}

std::optional<CoverageReport> LibbpfProcessSource::coverage() const {
  const std::lock_guard lock(state_->objects_mutex);
  CoverageInputs inputs;
  inputs.architecture = build_architecture();
  inputs.process_group = state_->process_status;
  inputs.file_group = state_->file_status;
  inputs.network_group = state_->network_status;
  inputs.file_open_mode = state_->options.file_open_mode;
  return compose_coverage(inputs);
}

std::uint64_t LibbpfProcessSource::undelivered_at_stop() const noexcept {
  try {
    const std::lock_guard lock(state_->objects_mutex);
    return state_->last_undelivered_at_stop;
  } catch (...) {
    return 0;
  }
}

std::uint64_t LibbpfProcessSource::kernel_seq_gaps() const noexcept {
  return state_->seq_gaps.load();
}

std::string LibbpfProcessSource::start_log() const {
  const std::lock_guard lock(state_->objects_mutex);
  return state_->start_log;
}

bool LibbpfProcessSource::running() const noexcept { return state_->running.load(); }

std::string LibbpfProcessSource::libbpf_version() {
  return std::to_string(libbpf_major_version()) + "." + std::to_string(libbpf_minor_version());
}

}  // namespace agentforge::sensor::linux_adapter
