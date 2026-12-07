#include "agentforge/sensor/bounded_queue.hpp"

#include <array>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <thread>
#include <vector>

#include <gtest/gtest.h>

namespace agentforge::sensor {
namespace {

using std::chrono::milliseconds;

std::unique_ptr<BoundedQueue<int>> make(std::size_t capacity, OverflowPolicy policy,
                                        milliseconds timeout = milliseconds{5}) {
  auto created = BoundedQueue<int>::create(capacity, policy, timeout);
  EXPECT_TRUE(created.has_value());
  return created.has_value() ? std::move(created).value() : nullptr;
}

std::vector<int> drain(BoundedQueue<int>& queue) {
  std::vector<int> items;
  while (auto item = queue.try_pop()) {
    items.push_back(*item);
  }
  return items;
}

TEST(BoundedQueue, RejectsInvalidCapacity) {
  EXPECT_FALSE(BoundedQueue<int>::create(0, OverflowPolicy::drop_newest).has_value());
  EXPECT_FALSE(
      BoundedQueue<int>::create(BoundedQueue<int>::kMaxCapacity + 1, OverflowPolicy::drop_newest)
          .has_value());
  EXPECT_FALSE(BoundedQueue<int>::create(4, OverflowPolicy::block_with_timeout, milliseconds{-1})
                   .has_value());
  EXPECT_TRUE(
      BoundedQueue<int>::create(BoundedQueue<int>::kMaxCapacity, OverflowPolicy::drop_newest)
          .has_value());
}

TEST(BoundedQueue, FifoOrder) {
  auto queue = make(4, OverflowPolicy::drop_newest);
  for (int value = 1; value <= 3; ++value) {
    EXPECT_EQ(queue->push(int{value}), PushOutcome::enqueued);
  }
  EXPECT_EQ(drain(*queue), (std::vector<int>{1, 2, 3}));
}

TEST(BoundedQueue, DropNewestKeepsTheOldest) {
  auto queue = make(2, OverflowPolicy::drop_newest);
  EXPECT_EQ(queue->push(1), PushOutcome::enqueued);
  EXPECT_EQ(queue->push(2), PushOutcome::enqueued);
  EXPECT_EQ(queue->push(3), PushOutcome::dropped_newest);
  EXPECT_EQ(drain(*queue), (std::vector<int>{1, 2}));
  const auto counters = queue->counters();
  EXPECT_EQ(counters.pushed, 2U);
  EXPECT_EQ(counters.dropped_newest, 1U);
  EXPECT_EQ(counters.lost(), 1U);
}

TEST(BoundedQueue, DropOldestKeepsTheNewest) {
  auto queue = make(2, OverflowPolicy::drop_oldest);
  EXPECT_EQ(queue->push(1), PushOutcome::enqueued);
  EXPECT_EQ(queue->push(2), PushOutcome::enqueued);
  EXPECT_EQ(queue->push(3), PushOutcome::enqueued_dropped_oldest);
  EXPECT_EQ(queue->push(4), PushOutcome::enqueued_dropped_oldest);
  EXPECT_EQ(drain(*queue), (std::vector<int>{3, 4}));
  const auto counters = queue->counters();
  EXPECT_EQ(counters.pushed, 4U);
  EXPECT_EQ(counters.dropped_oldest, 2U);
  EXPECT_EQ(counters.popped, 2U);
}

TEST(BoundedQueue, CapacityOne) {
  for (const auto policy : {OverflowPolicy::drop_newest, OverflowPolicy::drop_oldest,
                            OverflowPolicy::block_with_timeout}) {
    auto queue = make(1, policy, milliseconds{1});
    EXPECT_EQ(queue->push(1), PushOutcome::enqueued);
    const PushOutcome second = queue->push(2);
    EXPECT_NE(second, PushOutcome::enqueued) << to_string(policy);
    EXPECT_EQ(queue->size(), 1U);
    EXPECT_EQ(queue->counters().high_watermark, 1U);
    const auto items = drain(*queue);
    ASSERT_EQ(items.size(), 1U);
    EXPECT_EQ(items.front(), policy == OverflowPolicy::drop_oldest ? 2 : 1);
  }
}

TEST(BoundedQueue, BlockWithTimeoutTimesOut) {
  auto queue = make(1, OverflowPolicy::block_with_timeout, milliseconds{5});
  EXPECT_EQ(queue->push(1), PushOutcome::enqueued);
  const auto before = std::chrono::steady_clock::now();
  EXPECT_EQ(queue->push(2), PushOutcome::timed_out);
  EXPECT_GE(std::chrono::steady_clock::now() - before, milliseconds{4});
  EXPECT_EQ(queue->counters().block_timeouts, 1U);
}

TEST(BoundedQueue, BlockWithTimeoutResumesWhenSpaceFrees) {
  auto queue = make(1, OverflowPolicy::block_with_timeout, milliseconds{5000});
  EXPECT_EQ(queue->push(1), PushOutcome::enqueued);
  std::thread consumer([&queue] {
    std::this_thread::sleep_for(milliseconds{10});
    static_cast<void>(queue->try_pop());
  });
  EXPECT_EQ(queue->push(2), PushOutcome::enqueued);
  consumer.join();
  EXPECT_EQ(drain(*queue), (std::vector<int>{2}));
}

TEST(BoundedQueue, CloseRejectsPushesAndWakesWaiters) {
  auto queue = make(1, OverflowPolicy::block_with_timeout, milliseconds{5000});
  EXPECT_EQ(queue->push(1), PushOutcome::enqueued);
  std::atomic<bool> done{false};
  PushOutcome blocked = PushOutcome::enqueued;
  std::thread producer([&] {
    blocked = queue->push(2);
    done = true;
  });
  std::this_thread::sleep_for(milliseconds{10});
  queue->close();
  producer.join();
  EXPECT_TRUE(done);
  EXPECT_EQ(blocked, PushOutcome::closed);
  EXPECT_EQ(queue->push(3), PushOutcome::closed);
  // Items already queued can still be popped after close.
  std::array<int, 4> out{};
  EXPECT_EQ(queue->pop_batch(out, milliseconds{1}), 1U);
  EXPECT_EQ(out[0], 1);
  // Closed and empty: pop_batch returns at once.
  const auto before = std::chrono::steady_clock::now();
  EXPECT_EQ(queue->pop_batch(out, milliseconds{5000}), 0U);
  EXPECT_LT(std::chrono::steady_clock::now() - before, milliseconds{1000});
  EXPECT_EQ(queue->counters().rejected_closed, 2U);
}

TEST(BoundedQueue, PopBatchTimesOutWhenEmpty) {
  auto queue = make(4, OverflowPolicy::drop_newest);
  std::array<int, 2> out{};
  EXPECT_EQ(queue->pop_batch(out, milliseconds{2}), 0U);
  EXPECT_EQ(queue->pop_batch(std::span<int>{}, milliseconds{2}), 0U);
}

TEST(BoundedQueue, ClearCountsAndReopenRestores) {
  auto queue = make(4, OverflowPolicy::drop_newest);
  static_cast<void>(queue->push(1));
  static_cast<void>(queue->push(2));
  queue->close();
  EXPECT_EQ(queue->clear(), 2U);
  EXPECT_EQ(queue->size(), 0U);
  queue->reopen();
  EXPECT_FALSE(queue->closed());
  EXPECT_EQ(queue->push(3), PushOutcome::enqueued);
  const auto counters = queue->counters();
  EXPECT_EQ(counters.cleared, 2U);
  EXPECT_EQ(counters.pushed, 3U);
  EXPECT_EQ(counters.depth, 1U);
}

TEST(BoundedQueue, WrapsAroundTheRing) {
  auto queue = make(3, OverflowPolicy::drop_newest);
  int next = 0;
  std::vector<int> seen;
  for (int round = 0; round < 10; ++round) {
    static_cast<void>(queue->push(next++));
    static_cast<void>(queue->push(next++));
    for (const int value : drain(*queue)) {
      seen.push_back(value);
    }
  }
  ASSERT_EQ(seen.size(), 20U);
  for (int index = 0; index < 20; ++index) {
    EXPECT_EQ(seen[static_cast<std::size_t>(index)], index);
  }
}

// Every pushed item is popped exactly once or counted as dropped, under contention.
TEST(BoundedQueue, MultiProducerStressAccountsForEveryItem) {
  constexpr int kProducers = 4;
  constexpr int kPerProducer = 20'000;
  for (const auto policy : {OverflowPolicy::drop_newest, OverflowPolicy::drop_oldest,
                            OverflowPolicy::block_with_timeout}) {
    auto queue = make(64, policy, milliseconds{1});
    std::atomic<std::uint64_t> popped{0};
    std::atomic<std::uint64_t> checksum{0};
    std::atomic<bool> producers_done{false};
    std::thread consumer([&] {
      std::array<int, 32> batch{};
      while (true) {
        const std::size_t count = queue->pop_batch(batch, milliseconds{1});
        for (std::size_t index = 0; index < count; ++index) {
          checksum += static_cast<std::uint64_t>(batch[index]);
        }
        popped += count;
        if (count == 0 && producers_done && queue->size() == 0) {
          break;
        }
      }
    });
    {
      std::vector<std::thread> producers;
      producers.reserve(kProducers);
      for (int producer = 0; producer < kProducers; ++producer) {
        producers.emplace_back([&queue] {
          for (int value = 0; value < kPerProducer; ++value) {
            static_cast<void>(queue->push(1));
          }
        });
      }
      for (auto& producer : producers) {
        producer.join();
      }
    }
    producers_done = true;
    consumer.join();
    const auto counters = queue->counters();
    const std::uint64_t offered = std::uint64_t{kProducers} * kPerProducer;
    EXPECT_EQ(counters.pushed + counters.dropped_newest + counters.block_timeouts, offered)
        << to_string(policy);
    EXPECT_EQ(counters.pushed, counters.popped + counters.dropped_oldest + counters.depth);
    EXPECT_EQ(counters.popped, popped.load());
    EXPECT_EQ(checksum.load(), popped.load());
    EXPECT_LE(counters.high_watermark, counters.capacity);
  }
}

TEST(OverflowPolicyNames, RoundTrip) {
  for (std::size_t index = 0; index < kOverflowPolicyNames.size(); ++index) {
    const auto policy = static_cast<OverflowPolicy>(index);
    EXPECT_EQ(to_string(policy), kOverflowPolicyNames[index]);
    EXPECT_EQ(parse_overflow_policy(kOverflowPolicyNames[index]), policy);
  }
  EXPECT_FALSE(parse_overflow_policy("drop_everything").has_value());
}

}  // namespace
}  // namespace agentforge::sensor
