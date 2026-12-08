#include "agentforge/sensor/delivery/spool_signal.hpp"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <thread>

#include <gtest/gtest.h>

#include "agentforge/sensor/delivery/transport_state.hpp"

namespace agentforge::sensor::delivery {
namespace {

using std::chrono::milliseconds;

TEST(SpoolSignal, CountsNotificationsAndReturnsAtOnceWhenOneWasMissed) {
  SpoolSignal signal;
  EXPECT_EQ(signal.generation(), 0U);
  signal.notify();
  signal.notify();
  EXPECT_EQ(signal.generation(), 2U);
  // A waiter that last saw 0 returns at once: the notifications happened before it waited.
  const auto started = std::chrono::steady_clock::now();
  EXPECT_EQ(signal.wait_for(0, milliseconds{10'000}), 2U);
  EXPECT_LT(std::chrono::steady_clock::now() - started, milliseconds{5'000});
}

TEST(SpoolSignal, AWaitWithoutChangeTimesOut) {
  SpoolSignal signal;
  signal.notify();
  EXPECT_EQ(signal.wait_for(1, milliseconds{5}), 1U);
}

TEST(SpoolSignal, ANotificationWakesAWaitingThread) {
  SpoolSignal signal;
  std::atomic<std::uint64_t> seen{0};
  std::thread waiter([&] { seen.store(signal.wait_for(0, milliseconds{10'000})); });
  signal.notify();
  waiter.join();
  EXPECT_EQ(seen.load(), 1U);
}

TEST(SpoolSignal, CloseWakesEveryWaiterForGood) {
  SpoolSignal signal;
  std::thread first([&] { static_cast<void>(signal.wait_for(0, milliseconds{10'000})); });
  std::thread second([&] { static_cast<void>(signal.wait_for(0, milliseconds{10'000})); });
  EXPECT_FALSE(signal.closed());
  signal.close();
  first.join();
  second.join();
  EXPECT_TRUE(signal.closed());
  const auto started = std::chrono::steady_clock::now();
  EXPECT_EQ(signal.wait_for(0, milliseconds{10'000}), 0U);
  EXPECT_LT(std::chrono::steady_clock::now() - started, milliseconds{5'000});
}

TEST(TransportStateBoard, PublishesAndUpdatesTheState) {
  TransportStateBoard board;
  EXPECT_EQ(board.transport_state(), TransportState{});
  TransportState state;
  state.metrics.batches_sent = 4;
  state.events_lost = 2;
  state.degraded_reasons = {"receiver_unreachable"};
  board.publish(state);
  EXPECT_EQ(board.transport_state(), state);
  board.update([](TransportState& current) {
    ++current.metrics.batches_acked;
    current.degraded_reasons.clear();
  });
  const auto updated = board.transport_state();
  EXPECT_EQ(updated.metrics.batches_sent, 4U);
  EXPECT_EQ(updated.metrics.batches_acked, 1U);
  EXPECT_TRUE(updated.degraded_reasons.empty());
}

TEST(TransportStateBoard, IsSafeToReadWhileItIsUpdated) {
  TransportStateBoard board;
  std::atomic<bool> done{false};
  std::thread reader([&] {
    std::uint64_t last = 0;
    while (!done.load()) {
      const auto state = board.transport_state();
      EXPECT_GE(state.metrics.batches_sent, last);
      last = state.metrics.batches_sent;
    }
  });
  for (int index = 0; index < 1000; ++index) {
    board.update([](TransportState& state) { ++state.metrics.batches_sent; });
  }
  done.store(true);
  reader.join();
  EXPECT_EQ(board.transport_state().metrics.batches_sent, 1000U);
}

}  // namespace
}  // namespace agentforge::sensor::delivery
