#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/provenance/coverage.hpp"
#include "agentforge/provenance/interval.hpp"
#include "agentforge/provenance/record.hpp"

namespace agentforge::provenance {

struct TimelineOptions {
  /// For records whose time has no bound. The timeline then says that it rests on an assumption.
  std::optional<std::uint64_t> assume_max_skew_ms;
  std::size_t max_records = 1'000'000;
};

/// What orders the entries of a lane.
enum class LaneOrder : std::uint8_t {
  monotonic_time,  // One collector on one boot: its monotonic clock.
  sequence,        // Records without that clock: the numbers of one stream.
};

/// Entries whose order is proven without UTC.
struct Lane {
  LaneOrder order = LaneOrder::monotonic_time;
  std::optional<std::string> collector_id;
  std::optional<std::string> boot_id;
  /// Of a lane ordered by sequence.
  std::optional<StreamId> stream;
  std::size_t entries = 0;
  /// How often a stream numbered two neighbours of this lane the other way round. The clock counts.
  std::uint64_t numbered_otherwise = 0;
  /// The bounds of two entries contradict their proven order. So at least one bound is wrong, and
  /// none of this lane is used.
  bool has_contradictory_bounds = false;
};

struct Entry {
  const Record* record = nullptr;
  std::size_t lane = 0;
  /// Its own statement.
  Interval stated;
  /// What the lane adds to it: nothing later in the lane can have happened earlier.
  std::optional<evidence::UtcTime> not_before;
  std::optional<evidence::UtcTime> not_after;
  /// Positions in the list of the last entries of other lanes that are proven to be earlier. Only
  /// where this says more than the entry before in the same lane does.
  std::vector<std::size_t> after;
};

/// A part of the list in which the evidence cannot decide the order of every pair.
struct UndecidedGroup {
  std::size_t first = 0;
  std::size_t last = 0;
  bool has_open_bounds = false;
};

struct Timeline {
  std::vector<Lane> lanes;
  /// One order that agrees with the evidence, and not the only one.
  std::vector<Entry> entries;
  std::vector<UndecidedGroup> undecided;
  std::vector<const Record*> excluded;
  std::vector<Annotation> annotations;
  std::optional<std::uint64_t> assumed_skew_ms;
};

enum class Order : std::uint8_t { before, after, undecided };
/// The proven order of two entries: in one lane by the lane, in different ones when all that is
/// possible for the one ends before anything possible for the other begins. Entries of one lane
/// with the same clock value are undecided.
[[nodiscard]] Order order_of(const Timeline& timeline, std::size_t left, std::size_t right);

/// The same records give the same timeline in whatever order they come. The entries point into the
/// input. Fails with invalid_argument above the limit.
[[nodiscard]] evidence::Result<Timeline> build_timeline(const Input& input,
                                                        const TimelineOptions& options = {});

/// The document of timeline.v1.
[[nodiscard]] evidence::JsonValue timeline_to_json(const Timeline& timeline, const Input& input);

}  // namespace agentforge::provenance
