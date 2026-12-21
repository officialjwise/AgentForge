// Phase 1D: lifecycle events and heartbeats, health 1.3 (DEC-1C-04 starting report, per-stage
// loss, delivery provider, profile) and the binary digest.
#include "agentforge/sensor/lifecycle.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <thread>
#include <variant>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/digest.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

using std::chrono::milliseconds;
constexpr milliseconds kIdleTimeout{10'000};

PipelineOptions lifecycle_options() {
  PipelineOptions options = test::default_options();
  options.lifecycle_events = true;
  options.heartbeat_interval = std::chrono::seconds{1};
  options.build =
      SensorBuildInfo{"sha256:1111111111111111111111111111111111111111111111111111111111111111",
                      "6.8.0-synthetic", "aarch64"};
  return options;
}

std::vector<LifecycleType> lifecycle_types(const std::vector<NormalizedEvent>& events) {
  std::vector<LifecycleType> types;
  for (const auto& event : events) {
    if (const auto* lifecycle = std::get_if<LifecycleDetail>(&event.detail)) {
      types.push_back(lifecycle->type);
    }
  }
  return types;
}

// A source that never runs dry and never delivers a record: the producer keeps polling, so
// heartbeats come from the clock alone.
class IdleSource final : public EventSource {
 public:
  Result<void> start(const SourceStartOptions& /*options*/) override {
    started_ = true;
    return Result<void>::success();
  }
  Result<std::size_t> poll(std::span<RawRecord> /*out*/, milliseconds timeout) override {
    std::this_thread::sleep_for(std::min(timeout, milliseconds{5}));
    return Result<std::size_t>::success(0);
  }
  void stop() noexcept override { started_ = false; }
  [[nodiscard]] SourceKind kind() const noexcept override { return SourceKind::mock; }
  [[nodiscard]] SourceCapabilities capabilities() const override {
    return SourceCapabilities{
        {HookReport{"idle.hook", started_ ? status_.load() : HookStatus::not_attempted, "test"}}};
  }
  [[nodiscard]] SourceCounters counters() const noexcept override { return SourceCounters{}; }
  void set_status(HookStatus status) noexcept { status_ = status; }

 private:
  std::atomic<HookStatus> status_{HookStatus::attached};
  std::atomic<bool> started_{false};
};

// A delivery provider with fixed values (the spool and transport are separate components). Its
// spool loss is cumulative, as the interface requires: the test raises it while a run is active.
class FixedDelivery final : public DeliveryMetricsProvider {
 public:
  [[nodiscard]] std::optional<SpoolUsage> spool_usage() const override {
    return SpoolUsage{100, 1000, 2, 30};
  }
  [[nodiscard]] std::optional<DeliveryMetrics> delivery_metrics() const override {
    DeliveryMetrics metrics;
    metrics.batches_sent = 3;
    metrics.batches_acked = 2;
    return metrics;
  }
  [[nodiscard]] std::optional<std::uint64_t> spool_loss() const override {
    return spool_lost_.load();
  }
  [[nodiscard]] std::optional<std::uint64_t> transport_loss() const override {
    return transport_lost_.load();
  }
  [[nodiscard]] std::vector<std::string> degraded_reasons() const override {
    return {"spool_full", "Not A Name", "spool_full"};
  }
  void lose_at_spool(std::uint64_t count) { spool_lost_.fetch_add(count); }
  void lose_at_transport(std::uint64_t count) { transport_lost_.fetch_add(count); }

 private:
  std::atomic<std::uint64_t> spool_lost_{0};
  std::atomic<std::uint64_t> transport_lost_{0};
};

TEST(StartingHealth, IsNotDegradedBeforeTheHooksAreAttempted) {
  // DEC-1C-04: the mock's hook is not_attempted until start(); the starting report must not
  // read as hook_unavailable, and says so with attach_attempted false.
  auto rig = test::make_rig();
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  const auto reports = rig->reporter.snapshots();
  ASSERT_GE(reports.size(), 2U);
  const HealthSnapshot& starting = reports.front();
  EXPECT_EQ(starting.state, HealthState::starting);
  EXPECT_FALSE(starting.attach_attempted);
  ASSERT_EQ(starting.hooks.size(), 1U);
  EXPECT_EQ(starting.hooks.front().status, HookStatus::not_attempted);
  EXPECT_TRUE(starting.degraded_reasons.empty());
  EXPECT_FALSE(nlohmann::json::parse(to_json_line(starting)).at("attach_attempted").get<bool>());
  for (std::size_t index = 1; index < reports.size(); ++index) {
    EXPECT_TRUE(reports[index].attach_attempted) << index;
  }
}

TEST(StartingHealth, AFailedStartStillReportsHookUnavailable) {
  mock::FaultPlan plan;
  plan.fail_start = true;
  auto rig = test::make_rig(plan);
  ASSERT_NE(rig, nullptr);
  EXPECT_FALSE(rig->pipeline->start().has_value());
  const auto reports = rig->reporter.snapshots();
  ASSERT_GE(reports.size(), 2U);
  EXPECT_TRUE(reports.back().attach_attempted);
  EXPECT_EQ(reports.back().degraded_reasons,
            std::vector<DegradedReason>{DegradedReason::hook_unavailable});
}

TEST(Lifecycle, OffByDefault) {
  auto rig = test::make_rig();
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  EXPECT_TRUE(lifecycle_types(rig->memory().events()).empty());
  EXPECT_EQ(rig->pipeline->snapshot().counters.lifecycle_generated, 0U);
}

TEST(Lifecycle, RecordsAreSequencedInTheSameStream) {
  mock::FaultPlan plan;
  plan.malformed_at = {2};
  plan.drop_at = {5};
  auto rig = test::make_rig(plan, lifecycle_options());
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  const auto events = rig->memory().events();
  for (std::size_t index = 0; index < events.size(); ++index) {
    EXPECT_EQ(events[index].event.sequence, index + 1);
  }
  // Start and configuration first; at the end the counted losses (one record dropped at the
  // source, one malformed), then sensor_stop.
  EXPECT_EQ(lifecycle_types(events),
            (std::vector<LifecycleType>{LifecycleType::sensor_start, LifecycleType::config_loaded,
                                        LifecycleType::loss_marker, LifecycleType::loss_marker,
                                        LifecycleType::sensor_stop}));
  const auto& start = std::get<LifecycleDetail>(events.front().detail);
  ASSERT_TRUE(start.hooks.has_value());
  EXPECT_EQ(start.hooks->front().status, HookStatus::attached);
  EXPECT_EQ(start.build->kernel_release, "6.8.0-synthetic");
  const auto& staging = std::get<LifecycleDetail>(events[events.size() - 3].detail);
  EXPECT_EQ(staging.loss_marker->stage, LossStage::staging);
  EXPECT_EQ(staging.loss_marker->count, 1U);
  EXPECT_EQ(staging.loss_marker->reason, "source_dropped");
  const auto& pipeline = std::get<LifecycleDetail>(events[events.size() - 2].detail);
  EXPECT_EQ(pipeline.loss_marker->stage, LossStage::pipeline);
  EXPECT_EQ(pipeline.loss_marker->count, 1U);
  const auto& stop = std::get<LifecycleDetail>(events.back().detail);
  EXPECT_EQ(stop.type, LifecycleType::sensor_stop);
  EXPECT_EQ(stop.loss->staging, 1U);
  EXPECT_EQ(stop.loss->pipeline, 1U);
  EXPECT_FALSE(stop.loss->kernel.has_value());  // the mock has no kernel part

  const auto snapshot = rig->pipeline->snapshot();
  EXPECT_EQ(snapshot.counters.lifecycle_generated, 5U);
  test::expect_reconciled(snapshot.counters);

  for (const auto& event : events) {
    if (!std::holds_alternative<LifecycleDetail>(event.detail)) {
      continue;
    }
    const auto json = nlohmann::json::parse(to_json_line(event));
    EXPECT_EQ(json.at("schema"), kLifecycleEventSchemaId);
    EXPECT_EQ(json.at("schema_version"), "1.0");
    EXPECT_EQ(json.at("collector_id"), test::kCollector);
    EXPECT_EQ(json.at("config_version"), "test-config-1");
    EXPECT_FALSE(json.contains("process"));
    EXPECT_FALSE(json.contains("workload"));
  }
}

TEST(Lifecycle, HeartbeatsAndHookChangesFollowTheClock) {
  IdleSource source;
  auto clock = test::fixture_clock();
  StaticWorkloadResolver resolver({}, std::nullopt);
  ProcessNormalizer normalizer(*clock, resolver, std::string{"test-config-1"});
  InMemorySink sink;
  RecordingHealthReporter reporter;
  auto created = SensorPipeline::create(
      lifecycle_options(), SensorPipeline::Parts{source, normalizer, sink, *clock, reporter});
  ASSERT_TRUE(created.has_value());
  auto pipeline = std::move(created).value();
  ASSERT_TRUE(pipeline->start().has_value());
  std::this_thread::sleep_for(milliseconds{1'200});
  source.set_status(HookStatus::failed);
  std::this_thread::sleep_for(milliseconds{1'100});
  pipeline->stop();
  const auto types = lifecycle_types(sink.events());
  ASSERT_GE(types.size(), 5U);
  EXPECT_EQ(types.front(), LifecycleType::sensor_start);
  EXPECT_EQ(types.back(), LifecycleType::sensor_stop);
  EXPECT_GE(std::count(types.begin(), types.end(), LifecycleType::heartbeat), 1);
  // attached -> failed while running; failed -> not_attempted when stop() stops the source
  // before the producer writes sensor_stop.
  std::vector<HookStatusChange> changes;
  for (const auto& event : sink.events()) {
    const auto* lifecycle = std::get_if<LifecycleDetail>(&event.detail);
    if (lifecycle != nullptr && lifecycle->type == LifecycleType::hook_status_change) {
      changes.push_back(*lifecycle->hook_change);
    }
  }
  EXPECT_EQ(changes,
            (std::vector<HookStatusChange>{
                HookStatusChange{"idle.hook", HookStatus::attached, HookStatus::failed},
                HookStatusChange{"idle.hook", HookStatus::failed, HookStatus::not_attempted}}));
}

TEST(Lifecycle, CreateValidatesTheHeartbeatInterval) {
  for (const auto interval : {milliseconds{999}, milliseconds{60'001}}) {
    PipelineOptions options = lifecycle_options();
    options.heartbeat_interval = interval;
    EXPECT_EQ(test::make_rig({}, options), nullptr) << interval.count();
  }
}

TEST(Lifecycle, CreateValidatesTheBuildInfo) {
  const std::array<SensorBuildInfo, 4> invalid{
      SensorBuildInfo{"sha256:ABC", std::nullopt, std::nullopt},
      SensorBuildInfo{std::nullopt, "6.8.0 generic", std::nullopt},
      SensorBuildInfo{std::nullopt, std::nullopt, ""},
      SensorBuildInfo{std::nullopt, std::nullopt, std::string(129, 'a')},
  };
  for (const auto& build : invalid) {
    PipelineOptions options = lifecycle_options();
    options.build = build;
    EXPECT_EQ(test::make_rig({}, options), nullptr);
  }
  EXPECT_TRUE(is_valid_build_info(SensorBuildInfo{}));
  EXPECT_TRUE(is_build_token("6.8.0-155-generic"));
  EXPECT_TRUE(is_build_token("x86_64"));
}

// One record of every lifecycle type, byte for byte the shared contract fixture
// packages/contracts/fixtures/sensor/lifecycle/lifecycle-events.synthetic.v1.jsonl.
std::string lifecycle_golden_lines() {
  const SensorBuildInfo build{
      "sha256:0000000000000000000000000000000000000000000000000000000000000000", "6.8.0-synthetic",
      "aarch64"};
  const LossByStage loss{std::nullopt, 0, 2, std::nullopt, std::nullopt};
  std::vector<LifecycleDetail> details(6);
  details[0].type = LifecycleType::sensor_start;
  details[0].build = build;
  details[0].hooks = std::vector<HookReport>{
      HookReport{"mock.fixture_replay", HookStatus::attached, "synthetic fixture replay"}};
  details[1].type = LifecycleType::config_loaded;
  details[1].build = build;
  details[2].type = LifecycleType::hook_status_change;
  details[2].hook_change =
      HookStatusChange{"mock.fixture_replay", HookStatus::attached, HookStatus::failed};
  details[3].type = LifecycleType::loss_marker;
  details[3].loss_marker =
      LossMarker{LossStage::pipeline, std::nullopt, std::nullopt, 2, "pipeline_loss"};
  details[4].type = LifecycleType::heartbeat;
  details[4].loss = loss;
  details[4].uptime_ns = 10'000'000'000;
  details[5].type = LifecycleType::sensor_stop;
  details[5].loss = loss;
  details[5].uptime_ns = 12'500'000'000;
  std::string lines;
  std::uint64_t sequence = 1;
  for (const auto& detail : details) {
    NormalizedEvent event;
    event.event.source_kind = SourceKind::synthetic_fixture;
    event.event.collector_id = std::string{test::kCollector};
    event.event.boot_id = test::boot(1);
    event.event.stream_epoch = 1;
    event.event.sequence = sequence;
    event.event.monotonic_ns = 1'000'000'000 + (sequence * 1'000);
    event.event.observed_time_utc = "2026-01-01T00:00:0" + std::to_string(sequence) + "Z";
    event.config_version = "test-config-1";
    event.detail = detail;
    lines += to_json_line(event) + "\n";
    ++sequence;
  }
  return lines;
}

TEST(Lifecycle, GoldenFixtureMatchesTheSharedContractFixture) {
  const auto path =
      test::sensor_fixtures_dir() / "lifecycle" / "lifecycle-events.synthetic.v1.jsonl";
  const std::string output = lifecycle_golden_lines();
  static_cast<void>(test::update_golden(path, output));
  std::ifstream input(path, std::ios::binary);
  ASSERT_TRUE(input) << path;
  const std::string golden{std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
  EXPECT_EQ(output, golden);
}

TEST(Lifecycle, JsonOfEveryTypeHasEveryMember) {
  NormalizedEvent event;
  event.event.collector_id = std::string{test::kCollector};
  event.event.boot_id = test::boot(1);
  event.event.stream_epoch = 1;
  event.event.sequence = 7;
  event.event.monotonic_ns = 42;
  LifecycleDetail marker;
  marker.type = LifecycleType::loss_marker;
  marker.loss_marker = LossMarker{LossStage::kernel, 3, 5, std::nullopt, "ring_buffer_full"};
  event.detail = marker;
  const auto json = nlohmann::json::parse(to_json_line(event));
  for (const char* member :
       {"schema", "schema_version", "lifecycle_type", "source_kind", "collector_id", "boot_id",
        "stream_epoch", "sequence", "monotonic_ns", "observed_time_utc", "config_version", "build",
        "hooks", "hook_change", "loss_marker", "loss", "uptime_ns"}) {
    EXPECT_TRUE(json.contains(member)) << member;
  }
  EXPECT_EQ(json.size(), 17U);
  EXPECT_EQ(json.at("loss_marker").at("from_sequence"), "3");
  EXPECT_TRUE(json.at("loss_marker").at("count").is_null());
  EXPECT_TRUE(json.at("build").is_null());
}

TEST(LifecycleNames, MatchTheirEnums) {
  for (std::size_t index = 0; index < kLifecycleTypeNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<LifecycleType>(index)), kLifecycleTypeNames[index]);
  }
  for (std::size_t index = 0; index < kLossStageNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<LossStage>(index)), kLossStageNames[index]);
  }
  EXPECT_TRUE(is_reason_name("ring_buffer_full"));
  EXPECT_FALSE(is_reason_name(""));
  EXPECT_FALSE(is_reason_name("1abc"));
  EXPECT_FALSE(is_reason_name("Spool"));
  EXPECT_FALSE(is_reason_name(std::string(65, 'a')));
}

TEST(HealthV13, DeliveryProviderFillsSpoolDeliveryAndReasons) {
  FixedDelivery delivery;
  auto rig = test::make_rig();
  ASSERT_NE(rig, nullptr);
  // Rebuild the pipeline over the same parts with the provider.
  auto created = SensorPipeline::create(
      test::default_options(), SensorPipeline::Parts{*rig->source, *rig->normalizer, *rig->sink,
                                                     *rig->clock, rig->reporter, &delivery});
  ASSERT_TRUE(created.has_value());
  auto pipeline = std::move(created).value();
  delivery.lose_at_spool(10);  // before this run: not its loss
  ASSERT_TRUE(pipeline->start().has_value());
  ASSERT_TRUE(pipeline->wait_until_idle(kIdleTimeout));
  delivery.lose_at_spool(4);
  const auto running = pipeline->snapshot();
  EXPECT_EQ(running.state, HealthState::degraded);
  EXPECT_TRUE(running.degraded_reasons.empty());
  EXPECT_EQ(running.extended_degraded_reasons, std::vector<std::string>{"spool_full"});
  ASSERT_TRUE(running.spool.has_value());
  EXPECT_EQ(running.spool->bytes_limit, 1000U);
  EXPECT_EQ(running.delivery->batches_sent, 3U);
  // Health counts loss since the stream started (health 1.3 loss_by_stage), like the pipeline's
  // own stages: the provider's cumulative count minus its value when the run started.
  EXPECT_EQ(running.loss.spool, 4U);
  EXPECT_EQ(running.loss.transport, 0U);
  pipeline->stop();
  EXPECT_EQ(pipeline->snapshot().loss.spool, 4U);
  ASSERT_TRUE(pipeline->start().has_value());
  EXPECT_EQ(pipeline->snapshot().loss.spool, 0U);
  delivery.lose_at_spool(2);
  EXPECT_EQ(pipeline->snapshot().loss.spool, 2U);
  pipeline->stop();
}

// A delivery provider whose degraded reasons the test sets, and whose metrics carry a drain outcome
// that the pipeline must never pass on (only stop_drain's outcome reaches the stopped record).
class ReasonDelivery final : public DeliveryMetricsProvider {
 public:
  [[nodiscard]] std::optional<SpoolUsage> spool_usage() const override {
    return SpoolUsage{0, 1000, 0, std::nullopt};
  }
  [[nodiscard]] std::optional<DeliveryMetrics> delivery_metrics() const override {
    DeliveryMetrics metrics;
    metrics.drain_outcome = DrainOutcome{DrainResult::timeout, 99, 99};
    return metrics;
  }
  [[nodiscard]] std::optional<std::uint64_t> spool_loss() const override { return 0; }
  [[nodiscard]] std::optional<std::uint64_t> transport_loss() const override { return 0; }
  [[nodiscard]] std::vector<std::string> degraded_reasons() const override {
    const std::lock_guard lock(mutex_);
    return reasons_;
  }
  void set_reasons(std::vector<std::string> reasons) {
    const std::lock_guard lock(mutex_);
    reasons_ = std::move(reasons);
  }

 private:
  mutable std::mutex mutex_;
  std::vector<std::string> reasons_;
};

std::unique_ptr<SensorPipeline> pipeline_over(test::PipelineRig& rig,
                                              const DeliveryMetricsProvider& delivery,
                                              PipelineOptions options = test::default_options()) {
  auto created = SensorPipeline::create(
      std::move(options), SensorPipeline::Parts{*rig.source, *rig.normalizer, *rig.sink, *rig.clock,
                                                rig.reporter, &delivery});
  return created.has_value() ? std::move(created).value() : nullptr;
}

// Health 1.4 (DEC-1D-122 D5, DC-SEN-050): a delivery that has not started yet is no fault.
TEST(HealthV14, TransportNotStartedAloneReadsStarting) {
  ReasonDelivery delivery;
  delivery.set_reasons({std::string{kTransportNotStartedReason}});
  auto rig = test::make_rig();
  ASSERT_NE(rig, nullptr);
  auto pipeline = pipeline_over(*rig, delivery);
  ASSERT_NE(pipeline, nullptr);
  ASSERT_TRUE(pipeline->start().has_value());
  ASSERT_TRUE(pipeline->wait_until_idle(kIdleTimeout));
  const HealthSnapshot alone = pipeline->snapshot();
  EXPECT_EQ(alone.state, HealthState::starting);
  EXPECT_EQ(alone.extended_degraded_reasons,
            std::vector<std::string>{std::string{kTransportNotStartedReason}})
      << "the reason is still reported; only the state changes";
  EXPECT_EQ(nlohmann::json::parse(to_json_line(alone)).at("state"), "starting");
  delivery.set_reasons({std::string{kTransportNotStartedReason}, "receiver_unreachable"});
  EXPECT_EQ(pipeline->snapshot().state, HealthState::degraded) << "any other reason degrades";
  delivery.set_reasons({"receiver_unreachable"});
  EXPECT_EQ(pipeline->snapshot().state, HealthState::degraded);
  delivery.set_reasons({});
  EXPECT_EQ(pipeline->snapshot().state, HealthState::running);
  delivery.set_reasons({std::string{kTransportNotStartedReason}});
  pipeline->stop();
  EXPECT_EQ(pipeline->snapshot().state, HealthState::stopped) << "only a running state changes";
}

// Health 1.4 (DEC-1D-122 D4): stop() calls stop_drain once, after the sink's final flush and
// before the stopped record, which alone carries the outcome.
TEST(HealthV14, StopDrainRunsBeforeTheStoppedRecordWhichAloneCarriesItsOutcome) {
  ReasonDelivery delivery;
  auto rig = test::make_rig();
  ASSERT_NE(rig, nullptr);
  int calls = 0;
  std::optional<HealthState> last_before_drain;
  PipelineOptions options = test::default_options();
  options.stop_drain = [&]() -> std::optional<DrainOutcome> {
    ++calls;
    const auto so_far = rig->reporter.snapshots();
    if (!so_far.empty()) {
      last_before_drain = so_far.back().state;
    }
    return DrainOutcome{DrainResult::drained, 0, 5};
  };
  auto pipeline = pipeline_over(*rig, delivery, std::move(options));
  ASSERT_NE(pipeline, nullptr);
  ASSERT_TRUE(pipeline->start().has_value());
  ASSERT_TRUE(pipeline->wait_until_idle(kIdleTimeout));
  EXPECT_FALSE(pipeline->snapshot().delivery->drain_outcome.has_value())
      << "a provider's outcome is never passed on";
  pipeline->stop();
  EXPECT_EQ(calls, 1);
  EXPECT_EQ(last_before_drain, HealthState::stopping) << "the drain precedes the stopped record";
  const auto reports = rig->reporter.snapshots();
  ASSERT_FALSE(reports.empty());
  ASSERT_EQ(reports.back().state, HealthState::stopped);
  EXPECT_EQ(reports.back().delivery->drain_outcome,
            std::optional<DrainOutcome>(DrainOutcome{DrainResult::drained, 0, 5}));
  for (std::size_t index = 0; index + 1 < reports.size(); ++index) {
    EXPECT_FALSE(reports[index].delivery->drain_outcome.has_value()) << index;
  }
  test::expect_reconciled(reports.back().counters);
  // A restart starts without an outcome.
  ASSERT_TRUE(pipeline->start().has_value());
  EXPECT_FALSE(pipeline->snapshot().delivery->drain_outcome.has_value());
  pipeline->stop();
  EXPECT_EQ(calls, 2);
}

TEST(HealthV14, WithoutAStopDrainTheStoppedRecordHasNoOutcome) {
  ReasonDelivery delivery;
  auto rig = test::make_rig();
  ASSERT_NE(rig, nullptr);
  auto pipeline = pipeline_over(*rig, delivery);
  ASSERT_NE(pipeline, nullptr);
  ASSERT_TRUE(pipeline->start().has_value());
  ASSERT_TRUE(pipeline->wait_until_idle(kIdleTimeout));
  pipeline->stop();
  const auto reports = rig->reporter.snapshots();
  ASSERT_EQ(reports.back().state, HealthState::stopped);
  EXPECT_FALSE(reports.back().delivery->drain_outcome.has_value());
  EXPECT_TRUE(nlohmann::json::parse(to_json_line(reports.back()))
                  .at("delivery")
                  .at("drain_outcome")
                  .is_null());
}

TEST(HealthV14, AFailedStartDoesNotDrain) {
  ReasonDelivery delivery;
  mock::FaultPlan plan;
  plan.fail_start = true;
  auto rig = test::make_rig(plan);
  ASSERT_NE(rig, nullptr);
  int calls = 0;
  PipelineOptions options = test::default_options();
  options.stop_drain = [&calls]() -> std::optional<DrainOutcome> {
    ++calls;
    return std::nullopt;
  };
  auto pipeline = pipeline_over(*rig, delivery, std::move(options));
  ASSERT_NE(pipeline, nullptr);
  EXPECT_FALSE(pipeline->start().has_value());
  pipeline->stop();
  EXPECT_EQ(calls, 0);
}

// Health 1.4 (D3): the mock source's hook reads detached by stop in the stopped record, attached as
// its attachment result.
TEST(HealthV14, TheStoppedRecordShowsTheHookDetachedByTheStop) {
  auto rig = test::make_rig();
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  const HealthSnapshot running = rig->pipeline->snapshot();
  ASSERT_EQ(running.hooks.size(), 1U);
  EXPECT_EQ(current_state(running.hooks.front()), HookCurrentState::active);
  rig->pipeline->stop();
  const HealthSnapshot stopped = rig->reporter.snapshots().back();
  ASSERT_EQ(stopped.state, HealthState::stopped);
  ASSERT_EQ(stopped.hooks.size(), 1U);
  EXPECT_EQ(stopped.hooks.front().status, HookStatus::attached);
  EXPECT_EQ(stopped.hooks.front().detach_reason, HookDetachReason::stop);
  EXPECT_FALSE(monitoring_active(stopped.hooks.front()));
  EXPECT_TRUE(stopped.degraded_reasons.empty()) << "a stop is no degradation";
  ASSERT_TRUE(rig->pipeline->start().has_value());
  EXPECT_EQ(current_state(rig->pipeline->snapshot().hooks.front()), HookCurrentState::active)
      << "a restart attaches again";
  rig->pipeline->stop();
}

TEST(HealthV13, LifecycleRecordsCountTheRunsSpoolAndTransportLoss) {
  FixedDelivery delivery;
  delivery.lose_at_spool(10);  // before this run: not reported by it
  IdleSource source;
  auto clock = test::fixture_clock();
  StaticWorkloadResolver resolver({}, std::nullopt);
  ProcessNormalizer normalizer(*clock, resolver, std::string{"test-config-1"});
  InMemorySink sink;
  RecordingHealthReporter reporter;
  auto created = SensorPipeline::create(
      lifecycle_options(),
      SensorPipeline::Parts{source, normalizer, sink, *clock, reporter, &delivery});
  ASSERT_TRUE(created.has_value());
  auto pipeline = std::move(created).value();
  ASSERT_TRUE(pipeline->start().has_value());
  delivery.lose_at_spool(3);
  delivery.lose_at_transport(2);
  pipeline->stop();  // sensor_stop reads the provider after the losses above
  std::uint64_t spool_marked = 0;
  std::uint64_t transport_marked = 0;
  std::optional<LossByStage> stop_loss;
  for (const auto& event : sink.events()) {
    const auto* lifecycle = std::get_if<LifecycleDetail>(&event.detail);
    if (lifecycle == nullptr) {
      continue;
    }
    if (lifecycle->type == LifecycleType::loss_marker) {
      if (lifecycle->loss_marker->stage == LossStage::spool) {
        spool_marked += lifecycle->loss_marker->count.value_or(0);
      } else if (lifecycle->loss_marker->stage == LossStage::transport) {
        transport_marked += lifecycle->loss_marker->count.value_or(0);
      }
    }
    if (lifecycle->type == LifecycleType::sensor_stop) {
      stop_loss = lifecycle->loss;
    }
  }
  EXPECT_EQ(spool_marked, 3U);
  EXPECT_EQ(transport_marked, 2U);
  ASSERT_TRUE(stop_loss.has_value());
  EXPECT_EQ(stop_loss->spool, 3U);
  EXPECT_EQ(stop_loss->transport, 2U);
}

TEST(HealthV13, ProfileCountsEveryBatchAndRecord) {
  auto rig = test::make_rig();
  ASSERT_NE(rig, nullptr);
  ASSERT_TRUE(rig->pipeline->start().has_value());
  ASSERT_TRUE(rig->pipeline->wait_until_idle(kIdleTimeout));
  rig->pipeline->stop();
  const auto snapshot = rig->pipeline->snapshot();
  ASSERT_TRUE(snapshot.profile.has_value());
  EXPECT_EQ(snapshot.profile->producer_records, snapshot.counters.source.received);
  EXPECT_GE(snapshot.profile->producer_batches, 1U);
  EXPECT_EQ(snapshot.profile->consumer_events, snapshot.counters.sink.submitted);
  EXPECT_GE(snapshot.profile->consumer_batches, 1U);
  EXPECT_FALSE(snapshot.spool.has_value());
  EXPECT_FALSE(snapshot.delivery.has_value());
  EXPECT_EQ(snapshot.loss, (LossByStage{std::nullopt, 0, 0, std::nullopt, std::nullopt}));
}

TEST(Digest, Sha256OfKnownInputs) {
  // FIPS 180-2 test vector "abc".
  EXPECT_EQ(sha256_bytes("abc").value(),
            "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  EXPECT_EQ(sha256_bytes("").value(),
            "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
}

TEST(Digest, FileDigestMatchesTheBytesAndFailsClosed) {
  const auto path = std::filesystem::temp_directory_path() /
                    ("af-digest-test-" +
                     std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
  std::string content(200'000, 'x');  // more than one read chunk
  {
    std::ofstream file(path, std::ios::binary);
    file << content;
  }
  const auto digest = sha256_file(path);
  std::filesystem::remove(path);
  ASSERT_TRUE(digest.has_value());
  EXPECT_EQ(digest.value(), sha256_bytes(content).value());
  EXPECT_TRUE(is_sha256_digest(digest.value()));
  const auto missing = sha256_file(path);
  ASSERT_FALSE(missing.has_value());
  EXPECT_EQ(missing.error().code, ErrorCode::io_error);
  EXPECT_FALSE(is_sha256_digest("sha256:ABC"));
  EXPECT_FALSE(is_sha256_digest("md5:" + std::string(64, '0')));
}

// DC-SEN-036: a sink that loses every event before seal() at the spool, as a full spool would,
// after a delay per submission that builds a backlog in the queue. It keeps the events it
// receives after seal(): the run's final records.
class FullSpoolSink final : public EventSink, public DeliveryMetricsProvider {
 public:
  explicit FullSpoolSink(milliseconds delay) : delay_(delay) {}
  Result<SinkAck> submit(std::span<const NormalizedEvent> events) override {
    std::this_thread::sleep_for(delay_);
    const std::lock_guard lock(mutex_);
    for (const NormalizedEvent& event : events) {
      if (sealed_) {
        final_records_.push_back(event);
      } else {
        ++lost_;
      }
    }
    return Result<SinkAck>::success(SinkAck{events.size()});
  }
  Result<void> flush(Deadline /*deadline*/) override { return Result<void>::success(); }
  Result<void> seal(Deadline /*deadline*/) override {
    const std::lock_guard lock(mutex_);
    ++seals_;
    sealed_ = true;
    return Result<void>::success();
  }
  [[nodiscard]] std::optional<SpoolUsage> spool_usage() const override { return std::nullopt; }
  [[nodiscard]] std::optional<DeliveryMetrics> delivery_metrics() const override {
    return std::nullopt;
  }
  [[nodiscard]] std::optional<std::uint64_t> spool_loss() const override {
    const std::lock_guard lock(mutex_);
    return lost_;
  }
  [[nodiscard]] std::optional<std::uint64_t> transport_loss() const override { return 0U; }
  [[nodiscard]] std::vector<std::string> degraded_reasons() const override { return {}; }

  [[nodiscard]] std::uint64_t lost() const {
    const std::lock_guard lock(mutex_);
    return lost_;
  }
  [[nodiscard]] int seals() const {
    const std::lock_guard lock(mutex_);
    return seals_;
  }
  [[nodiscard]] std::vector<NormalizedEvent> final_records() const {
    const std::lock_guard lock(mutex_);
    return final_records_;
  }

 private:
  milliseconds delay_;
  mutable std::mutex mutex_;
  bool sealed_{false};
  int seals_{0};
  std::uint64_t lost_{0};
  std::vector<NormalizedEvent> final_records_;
};

std::unique_ptr<SensorPipeline> pipeline_over(test::PipelineRig& rig, FullSpoolSink& sink,
                                              PipelineOptions options) {
  auto created = SensorPipeline::create(
      std::move(options),
      SensorPipeline::Parts{*rig.source, *rig.normalizer, sink, *rig.clock, rig.reporter, &sink});
  return created.has_value() ? std::move(created).value() : nullptr;
}

// DC-SEN-036: the queue is drained and the sink sealed before sensor_stop, so the stop record's
// spool loss counts every event before it, the backlog included. Only the final records follow
// the seal.
TEST(StopRecord, CountsTheLossOfEveryEventBeforeIt) {
  mock::FaultPlan plan;
  plan.repeat = 20;
  auto rig = test::make_rig(plan, lifecycle_options());
  ASSERT_NE(rig, nullptr);
  FullSpoolSink sink(milliseconds{2});
  PipelineOptions options = lifecycle_options();
  options.sink_batch = 4;
  options.drain_deadline = milliseconds{30'000};
  auto pipeline = pipeline_over(*rig, sink, options);
  ASSERT_NE(pipeline, nullptr);
  ASSERT_TRUE(pipeline->start().has_value());
  ASSERT_TRUE(pipeline->wait_until_idle(milliseconds{60'000}));
  pipeline->stop();

  EXPECT_EQ(sink.seals(), 1);
  const auto final_records = sink.final_records();
  ASSERT_FALSE(final_records.empty());
  EXPECT_EQ(lifecycle_types(final_records).size(), final_records.size())
      << "only lifecycle records follow the seal";
  const auto& stop = std::get<LifecycleDetail>(final_records.back().detail);
  ASSERT_EQ(stop.type, LifecycleType::sensor_stop);
  ASSERT_TRUE(stop.loss.has_value());
  // Every event before the final records, sensor_start and config_loaded included, was lost.
  EXPECT_EQ(stop.loss->spool, sink.lost());
  EXPECT_EQ(sink.lost(), final_records.front().event.sequence - 1);
  const auto snapshot = pipeline->snapshot();
  EXPECT_TRUE(std::find(snapshot.extended_degraded_reasons.begin(),
                        snapshot.extended_degraded_reasons.end(),
                        kStopDrainTimeoutReason) == snapshot.extended_degraded_reasons.end());
  test::expect_reconciled(snapshot.counters);
}

// DC-SEN-036: when the drain before the stop record misses its deadline, the run writes no stop
// record (rather than one whose loss is incomplete), health says so, and stopping stays bounded.
TEST(StopRecord, IsNotWrittenWhenTheDrainMissesItsDeadline) {
  mock::FaultPlan plan;
  plan.repeat = 20;
  auto rig = test::make_rig(plan, lifecycle_options());
  ASSERT_NE(rig, nullptr);
  FullSpoolSink sink(milliseconds{50});
  PipelineOptions options = lifecycle_options();
  options.sink_batch = 1;
  options.drain_deadline = milliseconds{100};
  auto pipeline = pipeline_over(*rig, sink, options);
  ASSERT_NE(pipeline, nullptr);
  ASSERT_TRUE(pipeline->start().has_value());
  std::this_thread::sleep_for(milliseconds{500});
  const auto stopping = std::chrono::steady_clock::now();
  pipeline->stop();
  const auto took = std::chrono::steady_clock::now() - stopping;
  EXPECT_LT(took, std::chrono::seconds{3}) << "stopping is bounded by the drain deadline";

  EXPECT_EQ(sink.seals(), 0);
  EXPECT_TRUE(sink.final_records().empty());
  const auto snapshot = pipeline->snapshot();
  EXPECT_TRUE(std::find(snapshot.extended_degraded_reasons.begin(),
                        snapshot.extended_degraded_reasons.end(),
                        kStopDrainTimeoutReason) != snapshot.extended_degraded_reasons.end());
  EXPECT_GT(snapshot.counters.queue.cleared, 0U) << "the backlog is counted as undrained";
  EXPECT_TRUE(std::find(snapshot.degraded_reasons.begin(), snapshot.degraded_reasons.end(),
                        DegradedReason::undrained_at_shutdown) != snapshot.degraded_reasons.end());
  test::expect_reconciled(snapshot.counters);
}

}  // namespace
}  // namespace agentforge::sensor
