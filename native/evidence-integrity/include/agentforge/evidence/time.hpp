#pragma once

#include <compare>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/evidence/result.hpp"

namespace agentforge::evidence {

/// A UTC instant with nanosecond resolution: seconds since 1970-01-01T00:00:00Z (proleptic
/// Gregorian, no leap seconds) and a nanosecond part in [0, 999999999].
struct UtcTime {
  std::int64_t seconds = 0;
  std::uint32_t nanoseconds = 0;

  friend bool operator==(const UtcTime&, const UtcTime&) = default;
  friend auto operator<=>(const UtcTime&, const UtcTime&) = default;
};

/// Parses RFC 3339 UTC text as the contracts write it: YYYY-MM-DDTHH:MM:SS, an optional fraction
/// of 1 to 9 digits, and "Z". Rejects offsets other than Z, lowercase t or z, second 60, and dates
/// that do not exist (invalid_time). Years 0001 to 9999.
[[nodiscard]] Result<UtcTime> parse_utc(std::string_view text);

/// Formats with the shortest fraction that represents the instant exactly (none when the
/// nanoseconds are zero). parse_utc(format_utc(t)) == t.
[[nodiscard]] std::string format_utc(const UtcTime& time);

/// Adds a non-negative number of seconds. Callers pass bounded durations (at most 366 days for a
/// retirement grace); a negative value or an int64 overflow is a programming error and aborts.
[[nodiscard]] UtcTime add_seconds(const UtcTime& time, std::int64_t seconds) noexcept;

/// Time is injected: the integrity library never reads a clock (prompt 2A section 8). A Clock is
/// called only by components that assign time (the anchor sink, 2B ingestion); verification uses
/// times the caller supplies as trust inputs.
class Clock {
 public:
  Clock() = default;
  Clock(const Clock&) = delete;
  Clock& operator=(const Clock&) = delete;
  Clock(Clock&&) = delete;
  Clock& operator=(Clock&&) = delete;
  virtual ~Clock() = default;

  [[nodiscard]] virtual UtcTime now_utc() = 0;
};

/// Randomness is injected the same way, so tests are deterministic. The production source is
/// OpenSslRandomSource (OpenSSL's CSPRNG); deterministic sources exist only in the testing target.
class RandomSource {
 public:
  RandomSource() = default;
  RandomSource(const RandomSource&) = delete;
  RandomSource& operator=(const RandomSource&) = delete;
  RandomSource(RandomSource&&) = delete;
  RandomSource& operator=(RandomSource&&) = delete;
  virtual ~RandomSource() = default;

  /// Fills the buffer, or fails with randomness_unavailable (the buffer is then unspecified).
  [[nodiscard]] virtual Result<void> fill(std::span<std::uint8_t> buffer) = 0;
};

/// RAND_bytes from OpenSSL.
class OpenSslRandomSource final : public RandomSource {
 public:
  [[nodiscard]] Result<void> fill(std::span<std::uint8_t> buffer) override;
};

}  // namespace agentforge::evidence
