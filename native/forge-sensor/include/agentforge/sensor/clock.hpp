#pragma once

#include <atomic>
#include <cstdint>
#include <mutex>
#include <optional>
#include <string>

#include "agentforge/sensor/ids.hpp"

namespace agentforge::sensor {

/// A UTC instant as nanoseconds since the Unix epoch (leap seconds not represented).
struct UtcTime {
  std::int64_t unix_ns{0};

  friend auto operator<=>(const UtcTime&, const UtcTime&) = default;
};

/// RFC 3339 text with nine fractional digits and Z, for example 2026-01-01T00:00:01.000050000Z.
/// Every UtcTime (signed 64-bit nanoseconds: 1677-09-21 to 2262-04-11) lies inside the four-digit
/// years RFC 3339 allows; nullopt (a year outside 0000 to 9999) cannot occur today and is kept so
/// a wider time type cannot silently produce invalid text.
[[nodiscard]] std::optional<std::string> format_rfc3339_utc(UtcTime time);

/// Bound on the error of mapping the monotonic clock to UTC. nullopt means unknown, never zero.
struct TimeUncertainty {
  std::optional<std::uint64_t> bound_ns;

  friend bool operator==(const TimeUncertainty&, const TimeUncertainty&) = default;
};

/// Time and boot identity as the sensor sees them. Monotonic time and sequence numbers order
/// events; UTC is derived and may be unknown.
///
/// Thread safety: every member may be called from any thread.
class Clock {
 public:
  virtual ~Clock() = default;
  Clock(const Clock&) = delete;
  Clock& operator=(const Clock&) = delete;
  Clock(Clock&&) = delete;
  Clock& operator=(Clock&&) = delete;

  /// Monotonic nanoseconds in the same domain as the records' monotonic_ns.
  [[nodiscard]] virtual std::uint64_t monotonic_ns() const noexcept = 0;
  /// Current UTC, or nullopt when unknown.
  [[nodiscard]] virtual std::optional<UtcTime> utc_now() const noexcept = 0;
  [[nodiscard]] virtual BootId boot_id() const noexcept = 0;
  [[nodiscard]] virtual TimeUncertainty mapping_uncertainty() const noexcept = 0;

 protected:
  Clock() = default;
};

/// Maps a monotonic timestamp to UTC with the clock's current offset (UTC now minus monotonic
/// now). nullopt when UTC is unknown or the arithmetic would overflow. A backwards or forwards
/// UTC jump changes later mappings only; it never changes monotonic order or sequence numbers.
[[nodiscard]] std::optional<UtcTime> map_monotonic_to_utc(const Clock& clock,
                                                          std::uint64_t monotonic_ns) noexcept;

/// Portable clock: monotonic time from std::chrono::steady_clock, UTC from system_clock.
///
/// Portable mode cannot relate steady_clock to the kernel's CLOCK_MONOTONIC on every platform or
/// estimate the mapping error, so mapping_uncertainty() is unknown. The boot ID is whatever the
/// caller supplies (all zero when not determined); the Linux boot ID and kernel clock mapping
/// arrive in Phase 1B.
class SystemClock final : public Clock {
 public:
  explicit SystemClock(BootId boot_id = {}) noexcept : boot_id_(boot_id) {}

  [[nodiscard]] std::uint64_t monotonic_ns() const noexcept override;
  [[nodiscard]] std::optional<UtcTime> utc_now() const noexcept override;
  [[nodiscard]] BootId boot_id() const noexcept override { return boot_id_; }
  [[nodiscard]] TimeUncertainty mapping_uncertainty() const noexcept override { return {}; }

 private:
  BootId boot_id_;
};

/// Settable clock for tests: fixed monotonic and UTC values, skew and boot change injection.
class FakeClock final : public Clock {
 public:
  FakeClock(BootId boot_id, std::uint64_t monotonic_ns, std::optional<UtcTime> utc,
            TimeUncertainty uncertainty = {}) noexcept;

  [[nodiscard]] std::uint64_t monotonic_ns() const noexcept override;
  [[nodiscard]] std::optional<UtcTime> utc_now() const noexcept override;
  [[nodiscard]] BootId boot_id() const noexcept override;
  [[nodiscard]] TimeUncertainty mapping_uncertainty() const noexcept override;

  /// Advances monotonic time and, when known, UTC by the same amount.
  void advance(std::uint64_t nanoseconds) noexcept;
  /// Moves UTC alone (a wall-clock step); monotonic time is unchanged.
  void skew_utc(std::int64_t nanoseconds) noexcept;
  void set_utc(std::optional<UtcTime> utc) noexcept;
  void set_uncertainty(TimeUncertainty uncertainty) noexcept;
  /// Simulates a reboot: new boot ID and a new monotonic domain starting at `monotonic_ns`.
  void reboot(BootId new_boot_id, std::uint64_t monotonic_ns) noexcept;

 private:
  mutable std::mutex mutex_;
  BootId boot_id_;
  std::uint64_t monotonic_ns_;
  std::optional<UtcTime> utc_;
  TimeUncertainty uncertainty_;
};

}  // namespace agentforge::sensor
