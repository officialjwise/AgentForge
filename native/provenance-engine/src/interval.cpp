#include "agentforge/provenance/interval.hpp"

#include <algorithm>

namespace agentforge::provenance {
namespace {

using evidence::UtcTime;

constexpr std::uint64_t kMillisecondsPerSecond = 1'000;
constexpr std::int64_t kNanosecondsPerSecond = 1'000'000'000;
constexpr std::int64_t kNanosecondsPerMillisecond = 1'000'000;
/// 0001-01-01T00:00:00Z and 9999-12-31T23:59:59Z, the range that can be written.
constexpr std::int64_t kFirstSecond = -62'135'596'800;
constexpr std::int64_t kLastSecond = 253'402'300'799;

/// Unset when the result cannot be written: then the side has no bound, which is always true.
[[nodiscard]] std::optional<UtcTime> shifted(const UtcTime& time, std::uint64_t milliseconds,
                                             bool is_later) {
  const auto whole = milliseconds / kMillisecondsPerSecond;
  if (whole > static_cast<std::uint64_t>(kLastSecond - kFirstSecond)) {
    return std::nullopt;
  }
  const auto sign = is_later ? 1 : -1;
  auto seconds = time.seconds + (sign * static_cast<std::int64_t>(whole));
  auto nanoseconds = static_cast<std::int64_t>(time.nanoseconds) +
                     (sign * static_cast<std::int64_t>(milliseconds % kMillisecondsPerSecond) *
                      kNanosecondsPerMillisecond);
  if (nanoseconds < 0) {
    nanoseconds += kNanosecondsPerSecond;
    --seconds;
  } else if (nanoseconds >= kNanosecondsPerSecond) {
    nanoseconds -= kNanosecondsPerSecond;
    ++seconds;
  }
  if (seconds < kFirstSecond || seconds > kLastSecond) {
    return std::nullopt;
  }
  return UtcTime{.seconds = seconds, .nanoseconds = static_cast<std::uint32_t>(nanoseconds)};
}

[[nodiscard]] Interval around(const UtcTime& time, std::uint64_t milliseconds, TimeBasis basis) {
  return {.from = shifted(time, milliseconds, false),
          .to = shifted(time, milliseconds, true),
          .basis = basis};
}

}  // namespace

std::string_view to_string(Standing standing) noexcept {
  switch (standing) {
    case Standing::verified:
      return "verified";
    case Standing::unverifiable:
      return "unverifiable";
    case Standing::excluded:
      break;
  }
  return "excluded";
}

std::string_view to_string(TimeBasis basis) noexcept {
  switch (basis) {
    case TimeBasis::event_time:
      return "event_time";
    case TimeBasis::observed_time:
      return "observed_time";
    case TimeBasis::assumed_skew:
      return "assumed_skew";
    case TimeBasis::none:
      break;
  }
  return "none";
}

Interval interval_of(const Record& record, std::optional<std::uint64_t> assumed_skew_ms) {
  if (record.event_time.has_value() && record.event_uncertainty_ms.has_value()) {
    return around(*record.event_time, *record.event_uncertainty_ms, TimeBasis::event_time);
  }
  if (assumed_skew_ms.has_value()) {
    if (record.event_time.has_value()) {
      return around(*record.event_time, *assumed_skew_ms, TimeBasis::assumed_skew);
    }
    if (record.observed_time.has_value()) {
      // Never narrower than what the source itself states about its clock.
      const auto distance = std::max(*assumed_skew_ms, record.observed_uncertainty_ms.value_or(0));
      return around(*record.observed_time, distance, TimeBasis::assumed_skew);
    }
  }
  if (record.observed_time.has_value() && record.observed_uncertainty_ms.has_value()) {
    return {.from = std::nullopt,
            .to = shifted(*record.observed_time, *record.observed_uncertainty_ms, true),
            .basis = TimeBasis::observed_time};
  }
  return {};
}

}  // namespace agentforge::provenance
