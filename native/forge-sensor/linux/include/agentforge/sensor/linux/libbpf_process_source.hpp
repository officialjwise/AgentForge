#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/result.hpp"

/// The Linux kernel event source (Phase 1B): af_process.bpf.c through libbpf.
namespace agentforge::sensor::linux_adapter {

struct LibbpfProcessSourceOptions {
  /// Kernel ring buffer size: a power of two, a multiple of the page size, at most 1 GiB.
  std::uint32_t ring_buffer_bytes{256U * 1024U};
  /// Test only (lab attach-failure runs): another BPF object whose programs are attached as extra
  /// hooks after the process hooks. Never set by a collector configuration.
  std::optional<std::filesystem::path> probe_object;
  /// Whether the probe object's hooks are required (a failure fails start) or optional (a failure
  /// leaves the source running and degraded).
  bool probe_required{false};
};

/// Observes process exec and exit through tp_btf/sched_process_exec and tp_btf/sched_process_exit,
/// for allowlisted cgroups only (filtered in the kernel).
///
/// - start() opens and loads the program, sets the ring buffer size, fills the cgroup allowlist
///   before any hook is attached, then attaches each hook separately and reports its status. Both
///   process hooks are required: if either fails, everything is detached and start() fails. The
///   source never falls back to another source or to synthetic records.
/// - poll() copies ring buffer records into the caller's buffer; when the buffer is full it stops
///   consuming, so records wait in the kernel ring buffer instead of being dropped in userspace.
/// - stop() and the destructor detach every hook and free every kernel object, in reverse order;
///   nothing is pinned, so a crash releases them when the process's descriptors close.
///
/// Requires CAP_BPF and CAP_PERFMON (ADR-0014). Thread safety follows EventSource; stop() waits
/// for an in-flight poll() (at most its timeout).
class LibbpfProcessSource final : public EventSource {
 public:
  static constexpr std::string_view kExecHook = "tp_btf/sched_process_exec";
  static constexpr std::string_view kExitHook = "tp_btf/sched_process_exit";

  explicit LibbpfProcessSource(LibbpfProcessSourceOptions options = {});
  ~LibbpfProcessSource() override;
  LibbpfProcessSource(const LibbpfProcessSource&) = delete;
  LibbpfProcessSource& operator=(const LibbpfProcessSource&) = delete;
  LibbpfProcessSource(LibbpfProcessSource&&) = delete;
  LibbpfProcessSource& operator=(LibbpfProcessSource&&) = delete;

  /// Fails with invalid_argument for an empty allowlist (this source only collects allowlisted
  /// cgroups), more than 1024 entries, or an invalid ring buffer size; with start_failed when the
  /// kernel refuses to load or attach.
  [[nodiscard]] Result<void> start(const SourceStartOptions& options) override;
  [[nodiscard]] Result<std::size_t> poll(std::span<RawRecord> out,
                                         std::chrono::milliseconds timeout) override;
  void stop() noexcept override;

  [[nodiscard]] SourceKind kind() const noexcept override { return SourceKind::live_kernel; }
  [[nodiscard]] SourceCapabilities capabilities() const override;
  /// Cumulative over every start of this object: received; dropped_at_source = kernel ring buffer
  /// reservation failures plus records left in the ring buffer when a run stopped; malformed =
  /// records too large for the wire layout.
  [[nodiscard]] SourceCounters counters() const noexcept override;
  /// Since the last start; after stop(), the values read just before the program was unloaded.
  [[nodiscard]] std::optional<KernelCounters> kernel_counters() const noexcept override;

  /// Records the kernel emitted in the last run that were never handed out (still in the ring
  /// buffer when it was freed at stop). Counted in dropped_at_source; 0 while running.
  [[nodiscard]] std::uint64_t undelivered_at_stop() const noexcept;
  /// Sum of the per-CPU gaps in header.kernel_seq of the records delivered since the last start: a
  /// lower bound of the reservation failures (a loss after a CPU's last delivered record leaves no
  /// gap).
  [[nodiscard]] std::uint64_t kernel_seq_gaps() const noexcept;
  /// libbpf's warnings of the last start, bounded (the verifier log when loading failed).
  [[nodiscard]] std::string start_log() const;
  /// True from a successful start() until stop().
  [[nodiscard]] bool running() const noexcept;
  /// libbpf runtime version, for example "1.3".
  [[nodiscard]] static std::string libbpf_version();

  struct State;

 private:
  std::unique_ptr<State> state_;
};

}  // namespace agentforge::sensor::linux_adapter
