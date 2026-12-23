#pragma once

#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/coverage_report.hpp"
#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/wire/raw_event_v1.h"

namespace agentforge::sensor {

/// One raw wire record as a source delivers it: a fixed-size buffer, so polling never allocates.
struct RawRecord {
  std::array<std::byte, AF_RAW_MAX_RECORD_BYTES> bytes{};
  /// Number of valid bytes in `bytes`; at most bytes.size().
  std::uint32_t length{0};

  [[nodiscard]] std::span<const std::byte> view() const noexcept {
    return std::span<const std::byte>(bytes).first(length <= bytes.size() ? length : bytes.size());
  }
};

/// Whether a source observes a hook. Contract spelling in kHookStatusNames.
enum class HookStatus : std::uint8_t { attached, unsupported, failed, not_attempted };

inline constexpr std::array<std::string_view, 4> kHookStatusNames{"attached", "unsupported",
                                                                  "failed", "not_attempted"};

[[nodiscard]] std::string_view to_string(HookStatus status) noexcept;

/// Why a hook that was attached has been detached since (health 1.4 and capability report 1.2
/// `detach_reason`, DEC-1D-122 D3). Contract spelling in kHookDetachReasonNames.
///   required_hook_failed  a required hook failed and the source detached everything
///   stop                  the source stopped
///   error                 the hook's group failed after the hook was attached
enum class HookDetachReason : std::uint8_t { required_hook_failed, stop, error };

inline constexpr std::array<std::string_view, 3> kHookDetachReasonNames{"required_hook_failed",
                                                                        "stop", "error"};

[[nodiscard]] std::string_view to_string(HookDetachReason reason) noexcept;

/// Whether a hook is attached now (health 1.4 `current_state`). Contract spelling in
/// kHookCurrentStateNames.
enum class HookCurrentState : std::uint8_t { active, detached, never_attached };

inline constexpr std::array<std::string_view, 3> kHookCurrentStateNames{"active", "detached",
                                                                        "never_attached"};

[[nodiscard]] std::string_view to_string(HookCurrentState state) noexcept;

struct HookReport {
  /// Stable hook name, for example "mock.fixture_replay" or (1B)
  /// "tracepoint/sched/sched_process_exec".
  std::string name;
  /// The result of the attempt to attach the hook (health 1.4 also writes it as
  /// `attachment_result`). A detach never changes it: see detach_reason.
  HookStatus status{HookStatus::not_attempted};
  /// Short reason for people; never event data.
  std::string detail;
  /// Set when the hook was attached and has been detached since; nullopt otherwise. A hook whose
  /// group failed after it attached has status failed and the reason error.
  // NOLINTBEGIN(readability-redundant-member-init): {} keeps designated and brace initializers
  // that omit it free of -Wmissing-field-initializers.
  std::optional<HookDetachReason> detach_reason{};
  // NOLINTEND(readability-redundant-member-init)

  friend bool operator==(const HookReport&, const HookReport&) = default;
};

/// detached when the hook has a detach reason, active when it is attached and has none, and
/// never_attached otherwise.
[[nodiscard]] HookCurrentState current_state(const HookReport& hook) noexcept;

/// True only when the hook observes now (current_state is active): health 1.4
/// `monitoring_active`.
[[nodiscard]] bool monitoring_active(const HookReport& hook) noexcept;

/// What a source observes. A hook that is not listed as attached is not observed.
struct SourceCapabilities {
  std::vector<HookReport> hooks;
};

/// Counters a source keeps about records before they reach the parser.
struct SourceCounters {
  /// Records handed to the caller through poll().
  std::uint64_t received{0};
  /// Records the source knows it lost before handing them out (kernel drop counters in 1B).
  std::uint64_t dropped_at_source{0};
  /// Records the source discarded itself because they could not be delivered intact.
  std::uint64_t malformed{0};

  friend bool operator==(const SourceCounters&, const SourceCounters&) = default;
};

/// Counters a kernel source reads from its programs (Phase 1B), since the source's last start.
/// They reconcile as seen = filtered + thread_exits_ignored + emitted + rb_reserve_failed;
/// read_errors counts emitted records with at least one field the kernel could not read (carried
/// as unknown), so it is a subset of emitted, not another outcome.
struct KernelCounters {
  /// Hook invocations, in and out of scope.
  std::uint64_t seen{0};
  /// Out of the cgroup allowlist: not collected by design, not loss.
  std::uint64_t filtered{0};
  /// In scope, but the exit of a thread that is not the thread-group leader.
  std::uint64_t thread_exits_ignored{0};
  /// Records written to the kernel ring buffer.
  std::uint64_t emitted{0};
  /// Records lost because the ring buffer was full.
  std::uint64_t rb_reserve_failed{0};
  /// Emitted records with at least one failed kernel read.
  std::uint64_t read_errors{0};

  [[nodiscard]] bool reconciles() const noexcept {
    return seen == filtered + thread_exits_ignored + emitted + rb_reserve_failed;
  }

  friend bool operator==(const KernelCounters&, const KernelCounters&) = default;
};

/// Counters of the file programs (Phase 1C), since the source's last start. Only the system
/// calls the programs decode are counted, never every system call of the host. They reconcile
/// separately for the two halves of a call:
///   enter_seen = enter_filtered + stored + store_failed
///   exit_seen  = exit_filtered + exit_without_enter + skipped_by_mode + emitted +
///   rb_reserve_failed
/// A stored call whose exit never comes (the thread died inside the call) or whose entry the
/// bounded map evicted is not an outcome of its own: an eviction shows as exit_without_enter.
struct FileKernelCounters {
  /// Entries into a decoded system call, in and out of scope.
  std::uint64_t enter_seen{0};
  /// Out of the cgroup allowlist: not collected by design, not loss.
  std::uint64_t enter_filtered{0};
  /// Arguments stored for the exit half.
  std::uint64_t stored{0};
  /// In scope, but the arguments could not be stored (the call is then lost at its exit, where
  /// it counts as exit_without_enter).
  std::uint64_t store_failed{0};
  std::uint64_t exit_seen{0};
  std::uint64_t exit_filtered{0};
  /// In scope, but no stored arguments: the sensor attached during the call, the entry was
  /// evicted or could not be stored. The call is not reported.
  std::uint64_t exit_without_enter{0};
  /// Opens without write intent, not reported under file_open_mode = write_intent_only.
  std::uint64_t skipped_by_mode{0};
  std::uint64_t emitted{0};
  /// Records lost because the ring buffer was full.
  std::uint64_t rb_reserve_failed{0};
  /// Emitted records with a path or flags the program could not read (carried as unknown): a
  /// subset of emitted.
  std::uint64_t read_errors{0};
  /// System calls of in-scope 32-bit (compat) tasks. None is decoded: a nonzero value means file
  /// activity of such a task went unobserved.
  std::uint64_t compat_ignored{0};

  [[nodiscard]] bool reconciles() const noexcept {
    return enter_seen == enter_filtered + stored + store_failed &&
           exit_seen ==
               exit_filtered + exit_without_enter + skipped_by_mode + emitted + rb_reserve_failed;
  }

  friend bool operator==(const FileKernelCounters&, const FileKernelCounters&) = default;
};

/// Counters of the network program (Phase 1C), since the source's last start. They reconcile as
///   seen = filtered + unattributed_transitions + intermediate + emitted + rb_reserve_failed
struct NetworkKernelCounters {
  /// TCP state transitions of IPv4 and IPv6 sockets, of every process on the host.
  std::uint64_t seen{0};
  /// Connects by a process out of the cgroup allowlist: not collected by design.
  std::uint64_t filtered{0};
  /// Transitions of a socket that is not in the attribution map: sockets of out-of-scope
  /// processes, inbound connections, and in-scope sockets whose entry was evicted. They are
  /// never attributed to the task that happened to be running, and not reported.
  std::uint64_t unattributed_transitions{0};
  /// Transitions of a tracked socket to a state that is not reported (for example fin_wait1).
  std::uint64_t intermediate{0};
  std::uint64_t emitted{0};
  std::uint64_t rb_reserve_failed{0};
  /// In-scope connects whose socket could not be entered in the attribution map: the connect is
  /// reported, its later transitions will be unattributed. A subset of emitted.
  std::uint64_t track_failed{0};
  /// Emitted records with a field the program could not read: a subset of emitted.
  std::uint64_t read_errors{0};

  [[nodiscard]] bool reconciles() const noexcept {
    return seen == filtered + unattributed_transitions + intermediate + emitted + rb_reserve_failed;
  }

  friend bool operator==(const NetworkKernelCounters&, const NetworkKernelCounters&) = default;
};

/// How full a bounded kernel map is, sampled by walking its keys.
struct MapOccupancy {
  std::uint64_t entries{0};
  std::uint64_t capacity{0};

  friend bool operator==(const MapOccupancy&, const MapOccupancy&) = default;
};

/// Kernel-side counters of the Phase 1C hook groups, next to KernelCounters (which stays the
/// process group's). nullopt members: the group is not loaded.
struct KernelGroupCounters {
  std::optional<FileKernelCounters> file;
  std::optional<NetworkKernelCounters> network;
  /// Kernel sequence numbers handed out by all groups together: every emitted record and every
  /// failed ring-buffer reservation takes one, so
  ///   seq_allocated = sum over groups of (emitted + rb_reserve_failed).
  std::uint64_t seq_allocated{0};
  /// Hook invocations the kernel skipped because the same program was already running on that
  /// CPU (a network transition handled in an interrupt of the program itself). Whether a skipped
  /// invocation was in scope is unknown.
  std::uint64_t recursion_misses{0};
  /// Occupancy of the enter-exit pairing map and of the socket attribution map.
  std::optional<MapOccupancy> file_calls_map;
  std::optional<MapOccupancy> sockets_map;

  friend bool operator==(const KernelGroupCounters&, const KernelGroupCounters&) = default;
};

struct SourceStartOptions {
  /// Cgroups a kernel source should restrict collection to (1B enforces it in the kernel); empty
  /// means the source applies no cgroup filter of its own. The pipeline still enforces scope.
  std::vector<CgroupId> cgroup_allowlist;
};

/// A producer of raw wire records.
///
/// Thread safety: start() and poll() are called from one thread (the pipeline's producer).
/// stop(), kind(), capabilities(), counters() and exhausted() may be called from any thread.
/// Failures are returned as Result; no exception crosses this interface.
class EventSource {
 public:
  virtual ~EventSource() = default;
  EventSource(const EventSource&) = delete;
  EventSource& operator=(const EventSource&) = delete;
  EventSource(EventSource&&) = delete;
  EventSource& operator=(EventSource&&) = delete;

  /// Prepares the source. A failed start leaves the source stopped; it never falls back to
  /// another source or to synthetic records.
  [[nodiscard]] virtual Result<void> start(const SourceStartOptions& options) = 0;

  /// Writes up to out.size() records into `out` and returns how many it wrote. Waits at most
  /// `timeout` when no record is available, and returns 0 then.
  [[nodiscard]] virtual Result<std::size_t> poll(std::span<RawRecord> out,
                                                 std::chrono::milliseconds timeout) = 0;

  /// Stops the source. Idempotent; safe from any thread; never throws.
  virtual void stop() noexcept = 0;

  /// The provenance label of every record this source produces. Only a real kernel adapter may
  /// return live_kernel.
  [[nodiscard]] virtual SourceKind kind() const noexcept = 0;

  [[nodiscard]] virtual SourceCapabilities capabilities() const = 0;
  [[nodiscard]] virtual SourceCounters counters() const noexcept = 0;

  /// Kernel-side counters of a kernel source, or nullopt for sources without a kernel part (the
  /// default). Safe from any thread.
  [[nodiscard]] virtual std::optional<KernelCounters> kernel_counters() const noexcept {
    return std::nullopt;
  }

  /// Counters of the file and network hook groups (Phase 1C), or nullopt for sources without
  /// them (the default). Safe from any thread.
  [[nodiscard]] virtual std::optional<KernelGroupCounters> kernel_group_counters() const noexcept {
    return std::nullopt;
  }

  /// What the source observes and does not observe (Phase 1C), or nullopt for sources that do
  /// not report coverage (the default). Safe from any thread.
  [[nodiscard]] virtual std::optional<CoverageReport> coverage() const { return std::nullopt; }

  /// True when a finite source (a fixture replay) has nothing left to deliver. Live sources never
  /// become exhausted.
  [[nodiscard]] virtual bool exhausted() const noexcept { return false; }

 protected:
  EventSource() = default;
};

}  // namespace agentforge::sensor
