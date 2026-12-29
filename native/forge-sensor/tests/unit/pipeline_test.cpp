#include "agentforge/sensor/pipeline.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <fstream>
#include <functional>
#include <iterator>
#include <map>
#include <memory>
#include <mutex>
#include <span>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/sequence.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

using std::chrono::milliseconds;
using test::make_rig;

constexpr milliseconds kIdleTimeout{10'000};

std::filesystem::path golden_stream() {
  return test::sensor_fixtures_dir() / "normalized" / "mock-stream.v1.jsonl";
}

// Waits until the producer has sequenced `count` events (or the timeout passes).
bool wait_for_sequenced(const SensorPipeline& pipeline, std::uint64_t count,
                        milliseconds timeout = kIdleTimeout) {
  const auto deadline = std::chrono::steady_clock::now() + timeout;
  while (std::chrono::steady_clock::now() < deadline) {
    if (pipeline.snapshot().counters.sequenced >= count) {
      return true;
    }
    std::this_thread::sleep_for(milliseconds{1});
  }
  return false;
}

// A sink that takes `delay` per submission, to build a backlog.
class SlowSink final : public EventSink {
 public:
  explicit SlowSink(milliseconds delay) : delay_(delay) {}
  Result<SinkAck> submit(std::span<const NormalizedEvent> events) override {
    std::this_thread::sleep_for(delay_);
    return inner_.submit(events);
  }
  Result<void> flush(Deadline deadline) override { return inner_.flush(deadline); }
  [[nodiscard]] std::size_t size() const { return inner_.size(); }
  [[nodiscard]] std::vector<NormalizedEvent> events() const { return inner_.events(); }

 private:
  milliseconds delay_;
  InMemorySink inner_;
};

// A sink whose submissions and flushes fail.
class FailingSink final : public EventSink {
 public:
  Result<SinkAck> submit(std::span<const NormalizedEvent> /*events*/) override {
    return fail<SinkAck>(ErrorCode::io_error, "injected sink failure");
  }
  Result<void> flush(Deadline /*deadline*/) override {
    return Result<void>::failure(Error{ErrorCode::io_error, "injected flush failure"});
  }
};

std::vector<HealthState> states(const RecordingHealthReporter& reporter) {
  std::vector<HealthState> result;
  for (const auto& snapshot : reporter.snapshots()) {
    result.push_back(snapshot.state);
  }
  return result;
}

TEST(Pipeline, DeliversTheFixtureInOrderAndStopsCleanly) {
  auto rig = make_rig();
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();

  const auto events = rig->memory().events();
  ASSERT_EQ(events.size(), 14U);
  for (std::size_t index = 0; index < events.size(); ++index) {
    EXPECT_EQ(events[index].event.sequence, index + 1);
    EXPECT_EQ(events[index].event.stream_epoch, 1U);
    EXPECT_EQ(events[index].event.boot_id, test::boot(1));
    EXPECT_EQ(events[index].event.source_kind, SourceKind::synthetic_fixture);
    EXPECT_EQ(events[index].config_version, "test-config-1");
  }
  const auto snapshot = rig->pipeline->snapshot();
  EXPECT_EQ(snapshot.state, HealthState::stopped);
  EXPECT_TRUE(snapshot.degraded_reasons.empty());
  EXPECT_EQ(snapshot.last_sequence, 14U);
  EXPECT_FALSE(snapshot.previous_epoch_last_sequence.has_value());
  EXPECT_EQ(snapshot.counters.sink.accepted, 14U);
  EXPECT_EQ(snapshot.counters.queue.cleared, 0U);
  test::expect_reconciled(snapshot.counters);

  const auto reported = states(rig->reporter);
  ASSERT_GE(reported.size(), 4U);
  EXPECT_EQ(reported.front(), HealthState::starting);
  EXPECT_EQ(reported[1], HealthState::running);
  EXPECT_EQ(reported[reported.size() - 2], HealthState::stopping);
  EXPECT_EQ(reported.back(), HealthState::stopped);
}

// The normalized stream of the main fixture, byte for byte (shared with the TypeScript tests).
TEST(Pipeline, JsonOutputMatchesTheGoldenStream) {
  std::ostringstream output;
  auto rig = make_rig({}, test::default_options(), std::make_unique<JsonLinesSink>(output));
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  static_cast<void>(test::update_golden(golden_stream(), output.str()));

  std::ifstream input(golden_stream(), std::ios::binary);
  ASSERT_TRUE(input) << golden_stream();
  const std::string golden{std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
  EXPECT_EQ(output.str(), golden);
}

TEST(Pipeline, DrainsABacklogWithinTheDeadline) {
  auto options = test::default_options();
  options.sink_batch = 1;
  options.drain_deadline = milliseconds{5000};
  auto slow = std::make_unique<SlowSink>(milliseconds{2});
  SlowSink* slow_sink = slow.get();
  auto rig = make_rig({}, options, std::move(slow));
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(wait_for_sequenced(*rig->pipeline, 14));
  rig->pipeline->stop();  // the backlog is still in the queue
  const auto snapshot = rig->pipeline->snapshot();
  EXPECT_EQ(slow_sink->size(), 14U);
  EXPECT_EQ(snapshot.counters.queue.cleared, 0U);
  EXPECT_TRUE(snapshot.degraded_reasons.empty());
  test::expect_reconciled(snapshot.counters);
}

TEST(Pipeline, CountsWhatMissesTheDrainDeadline) {
  auto options = test::default_options();
  options.sink_batch = 1;
  options.drain_deadline = milliseconds{0};
  auto slow = std::make_unique<SlowSink>(milliseconds{25});
  SlowSink* slow_sink = slow.get();
  auto rig = make_rig({}, options, std::move(slow));
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(wait_for_sequenced(*rig->pipeline, 14));
  rig->pipeline->stop();
  const auto snapshot = rig->pipeline->snapshot();
  const auto delivered = slow_sink->size();
  EXPECT_LT(delivered, 14U);
  EXPECT_EQ(snapshot.counters.queue.cleared, 14U - delivered);
  EXPECT_NE(std::find(snapshot.degraded_reasons.begin(), snapshot.degraded_reasons.end(),
                      DegradedReason::undrained_at_shutdown),
            snapshot.degraded_reasons.end());
  test::expect_reconciled(snapshot.counters);
}

TEST(Pipeline, FailedStartEmitsNothing) {
  mock::FaultPlan plan;
  plan.fail_start = true;
  auto rig = make_rig(plan);
  ASSERT_NE(rig, nullptr);
  const auto started = rig->pipeline->start();
  ASSERT_FALSE(started.has_value());
  EXPECT_EQ(started.error().code, ErrorCode::start_failed);
  EXPECT_TRUE(rig->pipeline->wait_until_idle(milliseconds{10}));
  rig->pipeline->stop();  // no effect after a failed start
  EXPECT_EQ(rig->memory().size(), 0U);
  const auto snapshot = rig->pipeline->snapshot();
  EXPECT_EQ(snapshot.state, HealthState::failed);
  ASSERT_TRUE(snapshot.error.has_value());
  EXPECT_EQ(snapshot.error->code, ErrorCode::start_failed);
  EXPECT_EQ(snapshot.counters.source.received, 0U);
  EXPECT_EQ(states(rig->reporter),
            (std::vector<HealthState>{HealthState::starting, HealthState::failed}));
  EXPECT_EQ(rig->reporter.snapshots().back().hooks.front().status, HookStatus::failed);
}

TEST(Pipeline, RestartStartsANewEpochAndRecordsTheLastSequence) {
  auto rig = make_rig();
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  const auto running = rig->pipeline->snapshot();
  EXPECT_EQ(running.stream_epoch, 2U);
  EXPECT_EQ(running.previous_epoch_last_sequence, 14U);
  EXPECT_FALSE(running.last_sequence.has_value());  // the exhausted source sent nothing new
  EXPECT_EQ(running.counters.source.received, 0U);  // counters are per run
  rig->pipeline->stop();
}

TEST(Pipeline, StartWhileRunningIsRejected) {
  auto rig = make_rig();
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  const auto again = rig->pipeline->start();
  ASSERT_FALSE(again.has_value());
  EXPECT_EQ(again.error().code, ErrorCode::invalid_state);
  rig->pipeline->stop();
  rig->pipeline->stop();  // idempotent
}

TEST(Pipeline, BootChangeStartsANewStream) {
  mock::FaultPlan plan;
  plan.boot_change_at = 6;
  auto rig = make_rig(plan);
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  const auto events = rig->memory().events();
  ASSERT_EQ(events.size(), 14U);
  for (std::size_t index = 0; index < events.size(); ++index) {
    const bool before = index < 6;
    EXPECT_EQ(events[index].event.boot_id, test::boot(before ? 1 : 2)) << index;
    EXPECT_EQ(events[index].event.stream_epoch, before ? 1U : 2U) << index;
    EXPECT_EQ(events[index].event.sequence, before ? index + 1 : index - 5) << index;
  }
  const auto snapshot = rig->pipeline->snapshot();
  EXPECT_EQ(snapshot.boot_id, test::boot(2));
  EXPECT_EQ(snapshot.previous_epoch_last_sequence, 6U);
  EXPECT_EQ(snapshot.last_sequence, 8U);
}

TEST(Pipeline, MalformedAndDroppedRecordsAreCountedNotSequenced) {
  mock::FaultPlan plan;
  plan.malformed_at = {2, 8};
  plan.drop_at = {5};
  auto rig = make_rig(plan);
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  const auto snapshot = rig->pipeline->snapshot();
  EXPECT_EQ(snapshot.counters.source.dropped_at_source, 1U);
  EXPECT_EQ(snapshot.counters.parser.rejected, 2U);
  EXPECT_EQ(rig->memory().size(), 11U);
  // Malformed and source-dropped records consume no sequence number: the output has no gap.
  const auto events = rig->memory().events();
  for (std::size_t index = 0; index < events.size(); ++index) {
    EXPECT_EQ(events[index].event.sequence, index + 1);
  }
  EXPECT_EQ(snapshot.degraded_reasons,
            (std::vector<DegradedReason>{DegradedReason::source_loss,
                                         DegradedReason::malformed_records}));
  test::expect_reconciled(snapshot.counters);
}

TEST(Pipeline, QueueOverflowShowsAsSequenceGaps) {
  auto options = test::default_options();
  options.queue = QueueConfig{1, OverflowPolicy::drop_newest, milliseconds{1}};
  options.sink_batch = 1;
  mock::FaultPlan plan;
  plan.repeat = 4;
  auto slow = std::make_unique<SlowSink>(milliseconds{3});
  SlowSink* slow_sink = slow.get();
  auto rig = make_rig(plan, options, std::move(slow));
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  const auto snapshot = rig->pipeline->snapshot();
  const auto dropped = snapshot.counters.queue.dropped_newest;
  EXPECT_GT(dropped, 0U);
  test::expect_reconciled(snapshot.counters);

  // A consumer checking sequence numbers sees exactly the dropped events as missing: inside the
  // stream as gaps, and after its last delivered event against the reported last sequence.
  SequenceTracker tracker;
  std::uint64_t highest = 0;
  for (const auto& event : slow_sink->events()) {
    const StreamKey key{event.event.collector_id, event.event.boot_id, event.event.stream_epoch};
    const auto observed = tracker.observe(key, event.event.sequence);
    ASSERT_TRUE(observed.has_value());
    EXPECT_NE(observed.value().classification, SequenceClass::duplicate);
    highest = std::max(highest, event.event.sequence);
  }
  ASSERT_TRUE(snapshot.last_sequence.has_value());
  EXPECT_EQ(snapshot.counters.sequenced, 56U);
  EXPECT_EQ(*snapshot.last_sequence, 56U);
  EXPECT_EQ(tracker.counters().missing + (*snapshot.last_sequence - highest), dropped);
}

TEST(Pipeline, AllowlistFiltersOutOfScopeWorkloads) {
  auto rig = make_rig({}, test::default_options(), nullptr, std::vector<CgroupId>{CgroupId{4242}});
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  const auto snapshot = rig->pipeline->snapshot();
  EXPECT_EQ(snapshot.counters.normalizer.filtered, 2U);
  EXPECT_EQ(rig->memory().size(), 12U);
  // Filtering by design is not loss: no degraded reason, and no sequence gap.
  EXPECT_TRUE(snapshot.degraded_reasons.empty());
  const auto events = rig->memory().events();
  for (std::size_t index = 0; index < events.size(); ++index) {
    EXPECT_EQ(events[index].event.sequence, index + 1);
    EXPECT_EQ(events[index].event.cgroup_id, 4242U);
  }
  test::expect_reconciled(snapshot.counters);
}

TEST(Pipeline, SinkFailuresDegradeHealth) {
  auto rig = make_rig({}, test::default_options(), std::make_unique<FailingSink>());
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  const auto running = rig->pipeline->snapshot();
  EXPECT_EQ(running.state, HealthState::degraded);
  rig->pipeline->stop();
  const auto snapshot = rig->pipeline->snapshot();
  EXPECT_EQ(snapshot.counters.sink.rejected, 14U);
  EXPECT_EQ(snapshot.counters.sink.failed_flushes, 1U);
  EXPECT_GT(snapshot.counters.sink.failed_submissions, 0U);
  EXPECT_NE(std::find(snapshot.degraded_reasons.begin(), snapshot.degraded_reasons.end(),
                      DegradedReason::sink_failures),
            snapshot.degraded_reasons.end());
  test::expect_reconciled(snapshot.counters);
}

TEST(Pipeline, PeriodicHealthReports) {
  auto options = test::default_options();
  options.health_interval = milliseconds{5};
  options.sink_batch = 1;
  auto rig = make_rig({}, options, std::make_unique<SlowSink>(milliseconds{5}));
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  // starting, running, at least one periodic report, stopping, stopped.
  EXPECT_GE(rig->reporter.snapshots().size(), 5U);
}

TEST(Pipeline, DestructorStopsARunningPipeline) {
  auto rig = make_rig();
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  rig->pipeline.reset();
  EXPECT_EQ(states(rig->reporter).back(), HealthState::stopped);
}

TEST(Pipeline, CreateValidatesOptions) {
  auto clock = test::fixture_clock();
  auto created = mock::MockEventSource::from_fixture(test::main_fixture());
  ASSERT_TRUE(created.has_value());
  auto source = std::move(created).value();
  StaticWorkloadResolver resolver({}, std::nullopt);
  ProcessNormalizer normalizer(*clock, resolver, std::nullopt);
  InMemorySink sink;
  RecordingHealthReporter reporter;
  const SensorPipeline::Parts parts{*source, normalizer, sink, *clock, reporter};

  const auto rejects = [&](PipelineOptions options) {
    const auto result = SensorPipeline::create(std::move(options), parts);
    return !result.has_value() && result.error().code == ErrorCode::invalid_argument;
  };
  auto options = test::default_options();
  options.collector_id = "bad id";
  EXPECT_TRUE(rejects(options));
  options = test::default_options();
  options.poll_batch = 0;
  EXPECT_TRUE(rejects(options));
  options = test::default_options();
  options.sink_batch = 4097;
  EXPECT_TRUE(rejects(options));
  options = test::default_options();
  options.poll_timeout = milliseconds{0};
  EXPECT_TRUE(rejects(options));
  options = test::default_options();
  options.initial_stream_epoch = 0;
  EXPECT_TRUE(rejects(options));
  options = test::default_options();
  options.queue.capacity = 0;
  EXPECT_TRUE(rejects(options));
  EXPECT_TRUE(SensorPipeline::create(test::default_options(), parts).has_value());
}

// ---- Phase 1D: the sink's poll() and end_stream() hooks and stream epoch reservation ----

// Records the Phase 1D hooks: how often poll() ran, and the end_stream() and flush() calls in
// order ("end_stream <epoch>:<last sequence>", "flush").
class HookSink final : public EventSink {
 public:
  Result<SinkAck> submit(std::span<const NormalizedEvent> events) override {
    return inner_.submit(events);
  }
  Result<void> flush(Deadline deadline) override {
    record("flush");
    return inner_.flush(deadline);
  }
  Result<void> poll(Deadline /*deadline*/) override {
    polls_.fetch_add(1);
    return Result<void>::success();
  }
  Result<void> end_stream(const StreamKey& stream, std::uint64_t last_sequence) override {
    record("end_stream " + std::to_string(stream.stream_epoch) + ":" +
           std::to_string(last_sequence));
    return Result<void>::success();
  }
  [[nodiscard]] std::uint64_t polls() const { return polls_.load(); }
  [[nodiscard]] std::vector<std::string> calls() const {
    const std::lock_guard lock(mutex_);
    return calls_;
  }

 private:
  void record(std::string call) {
    const std::lock_guard lock(mutex_);
    calls_.push_back(std::move(call));
  }

  InMemorySink inner_;
  std::atomic<std::uint64_t> polls_{0};
  mutable std::mutex mutex_;
  std::vector<std::string> calls_;
};

// A reservation hook that records every epoch it is asked for; the calls (counted from 0) in
// `failing` fail. Must outlive the pipeline that holds its hook.
class Reservations {
 public:
  explicit Reservations(std::vector<std::size_t> failing = {}) : failing_(std::move(failing)) {}

  [[nodiscard]] std::function<Result<void>(std::uint64_t)> hook() {
    return [this](std::uint64_t epoch) {
      const std::lock_guard lock(mutex_);
      const std::size_t call = epochs_.size();
      epochs_.push_back(epoch);
      if (std::find(failing_.begin(), failing_.end(), call) != failing_.end()) {
        return Result<void>::failure(Error{ErrorCode::io_error, "injected reservation failure"});
      }
      return Result<void>::success();
    };
  }
  [[nodiscard]] std::vector<std::uint64_t> epochs() const {
    const std::lock_guard lock(mutex_);
    return epochs_;
  }

 private:
  mutable std::mutex mutex_;
  std::vector<std::uint64_t> epochs_;
  std::vector<std::size_t> failing_;
};

// 1D-P: the pipeline announces each of its two threads once, on that thread, before it works; the
// consumer is the one that calls the sink. The output is the same with and without the hook.
class ThreadNotingSink final : public EventSink {
 public:
  Result<SinkAck> submit(std::span<const NormalizedEvent> events) override {
    {
      const std::lock_guard lock(mutex_);
      thread_ = std::this_thread::get_id();
    }
    return inner_.submit(events);
  }
  Result<void> flush(Deadline deadline) override { return inner_.flush(deadline); }
  [[nodiscard]] std::thread::id thread() const {
    const std::lock_guard lock(mutex_);
    return thread_;
  }
  [[nodiscard]] std::vector<NormalizedEvent> events() const { return inner_.events(); }

 private:
  mutable std::mutex mutex_;
  std::thread::id thread_;
  InMemorySink inner_;
};

TEST(PipelineThreads, AreAnnouncedOnceWithTheirRoleAndChangeNoOutput) {
  std::mutex mutex;
  std::map<std::string, std::vector<std::thread::id>> started;
  std::vector<std::vector<NormalizedEvent>> outputs;
  for (const bool hooked : {false, true}) {
    auto options = test::default_options();
    if (hooked) {
      options.on_thread_start = [&](std::string_view role) {
        const std::lock_guard lock(mutex);
        started[std::string(role)].push_back(std::this_thread::get_id());
      };
    }
    auto noting = std::make_unique<ThreadNotingSink>();
    const ThreadNotingSink* sink = noting.get();
    auto rig = make_rig({}, options, std::move(noting));
    ASSERT_NE(rig, nullptr);
    ASSERT_TRUE(rig->pipeline->start().has_value());
    ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
    if (hooked) {
      const std::lock_guard lock(mutex);
      ASSERT_EQ(started.size(), 2U);
      ASSERT_EQ(started["consumer"].size(), 1U);
      ASSERT_EQ(started["producer"].size(), 1U);
      EXPECT_EQ(started["consumer"].front(), sink->thread());
      EXPECT_NE(started["producer"].front(), sink->thread());
      EXPECT_NE(started["producer"].front(), std::this_thread::get_id());
    }
    rig->pipeline->stop();
    outputs.push_back(sink->events());
  }
  EXPECT_EQ(outputs[0].size(), 14U);
  EXPECT_EQ(outputs[0], outputs[1]);
}

TEST(PipelineSinkHooks, PollRunsWhileNoEventArrives) {
  auto hooks = std::make_unique<HookSink>();
  const HookSink* sink = hooks.get();
  auto rig = make_rig({}, test::default_options(), std::move(hooks));
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  // The source is exhausted and the queue empty; the consumer still polls the sink.
  const std::uint64_t idle = sink->polls();
  const auto deadline = std::chrono::steady_clock::now() + kIdleTimeout;
  while (sink->polls() < idle + 3 && std::chrono::steady_clock::now() < deadline) {
    std::this_thread::sleep_for(milliseconds{5});
  }
  EXPECT_GE(sink->polls(), idle + 3);
  rig->pipeline->stop();
}

TEST(PipelineSinkHooks, StopEndsTheStreamBeforeTheFinalFlush) {
  auto hooks = std::make_unique<HookSink>();
  const HookSink* sink = hooks.get();
  auto rig = make_rig({}, test::default_options(), std::move(hooks));
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  EXPECT_EQ(sink->calls(), (std::vector<std::string>{"end_stream 1:14", "flush"}));
  // A run that issued no number ends no stream.
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  EXPECT_EQ(sink->calls(), (std::vector<std::string>{"end_stream 1:14", "flush", "flush"}));
}

TEST(PipelineSinkHooks, EndStreamReportsNumbersTheSinkNeverReceived) {
  // The drain deadline clears the queue: the stream still ended at its last issued number.
  auto options = test::default_options();
  options.sink_batch = 1;
  options.drain_deadline = milliseconds{0};
  auto rig = make_rig({}, options, std::make_unique<SlowSink>(milliseconds{25}));
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(wait_for_sequenced(*rig->pipeline, 14));
  rig->pipeline->stop();
  EXPECT_GT(rig->pipeline->snapshot().counters.queue.cleared, 0U);
  EXPECT_EQ(rig->pipeline->snapshot().last_sequence, 14U);
}

TEST(PipelineEpochReservation, EachEpochIsReservedBeforeUse) {
  Reservations reservations;
  mock::FaultPlan plan;
  plan.boot_change_at = 6;
  auto options = test::default_options();
  options.initial_stream_epoch = 5;
  options.reserve_stream_epoch = reservations.hook();
  auto rig = make_rig(plan, options);
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  // The start reserved 5, the boot change 6.
  EXPECT_EQ(reservations.epochs(), (std::vector<std::uint64_t>{5, 6}));
  const auto events = rig->memory().events();
  ASSERT_EQ(events.size(), 14U);
  EXPECT_EQ(events.front().event.stream_epoch, 5U);
  EXPECT_EQ(events.back().event.stream_epoch, 6U);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  rig->pipeline->stop();
  EXPECT_EQ(reservations.epochs(), (std::vector<std::uint64_t>{5, 6, 7}));
}

TEST(PipelineEpochReservation, AFailedReservationBlocksTheStartAndTheRetryUsesTheSameEpoch) {
  Reservations reservations({0});
  auto options = test::default_options();
  options.reserve_stream_epoch = reservations.hook();
  auto rig = make_rig({}, options);
  ASSERT_NE(rig, nullptr);
  const auto started = rig->pipeline->start();
  ASSERT_FALSE(started.has_value());
  EXPECT_EQ(started.error().code, ErrorCode::io_error);
  const auto failed = rig->pipeline->snapshot();
  EXPECT_EQ(failed.state, HealthState::failed);
  ASSERT_TRUE(failed.error.has_value());
  EXPECT_EQ(failed.counters.source.received, 0U);  // the source never started
  EXPECT_EQ(rig->memory().size(), 0U);
  // Nothing was emitted under epoch 1: the retry reserves it again and uses it.
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  EXPECT_EQ(reservations.epochs(), (std::vector<std::uint64_t>{1, 1}));
  const auto events = rig->memory().events();
  ASSERT_EQ(events.size(), 14U);
  EXPECT_EQ(events.front().event.stream_epoch, 1U);
  EXPECT_FALSE(rig->pipeline->snapshot().error.has_value());
}

TEST(PipelineEpochReservation, AFailedReservationAtABootChangeEndsTheRun) {
  Reservations reservations({1});
  mock::FaultPlan plan;
  plan.boot_change_at = 6;
  auto options = test::default_options();
  options.reserve_stream_epoch = reservations.hook();
  auto rig = make_rig(plan, options);
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  const auto snapshot = rig->pipeline->snapshot();
  ASSERT_TRUE(snapshot.error.has_value());
  EXPECT_EQ(snapshot.error->code, ErrorCode::io_error);
  EXPECT_EQ(snapshot.stream_epoch, 1U);
  rig->pipeline->stop();
  // Nothing is emitted under an epoch that a later run could repeat.
  const auto events = rig->memory().events();
  ASSERT_EQ(events.size(), 6U);
  for (const auto& event : events) {
    EXPECT_EQ(event.event.stream_epoch, 1U);
    EXPECT_EQ(event.event.boot_id, test::boot(1));
  }
}

}  // namespace
}  // namespace agentforge::sensor
