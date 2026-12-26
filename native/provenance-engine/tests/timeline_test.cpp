#include "agentforge/provenance/timeline.hpp"

#include <algorithm>
#include <map>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "records.hpp"

namespace agentforge::provenance {
namespace {

using evidence::UtcTime;
using testing::input_of;
using testing::kBootB;
using testing::Sensor;

[[nodiscard]] Timeline timeline_of(const Input& input, const TimelineOptions& options = {}) {
  auto timeline = build_timeline(input, options);
  EXPECT_TRUE(timeline);
  return std::move(timeline).value();
}
/// Seconds after noon, with a bound in milliseconds.
void happened(Record& record, std::int64_t seconds, std::optional<std::uint64_t> bound_ms) {
  auto time = testing::utc("2026-03-01T12:00:00Z");
  time.seconds += seconds;
  record.event_time = time;
  record.event_uncertainty_ms = bound_ms;
}
[[nodiscard]] std::size_t place(const Timeline& timeline, std::string_view evidence_id) {
  const auto found = std::ranges::find_if(timeline.entries, [&](const Entry& entry) {
    return entry.record->evidence_id == evidence_id;
  });
  EXPECT_NE(found, timeline.entries.end()) << evidence_id;
  return static_cast<std::size_t>(found - timeline.entries.begin());
}
[[nodiscard]] Order order(const Timeline& timeline, std::string_view left, std::string_view right) {
  return order_of(timeline, place(timeline, left), place(timeline, right));
}

TEST(TimelineTest, OneCollectorOrdersItsRecordsByItsClock) {
  Sensor sensor;
  sensor.exec(1, std::nullopt, 300);
  sensor.exec(2, 1, 100);  // Written later, and it happened earlier.
  sensor.exec(3, 1, 200);
  const auto input = input_of(sensor.records);
  const auto timeline = timeline_of(input);
  ASSERT_EQ(timeline.lanes.size(), 1U);
  EXPECT_EQ(timeline.lanes.front().numbered_otherwise, 1U);
  EXPECT_EQ(order(timeline, "evd_a_1002", "evd_a_1003"), Order::before);
  EXPECT_EQ(order(timeline, "evd_a_1001", "evd_a_1003"), Order::after);
  EXPECT_TRUE(timeline.undecided.empty());
}

TEST(TimelineTest, WithoutABoundTwoMachinesHaveNoOrder) {
  Sensor here("a");
  happened(here.exec(1, std::nullopt), 0, std::nullopt);
  Sensor elsewhere("b", kBootB);
  happened(elsewhere.exec(1, std::nullopt), 3'600, std::nullopt);
  const auto input = input_of(here, elsewhere);
  const auto timeline = timeline_of(input);
  EXPECT_EQ(order(timeline, "evd_a_1001", "evd_b_1001"), Order::undecided);
  ASSERT_EQ(timeline.undecided.size(), 1U);
  EXPECT_TRUE(timeline.undecided.front().has_open_bounds);

  // An assumption decides it, and the document says that it is one.
  const auto assumed = timeline_of(input, {.assume_max_skew_ms = 1'000});
  EXPECT_EQ(order(assumed, "evd_a_1001", "evd_b_1001"), Order::before);
  EXPECT_EQ(assumed.entries.front().stated.basis, TimeBasis::assumed_skew);
  const auto document = timeline_to_json(assumed, input);
  EXPECT_EQ(testing::text(*document.find("assumptions")), R"({"max_skew_ms":"1000"})");
  EXPECT_EQ(testing::text(*timeline_to_json(timeline, input).find("assumptions")),
            R"({"max_skew_ms":null})");
}

TEST(TimelineTest, AcrossMachinesOnlySeparateIntervalsHaveAnOrder) {
  const auto between = [](std::uint64_t bound_ms) {
    Sensor here("a");
    happened(here.exec(1, std::nullopt), 0, bound_ms);
    Sensor elsewhere("b", kBootB);
    happened(elsewhere.exec(1, std::nullopt), 2, bound_ms);
    const auto input = input_of(here, elsewhere);
    const auto timeline = timeline_of(input);
    EXPECT_EQ(timeline.undecided.empty(),
              order(timeline, "evd_a_1001", "evd_b_1001") != Order::undecided);
    return order(timeline, "evd_a_1001", "evd_b_1001");
  };
  EXPECT_EQ(between(999), Order::before);
  EXPECT_EQ(between(1'000), Order::undecided);  // They touch.
  EXPECT_EQ(between(5'000), Order::undecided);
}

/// What a lane proves reaches records that have no time of their own.
TEST(TimelineTest, NeighboursInALaneBoundARecordWithoutATime) {
  Sensor here("a");
  happened(here.exec(1, std::nullopt, 10), 0, 100);
  here.exec(2, 1, 20);
  happened(here.exec(3, 1, 30), 10, 100);
  Sensor elsewhere("b", kBootB);
  happened(elsewhere.exec(1, std::nullopt), 60, 100);
  const auto input = input_of(here, elsewhere);
  const auto timeline = timeline_of(input);
  const auto& middle = timeline.entries[place(timeline, "evd_a_1002")];
  EXPECT_EQ(middle.stated.basis, TimeBasis::none);
  EXPECT_EQ(middle.not_before, testing::utc("2026-03-01T11:59:59.9Z"));
  EXPECT_EQ(middle.not_after, testing::utc("2026-03-01T12:00:10.1Z"));
  EXPECT_EQ(order(timeline, "evd_a_1002", "evd_b_1001"), Order::before);
  const auto& last = timeline.entries[place(timeline, "evd_b_1001")];
  EXPECT_EQ(last.after, std::vector<std::size_t>{place(timeline, "evd_a_1003")});
}

/// A clock that contradicts its own collector orders nothing on another machine.
TEST(TimelineTest, ContradictoryBoundsAreNotUsed) {
  Sensor here("a");
  happened(here.exec(1, std::nullopt, 10), 100, 10);
  happened(here.exec(2, 1, 20), 0, 10);
  Sensor elsewhere("b", kBootB);
  happened(elsewhere.exec(1, std::nullopt), 5'000, 10);
  const auto input = input_of(here, elsewhere);
  const auto timeline = timeline_of(input);
  EXPECT_TRUE(timeline.lanes.front().has_contradictory_bounds);
  EXPECT_FALSE(timeline.lanes.back().has_contradictory_bounds);
  EXPECT_EQ(order(timeline, "evd_a_1001", "evd_a_1002"), Order::before);
  EXPECT_EQ(order(timeline, "evd_a_1002", "evd_b_1001"), Order::undecided);
}

/// An event can wait before anybody sees it, so the time of the observation is only the latest.
TEST(TimelineTest, AnObservationBoundsTheEventFromAboveOnly) {
  Sensor sensor;
  auto& record = sensor.exec(1, std::nullopt);
  record.observed_time = testing::utc("2026-03-01T12:00:00Z");
  record.observed_uncertainty_ms = 5;
  record.event_time = testing::utc("2026-03-01T11:00:00Z");  // Without a bound.
  const auto interval = interval_of(record);
  EXPECT_EQ(interval.basis, TimeBasis::observed_time);
  EXPECT_FALSE(interval.from.has_value());
  EXPECT_EQ(interval.to, testing::utc("2026-03-01T12:00:00.005Z"));
  EXPECT_EQ(interval_of(record, 1'000).from, testing::utc("2026-03-01T10:59:59Z"));
  record.event_uncertainty_ms = 7;
  EXPECT_EQ(interval_of(record).basis, TimeBasis::event_time);
}

/// It happened before the other one, or it was only seen later: nothing says which.
TEST(TimelineTest, WhatWasSeenLaterIsNotProvenToHaveHappenedLater) {
  Sensor here("a");
  happened(here.exec(1, std::nullopt), 0, 5);
  Sensor elsewhere("b", kBootB);
  auto& seen = elsewhere.exec(1, std::nullopt);
  seen.observed_time = testing::utc("2026-03-01T12:01:00Z");
  seen.observed_uncertainty_ms = 5;
  const auto input = input_of(here, elsewhere);
  EXPECT_EQ(order(timeline_of(input), "evd_a_1001", "evd_b_1001"), Order::undecided);

  // The reader can say how long it waited at most.
  const auto assumed = timeline_of(input, {.assume_max_skew_ms = 1'000});
  EXPECT_EQ(order(assumed, "evd_a_1001", "evd_b_1001"), Order::before);
  EXPECT_EQ(assumed.entries.back().stated.basis, TimeBasis::assumed_skew);

  // What was seen before the other thing happened did happen before it.
  seen.observed_time = testing::utc("2026-03-01T11:59:00Z");
  const auto earlier = input_of(here, elsewhere);
  EXPECT_EQ(order(timeline_of(earlier), "evd_b_1001", "evd_a_1001"), Order::before);
}

TEST(TimelineTest, AnAssumptionNeverNarrowsWhatTheSourceStates) {
  Sensor sensor;
  auto& record = sensor.exec(1, std::nullopt);
  record.observed_time = testing::utc("2026-03-01T12:00:00Z");
  record.observed_uncertainty_ms = 5'000;
  EXPECT_EQ(interval_of(record, 10).from, testing::utc("2026-03-01T11:59:55Z"));
  happened(record, 0, 5'000);
  EXPECT_EQ(interval_of(record, 10).basis, TimeBasis::event_time);
  EXPECT_EQ(interval_of(record, 10).to, testing::utc("2026-03-01T12:00:05Z"));
}

TEST(TimelineTest, ABoundBeyondTheCalendarIsNoBound) {
  Sensor sensor;
  auto& record = sensor.exec(1, std::nullopt);
  happened(record, 0, 9'007'199'254'740'991);
  EXPECT_FALSE(interval_of(record).from.has_value());
  EXPECT_FALSE(interval_of(record).to.has_value());
  record.event_time = testing::utc("0001-01-01T00:00:00Z");
  record.event_uncertainty_ms = 1;
  EXPECT_FALSE(interval_of(record).from.has_value());
  EXPECT_EQ(interval_of(record).to, testing::utc("0001-01-01T00:00:00.001Z"));
}

TEST(TimelineTest, WithoutAClockAStreamIsALaneOfItsOwn) {
  Sensor sensor;
  sensor.exec(1, std::nullopt, 10);
  sensor.exec(2, 1).monotonic_ns.reset();
  sensor.exec(3, 1).monotonic_ns.reset();
  const auto input = input_of(sensor.records);
  const auto timeline = timeline_of(input);
  ASSERT_EQ(timeline.lanes.size(), 2U);
  EXPECT_EQ(timeline.lanes.back().order, LaneOrder::sequence);
  EXPECT_EQ(order(timeline, "evd_a_1002", "evd_a_1003"), Order::before);
  EXPECT_EQ(order(timeline, "evd_a_1001", "evd_a_1002"), Order::undecided);
}

TEST(TimelineTest, TwoStreamsAtTheSameMomentHaveNoOrder) {
  Sensor sensor;
  sensor.exec(1, std::nullopt, 10);
  sensor.exec(2, 1, 10).stream.epoch = 2;
  sensor.exec(3, 1, 10);
  const auto input = input_of(sensor.records);
  const auto timeline = timeline_of(input);
  EXPECT_EQ(order(timeline, "evd_a_1001", "evd_a_1002"), Order::undecided);
  EXPECT_EQ(order(timeline, "evd_a_1001", "evd_a_1003"), Order::before);
}

TEST(TimelineTest, ExcludedRecordsAreListedAndHaveNoPlace) {
  Sensor sensor;
  sensor.exec(1, std::nullopt);
  sensor.exec(2, 1).standing = Standing::excluded;
  const auto input = input_of(sensor.records);
  const auto timeline = timeline_of(input);
  EXPECT_EQ(timeline.entries.size(), 1U);
  EXPECT_EQ(testing::text(*timeline_to_json(timeline, input).find("excluded_evidence_ids")),
            R"(["evd_a_1002"])");
}

TEST(TimelineTest, NoRecordsGiveAnEmptyTimeline) {
  const auto input = input_of({});
  const auto timeline = timeline_of(input);
  EXPECT_TRUE(timeline.entries.empty());
  EXPECT_TRUE(timeline.undecided.empty());
  EXPECT_FALSE(build_timeline(input_of(Sensor().records), {.max_records = 0}).value().lanes.size());
}

/// Random clocks on up to four machines, compared with the plain definition of what is proven.
class RandomTimelines : public ::testing::Test {
 protected:
  static Input random_input(testing::Numbers& numbers) {
    std::vector<Record> records;
    const auto machines = 1 + numbers.below(4);
    for (std::uint64_t machine = 0; machine < machines; ++machine) {
      Sensor sensor(std::string(1, static_cast<char>('a' + machine)));
      const auto count = 1 + numbers.below(7);
      std::uint64_t clock = 0;
      const auto start = static_cast<std::int64_t>(numbers.below(40));
      for (std::uint64_t index = 0; index < count; ++index) {
        clock += 1 + numbers.below(9);
        auto& record = sensor.exec(static_cast<int>(index) + 1, std::nullopt, clock);
        const auto kind = numbers.below(6);
        if (kind != 0) {
          happened(record, start + static_cast<std::int64_t>(clock),
                   kind == 1 ? std::nullopt : std::optional(1 + numbers.below(6'000)));
        }
        if (numbers.below(40) == 0) {
          record.monotonic_ns.reset();
        }
      }
      records.insert(records.end(), sensor.records.begin(), sensor.records.end());
    }
    return input_of(std::move(records));
  }
  /// The definition: a is before b when some entry of a's lane, not earlier than a, ends before
  /// some entry of b's lane, not later than b, begins.
  static bool is_proven(const Timeline& timeline, std::size_t a, std::size_t b) {
    const auto& entries = timeline.entries;
    const auto usable = [&](std::size_t index) {
      return !timeline.lanes[entries[index].lane].has_contradictory_bounds;
    };
    if (entries[a].lane == entries[b].lane || !usable(a) || !usable(b)) {
      return false;
    }
    for (std::size_t later = a; later < entries.size(); ++later) {
      if (entries[later].lane != entries[a].lane || !entries[later].stated.to.has_value()) {
        continue;
      }
      for (std::size_t earlier = 0; earlier <= b; ++earlier) {
        if (entries[earlier].lane == entries[b].lane && entries[earlier].stated.from.has_value() &&
            *entries[later].stated.to < *entries[earlier].stated.from) {
          return true;
        }
      }
    }
    return false;
  }
};

TEST_F(RandomTimelines, ShowExactlyWhatIsProven) {
  testing::Numbers numbers(20'260'301);
  std::size_t proven = 0;
  std::size_t undecided = 0;
  for (int round = 0; round < 400; ++round) {
    auto input = random_input(numbers);
    const auto timeline = timeline_of(input);
    const auto count = timeline.entries.size();
    ASSERT_EQ(count, input.records.size());
    std::vector<std::size_t> group(count, count);
    for (const auto& part : timeline.undecided) {
      std::fill(group.begin() + static_cast<std::ptrdiff_t>(part.first),
                group.begin() + static_cast<std::ptrdiff_t>(part.last) + 1, part.first);
    }
    for (std::size_t left = 0; left < count; ++left) {
      for (std::size_t right = left + 1; right < count; ++right) {
        // The list never contradicts what is proven.
        ASSERT_NE(order_of(timeline, left, right), Order::after) << round;
        if (timeline.entries[left].lane == timeline.entries[right].lane) {
          continue;
        }
        const bool is_before = order_of(timeline, left, right) == Order::before;
        ASSERT_EQ(is_before, is_proven(timeline, left, right)) << round;
        ASSERT_FALSE(is_proven(timeline, right, left)) << round;
        // Whatever is undecided stands in one group.
        ASSERT_TRUE(is_before || (group[left] < count && group[left] == group[right])) << round;
        proven += is_before ? 1U : 0U;
        undecided += is_before ? 0U : 1U;
      }
    }
    const auto once = testing::text(timeline_to_json(timeline, input));
    numbers.shuffle(input.records);
    ASSERT_EQ(testing::text(timeline_to_json(timeline_of(input), input)), once) << round;
  }
  EXPECT_GT(proven, 1'000U);
  EXPECT_GT(undecided, 1'000U);
}

/// Against what really happened, which the engine never sees: clocks are wrong within their bounds,
/// and events wait before somebody observes them. Nothing false may be called proven.
TEST_F(RandomTimelines, NeverProveWhatDidNotHappen) {
  constexpr std::uint64_t kLongestError = 400;  // Milliseconds, like every time here.
  constexpr std::uint64_t kLongestWait = 3'000;
  const auto at = [](std::uint64_t milliseconds) {
    auto time = testing::utc("2026-03-01T12:00:00Z");
    time.seconds += static_cast<std::int64_t>(milliseconds / 1'000);
    time.nanoseconds = static_cast<std::uint32_t>(milliseconds % 1'000 * 1'000'000);
    return time;
  };
  testing::Numbers numbers(41);
  std::size_t proven = 0;
  std::size_t proven_by_assumption = 0;
  for (int round = 0; round < 300; ++round) {
    std::vector<Record> records;
    std::map<std::string, std::uint64_t> truth;
    for (const auto* name : {"a", "b", "c"}) {
      Sensor sensor(name);
      auto moment = 10'000 + numbers.below(4'000);
      for (int index = 1; index <= 5; ++index) {
        moment += 1 + numbers.below(1'500);
        auto& record = sensor.exec(index, std::nullopt, moment * 1'000'000);
        truth[record.evidence_id] = moment;
        const auto bound = 1 + numbers.below(kLongestError);
        const auto wrong = [&](std::uint64_t time) {
          return time - bound + numbers.below(2 * bound);
        };
        if (numbers.below(3) == 0) {
          record.event_time = at(wrong(moment));
          record.event_uncertainty_ms = bound;
        } else {
          record.observed_time = at(wrong(moment + numbers.below(kLongestWait)));
          record.observed_uncertainty_ms =
              numbers.below(4) == 0 ? std::nullopt : std::optional(bound);
        }
      }
      records.insert(records.end(), sensor.records.begin(), sensor.records.end());
    }
    const auto input = input_of(std::move(records));
    const auto false_orders = [&](const TimelineOptions& options, std::size_t& count) {
      const auto timeline = timeline_of(input, options);
      std::size_t wrong = 0;
      for (std::size_t left = 0; left < timeline.entries.size(); ++left) {
        for (std::size_t right = 0; right < timeline.entries.size(); ++right) {
          if (order_of(timeline, left, right) == Order::before) {
            ++count;
            wrong += truth.at(timeline.entries[left].record->evidence_id) >=
                             truth.at(timeline.entries[right].record->evidence_id)
                         ? 1U
                         : 0U;
          }
        }
      }
      for (const auto& lane : timeline.lanes) {
        EXPECT_FALSE(lane.has_contradictory_bounds) << "every bound of this test is true";
      }
      return wrong;
    };
    ASSERT_EQ(false_orders({}, proven), 0U) << round;
    // An assumption that is true proves nothing false either.
    ASSERT_EQ(
        false_orders({.assume_max_skew_ms = kLongestWait + kLongestError}, proven_by_assumption),
        0U)
        << round;
  }
  EXPECT_GT(proven, 300U * 30U) << "more than the order within the three lanes";
  EXPECT_GT(proven_by_assumption, 300U * 30U);
}

/// `after` names the last proven one of each other lane, and leaves out what is already said.
TEST_F(RandomTimelines, NameTheLastProvenEntryOfEveryOtherLane) {
  testing::Numbers numbers(7);
  for (int round = 0; round < 200; ++round) {
    const auto input = random_input(numbers);
    const auto timeline = timeline_of(input);
    std::vector<std::vector<std::size_t>> known(timeline.lanes.size(),
                                                std::vector<std::size_t>(timeline.lanes.size()));
    for (std::size_t index = 0; index < timeline.entries.size(); ++index) {
      const auto& entry = timeline.entries[index];
      for (const auto earlier : entry.after) {
        known[entry.lane][timeline.entries[earlier].lane] = earlier + 1;
      }
      for (std::size_t lane = 0; lane < timeline.lanes.size(); ++lane) {
        std::size_t last = 0;
        for (std::size_t other = 0; other < timeline.entries.size(); ++other) {
          if (lane != entry.lane && timeline.entries[other].lane == lane &&
              order_of(timeline, other, index) == Order::before) {
            last = other + 1;
          }
        }
        ASSERT_EQ(known[entry.lane][lane], last) << round;
      }
    }
  }
}

}  // namespace
}  // namespace agentforge::provenance
