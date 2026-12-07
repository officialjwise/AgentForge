// Bounded queue throughput: single-threaded push/pop and one producer with one consumer.

#include <array>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <span>
#include <thread>
#include <utility>

#include <benchmark/benchmark.h>

#include "agentforge/sensor/bounded_queue.hpp"

namespace {

namespace sensor = agentforge::sensor;

void BM_QueuePushPop(benchmark::State& state) {
  auto created =
      sensor::BoundedQueue<std::uint64_t>::create(4096, sensor::OverflowPolicy::drop_newest);
  const auto owner = std::move(created).value();
  std::uint64_t value = 0;
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    static_cast<void>(owner->push(std::uint64_t{value++}));
    auto item = owner->try_pop();
    benchmark::DoNotOptimize(item);
  }
  state.SetItemsProcessed(static_cast<std::int64_t>(state.iterations()));
}
BENCHMARK(BM_QueuePushPop);

// One producer thread pushes while this thread pops in batches of `range(0)`.
void BM_QueueProducerConsumer(benchmark::State& state) {
  const auto batch_size = static_cast<std::size_t>(state.range(0));
  auto created = sensor::BoundedQueue<std::uint64_t>::create(
      4096, sensor::OverflowPolicy::block_with_timeout, std::chrono::milliseconds{100});
  auto queue = std::move(created).value();
  std::atomic<bool> stop{false};
  std::thread producer([&] {
    std::uint64_t value = 0;
    while (!stop.load(std::memory_order_relaxed)) {
      static_cast<void>(queue->push(std::uint64_t{value++}));
    }
  });
  std::array<std::uint64_t, 256> batch{};
  std::int64_t items = 0;
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    const std::size_t count =
        queue->pop_batch(std::span(batch).first(batch_size), std::chrono::milliseconds{100});
    items += static_cast<std::int64_t>(count);
    benchmark::DoNotOptimize(batch);
  }
  stop.store(true);
  queue->close();
  producer.join();
  state.SetItemsProcessed(items);
}
BENCHMARK(BM_QueueProducerConsumer)->Arg(1)->Arg(64)->Arg(256)->UseRealTime();

}  // namespace
