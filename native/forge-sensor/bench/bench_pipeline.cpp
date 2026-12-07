// End-to-end portable pipeline: mock source (repeated fixture) to a counting sink, measured over
// whole runs. Reports events per second and confirms nothing was lost.

#include <chrono>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <utility>

#include <benchmark/benchmark.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/mock/mock_event_source.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/workload_resolver.hpp"
#include "test_support.hpp"

namespace {

namespace sensor = agentforge::sensor;

void BM_PipelineMockToCountingSink(benchmark::State& state) {
  const auto repeat = static_cast<std::size_t>(state.range(0));
  std::int64_t events = 0;
  std::int64_t lost = 0;
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    state.PauseTiming();
    sensor::mock::FaultPlan plan;
    plan.repeat = repeat;
    auto created = sensor::mock::MockEventSource::from_fixture(
        sensor::test::sensor_fixtures_dir() / "process-exec-exit.synthetic.v1.jsonl", plan);
    const auto source_owner = std::move(created).value();
    const sensor::SystemClock clock;
    sensor::StaticWorkloadResolver resolver(
        {sensor::WorkloadMapping{sensor::CgroupId{4242}, "wl-synthetic-0001", true}}, std::nullopt);
    sensor::ProcessNormalizer normalizer(clock, resolver, std::string{"bench-1"});
    sensor::CountingSink sink;
    sensor::RecordingHealthReporter reporter(16);
    sensor::PipelineOptions options;
    options.collector_id = "bench-collector";
    options.queue.capacity = 4096;
    options.queue.overflow_policy = sensor::OverflowPolicy::block_with_timeout;
    options.queue.block_timeout = std::chrono::milliseconds{1000};
    options.poll_batch = 256;
    options.sink_batch = 256;
    auto pipeline_created =
        sensor::SensorPipeline::create(options, {*source_owner, normalizer, sink, clock, reporter});
    const auto pipeline_owner = std::move(pipeline_created).value();
    state.ResumeTiming();

    static_cast<void>(pipeline_owner->start());
    static_cast<void>(pipeline_owner->wait_until_idle(std::chrono::minutes{5}));
    pipeline_owner->stop();

    state.PauseTiming();
    const auto snapshot = pipeline_owner->snapshot();
    events += static_cast<std::int64_t>(sink.count());
    lost += static_cast<std::int64_t>(snapshot.counters.queue.lost());
    state.ResumeTiming();
  }
  state.SetItemsProcessed(events);
  state.counters["lost_events"] = static_cast<double>(lost);
}
BENCHMARK(BM_PipelineMockToCountingSink)
    ->Arg(1'000)
    ->Arg(10'000)
    ->Unit(benchmark::kMillisecond)
    ->UseRealTime();

}  // namespace
