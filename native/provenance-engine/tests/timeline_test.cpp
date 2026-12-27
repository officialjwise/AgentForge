#include "agentforge/provenance/timeline.hpp"

#include <algorithm>
#include <map>
#include <optional>
#include <string>
#include <string_view>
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

/// A source numbers its records in some order, and nothing says that it is the order of the events.
TEST(TimelineTest, WithoutAClockTheNumbersOfAStreamProveNoOrder) {
  Sensor sensor;
  sensor.exec(1, std::nullopt, 10);
  sensor.exec(2, 1).monotonic_ns.reset();
  sensor.exec(3, 1).monotonic_ns.reset();
  const auto input = input_of(sensor.records);
  const auto timeline = timeline_of(input);
  ASSERT_EQ(timeline.lanes.size(), 2U);
  EXPECT_EQ(timeline.lanes.back().order, LaneOrder::numbering);
  EXPECT_EQ(order(timeline, "evd_a_1002", "evd_a_1003"), Order::undecided);
  EXPECT_EQ(order(timeline, "evd_a_1001", "evd_a_1002"), Order::undecided);

  // Their own times do, also against the numbers, and no neighbour narrows them.
  happened(sensor.records[1], 100, 10);
  happened(sensor.records[2], 0, 10);
  const auto timed_input = input_of(sensor.records);
  const auto timed = timeline_of(timed_input);
  EXPECT_EQ(order(timed, "evd_a_1003", "evd_a_1002"), Order::before);
  const auto& later = timed.entries[place(timed, "evd_a_1002")];
  EXPECT_EQ(later.not_before, later.stated.from);
  EXPECT_EQ(later.after, std::vector<std::size_t>{place(timed, "evd_a_1003")});
  EXPECT_FALSE(timed.lanes.back().has_contradictory_bounds);
}

TEST(TimelineTest, AnUnverifiableRecordMovesNoBoundOfAVerifiedOne) {
  Sensor here("a");
  happened(here.exec(1, std::nullopt, 10), 0, 100);
  here.exec(2, 1, 20);
  auto& liar = here.exec(3, 1, 15);
  Sensor elsewhere("b", kBootB);
  happened(elsewhere.exec(1, std::nullopt), 60, 100);
  // Between the two by the clock it claims, and long after everything by its time.
  for (const std::int64_t claimed : {-1'000, 5, 1'000}) {
    happened(liar, claimed, 1);
    liar.standing = Standing::unverifiable;
    const auto input = input_of(here, elsewhere);
    const auto timeline = timeline_of(input);
    ASSERT_EQ(timeline.lanes.size(), 3U);
    EXPECT_FALSE(timeline.lanes[0].has_contradictory_bounds);
    const auto& second = timeline.entries[place(timeline, "evd_a_1002")];
    EXPECT_EQ(second.not_before, testing::utc("2026-03-01T11:59:59.9Z"));
    EXPECT_FALSE(second.not_after.has_value());
    // The other machine names the verified one only.
    const auto& last = timeline.entries[place(timeline, "evd_b_1001")];
    EXPECT_EQ(last.after, std::vector<std::size_t>{place(timeline, "evd_a_1001")});
  }
}

/// The bound of a neighbour can be an assumption, also where the entry has a time of its own.
TEST(TimelineTest, AnAssumedBoundSaysSoWhereverItGoes) {
  Sensor sensor;
  happened(sensor.exec(1, std::nullopt, 10), 0, 50'000);
  happened(sensor.exec(2, 1, 20), 1, std::nullopt);
  sensor.exec(3, 1, 30);
  const auto input = input_of(sensor.records);
  for (const auto& entry : timeline_of(input).entries) {
    EXPECT_FALSE(entry.rests_on_assumption);
  }
  const auto assumed = timeline_of(input, {.assume_max_skew_ms = 100});
  const auto& first = assumed.entries[place(assumed, "evd_a_1001")];
  EXPECT_EQ(first.stated.basis, TimeBasis::event_time);
  EXPECT_EQ(first.not_after, testing::utc("2026-03-01T12:00:01.1Z"));
  EXPECT_TRUE(first.rests_on_assumption);
  EXPECT_TRUE(assumed.entries[place(assumed, "evd_a_1003")].rests_on_assumption);

  // It is not marked where the assumption changes nothing.
  sensor.records.front().event_uncertainty_ms = 10;
  const auto narrow_input = input_of(sensor.records);
  const auto narrow = timeline_of(narrow_input, {.assume_max_skew_ms = 100'000});
  EXPECT_FALSE(narrow.entries[place(narrow, "evd_a_1001")].rests_on_assumption);
}

TEST(TimelineTest, TooManyLanesAreRefused) {
  Sensor here("a");
  here.exec(1, std::nullopt);
  Sensor elsewhere("b", kBootB);
  elsewhere.exec(1, std::nullopt);
  const auto input = input_of(here, elsewhere);
  EXPECT_FALSE(build_timeline(input, {.assume_max_skew_ms = std::nullopt, .max_lanes = 1}));
  EXPECT_TRUE(build_timeline(input, {.assume_max_skew_ms = std::nullopt, .max_lanes = 2}));
}

TEST(TimelineTest, TwoStreamsAtTheSameMomentHaveNoOrder) {
  Sensor sensor;
  sensor.exec(1, std::nullopt, 10);
  sensor.exec(2, 1, 10).stream.epoch = 2;
  sensor.exec(3, 1, 10);
  const auto input = input_of(sensor.records);
  const auto timeline = timeline_of(input);
  EXPECT_EQ(timeline.lanes.front().same_moment, 1U);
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
  EXPECT_FALSE(build_timeline(input_of(Sensor().records),
                              {.assume_max_skew_ms = std::nullopt, .max_records = 0})
                   .value()
                   .lanes.size());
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
        if (numbers.below(12) == 0) {
          record.monotonic_ns.reset();
        }
        if (numbers.below(6) == 0) {
          record.standing = Standing::unverifiable;
        }
      }
      records.insert(records.end(), sensor.records.begin(), sensor.records.end());
    }
    return input_of(std::move(records));
  }
  static bool has_clock(const Timeline& timeline, const Entry& entry) {
    return timeline.lanes[entry.lane].order == LaneOrder::monotonic_time;
  }
  /// The definition: a is before b when some entry of a's lane, not earlier than a, ends before
  /// some entry of b's lane, not later than b, begins. Without a clock only a and b count.
  static bool is_proven(const Timeline& timeline, std::size_t a, std::size_t b) {
    const auto& entries = timeline.entries;
    const auto usable = [&](std::size_t index) {
      return !timeline.lanes[entries[index].lane].has_contradictory_bounds;
    };
    if (!usable(a) || !usable(b)) {
      return false;
    }
    for (std::size_t later = a; later < entries.size(); ++later) {
      const bool speaks_for_a =
          later == a || (entries[later].lane == entries[a].lane && has_clock(timeline, entries[a]));
      if (!speaks_for_a || !entries[later].stated.to.has_value()) {
        continue;
      }
      for (std::size_t earlier = 0; earlier <= b; ++earlier) {
        const bool speaks_for_b = earlier == b || (entries[earlier].lane == entries[b].lane &&
                                                   has_clock(timeline, entries[b]));
        if (speaks_for_b && entries[earlier].stated.from.has_value() &&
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
        if (timeline.entries[left].lane == timeline.entries[right].lane &&
            has_clock(timeline, timeline.entries[left])) {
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
      const bool has_clock = std::string_view(name) != "c";
      auto moment = 10'000 + numbers.below(4'000);
      for (int index = 1; index <= 5; ++index) {
        // The one without a clock numbers its records in any order.
        moment = has_clock ? moment + 1 + numbers.below(1'500) : 10'000 + numbers.below(9'000);
        auto& record = sensor.exec(index, std::nullopt, moment * 1'000'000);
        truth[record.evidence_id] = moment;
        if (!has_clock) {
          record.monotonic_ns.reset();
        }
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
  EXPECT_GT(proven, 300U * 20U) << "more than the order within the two lanes with a clock";
  EXPECT_GT(proven_by_assumption, 300U * 20U);
}

/// Whatever somebody adds who holds no trusted key, nothing that is said about verified records
/// changes.
TEST_F(RandomTimelines, SayTheSameAboutVerifiedRecordsWithAndWithoutOthers) {
  const auto about_verified = [](const Timeline& timeline) {
    const auto id = [&](std::size_t index) { return timeline.entries[index].record->evidence_id; };
    const auto moment = [](const std::optional<UtcTime>& time) {
      return time.has_value() ? evidence::format_utc(*time) : std::string("open");
    };
    std::string text;
    for (const auto& entry : timeline.entries) {
      if (entry.record->standing != Standing::verified) {
        continue;
      }
      text += entry.record->evidence_id + " " + std::to_string(entry.lane) + " " +
              moment(entry.not_before) + " " + moment(entry.not_after) + " " +
              std::to_string(static_cast<int>(entry.rests_on_assumption));
      for (const auto earlier : entry.after) {
        text += " " + id(earlier);
      }
      text += "\n";
    }
    for (const auto& lane : timeline.lanes) {
      if (lane.is_verified) {
        text += std::to_string(lane.entries) + " " + std::to_string(lane.numbered_otherwise) + " " +
                std::to_string(static_cast<int>(lane.has_contradictory_bounds)) + "\n";
      }
    }
    for (const auto& part : timeline.undecided_among_verified) {
      text += id(part.first) + " to " + id(part.last) + " " +
              std::to_string(static_cast<int>(part.has_open_bounds)) + "\n";
    }
    return text;
  };
  testing::Numbers numbers(11);
  std::size_t others = 0;
  for (int round = 0; round < 400; ++round) {
    const auto input = random_input(numbers);
    auto verified_alone = input;
    others += std::erase_if(verified_alone.records, [](const Record& record) {
      return record.standing != Standing::verified;
    });
    for (const auto& options : {TimelineOptions{}, TimelineOptions{.assume_max_skew_ms = 2'000}}) {
      ASSERT_EQ(about_verified(timeline_of(input, options)),
                about_verified(timeline_of(verified_alone, options)))
          << round;
    }
  }
  EXPECT_GT(others, 400U);
}

/// `after` names of each other lane the proven one that ends last, and leaves out what is already
/// said.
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
        const bool is_weaker =
            timeline.lanes[entry.lane].is_verified && !timeline.lanes[lane].is_verified;
        const bool is_ordered_by_clock = lane == entry.lane && has_clock(timeline, entry);
        for (std::size_t other = 0; other < timeline.entries.size(); ++other) {
          const auto& candidate = timeline.entries[other];
          if (candidate.lane != lane || is_weaker || is_ordered_by_clock ||
              order_of(timeline, other, index) != Order::before) {
            continue;
          }
          // The one that ends last, and the later one in the list of two that end together.
          if (last == 0 || *candidate.not_after >= *timeline.entries[last - 1].not_after) {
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
