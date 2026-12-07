#include "agentforge/sensor/health.hpp"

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
  EXPECT_EQ(json.at("schema_version"), "1.1");
  EXPECT_TRUE(json.at("kernel_counters").is_null());
  const auto& by_code = json.at("counters").at("parser").at("rejected_by_code");
  EXPECT_EQ(by_code.size(), wire::kParseErrorCodeNames.size());
  for (const auto name : wire::kParseErrorCodeNames) {
    EXPECT_TRUE(by_code.contains(name)) << name;
  }
  EXPECT_TRUE(json.at("error").is_null());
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
