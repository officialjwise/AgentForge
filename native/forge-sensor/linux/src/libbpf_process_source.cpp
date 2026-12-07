#include "agentforge/sensor/linux/libbpf_process_source.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstring>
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

#include "af_process.skel.h"
#include "af_process_abi.h"
#include "agentforge/sensor/linux/bpf_handles.hpp"
#include "agentforge/sensor/wire/raw_event_v1.h"
#include "libbpf_log.hpp"

namespace agentforge::sensor::linux_adapter {
namespace {

constexpr std::uint32_t kMaxRingBytes = 1U << 30U;
// Returned by the ring buffer callback when the caller's buffer is full. libbpf has already
// consumed the record the callback just copied and stops before the next one.
constexpr int kStopConsuming = -ENOBUFS;

struct SkeletonDeleter {
  void operator()(af_process* skeleton) const noexcept { af_process__destroy(skeleton); }
};
using SkeletonHandle = std::unique_ptr<af_process, SkeletonDeleter>;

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

KernelCounters& operator+=(KernelCounters& total, const af_kernel_counters& cpu) {
  total.seen += cpu.seen;
  total.filtered += cpu.filtered;
  total.thread_exits_ignored += cpu.thread_exits_ignored;
  total.emitted += cpu.emitted;
  total.rb_reserve_failed += cpu.rb_reserve_failed;
  total.read_errors += cpu.read_errors;
  return total;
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
  RingBufferHandle ring;
  BpfObjectHandle probe_object;
  std::vector<BpfLinkHandle> probe_links;
  std::vector<HookReport> hooks;
  std::string start_log;
  std::optional<KernelCounters> last_kernel;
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
  std::vector<std::uint64_t> last_seq_by_cpu;

  // Requires objects_mutex. nullopt when the map cannot be read.
  [[nodiscard]] std::optional<KernelCounters> read_kernel_locked() const {
    if (!skeleton || possible_cpus <= 0) {
      return std::nullopt;
    }
    std::vector<af_kernel_counters> per_cpu(static_cast<std::size_t>(possible_cpus));
    const std::uint32_t key = 0;
    if (bpf_map__lookup_elem(skeleton->maps.af_counters, &key, sizeof(key), per_cpu.data(),
                             per_cpu.size() * sizeof(af_kernel_counters), 0) != 0) {
      return std::nullopt;
    }
    KernelCounters total;
    for (const auto& cpu : per_cpu) {
      total += cpu;
    }
    return total;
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
        last_undelivered_at_stop = kernel->emitted > delivered ? kernel->emitted - delivered : 0;
        last_kernel = kernel;
        earlier_runs_dropped += kernel->rb_reserve_failed + last_undelivered_at_stop;
      }
    }
    ring.reset();
    probe_links.clear();
    probe_object.reset();
    skeleton.reset();
    running.store(false);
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
    if (header.magic != AF_RAW_MAGIC || header.cpu >= last_seq_by_cpu.size()) {
      return;  // the parser rejects and counts it
    }
    std::uint64_t& last = last_seq_by_cpu[header.cpu];
    if (header.kernel_seq > last + 1) {
      seq_gaps.fetch_add(header.kernel_seq - last - 1, std::memory_order_relaxed);
    }
    last = std::max(last, header.kernel_seq);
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
  if (options.cgroup_allowlist.empty()) {
    return Result<void>::failure(Error{
        ErrorCode::invalid_argument,
        "the kernel source collects allowlisted cgroups only: the cgroup allowlist is empty"});
  }
  if (options.cgroup_allowlist.size() > AF_PROCESS_MAX_CGROUPS) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_argument, "more than 1024 cgroups in the allowlist"});
  }
  for (const CgroupId cgroup : options.cgroup_allowlist) {
    if (cgroup.value == 0) {
      return Result<void>::failure(
          Error{ErrorCode::invalid_argument, "cgroup ID 0 is not a valid allowlist entry"});
    }
  }
  if (!valid_ring_size(s.options.ring_buffer_bytes)) {
    return Result<void>::failure(Error{
        ErrorCode::invalid_argument,
        "ring buffer size must be a power of two and a multiple of the page size, at most 1 GiB"});
  }

  s.hooks = {HookReport{std::string{kExecHook}, HookStatus::not_attempted, "required"},
             HookReport{std::string{kExitHook}, HookStatus::not_attempted, "required"}};
  // received and malformed stay cumulative over restarts (the pipeline subtracts a baseline).
  s.run_received_start = s.received.load();
  s.run_malformed_start = s.malformed.load();
  s.last_undelivered_at_stop = 0;
  s.seq_gaps.store(0);
  s.last_kernel.reset();
  s.start_log.clear();
  const detail::LibbpfLogCapture capture;

  auto fail_start = [&](std::string message) {
    s.start_log = capture.text();
    s.teardown_locked();
    s.last_kernel.reset();
    return Result<void>::failure(Error{ErrorCode::start_failed, std::move(message)});
  };
  // After a required failure, the hooks that were attached are detached again by the teardown.
  auto mark_detached = [&] {
    for (HookReport& hook : s.hooks) {
      if (hook.status == HookStatus::attached) {
        hook.detail += "; detached after a required hook failed";
      }
    }
  };
  auto fail_hooks = [&](HookStatus status, const std::string& detail) {
    for (HookReport& hook : s.hooks) {
      if (hook.status == HookStatus::not_attempted || hook.status == HookStatus::attached) {
        hook.status = status;
        hook.detail = detail;
      }
    }
  };

  s.possible_cpus = libbpf_num_possible_cpus();
  if (s.possible_cpus <= 0) {
    fail_hooks(HookStatus::failed, "cannot determine the possible CPUs");
    return fail_start("libbpf_num_possible_cpus failed");
  }
  s.last_seq_by_cpu.assign(static_cast<std::size_t>(s.possible_cpus), 0);

  s.skeleton.reset(af_process__open());
  if (!s.skeleton) {
    const int error = errno;
    fail_hooks(HookStatus::failed, "open failed: " + errno_text(error));
    return fail_start("cannot open the BPF object: " + errno_text(error));
  }
  if (const int error =
          bpf_map__set_max_entries(s.skeleton->maps.af_events, s.options.ring_buffer_bytes);
      error != 0) {
    fail_hooks(HookStatus::failed, "ring buffer size rejected: " + errno_text(-error));
    return fail_start("cannot set the ring buffer size: " + errno_text(-error));
  }
  if (const int error = af_process__load(s.skeleton.get()); error != 0) {
    fail_hooks(HookStatus::failed, "load failed: " + errno_text(-error));
    return fail_start("the kernel refused to load the BPF programs: " + errno_text(-error) +
                      " (see the libbpf log)");
  }

  // Scope first: the allowlist is complete before any hook can fire.
  const std::uint8_t allowed = 1;
  for (const CgroupId cgroup : options.cgroup_allowlist) {
    if (const int error =
            bpf_map__update_elem(s.skeleton->maps.af_cgroups, &cgroup.value, sizeof(cgroup.value),
                                 &allowed, sizeof(allowed), BPF_ANY);
        error != 0) {
      fail_hooks(HookStatus::failed, "allowlist update failed: " + errno_text(-error));
      return fail_start("cannot fill the cgroup allowlist: " + errno_text(-error));
    }
  }

  s.ring.reset(
      ring_buffer__new(bpf_map__fd(s.skeleton->maps.af_events), &State::on_sample, &s, nullptr));
  if (!s.ring) {
    const int error = errno;
    fail_hooks(HookStatus::failed, "ring buffer setup failed: " + errno_text(error));
    return fail_start("cannot set up the ring buffer consumer: " + errno_text(error));
  }

  // Each hook separately, so that the report names the one that failed.
  const std::array<std::pair<bpf_program*, bpf_link**>, 2> process_hooks{
      {{s.skeleton->progs.af_proc_exec, &s.skeleton->links.af_proc_exec},
       {s.skeleton->progs.af_proc_exit, &s.skeleton->links.af_proc_exit}}};
  for (std::size_t index = 0; index < process_hooks.size(); ++index) {
    bpf_link* link = bpf_program__attach(process_hooks[index].first);
    if (link == nullptr) {
      const int error = errno;
      s.hooks[index].status = HookStatus::failed;
      s.hooks[index].detail = "required; attach failed: " + errno_text(error);
      mark_detached();
      return fail_start("required hook " + s.hooks[index].name +
                        " failed to attach: " + errno_text(error));
    }
    *process_hooks[index].second = link;  // owned by the skeleton from here on
    s.hooks[index].status = HookStatus::attached;
    s.hooks[index].detail = "required";
  }

  if (s.options.probe_object.has_value()) {
    const std::string role = s.options.probe_required ? "required" : "optional";
    s.probe_object.reset(bpf_object__open_file(s.options.probe_object->c_str(), nullptr));
    int error = s.probe_object ? bpf_object__load(s.probe_object.get()) : -errno;
    if (error != 0) {
      s.hooks.push_back(HookReport{"probe:" + s.options.probe_object->filename().string(),
                                   HookStatus::failed,
                                   role + " test probe; load failed: " + errno_text(-error)});
      if (s.options.probe_required) {
        mark_detached();
        return fail_start("required test probe failed to load: " + errno_text(-error));
      }
    } else {
      bpf_program* program = nullptr;
      bpf_object__for_each_program(program, s.probe_object.get()) {
        HookReport report{bpf_program__section_name(program), HookStatus::attached,
                          role + " test probe"};
        bpf_link* link = bpf_program__attach(program);
        if (link == nullptr) {
          const int attach_error = errno;
          report.status = HookStatus::failed;
          report.detail = role + " test probe; attach failed: " + errno_text(attach_error);
          s.hooks.push_back(report);
          if (s.options.probe_required) {
            mark_detached();
            return fail_start("required hook " + report.name +
                              " failed to attach: " + errno_text(attach_error));
          }
          continue;
        }
        s.probe_links.emplace_back(link);
        s.hooks.push_back(report);
      }
    }
  }

  s.start_log = capture.text();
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
    s.teardown_locked();
  } catch (...) {
    // std::mutex::lock only throws on a system error; the destructors still release everything
    // when the source is destroyed.
  }
}

SourceCapabilities LibbpfProcessSource::capabilities() const {
  const std::lock_guard lock(state_->objects_mutex);
  if (state_->hooks.empty()) {
    return SourceCapabilities{
        {HookReport{std::string{kExecHook}, HookStatus::not_attempted, "required"},
         HookReport{std::string{kExitHook}, HookStatus::not_attempted, "required"}}};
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
        reserve_failed += kernel->rb_reserve_failed;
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
    if (state_->skeleton) {
      return state_->read_kernel_locked();
    }
    return state_->last_kernel;
  } catch (...) {
    return std::nullopt;
  }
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
