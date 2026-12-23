#include "agentforge/sensor/health.hpp"

#include <array>
#include <cstddef>
#include <fstream>
#include <iterator>
#include <sstream>
#include <streambuf>
#include <string>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/health_reporter.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

std::filesystem::path golden_path() {
  return test::sensor_fixtures_dir() / "health" / "degraded.synthetic.v1.json";
}

// A deterministic snapshot of a degraded synthetic run: every value is fixed so the JSON can be
// compared byte for byte with the shared contract fixture.
HealthSnapshot degraded_snapshot() {
  HealthSnapshot snapshot;
  snapshot.collector_id = std::string{test::kCollector};
  snapshot.boot_id = test::boot(1);
  snapshot.stream_epoch = 2;
  snapshot.source_kind = SourceKind::synthetic_fixture;
  snapshot.state = HealthState::degraded;
  snapshot.degraded_reasons = {DegradedReason::malformed_records, DegradedReason::queue_overflow};
  snapshot.hooks = {
      HookReport{"mock.fixture_replay", HookStatus::attached, "synthetic fixture replay"}};
  StageCounters& counters = snapshot.counters;
  counters.source = SourceCounters{16, 0, 0};
  counters.parser.accepted = 15;
  counters.parser.rejected = 1;
  counters.parser.rejected_by_code[static_cast<std::size_t>(wire::ParseErrorCode::bad_magic)] = 1;
  counters.normalizer = NormalizerCounters{14, 1, 0};
  counters.sequenced = 14;
  counters.queue.capacity = 8;
  counters.queue.high_watermark = 8;
  counters.queue.pushed = 12;
  counters.queue.popped = 12;
  counters.queue.dropped_newest = 2;
  counters.sink = SinkCounters{12, 12, 0, 0, 0};
  snapshot.last_sequence = 14;
  snapshot.previous_epoch_last_sequence = 14;
  snapshot.config_version = "test-config-1";
  snapshot.uptime_ns = 1'500'000'000;
  // 1.3 (Phase 1D): per-stage loss from the counters above, the build, a delivery provider's
  // view and per-batch timings, all fixed.
  snapshot.loss = loss_by_stage(snapshot);
  snapshot.loss.spool = 0;
  snapshot.loss.transport = 0;
  snapshot.spool = SpoolUsage{4096, 1'048'576, 3, 250};
  DeliveryMetrics delivery;
  delivery.batches_sent = 5;
  delivery.batches_acked = 4;
  delivery.retries = 2;
  delivery.reconnects = 1;
  delivery.oldest_unacked_age_ms = 1200;
  delivery.ack_latency = LatencySummary{60'000, 4, 12, 30, 30};
  delivery.end_to_end_latency = LatencySummary{60'000, 0, std::nullopt, std::nullopt, std::nullopt};
  snapshot.delivery = delivery;
  snapshot.extended_degraded_reasons = {"receiver_unreachable"};
  snapshot.build =
      SensorBuildInfo{"sha256:0000000000000000000000000000000000000000000000000000000000000000",
                      "6.8.0-synthetic", "aarch64"};
  snapshot.profile = PipelineProfile{3, 16, 1'000'000, 40'000, 90'000, 5'000, 7'000, 2, 12, 60'000};
  return snapshot;
}

TEST(Health, JsonMatchesTheSharedFixture) {
  static_cast<void>(test::update_golden(golden_path(), to_json_line(degraded_snapshot()) + "\n"));
  std::ifstream input(golden_path(), std::ios::binary);
  ASSERT_TRUE(input) << golden_path();
  const std::string golden{std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
  EXPECT_EQ(to_json_line(degraded_snapshot()) + "\n", golden);
}

TEST(Health, JsonIsValidAndListsEveryParseErrorCode) {
  const auto json = nlohmann::json::parse(to_json_line(degraded_snapshot()));
  EXPECT_EQ(json.at("schema"), kHealthSchemaId);
  EXPECT_EQ(json.at("schema_version"), "1.4");
  EXPECT_TRUE(json.at("kernel_counters").is_null());
  EXPECT_TRUE(json.at("kernel_groups").is_null());
  EXPECT_TRUE(json.at("coverage").is_null());
  EXPECT_EQ(json.at("counters").at("normalizer").at("dropped_by_policy"), "0");
  EXPECT_TRUE(
      json.at("counters").at("parser").at("rejected_by_code").contains("invalid_field_value"));
  const auto& by_code = json.at("counters").at("parser").at("rejected_by_code");
  EXPECT_EQ(by_code.size(), wire::kParseErrorCodeNames.size());
  for (const auto name : wire::kParseErrorCodeNames) {
    EXPECT_TRUE(by_code.contains(name)) << name;
  }
  EXPECT_TRUE(json.at("error").is_null());
}

// Health 1.4 (DEC-1D-122 D3, DC-SEN-048): each hook says whether it is attached now, and why it
// was detached; status keeps the attachment result for older readers.
TEST(HealthV14, HookStateMembersAreWrittenForEveryState) {
  HealthSnapshot snapshot = degraded_snapshot();
  HookReport active{"hook.active", HookStatus::attached, "a"};
  HookReport stopped{"hook.stopped", HookStatus::attached, "b"};
  stopped.detach_reason = HookDetachReason::stop;
  HookReport required{"hook.required", HookStatus::attached, "c"};
  required.detach_reason = HookDetachReason::required_hook_failed;
  HookReport group{"hook.group", HookStatus::failed, "d"};
  group.detach_reason = HookDetachReason::error;
  const HookReport failed{"hook.failed", HookStatus::failed, "e"};
  const HookReport unsupported{"hook.unsupported", HookStatus::unsupported, "f"};
  const HookReport pending{"hook.pending", HookStatus::not_attempted, "g"};
  snapshot.hooks = {active, stopped, required, group, failed, unsupported, pending};
  const auto hooks = nlohmann::json::parse(to_json_line(snapshot)).at("hooks");
  ASSERT_EQ(hooks.size(), 7U);
  struct Expected {
    const char* status;
    const char* current;
    bool monitoring;
    const char* reason;
  };
  const std::array<Expected, 7> expected{{{"attached", "active", true, nullptr},
                                          {"attached", "detached", false, "stop"},
                                          {"attached", "detached", false, "required_hook_failed"},
                                          {"failed", "detached", false, "error"},
                                          {"failed", "never_attached", false, nullptr},
                                          {"unsupported", "never_attached", false, nullptr},
                                          {"not_attempted", "never_attached", false, nullptr}}};
  for (std::size_t index = 0; index < expected.size(); ++index) {
    const auto& hook = hooks[index];
    EXPECT_EQ(hook.at("status"), expected[index].status) << index;
    EXPECT_EQ(hook.at("attachment_result"), hook.at("status")) << index;
    EXPECT_EQ(hook.at("current_state"), expected[index].current) << index;
    EXPECT_EQ(hook.at("monitoring_active"), expected[index].monitoring) << index;
    if (expected[index].reason == nullptr) {
      EXPECT_TRUE(hook.at("detach_reason").is_null()) << index;
    } else {
      EXPECT_EQ(hook.at("detach_reason"), expected[index].reason) << index;
    }
  }
}

TEST(HealthV14, DrainOutcomeAndAnUncleanPreviousRunAreWritten) {
  HealthSnapshot snapshot = degraded_snapshot();
  snapshot.state = HealthState::stopped;
  snapshot.spool->previous_run_unclean = true;
  snapshot.delivery->drain_outcome = DrainOutcome{DrainResult::timeout, 3, 7};
  const auto json = nlohmann::json::parse(to_json_line(snapshot));
  EXPECT_EQ(json.at("spool").at("previous_run_unclean"), true);
  const auto& outcome = json.at("delivery").at("drain_outcome");
  EXPECT_EQ(outcome.at("result"), "timeout");
  EXPECT_EQ(outcome.at("records_pending"), "3");
  EXPECT_EQ(outcome.at("batches_acknowledged"), "7");
  EXPECT_EQ(outcome.size(), 3U);
  const auto without = nlohmann::json::parse(to_json_line(degraded_snapshot()));
  EXPECT_TRUE(without.at("delivery").at("drain_outcome").is_null());
  EXPECT_EQ(without.at("spool").at("previous_run_unclean"), false);
}

TEST(HealthV14, NamesMatchTheirEnums) {
  EXPECT_EQ(to_string(HookDetachReason::required_hook_failed), "required_hook_failed");
  EXPECT_EQ(to_string(HookDetachReason::stop), "stop");
  EXPECT_EQ(to_string(HookDetachReason::error), "error");
  EXPECT_EQ(to_string(HookCurrentState::active), "active");
  EXPECT_EQ(to_string(HookCurrentState::detached), "detached");
  EXPECT_EQ(to_string(HookCurrentState::never_attached), "never_attached");
  EXPECT_EQ(to_string(DrainResult::drained), "drained");
  EXPECT_EQ(to_string(DrainResult::timeout), "timeout");
  EXPECT_EQ(to_string(DrainResult::receiver_unavailable), "receiver_unavailable");
  EXPECT_EQ(to_string(DrainResult::not_configured), "not_configured");
}

TEST(Health, V13MembersAreWritten) {
  const auto json = nlohmann::json::parse(to_json_line(degraded_snapshot()));
  EXPECT_EQ(json.at("attach_attempted"), true);
  // pipeline = parser.rejected (1) + queue.dropped_newest (2); no kernel part.
  EXPECT_EQ(json.at("loss"), (nlohmann::json{{"kernel", nullptr},
                                             {"staging", "0"},
                                             {"pipeline", "3"},
                                             {"spool", "0"},
                                             {"transport", "0"}}));
  EXPECT_EQ(json.at("spool").at("bytes_limit"), "1048576");
  EXPECT_EQ(json.at("delivery").at("ack_latency").at("p95_ms"), "30");
  EXPECT_TRUE(json.at("delivery").at("end_to_end_latency").at("p50_ms").is_null());
  EXPECT_EQ(json.at("extended_degraded_reasons"), nlohmann::json::array({"receiver_unreachable"}));
  EXPECT_EQ(json.at("kernel_release"), "6.8.0-synthetic");
  EXPECT_EQ(json.at("profile").at("clock"), "steady");
  EXPECT_EQ(json.at("profile").at("producer").at("normalize_ns"), "90000");
  EXPECT_EQ(json.at("counters").at("lifecycle").at("generated"), "0");

  HealthSnapshot bare;
  const auto empty = nlohmann::json::parse(to_json_line(bare));
  EXPECT_TRUE(empty.at("spool").is_null());
  EXPECT_TRUE(empty.at("delivery").is_null());
  EXPECT_TRUE(empty.at("profile").is_null());
  EXPECT_TRUE(empty.at("binary_digest").is_null());
  EXPECT_EQ(empty.at("extended_degraded_reasons"), nlohmann::json::array());
}

TEST(Health, KernelLossSumsTheRingBufferFailuresOfEveryGroup) {
  HealthSnapshot snapshot;
  snapshot.kernel_counters = KernelCounters{10, 4, 0, 4, 2, 0};
  KernelGroupCounters groups;
  groups.file = FileKernelCounters{};
  groups.file->rb_reserve_failed = 3;
  snapshot.kernel_groups = groups;
  snapshot.counters.source.dropped_at_source = 7;
  const LossByStage loss = loss_by_stage(snapshot);
  EXPECT_EQ(loss.kernel, 5U);
  EXPECT_EQ(loss.staging, 7U);
  EXPECT_EQ(loss.pipeline, 0U);
  EXPECT_FALSE(loss.spool.has_value());
  EXPECT_FALSE(loss_by_stage(HealthSnapshot{}).kernel.has_value());
}

TEST(Health, KernelCountersAreWrittenAsDecimalStrings) {
  HealthSnapshot snapshot = degraded_snapshot();
  snapshot.kernel_counters = KernelCounters{40, 20, 2, 17, 1, 3};
  ASSERT_TRUE(snapshot.kernel_counters->reconciles());
  const auto json = nlohmann::json::parse(to_json_line(snapshot));
  const auto& kernel = json.at("kernel_counters");
  EXPECT_EQ(kernel.at("seen"), "40");
  EXPECT_EQ(kernel.at("filtered"), "20");
  EXPECT_EQ(kernel.at("thread_exits_ignored"), "2");
  EXPECT_EQ(kernel.at("emitted"), "17");
  EXPECT_EQ(kernel.at("rb_reserve_failed"), "1");
  EXPECT_EQ(kernel.at("read_errors"), "3");
  EXPECT_EQ(kernel.size(), 6U);
}

TEST(Health, KernelCountersReconcileOnlyWhenEveryInvocationIsAccountedFor) {
  EXPECT_TRUE((KernelCounters{10, 4, 1, 4, 1, 0}).reconciles());
  EXPECT_FALSE((KernelCounters{10, 4, 1, 4, 0, 0}).reconciles());
  // read_errors is a subset of emitted, not another outcome.
  EXPECT_TRUE((KernelCounters{5, 0, 0, 5, 0, 5}).reconciles());
}

// Phase 1C: a running synthetic snapshot with the file and network groups and the coverage report.
HealthSnapshot file_net_snapshot() {
  HealthSnapshot snapshot = degraded_snapshot();
  snapshot.state = HealthState::running;
  snapshot.degraded_reasons.clear();
  snapshot.counters = StageCounters{};
  snapshot.counters.source = SourceCounters{12, 0, 0};
  snapshot.counters.parser.accepted = 12;
  snapshot.counters.normalizer = NormalizerCounters{10, 1, 0, 1};
  snapshot.counters.sequenced = 10;
  snapshot.counters.queue.capacity = 8;
  snapshot.counters.queue.high_watermark = 3;
  snapshot.counters.queue.pushed = 10;
  snapshot.counters.queue.popped = 10;
  snapshot.counters.sink = SinkCounters{10, 10, 0, 0, 0};
  snapshot.last_sequence = 10;
  snapshot.previous_epoch_last_sequence.reset();
  snapshot.stream_epoch = 1;
  snapshot.hooks = {HookReport{"tp_btf/sched_process_exec", HookStatus::attached, "synthetic"},
                    HookReport{"tp_btf/sched_process_exit", HookStatus::attached, "synthetic"},
                    HookReport{"tp_btf/sys_enter", HookStatus::attached, "synthetic"},
                    HookReport{"tp_btf/sys_exit", HookStatus::attached, "synthetic"},
                    HookReport{"tp_btf/inet_sock_set_state", HookStatus::attached, "synthetic"}};
  snapshot.kernel_counters = KernelCounters{6, 4, 0, 2, 0, 0};
  KernelGroupCounters groups;
  groups.file = FileKernelCounters{20, 13, 7, 0, 20, 13, 0, 1, 6, 0, 1, 0};
  groups.network = NetworkKernelCounters{30, 2, 21, 3, 4, 0, 0, 0};
  groups.seq_allocated = 12;
  groups.recursion_misses = 0;
  groups.file_calls_map = MapOccupancy{0, 8192};
  groups.sockets_map = MapOccupancy{1, 8192};
  snapshot.kernel_groups = groups;
  CoverageInputs inputs;
  inputs.architecture = SensorArchitecture::aarch64;
  inputs.process_group = CoverageStatus::attached;
  inputs.file_group = CoverageStatus::attached;
  inputs.network_group = CoverageStatus::attached;
  snapshot.coverage = compose_coverage(inputs);
  // No spool or transport in this run.
  snapshot.spool.reset();
  snapshot.delivery.reset();
  snapshot.extended_degraded_reasons.clear();
  snapshot.loss = loss_by_stage(snapshot);
  return snapshot;
}

TEST(Health, FileNetJsonMatchesTheSharedFixture) {
  const auto path = test::sensor_fixtures_dir() / "health" / "file-net.synthetic.v1.json";
  const std::string output = to_json_line(file_net_snapshot()) + "\n";
  static_cast<void>(test::update_golden(path, output));
  std::ifstream input(path, std::ios::binary);
  ASSERT_TRUE(input) << path;
  const std::string golden{std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
  EXPECT_EQ(output, golden);
}

TEST(Health, KernelGroupsAndCoverageAreWritten) {
  const HealthSnapshot snapshot = file_net_snapshot();
  ASSERT_TRUE(snapshot.kernel_groups->file->reconciles());
  ASSERT_TRUE(snapshot.kernel_groups->network->reconciles());
  // Every emitted record and every failed reservation of the three groups took one sequence.
  EXPECT_EQ(snapshot.kernel_groups->seq_allocated, snapshot.kernel_counters->emitted +
                                                       snapshot.kernel_groups->file->emitted +
                                                       snapshot.kernel_groups->network->emitted);
  const auto json = nlohmann::json::parse(to_json_line(snapshot));
  const auto& groups = json.at("kernel_groups");
  EXPECT_EQ(groups.at("seq_allocated"), "12");
  EXPECT_EQ(groups.at("recursion_misses"), "0");
  EXPECT_EQ(groups.at("file").size(), 12U);
  EXPECT_EQ(groups.at("file").at("exit_without_enter"), "0");
  EXPECT_EQ(groups.at("file").at("skipped_by_mode"), "1");
  EXPECT_EQ(groups.at("network").size(), 8U);
  EXPECT_EQ(groups.at("network").at("unattributed_transitions"), "21");
  EXPECT_EQ(groups.at("sockets_map"), (nlohmann::json{{"entries", "1"}, {"capacity", "8192"}}));
  EXPECT_EQ(json.at("coverage").at("architecture"), "aarch64");
  EXPECT_EQ(json.at("coverage").at("operations").size(), 14U);
  EXPECT_EQ(json.at("counters").at("normalizer").at("dropped_by_policy"), "1");

  HealthSnapshot partial = snapshot;
  partial.kernel_groups->network.reset();
  partial.kernel_groups->sockets_map.reset();
  const auto without = nlohmann::json::parse(to_json_line(partial));
  EXPECT_TRUE(without.at("kernel_groups").at("network").is_null());
  EXPECT_TRUE(without.at("kernel_groups").at("sockets_map").is_null());
}

TEST(Health, GroupCountersReconcileOnlyWhenEveryInvocationIsAccountedFor) {
  FileKernelCounters file{20, 13, 7, 0, 20, 13, 0, 1, 6, 0, 1, 0};
  EXPECT_TRUE(file.reconciles());
  file.exit_without_enter = 1;  // an outcome nobody counted on the other side
  EXPECT_FALSE(file.reconciles());
  file.emitted = 5;
  EXPECT_TRUE(file.reconciles());
  file.store_failed = 1;
  EXPECT_FALSE(file.reconciles());
  NetworkKernelCounters network{30, 2, 21, 3, 4, 0, 0, 0};
  EXPECT_TRUE(network.reconciles());
  network.rb_reserve_failed = 1;
  EXPECT_FALSE(network.reconciles());
  // track_failed and read_errors are subsets of emitted, not further outcomes.
  network = NetworkKernelCounters{30, 2, 21, 3, 4, 0, 2, 1};
  EXPECT_TRUE(network.reconciles());
}

TEST(Health, UnknownValuesAreNull) {
  HealthSnapshot snapshot;
  snapshot.collector_id = "c";
  snapshot.state = HealthState::failed;
  snapshot.error = Error{ErrorCode::start_failed, "injected"};
  const auto json = nlohmann::json::parse(to_json_line(snapshot));
  EXPECT_TRUE(json.at("last_sequence").is_null());
  EXPECT_TRUE(json.at("previous_epoch_last_sequence").is_null());
  EXPECT_TRUE(json.at("config_version").is_null());
  EXPECT_EQ(json.at("error").at("code"), "start_failed");
  EXPECT_EQ(json.at("state"), "failed");
}

TEST(Health, NamesMatch) {
  for (std::size_t index = 0; index < kHealthStateNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<HealthState>(index)), kHealthStateNames[index]);
  }
  for (std::size_t index = 0; index < kDegradedReasonNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<DegradedReason>(index)), kDegradedReasonNames[index]);
  }
  for (std::size_t index = 0; index < kHookStatusNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<HookStatus>(index)), kHookStatusNames[index]);
  }
}

TEST(RecordingHealthReporter, KeepsABoundedHistory) {
  RecordingHealthReporter reporter(2);
  for (int index = 0; index < 5; ++index) {
    reporter.report(degraded_snapshot());
  }
  EXPECT_EQ(reporter.snapshots().size(), 2U);
  EXPECT_EQ(reporter.discarded(), 3U);
}

class FailingBuffer : public std::streambuf {
 protected:
  int_type overflow(int_type /*character*/) override { return traits_type::eof(); }
};

TEST(LogHealthReporter, WritesLinesAndCountsFailures) {
  std::ostringstream output;
  LogHealthReporter reporter(output);
  reporter.report(degraded_snapshot());
  EXPECT_EQ(output.str(), to_json_line(degraded_snapshot()) + "\n");
  EXPECT_EQ(reporter.write_failures(), 0U);

  FailingBuffer buffer;
  std::ostream failing(&buffer);
  LogHealthReporter broken(failing);
  broken.report(degraded_snapshot());
  broken.report(degraded_snapshot());
  EXPECT_EQ(broken.write_failures(), 2U);
}

}  // namespace
}  // namespace agentforge::sensor
