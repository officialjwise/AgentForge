// Seeded property tests: for many generated inputs the invariants of the sequence tracker, the
// bounded queue and the pipeline counters hold. Seeds are fixed, so failures reproduce exactly.

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <set>
#include <thread>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/bounded_queue.hpp"
#include "agentforge/sensor/mock/fault_plan.hpp"
#include "agentforge/sensor/sequence.hpp"
#include "unit/sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

using mock::SplitMix64;

// Delivers 1..n with seeded losses, duplicates and reordering, and checks that the tracker's
// account matches what was actually delivered.
TEST(SensorProperty, TrackerAccountsForEverySequenceNumber) {
  for (std::uint64_t seed = 1; seed <= 200; ++seed) {
    SplitMix64 random(seed);
    const std::uint64_t total = 1 + random.below(300);
    std::vector<std::uint64_t> delivered;
    for (std::uint64_t value = 1; value <= total; ++value) {
      if (random.below(10) == 0) {
        continue;  // lost
      }
      delivered.push_back(value);
      if (random.below(20) == 0) {
        delivered.push_back(value);  // duplicated
      }
    }
    // Local reordering: swap neighbours now and then.
    for (std::size_t index = 1; index < delivered.size(); ++index) {
      if (random.below(8) == 0) {
        std::swap(delivered[index - 1], delivered[index]);
      }
    }
    SequenceTracker tracker(4096);
    const StreamKey key{"c", test::boot(1), 1};
    for (const auto value : delivered) {
      ASSERT_TRUE(tracker.observe(key, value).has_value());
    }
    const std::set<std::uint64_t> unique(delivered.begin(), delivered.end());
    const std::uint64_t highest = unique.empty() ? 0 : *unique.rbegin();
    std::uint64_t open = 0;
    for (const auto& range : tracker.open_gaps(key)) {
      open += range.count();
      for (auto value = range.first; value <= range.last; ++value) {
        EXPECT_FALSE(unique.contains(value)) << "seed " << seed;
      }
    }
    const auto& counters = tracker.counters();
    // Every number up to the highest is either seen or still open.
    EXPECT_EQ(open + unique.size(), highest) << "seed " << seed;
    // Missing ever reported = still open + later filled in.
    EXPECT_EQ(counters.missing, open + counters.out_of_order) << "seed " << seed;
    EXPECT_EQ(counters.in_order + counters.gaps + counters.out_of_order, unique.size())
        << "seed " << seed;
    EXPECT_EQ(counters.duplicates, delivered.size() - unique.size()) << "seed " << seed;
    EXPECT_EQ(counters.stale, 0U);
  }
}

TEST(SensorProperty, QueueNeverExceedsCapacityAndConservesItems) {
  for (std::uint64_t seed = 1; seed <= 100; ++seed) {
    SplitMix64 random(seed);
    const std::size_t capacity = 1 + random.below(16);
    const auto policy = static_cast<OverflowPolicy>(random.below(2));  // non-blocking policies
    auto created = BoundedQueue<std::uint64_t>::create(capacity, policy);
    ASSERT_TRUE(created.has_value());
    auto& queue = *created.value();
    std::uint64_t next = 0;
    std::uint64_t last_popped = 0;
    bool popped_any = false;
    for (int step = 0; step < 500; ++step) {
      if (random.below(3) != 0) {
        static_cast<void>(queue.push(std::uint64_t{++next}));
      } else if (auto item = queue.try_pop()) {
        // FIFO: values come out increasing, whatever was dropped.
        if (popped_any) {
          EXPECT_GT(*item, last_popped);
        }
        last_popped = *item;
        popped_any = true;
      }
      ASSERT_LE(queue.size(), capacity);
    }
    const auto counters = queue.counters();
    EXPECT_EQ(counters.pushed + counters.dropped_newest, next);
    EXPECT_EQ(counters.pushed, counters.popped + counters.dropped_oldest + counters.depth);
    EXPECT_LE(counters.high_watermark, capacity);
  }
}

// Random fault plans through the whole pipeline: the counters always reconcile, sequence numbers
// are gap-free unless the queue dropped events, and nothing is delivered twice.
TEST(SensorProperty, PipelineCountersReconcileUnderRandomFaults) {
  for (std::uint64_t seed = 1; seed <= 12; ++seed) {
    SplitMix64 random(seed);
    mock::FaultPlan plan;
    plan.seed = seed;
    plan.repeat = 1 + random.below(4);
    plan.malformed_per_mille = static_cast<std::uint32_t>(random.below(200));
    plan.drop_per_mille = static_cast<std::uint32_t>(random.below(200));
    plan.duplicate_per_mille = static_cast<std::uint32_t>(random.below(200));
    auto options = test::default_options();
    options.queue.capacity = 1 + random.below(32);
    options.queue.overflow_policy = static_cast<OverflowPolicy>(random.below(3));
    options.queue.block_timeout = std::chrono::milliseconds{1};
    options.poll_batch = 1 + random.below(16);
    options.sink_batch = 1 + random.below(16);
    auto rig = test::make_rig(plan, options);
    ASSERT_NE(rig, nullptr);
    ASSERT_TRUE(rig->pipeline->start().has_value());
    ASSERT_TRUE(rig->pipeline->wait_until_idle(std::chrono::milliseconds{10'000}));
    rig->pipeline->stop();
    const auto snapshot = rig->pipeline->snapshot();
    SCOPED_TRACE(testing::Message() << "seed " << seed);
    test::expect_reconciled(snapshot.counters);

    const auto events = rig->memory().events();
    std::set<std::uint64_t> sequences;
    for (const auto& event : events) {
      EXPECT_TRUE(sequences.insert(event.event.sequence).second);
    }
    const auto& queue = snapshot.counters.queue;
    const auto lost = queue.dropped_newest + queue.dropped_oldest + queue.block_timeouts;
    EXPECT_EQ(events.size() + lost, snapshot.counters.sequenced);
    if (lost == 0 && !events.empty()) {
      EXPECT_EQ(*sequences.rbegin(), events.size());
    }
  }
}

// Many short runs must each be seen as idle well within the timeout. This guards the idle wait in
// general; it does not reliably reproduce the lost wake-up fixed in Phase 1A (the consumer updated
// the idle condition outside the mutex the waiter checks under), whose window is too narrow to hit
// on demand: with the fix reverted this test still passed three times out of three on the Mac.
TEST(SensorProperty, IdleWaitNeverMissesCompletion) {
  for (int run = 0; run < 200; ++run) {
    mock::FaultPlan plan;
    plan.repeat = 1 + static_cast<std::size_t>(run % 7);
    auto options = test::default_options();
    options.sink_batch = 1 + static_cast<std::size_t>(run % 5);
    auto rig = test::make_rig(plan, options);
    ASSERT_NE(rig, nullptr);
    ASSERT_TRUE(rig->pipeline->start().has_value());
    ASSERT_TRUE(rig->pipeline->wait_until_idle(std::chrono::milliseconds{2000})) << "run " << run;
    rig->pipeline->stop();
    EXPECT_EQ(rig->memory().size(), 14U * plan.repeat) << "run " << run;
  }
}

}  // namespace
}  // namespace agentforge::sensor
