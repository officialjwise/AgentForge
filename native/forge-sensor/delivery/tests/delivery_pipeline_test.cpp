// End to end (Phase 1D): the real SensorPipeline reads the mock source over the main fixture and
// writes through the delivery output into its encrypted spool on the in-memory file system. The
// spool is then read back: every sequence number of every stream must be covered exactly once,
// by an event or by a loss marker.
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <ios>
#include <iterator>
#include <map>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/delivery/delivery_health.hpp"
#include "agentforge/sensor/delivery/delivery_output.hpp"
#include "agentforge/sensor/delivery/transport_state.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/mock/fault_plan.hpp"
#include "agentforge/sensor/mock/mock_event_source.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/sequence.hpp"
#include "agentforge/sensor/workload_resolver.hpp"
#include "delivery_test_support.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor::delivery {
namespace {

namespace harness = ::agentforge::sensor::test;
using std::chrono::milliseconds;
using test::covers_exactly_once;
using test::StreamId;

constexpr milliseconds kIdleTimeout{10'000};
constexpr std::uint64_t kFixtureEvents = 14;

// Forwards every call to the delivery output's sink, after `delay` per submission (to build a
// backlog in the pipeline's queue).
class DelayingSink final : public EventSink {
 public:
  DelayingSink(EventSink* inner, milliseconds delay) : inner_(inner), delay_(delay) {}
  Result<SinkAck> submit(std::span<const NormalizedEvent> events) override {
    std::this_thread::sleep_for(delay_);
    return inner_->submit(events);
  }
  Result<void> flush(Deadline deadline) override { return inner_->flush(deadline); }
  Result<void> seal(Deadline deadline) override { return inner_->seal(deadline); }
  Result<void> poll(Deadline deadline) override { return inner_->poll(deadline); }
  Result<void> end_stream(const StreamKey& stream, std::uint64_t last_sequence) override {
    return inner_->end_stream(stream, last_sequence);
  }

 private:
  EventSink* inner_;
  milliseconds delay_;
};

struct CollectorSetup {
  mock::FaultPlan plan;
  PipelineOptions options = harness::default_options();
  std::uint32_t batch_events{4};
  milliseconds batch_delay{200};
  std::uint64_t budget_bytes{std::uint64_t{1} << 20U};
  std::uint64_t segment_bytes{std::uint64_t{64} * 1024};
  std::uint64_t max_payload_bytes{std::uint64_t{16} * 1024};
  milliseconds sink_delay{0};
};

SensorConfig output_config(const CollectorSetup& setup) {
  SensorConfig config;
  config.config_version = "test-config-1";
  config.collector_id = std::string(harness::kCollector);
  config.source = SourceSelection::mock;
  SpoolConfig spool;
  spool.directory = std::string(test::kStateDirectory);
  spool.budget_bytes = setup.budget_bytes;
  spool.segment_bytes = setup.segment_bytes;
  spool.max_payload_bytes = setup.max_payload_bytes;
  config.spool = spool;
  DeliveryConfig delivery;
  delivery.host = "receiver.synthetic.test";
  delivery.port = 7443;
  delivery.server_name = "receiver.synthetic.test";
  delivery.ca_file = "/etc/agentforge/ca.pem";
  delivery.cert_file = "/etc/agentforge/collector.pem";
  delivery.key_file = "/etc/agentforge/collector.key";
  delivery.batch_max_events = setup.batch_events;
  delivery.batch_max_bytes = static_cast<std::uint32_t>(setup.max_payload_bytes);
  delivery.batch_max_delay = setup.batch_delay;
  config.delivery = delivery;
  return config;
}

// A collector: the delivery output in a state directory of its own file system, and a pipeline
// over a fresh mock source. close() and open() again act as a process restart.
class Collector {
 public:
  explicit Collector(CollectorSetup setup) : setup_(std::move(setup)) {}

  // False, with a test failure, when a part fails to open.
  bool open() {
    auto opened = DeliveryOutput::open(output_config(setup_), file_system_, *clock_, ids_);
    if (!opened) {
      ADD_FAILURE() << "delivery output: " << opened.error().message;
      return false;
    }
    output_ = std::move(opened).value();
    mock::MockHooks hooks;
    FakeClock* clock = clock_.get();
    hooks.on_boot_change = [clock] { clock->reboot(harness::boot(2), 1'000'000); };
    auto source = mock::MockEventSource::from_fixture(harness::main_fixture(), setup_.plan, hooks);
    if (!source) {
      ADD_FAILURE() << "the main fixture does not load: " << source.error().size() << " errors";
      return false;
    }
    source_ = std::move(source).value();
    resolver_ =
        std::make_unique<StaticWorkloadResolver>(harness::fixture_workloads(), std::nullopt);
    normalizer_ =
        std::make_unique<ProcessNormalizer>(*clock_, *resolver_, setup_.options.config_version);
    sink_ = std::make_unique<DelayingSink>(&output_->sink(), setup_.sink_delay);
    auto options = output_->pipeline_options(setup_.options);
    if (!options) {
      ADD_FAILURE() << "pipeline options: " << options.error().message;
      return false;
    }
    auto pipeline = SensorPipeline::create(
        std::move(options).value(), SensorPipeline::Parts{*source_, *normalizer_, *sink_, *clock_,
                                                          reporter_, &output_->health()});
    if (!pipeline) {
      ADD_FAILURE() << "pipeline: " << pipeline.error().message;
      return false;
    }
    pipeline_ = std::move(pipeline).value();
    return true;
  }

  // A collector's shutdown order: the pipeline (final flush), then the output.
  void close() {
    pipeline_.reset();
    if (output_ != nullptr) {
      EXPECT_TRUE(output_->close().has_value());
    }
    output_.reset();
  }

  // Runs the source to its end and stops the pipeline.
  void run_to_end() {
    ASSERT_TRUE(pipeline_->start().has_value());
    ASSERT_TRUE(pipeline_->wait_until_idle(kIdleTimeout));
    pipeline_->stop();
  }

  [[nodiscard]] SensorPipeline& pipeline() const { return *pipeline_; }
  [[nodiscard]] DeliveryOutput& output() const { return *output_; }
  [[nodiscard]] FakeClock& clock() const { return *clock_; }
  [[nodiscard]] test::MemoryFileSystem& file_system() { return file_system_; }
  [[nodiscard]] std::map<StreamId, test::StreamCoverage> coverage() const {
    return test::coverage_of(output_->spool(), harness::kCollector);
  }

 private:
  CollectorSetup setup_;
  test::MemoryFileSystem file_system_;
  std::unique_ptr<FakeClock> clock_ = harness::fixture_clock();
  test::CountingIds ids_;
  std::unique_ptr<DeliveryOutput> output_;
  std::unique_ptr<mock::MockEventSource> source_;
  std::unique_ptr<StaticWorkloadResolver> resolver_;
  std::unique_ptr<ProcessNormalizer> normalizer_;
  std::unique_ptr<DelayingSink> sink_;
  RecordingHealthReporter reporter_;
  std::unique_ptr<SensorPipeline> pipeline_;
};

StreamId first_stream(std::uint64_t epoch = 1) { return StreamId{harness::boot(1), epoch}; }

bool has_reason(const HealthSnapshot& snapshot, std::string_view reason) {
  const auto& reasons = snapshot.extended_degraded_reasons;
  return std::find(reasons.begin(), reasons.end(), reason) != reasons.end();
}

std::string read_text(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  EXPECT_TRUE(input) << path;
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

// Waits until the producer has sequenced `count` events (or the timeout passes).
bool wait_for_sequenced(const SensorPipeline& pipeline, std::uint64_t count) {
  const auto deadline = std::chrono::steady_clock::now() + kIdleTimeout;
  while (std::chrono::steady_clock::now() < deadline) {
    if (pipeline.snapshot().counters.sequenced >= count) {
      return true;
    }
    std::this_thread::sleep_for(milliseconds{1});
  }
  return false;
}

TEST(DeliveryPipeline, StoresEveryEventOnceAsItsJsonLine) {
  Collector collector{CollectorSetup{}};
  ASSERT_TRUE(collector.open());
  collector.run_to_end();
  const auto coverage = collector.coverage();
  ASSERT_EQ(coverage.size(), 1U);
  const test::StreamCoverage& stream = coverage.at(first_stream());
  EXPECT_TRUE(covers_exactly_once(stream, kFixtureEvents));
  EXPECT_EQ(stream.covered_by("event"), kFixtureEvents);
  EXPECT_EQ(stream.batches, 4U);  // at most 4 events each: 4 + 4 + 4, and 2 flushed at stop
  // The spool carries the JSON-lines output byte for byte (the golden stream of the main
  // fixture): delivery is another output for the same events, not another encoding.
  std::string lines;
  for (const auto& event : stream.events) {
    lines += event.json + "\n";
  }
  EXPECT_EQ(lines,
            read_text(harness::sensor_fixtures_dir() / "normalized" / "mock-stream.v1.jsonl"));
  const HealthSnapshot health = collector.pipeline().snapshot();
  EXPECT_EQ(health.loss.spool, 0U);
  EXPECT_EQ(health.loss.transport, 0U);
  ASSERT_TRUE(health.spool.has_value());
  EXPECT_EQ(health.spool->records, 4U);
  EXPECT_EQ(health.extended_degraded_reasons,
            std::vector<std::string>{std::string(kTransportNotStartedReason)});
  harness::expect_reconciled(health.counters);
  collector.close();
}

TEST(DeliveryPipeline, QueueDropsAreCoveredByPipelineLossMarkers) {
  CollectorSetup setup;
  setup.options.queue = QueueConfig{1, OverflowPolicy::drop_newest, milliseconds{1}};
  setup.options.sink_batch = 1;
  setup.plan.repeat = 4;
  setup.sink_delay = milliseconds{3};
  Collector collector{setup};
  ASSERT_TRUE(collector.open());
  collector.run_to_end();
  const HealthSnapshot health = collector.pipeline().snapshot();
  const std::uint64_t dropped = health.counters.queue.dropped_newest;
  EXPECT_GT(dropped, 0U);
  harness::expect_reconciled(health.counters);
  const auto coverage = collector.coverage();
  ASSERT_EQ(coverage.size(), 1U);
  const test::StreamCoverage& stream = coverage.at(first_stream());
  // Gaps inside the stream and dropped numbers after its last delivered event alike.
  EXPECT_TRUE(covers_exactly_once(stream, 4 * kFixtureEvents));
  EXPECT_EQ(stream.covered_by("pipeline:pipeline_loss"), dropped);
  EXPECT_EQ(stream.covered_by("event"), 4 * kFixtureEvents - dropped);
  collector.close();
}

TEST(DeliveryPipeline, NumbersClearedAtTheDrainDeadlineAreCovered) {
  CollectorSetup setup;
  setup.options.sink_batch = 1;
  setup.options.drain_deadline = milliseconds{0};
  setup.sink_delay = milliseconds{25};
  Collector collector{setup};
  ASSERT_TRUE(collector.open());
  ASSERT_TRUE(collector.pipeline().start().has_value());
  ASSERT_TRUE(wait_for_sequenced(collector.pipeline(), kFixtureEvents));
  collector.pipeline().stop();
  const HealthSnapshot health = collector.pipeline().snapshot();
  const std::uint64_t cleared = health.counters.queue.cleared;
  EXPECT_GT(cleared, 0U);
  const auto coverage = collector.coverage();
  ASSERT_EQ(coverage.size(), 1U);
  const test::StreamCoverage& stream = coverage.at(first_stream());
  EXPECT_TRUE(covers_exactly_once(stream, kFixtureEvents));
  EXPECT_EQ(stream.covered_by("pipeline:pipeline_loss"), cleared);
  EXPECT_EQ(stream.covered_by("event"), kFixtureEvents - cleared);
  collector.close();
}

TEST(DeliveryPipeline, ABootChangeStartsAStreamUnderTheNextReservedEpoch) {
  CollectorSetup setup;
  setup.plan.boot_change_at = 6;
  Collector collector{setup};
  ASSERT_TRUE(collector.open());
  collector.run_to_end();
  const auto coverage = collector.coverage();
  ASSERT_EQ(coverage.size(), 2U);
  EXPECT_TRUE(covers_exactly_once(coverage.at(first_stream()), 6));
  const StreamId second{harness::boot(2), 2};
  ASSERT_TRUE(coverage.contains(second));
  EXPECT_TRUE(covers_exactly_once(coverage.at(second), 8));
  EXPECT_EQ(coverage.at(second).covered_by("event"), 8U);
  EXPECT_EQ(collector.output().epochs().last_reserved(), 2U);
  collector.close();
}

TEST(DeliveryPipeline, ARestartedCollectorStartsAboveEveryReservedEpoch) {
  Collector collector{CollectorSetup{}};
  ASSERT_TRUE(collector.open());
  collector.run_to_end();
  // A restart of the pipeline reserves epoch 2; the exhausted source issues nothing under it.
  collector.run_to_end();
  EXPECT_EQ(collector.output().epochs().last_reserved(), 2U);
  collector.close();
  // A new process over the same state directory.
  ASSERT_TRUE(collector.open());
  collector.run_to_end();
  EXPECT_EQ(collector.output().epochs().last_reserved(), 3U);
  const auto coverage = collector.coverage();
  ASSERT_EQ(coverage.size(), 2U);
  EXPECT_TRUE(covers_exactly_once(coverage.at(first_stream(1)), kFixtureEvents));
  ASSERT_TRUE(coverage.contains(first_stream(3)));
  EXPECT_TRUE(covers_exactly_once(coverage.at(first_stream(3)), kFixtureEvents));
  collector.close();
}

TEST(DeliveryPipeline, AnOpenBatchIsClosedWhenItReachesItsAge) {
  CollectorSetup setup;
  setup.batch_events = 1000;
  setup.batch_delay = milliseconds{100};
  Collector collector{setup};
  ASSERT_TRUE(collector.open());
  ASSERT_TRUE(collector.pipeline().start().has_value());
  ASSERT_TRUE(collector.pipeline().wait_until_idle(kIdleTimeout));
  DeliveryOutput& output = collector.output();
  const std::uint64_t seen = output.signal().generation();
  ASSERT_TRUE(output.health().spool_usage().has_value());
  EXPECT_EQ(output.health().spool_usage()->records, 0U);  // the batch is still open
  collector.clock().advance(100 * test::kMillisecond);
  // The consumer polls the sink while no event arrives; the closed batch wakes the sender.
  EXPECT_NE(output.signal().wait_for(seen, kIdleTimeout), seen);
  EXPECT_EQ(output.health().spool_usage()->records, 1U);
  const auto coverage = collector.coverage();
  ASSERT_EQ(coverage.size(), 1U);
  EXPECT_TRUE(covers_exactly_once(coverage.at(first_stream()), kFixtureEvents));
  EXPECT_EQ(coverage.at(first_stream()).batches, 1U);
  collector.pipeline().stop();
  EXPECT_EQ(collector.coverage().at(first_stream()).batches, 1U);
  collector.close();
}

TEST(DeliveryPipeline, SpoolLossShowsInHealthAndEveryNumberStaysCovered) {
  CollectorSetup setup;
  setup.plan.repeat = 20;
  setup.batch_events = 1;
  setup.budget_bytes = std::uint64_t{32} * 1024;  // the smallest the configuration accepts
  setup.segment_bytes = std::uint64_t{8} * 1024;
  setup.max_payload_bytes = 4096;
  Collector collector{setup};
  ASSERT_TRUE(collector.open());
  collector.run_to_end();
  const HealthSnapshot health = collector.pipeline().snapshot();
  ASSERT_TRUE(health.loss.spool.has_value());
  EXPECT_GT(*health.loss.spool, 0U);
  EXPECT_EQ(*health.loss.spool, collector.output().sink().counters().events_dropped);
  EXPECT_TRUE(has_reason(health, kSpoolFullReason));
  EXPECT_TRUE(has_reason(health, kSpoolLossReason));
  const auto coverage = collector.coverage();
  ASSERT_EQ(coverage.size(), 1U);
  const test::StreamCoverage& stream = coverage.at(first_stream());
  EXPECT_TRUE(covers_exactly_once(stream, 20 * kFixtureEvents));
  EXPECT_EQ(stream.covered_by("spool_record"), *health.loss.spool);
  EXPECT_EQ(stream.covered_by("event") + *health.loss.spool, 20 * kFixtureEvents);
  collector.close();
}

TEST(DeliveryPipeline, AnEpochThatCannotBeReservedBlocksTheStart) {
  Collector collector{CollectorSetup{}};
  ASSERT_TRUE(collector.open());
  collector.file_system().fail_once(collector.file_system().mutating_operations());
  const auto started = collector.pipeline().start();
  ASSERT_FALSE(started.has_value());
  EXPECT_NE(started.error().message.find("stream epoch 1 could not be reserved"), std::string::npos)
      << started.error().message;
  EXPECT_EQ(collector.pipeline().snapshot().state, HealthState::failed);
  EXPECT_EQ(collector.output().epochs().last_reserved(), 0U);
  EXPECT_TRUE(collector.coverage().empty());
  // Nothing was emitted under epoch 1, so the retry uses it.
  collector.run_to_end();
  EXPECT_EQ(collector.output().epochs().last_reserved(), 1U);
  const auto coverage = collector.coverage();
  ASSERT_EQ(coverage.size(), 1U);
  EXPECT_TRUE(covers_exactly_once(coverage.at(first_stream()), kFixtureEvents));
  collector.close();
}

}  // namespace
}  // namespace agentforge::sensor::delivery
