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

struct HookReport {
  /// Stable hook name, for example "mock.fixture_replay" or (1B)
  /// "tracepoint/sched/sched_process_exec".
  std::string name;
  HookStatus status{HookStatus::not_attempted};
  /// Short reason for people; never event data.
  std::string detail;

  friend bool operator==(const HookReport&, const HookReport&) = default;
};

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

  /// True when a finite source (a fixture replay) has nothing left to deliver. Live sources never
  /// become exhausted.
  [[nodiscard]] virtual bool exhausted() const noexcept { return false; }

 protected:
  EventSource() = default;
};

}  // namespace agentforge::sensor
