#include "agentforge/provenance/coverage.hpp"

#include <algorithm>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "records.hpp"

namespace agentforge::provenance {
namespace {

using testing::input_of;
using testing::Sensor;

[[nodiscard]] std::vector<Annotation> of_type(const Input& input, std::string_view type) {
  auto all = describe_coverage(input);
  std::erase_if(all, [type](const Annotation& item) { return item.type != type; });
  return all;
}

TEST(CoverageTest, EveryStreamHasAnUnknownEnd) {
  Sensor one("a");
  one.exec(1, std::nullopt);
  Sensor other("b");
  other.exec(1, std::nullopt);
  EXPECT_EQ(of_type(input_of(one, other), "stream_end_unknown").size(), 2U);
  EXPECT_TRUE(describe_coverage(input_of({})).empty());
}

TEST(CoverageTest, AGapSaysWhichPartIsExplained) {
  Sensor sensor;
  sensor.exec(1, std::nullopt);
  sensor.skip(10);  // Numbers 2 to 11.
  sensor.exec(2, 1);
  auto input = input_of(sensor.records);
  const StreamId stream{.source_id = "src-a", .epoch = 1};
  auto gaps = of_type(input, "gap");
  ASSERT_EQ(gaps.size(), 1U);
  EXPECT_EQ(gaps.front().first_sequence, 2U);
  EXPECT_EQ(gaps.front().last_sequence, 11U);
  EXPECT_EQ(testing::text(gaps.front().details),
            R"({"declared_lost":"0","missing":"10","outside_export":"0","unexplained":"10"})");

  // Ranges can overlap, reach further than the gap and speak of another stream.
  input.absences = {
      {.stream = stream, .first = 2, .last = 4, .why = Absence::declared_loss},
      {.stream = stream, .first = 3, .last = 5, .why = Absence::declared_loss},
      {.stream = stream, .first = 5, .last = 6, .why = Absence::outside_export},
      {.stream = stream, .first = 11, .last = 90, .why = Absence::outside_export},
      {.stream = {.source_id = "src-a", .epoch = 2},
       .first = 1,
       .last = 99,
       .why = Absence::declared_loss},
  };
  EXPECT_EQ(testing::text(of_type(input, "gap").front().details),
            R"({"declared_lost":"4","missing":"10","outside_export":"3","unexplained":"4"})");
}

TEST(CoverageTest, AMissingStartIsNoSecret) {
  Sensor sensor;
  sensor.skip(3);
  sensor.exec(1, std::nullopt);
  const auto starts = of_type(input_of(sensor.records), "stream_start_missing");
  ASSERT_EQ(starts.size(), 1U);
  EXPECT_EQ(starts.front().last_sequence, 3U);
}

/// An excluded record cannot fill a gap: its number is only what somebody wrote into it.
TEST(CoverageTest, AnExcludedRecordLeavesAGap) {
  Sensor sensor;
  sensor.exec(1, std::nullopt);
  sensor.exec(2, 1).standing = Standing::excluded;
  sensor.exec(3, 1);
  EXPECT_EQ(of_type(input_of(sensor.records), "gap").size(), 1U);
}

TEST(CoverageTest, WhatTheCollectorSaysAboutItselfIsShown) {
  Sensor sensor;
  sensor.lifecycle(
      R"({"lifecycle_type":"sensor_start","hooks":[{"hook":"exec","status":"attached"}]})");
  sensor.lifecycle(
      R"({"lifecycle_type":"hook_status_change","hook_change":{"hook":"exec","status":"failed"}})");
  sensor.lifecycle(
      R"({"lifecycle_type":"loss_marker","loss_marker":{"stage":"kernel","count":"4"}})");
  sensor.lifecycle(R"({"lifecycle_type":"heartbeat","loss":{"kernel":"4","staging":"0"}})");
  const auto input = input_of(sensor.records);
  EXPECT_EQ(of_type(input, "coverage_stated").size(), 1U);
  EXPECT_EQ(of_type(input, "coverage_change").size(), 1U);
  EXPECT_EQ(of_type(input, "loss_declared").size(), 1U);
  const auto counted = of_type(input, "loss_counted");
  ASSERT_EQ(counted.size(), 1U);
  EXPECT_EQ(counted.front().evidence_id, "evd_a_1004");
}

TEST(CoverageTest, AStreamOfWhichNothingIsLeftIsNamed) {
  Sensor sensor;
  sensor.exec(1, std::nullopt).standing = Standing::excluded;
  sensor.exec(2, 1);
  EXPECT_TRUE(of_type(input_of(sensor.records), "stream_excluded").empty());
  sensor.records.back().standing = Standing::excluded;
  const auto input = input_of(sensor.records);
  const auto all = describe_coverage(input);
  ASSERT_EQ(all.size(), 1U);
  EXPECT_EQ(all.front().type, "stream_excluded");
  EXPECT_EQ(testing::text(all.front().details), R"({"records":"2"})");
}

TEST(CoverageTest, LossesOfZeroAreNoLoss) {
  Sensor sensor;
  sensor.lifecycle(R"({"lifecycle_type":"sensor_stop","loss":{"kernel":"0","spool":null}})");
  EXPECT_TRUE(of_type(input_of(sensor.records), "loss_counted").empty());
}

TEST(CoverageTest, ASilenceIsMeasuredAgainstWhatIsUsual) {
  constexpr std::string_view kHeartbeat = R"({"lifecycle_type":"heartbeat","loss":null})";
  const auto missing = [&](const std::vector<std::uint64_t>& beats, std::uint64_t last) {
    Sensor sensor;
    for (const auto beat : beats) {
      sensor.lifecycle(kHeartbeat, beat);
    }
    sensor.exec(1, std::nullopt, last);
    return of_type(input_of(sensor.records), "heartbeat_missing").size();
  };
  EXPECT_EQ(missing({10, 20, 30, 40}, 45), 0U);
  EXPECT_EQ(missing({10, 20, 30, 40}, 60), 0U);  // Exactly twice is not more than twice.
  EXPECT_EQ(missing({10, 20, 30, 40}, 61), 1U);  // After the last heartbeat.
  EXPECT_EQ(missing({10, 20, 41, 51, 61}, 62), 1U);
}

TEST(CoverageTest, TooFewHeartbeatsSayNothingAboutWhatIsUsual) {
  Sensor sensor;
  for (const std::uint64_t beat : {10U, 20U, 500U}) {
    sensor.lifecycle(R"({"lifecycle_type":"heartbeat","loss":null})", beat);
  }
  const auto input = input_of(sensor.records);
  EXPECT_TRUE(of_type(input, "heartbeat_missing").empty());
  EXPECT_EQ(of_type(input, "heartbeat_absent").size(), 1U);
}

}  // namespace
}  // namespace agentforge::provenance
