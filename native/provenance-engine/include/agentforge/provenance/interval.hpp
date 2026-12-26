#pragma once

#include <cstdint>
#include <optional>
#include <string_view>

#include "agentforge/evidence/time.hpp"
#include "agentforge/provenance/record.hpp"

namespace agentforge::provenance {

/// What an interval in UTC rests on.
enum class TimeBasis : std::uint8_t {
  none,           // No time is known, or no bound on its error.
  event_time,     // When it happened, by the source.
  observed_time,  // When the source observed it. It happened then or earlier.
  assumed_skew,   // A distance from the stated time that the reader assumed.
};
[[nodiscard]] std::string_view to_string(TimeBasis basis) noexcept;

/// A side that is not set has no bound.
struct Interval {
  std::optional<evidence::UtcTime> from;
  std::optional<evidence::UtcTime> to;
  TimeBasis basis = TimeBasis::none;

  [[nodiscard]] bool is_bounded() const noexcept { return from.has_value() && to.has_value(); }
};

/// The interval that the record's own times state for the moment when it happened. The time of an
/// observation bounds it from above only: how long the event had waited is not stated. A missing
/// bound is never read as no error. The reader can assume a distance for everything that no bound
/// of the source covers.
[[nodiscard]] Interval interval_of(const Record& record,
                                   std::optional<std::uint64_t> assumed_skew_ms = std::nullopt);

}  // namespace agentforge::provenance
