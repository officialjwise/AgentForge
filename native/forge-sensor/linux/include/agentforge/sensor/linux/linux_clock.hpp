#pragma once

#include <cstdint>
#include <filesystem>
#include <memory>
#include <optional>
#include <string_view>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"

/// Linux clock for the kernel source (Phase 1B, FR-SEN-019).
namespace agentforge::sensor::linux_adapter {

inline constexpr std::string_view kBootIdPath = "/proc/sys/kernel/random/boot_id";

/// Parses the kernel's boot_id file content: a canonical lowercase UUID and one trailing newline.
[[nodiscard]] Result<BootId> parse_boot_id_file(std::string_view content);

/// What the kernel reports about UTC synchronization (adjtimex with no modes, read-only).
struct TimeSyncStatus {
  /// adjtimex() return value: TIME_OK, ..., TIME_ERROR (5).
  int clock_state{0};
  /// timex.status bit field (STA_UNSYNC is 0x0040).
  int status_bits{0};
  /// timex.maxerror: the kernel's maximum error estimate, in microseconds.
  std::int64_t max_error_us{0};
};

/// Bound of the monotonic-to-UTC mapping error: the kernel's maximum error estimate plus the
/// spread of the clock samples taken for the mapping. nullopt (unknown) when the kernel reports
/// the clock as unsynchronized or the estimate is negative.
[[nodiscard]] std::optional<std::uint64_t> mapping_uncertainty_ns(const TimeSyncStatus& status,
                                                                  std::uint64_t sample_spread_ns);

/// Monotonic time from CLOCK_MONOTONIC (the domain of bpf_ktime_get_ns() and of the records'
/// monotonic_ns), UTC from CLOCK_REALTIME, the boot ID read once at creation.
///
/// The uncertainty is an estimate from the kernel's NTP state, not a guarantee; a host whose
/// clock nobody synchronizes reports it as unknown.
class LinuxClock final : public Clock {
 public:
  /// Reads the boot ID from `boot_id_path`.
  [[nodiscard]] static Result<std::unique_ptr<LinuxClock>> create(
      const std::filesystem::path& boot_id_path = std::filesystem::path{kBootIdPath});

  explicit LinuxClock(BootId boot_id) noexcept : boot_id_(boot_id) {}

  [[nodiscard]] std::uint64_t monotonic_ns() const noexcept override;
  [[nodiscard]] std::optional<UtcTime> utc_now() const noexcept override;
  [[nodiscard]] BootId boot_id() const noexcept override { return boot_id_; }
  /// Samples UTC, monotonic and UTC again and combines their spread with adjtimex's maximum error.
  [[nodiscard]] TimeUncertainty mapping_uncertainty() const noexcept override;

  /// The kernel's current synchronization state; nullopt when adjtimex fails.
  [[nodiscard]] static std::optional<TimeSyncStatus> read_time_sync_status() noexcept;

 private:
  BootId boot_id_;
};

}  // namespace agentforge::sensor::linux_adapter
