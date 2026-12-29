#include "delivery_latency.hpp"

#include <cstdint>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/lifecycle.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/sender/sender.hpp"
#include "agentforge/sensor/spool/spool.hpp"

namespace agentforge::sensor::lab {
namespace {

using nlohmann::json;

NormalizedEvent event(std::uint64_t epoch, std::uint64_t sequence, bool lifecycle) {
  NormalizedEvent made;
  made.event.stream_epoch = epoch;
  made.event.sequence = sequence;
  if (lifecycle) {
    made.detail = LifecycleDetail{};
  }
  return made;
}

sender::DeliverySample sample(std::uint64_t first, std::uint64_t last) {
  sender::DeliverySample made;
  made.id.bytes.fill(0xab);
  made.stream_epoch = 2;
  made.first_sequence = first;
  made.last_sequence = last;
  made.event_count = static_cast<std::uint32_t>(last - first + 1);
  made.current_boot = true;
  made.created_ns = 1'000;
  made.send_start_ns = 2'000;
  made.sent_ns = 3'000;
  made.acked_ns = 9'007'199'254'740'993;  // above what a JSON number holds exactly
  made.spool_answer = spool::AckOutcome::applied;
  return made;
}

std::vector<json> lines_of(const std::string& text) {
  std::vector<json> lines;
  std::istringstream input(text);
  for (std::string line; std::getline(input, line);) {
    lines.push_back(json::parse(line));
  }
  return lines;
}

TEST(LifecycleNotingSink, NotesLifecycleNumbersAndForwardsEverythingUnchanged) {
  InMemorySink inner;
  LifecycleNotingSink noting(inner);
  const std::vector<NormalizedEvent> events{event(2, 1, true), event(2, 2, false),
                                            event(2, 3, false), event(2, 4, true)};
  const auto accepted = noting.submit(events);
  ASSERT_TRUE(accepted.has_value());
  EXPECT_EQ(inner.events(), events);
  EXPECT_EQ(noting.numbers(), (std::vector<LifecycleNumber>{{2, 1}, {2, 4}}));
  EXPECT_EQ(noting.not_kept(), 0U);
}

TEST(LifecycleNotingSink, CountsWhatItDoesNotKeep) {
  InMemorySink inner;
  LifecycleNotingSink noting(inner);
  std::vector<NormalizedEvent> events;
  for (std::uint64_t index = 0; index < LifecycleNotingSink::kMaxNumbers + 3; ++index) {
    events.push_back(event(1, index + 1, true));
  }
  ASSERT_TRUE(noting.submit(events).has_value());
  EXPECT_EQ(noting.numbers().size(), LifecycleNotingSink::kMaxNumbers);
  EXPECT_EQ(noting.not_kept(), 3U);
}

TEST(DeliveryLatencyLines, TellsDataEventsFromLifecycleRecords) {
  sender::DeliverySamples samples;
  samples.samples = {sample(1, 1), sample(2, 10), sample(11, 12)};
  // Number 5 of another epoch must not count; 2, 10 are the ends of the second range.
  const std::vector<LifecycleNumber> lifecycle{{1, 5}, {2, 1}, {2, 2}, {2, 10}, {3, 11}};
  const auto lines = lines_of(delivery_latency_lines(samples, lifecycle));
  ASSERT_EQ(lines.size(), 3U);
  EXPECT_EQ(lines[0].at("data_events"), 0);
  EXPECT_EQ(lines[0].at("lifecycle_records"), 1);
  EXPECT_EQ(lines[1].at("data_events"), 7);
  EXPECT_EQ(lines[1].at("lifecycle_records"), 2);
  EXPECT_EQ(lines[2].at("data_events"), 2);
  EXPECT_EQ(lines[2].at("lifecycle_records"), 0);
}

TEST(DeliveryLatencyLines, WritesEveryFieldExactly) {
  sender::DeliverySamples samples;
  samples.samples = {sample(7, 9)};
  EXPECT_EQ(delivery_latency_lines(samples, {}),
            R"({"schema":"agentforge.sensor.lab_delivery_latency","schema_version":"1.0",)"
            R"("batch_id":"abababababababababababababababab","stream_epoch":"2",)"
            R"("first_sequence":"7","last_sequence":"9","data_events":3,"lifecycle_records":0,)"
            R"("loss_marker":false,"events_lost":0,"duplicate":false,"current_boot":true,)"
            R"("created_monotonic_ns":"1000","send_start_monotonic_ns":"2000",)"
            R"("sent_monotonic_ns":"3000","acked_monotonic_ns":"9007199254740993",)"
            R"("spool_answer":"applied"})"
            "\n");
}

TEST(DeliveryLatencyLines, ShowsLossMarkersDuplicatesAndTheSpoolsAnswer) {
  sender::DeliverySamples samples;
  auto marker = sample(20, 29);
  marker.loss_marker = true;
  auto failed = sample(30, 30);
  failed.spool_answer.reset();
  failed.duplicate = true;
  auto settled = sample(31, 31);
  settled.spool_answer = spool::AckOutcome::already_settled;
  auto unknown = sample(32, 32);
  unknown.spool_answer = spool::AckOutcome::unknown_record;
  unknown.current_boot = false;
  samples.samples = {marker, failed, settled, unknown};
  // A lifecycle number inside the marker's range was lost with it: the marker holds no records.
  const std::vector<LifecycleNumber> lifecycle{{2, 25}};
  const auto lines = lines_of(delivery_latency_lines(samples, lifecycle));
  ASSERT_EQ(lines.size(), 4U);
  EXPECT_EQ(lines[0].at("loss_marker"), true);
  EXPECT_EQ(lines[0].at("events_lost"), 10);
  EXPECT_EQ(lines[0].at("data_events"), 0);
  EXPECT_EQ(lines[0].at("lifecycle_records"), 0);
  EXPECT_EQ(lines[1].at("spool_answer"), "failed");
  EXPECT_EQ(lines[1].at("duplicate"), true);
  EXPECT_EQ(lines[2].at("spool_answer"), "already_settled");
  EXPECT_EQ(lines[3].at("spool_answer"), "unknown_record");
  EXPECT_EQ(lines[3].at("current_boot"), false);
}

TEST(DeliveryLatencyLines, NoSampleGivesAnEmptyFile) {
  EXPECT_EQ(delivery_latency_lines({}, {}), "");
}

}  // namespace
}  // namespace agentforge::sensor::lab
