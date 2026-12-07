#include "agentforge/sensor/sequence.hpp"

#include <cstdint>
#include <limits>
#include <vector>

#include <gtest/gtest.h>

#include "sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

StreamKey stream(std::uint64_t epoch = 1) {
  return StreamKey{std::string{test::kCollector}, test::boot(1), epoch};
}

SequenceClass classify(SequenceTracker& tracker, const StreamKey& key, std::uint64_t value) {
  const auto observed = tracker.observe(key, value);
  EXPECT_TRUE(observed.has_value());
  return observed.has_value() ? observed.value().classification : SequenceClass::invalid;
}

TEST(StreamSequencer, StartsAtOneWithoutGaps) {
  StreamSequencer sequencer(stream());
  EXPECT_FALSE(sequencer.last().has_value());
  for (std::uint64_t expected = 1; expected <= 100; ++expected) {
    const auto next = sequencer.next();
    ASSERT_TRUE(next.has_value());
    EXPECT_EQ(next.value(), expected);
  }
  EXPECT_EQ(sequencer.last(), 100U);
}

TEST(StreamSequencer, NeverWraps) {
  constexpr auto kMax = std::numeric_limits<std::uint64_t>::max();
  StreamSequencer sequencer(stream(), kMax - 1);
  const auto last = sequencer.next();
  ASSERT_TRUE(last.has_value());
  EXPECT_EQ(last.value(), kMax);
  for (int attempt = 0; attempt < 3; ++attempt) {
    const auto exhausted = sequencer.next();
    ASSERT_FALSE(exhausted.has_value());
    EXPECT_EQ(exhausted.error().code, ErrorCode::sequence_exhausted);
  }
  EXPECT_EQ(sequencer.last(), kMax);
}

TEST(SequenceTracker, InOrder) {
  SequenceTracker tracker;
  for (std::uint64_t value = 1; value <= 5; ++value) {
    EXPECT_EQ(classify(tracker, stream(), value), SequenceClass::in_order);
  }
  EXPECT_EQ(tracker.highest(stream()), 5U);
  EXPECT_TRUE(tracker.open_gaps(stream()).empty());
  EXPECT_EQ(tracker.counters().in_order, 5U);
}

TEST(SequenceTracker, GapThenLateArrivalsCloseIt) {
  SequenceTracker tracker;
  EXPECT_EQ(classify(tracker, stream(), 1), SequenceClass::in_order);
  const auto gap = tracker.observe(stream(), 6);
  ASSERT_TRUE(gap.has_value());
  EXPECT_EQ(gap.value().classification, SequenceClass::gap);
  EXPECT_EQ(gap.value().missing, (SequenceRange{2, 5}));
  EXPECT_EQ(tracker.open_gaps(stream()), (std::vector<SequenceRange>{{2, 5}}));

  EXPECT_EQ(classify(tracker, stream(), 3), SequenceClass::out_of_order);
  EXPECT_EQ(tracker.open_gaps(stream()), (std::vector<SequenceRange>{{2, 2}, {4, 5}}));
  EXPECT_EQ(classify(tracker, stream(), 3), SequenceClass::duplicate);
  EXPECT_EQ(classify(tracker, stream(), 2), SequenceClass::out_of_order);
  EXPECT_EQ(classify(tracker, stream(), 5), SequenceClass::out_of_order);
  EXPECT_EQ(classify(tracker, stream(), 4), SequenceClass::out_of_order);
  EXPECT_TRUE(tracker.open_gaps(stream()).empty());
  EXPECT_EQ(classify(tracker, stream(), 7), SequenceClass::in_order);

  const auto& counters = tracker.counters();
  EXPECT_EQ(counters.gaps, 1U);
  EXPECT_EQ(counters.missing, 4U);
  EXPECT_EQ(counters.out_of_order, 4U);
  EXPECT_EQ(counters.duplicates, 1U);
}

TEST(SequenceTracker, DuplicatesAndZero) {
  SequenceTracker tracker;
  EXPECT_EQ(classify(tracker, stream(), 1), SequenceClass::in_order);
  EXPECT_EQ(classify(tracker, stream(), 1), SequenceClass::duplicate);
  EXPECT_EQ(classify(tracker, stream(), 0), SequenceClass::invalid);
  EXPECT_EQ(tracker.counters().invalid, 1U);
}

TEST(SequenceTracker, FirstNumberAboveOneIsAGap) {
  SequenceTracker tracker;
  const auto observed = tracker.observe(stream(), 4);
  ASSERT_TRUE(observed.has_value());
  EXPECT_EQ(observed.value().classification, SequenceClass::gap);
  EXPECT_EQ(observed.value().missing, (SequenceRange{1, 3}));
}

TEST(SequenceTracker, StreamsAreIndependent) {
  SequenceTracker tracker;
  EXPECT_EQ(classify(tracker, stream(1), 1), SequenceClass::in_order);
  EXPECT_EQ(classify(tracker, stream(1), 2), SequenceClass::in_order);
  // A new epoch (restart) or boot starts again at 1: not a duplicate of epoch 1.
  EXPECT_EQ(classify(tracker, stream(2), 1), SequenceClass::in_order);
  const StreamKey other_boot{std::string{test::kCollector}, test::boot(2), 1};
  EXPECT_EQ(classify(tracker, other_boot, 1), SequenceClass::in_order);
  EXPECT_EQ(tracker.highest(stream(1)), 2U);
  EXPECT_EQ(tracker.highest(stream(2)), 1U);
  EXPECT_FALSE(tracker.highest(stream(9)).has_value());
}

TEST(SequenceTracker, OpenGapsAreBoundedAndForgottenOnesAreStale) {
  SequenceTracker tracker(2);
  // Gaps {2}, {4}, {6}: the oldest is forgotten when the third opens.
  for (const std::uint64_t value : {1U, 3U, 5U, 7U}) {
    static_cast<void>(tracker.observe(stream(), value));
  }
  EXPECT_EQ(tracker.open_gaps(stream()), (std::vector<SequenceRange>{{4, 4}, {6, 6}}));
  EXPECT_EQ(tracker.counters().forgotten_ranges, 1U);
  EXPECT_EQ(classify(tracker, stream(), 2), SequenceClass::stale);
  EXPECT_EQ(classify(tracker, stream(), 1), SequenceClass::stale);
  EXPECT_EQ(classify(tracker, stream(), 4), SequenceClass::out_of_order);
  EXPECT_EQ(classify(tracker, stream(), 3), SequenceClass::duplicate);
}

TEST(SequenceTracker, StreamLimit) {
  SequenceTracker tracker(16, 2);
  EXPECT_TRUE(tracker.observe(stream(1), 1).has_value());
  EXPECT_TRUE(tracker.observe(stream(2), 1).has_value());
  const auto third = tracker.observe(stream(3), 1);
  ASSERT_FALSE(third.has_value());
  EXPECT_EQ(third.error().code, ErrorCode::capacity_exceeded);
  EXPECT_TRUE(tracker.observe(stream(1), 2).has_value());
}

TEST(SequenceTracker, LargeValuesDoNotOverflow) {
  constexpr auto kMax = std::numeric_limits<std::uint64_t>::max();
  SequenceTracker tracker;
  const auto observed = tracker.observe(stream(), kMax);
  ASSERT_TRUE(observed.has_value());
  EXPECT_EQ(observed.value().missing, (SequenceRange{1, kMax - 1}));
  EXPECT_EQ(tracker.counters().missing, kMax - 1);
  EXPECT_EQ(classify(tracker, stream(), kMax), SequenceClass::duplicate);
}

TEST(SequenceClassNames, Match) {
  for (std::size_t index = 0; index < kSequenceClassNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<SequenceClass>(index)), kSequenceClassNames[index]);
  }
}

}  // namespace
}  // namespace agentforge::sensor
