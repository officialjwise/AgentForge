// The sensor never emits the exec filename, argv, or bytes that sit past a text field's NUL:
// marker strings planted there must not appear in any event or health output (FR-SEN-008).

#include <chrono>
#include <cstring>
#include <deque>
#include <sstream>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/wire/raw_event_v1.h"
#include "sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

constexpr std::string_view kFilenameMarker = "SECRET-FILENAME-MARKER";
constexpr std::string_view kArgvMarker = "--password=ARGV-MARKER";
constexpr std::string_view kCommTailMarker = "TAIL";

// Replays fixed raw records, as a kernel source would deliver them.
class RecordSource final : public EventSource {
 public:
  explicit RecordSource(std::vector<RawRecord> records)
      : records_(records.begin(), records.end()) {}
  Result<void> start(const SourceStartOptions& /*options*/) override {
    return Result<void>::success();
  }
  Result<std::size_t> poll(std::span<RawRecord> out, std::chrono::milliseconds /*t*/) override {
    std::size_t written = 0;
    while (written < out.size() && !records_.empty()) {
      out[written++] = records_.front();
      records_.pop_front();
      ++received_;
    }
    return Result<std::size_t>::success(written);
  }
  void stop() noexcept override {}
  [[nodiscard]] SourceKind kind() const noexcept override { return SourceKind::mock; }
  [[nodiscard]] SourceCapabilities capabilities() const override {
    return SourceCapabilities{{HookReport{"test.records", HookStatus::attached, ""}}};
  }
  [[nodiscard]] SourceCounters counters() const noexcept override {
    return SourceCounters{received_, 0, 0};
  }
  [[nodiscard]] bool exhausted() const noexcept override { return records_.empty(); }

 private:
  std::deque<RawRecord> records_;
  std::uint64_t received_{0};
};

// An exec record whose filename holds a marker, with an argv-like region after the filename's
// NUL and bytes after the comm's NUL: a buggy kernel program could copy such bytes.
RawRecord planted_exec() {
  wire::ParsedEvent event = test::sample_exec();
  event.filename = *decltype(event.filename)::from(kFilenameMarker);
  RawRecord record = mock::encode(event);
  const std::size_t argv_at = offsetof(af_raw_process_exec, filename) + kFilenameMarker.size() + 1;
  std::memcpy(&record.bytes[argv_at], kArgvMarker.data(), kArgvMarker.size());
  const std::size_t comm_tail = offsetof(af_raw_process_exec, comm) + 11;
  std::memcpy(&record.bytes[comm_tail], kCommTailMarker.data(), kCommTailMarker.size());
  return record;
}

void expect_clean(const std::string& text) {
  EXPECT_EQ(text.find(kFilenameMarker), std::string::npos) << text;
  EXPECT_EQ(text.find("ARGV-MARKER"), std::string::npos) << text;
  EXPECT_EQ(text.find(kCommTailMarker), std::string::npos) << text;
  EXPECT_EQ(text.find("password"), std::string::npos) << text;
}

TEST(Privacy, PlantedBytesAreParsedButNeverEmitted) {
  const RawRecord record = planted_exec();
  const auto parsed = wire::parse_raw_event(record.view());
  ASSERT_TRUE(parsed.has_value()) << wire::to_string(parsed.error());
  // The parser sees the filename (it is part of the wire contract) ...
  EXPECT_EQ(parsed.value().filename.view(), kFilenameMarker);
  EXPECT_EQ(parsed.value().comm.view(), "syn-shell");

  // ... but nothing downstream emits it.
  auto clock = test::fixture_clock();
  StaticWorkloadResolver resolver(test::fixture_workloads(), std::nullopt);
  ProcessNormalizer normalizer(*clock, resolver, std::nullopt);
  const NormalizationContext context{test::kCollector, test::boot(1), 1, SourceKind::mock};
  const auto normalized = normalizer.normalize(parsed.value(), context);
  ASSERT_TRUE(normalized.has_value());
  expect_clean(to_json_line(normalized.value()));
}

TEST(Privacy, PipelineOutputAndHealthStayClean) {
  std::vector<RawRecord> records(3, planted_exec());
  auto clock = test::fixture_clock();
  RecordSource source(std::move(records));
  StaticWorkloadResolver resolver(test::fixture_workloads(), std::nullopt);
  ProcessNormalizer normalizer(*clock, resolver, std::string{"cfg"});
  std::ostringstream events;
  JsonLinesSink sink(events);
  std::ostringstream health;
  LogHealthReporter reporter(health);
  auto pipeline =
      SensorPipeline::create(test::default_options(), {source, normalizer, sink, *clock, reporter});
  ASSERT_TRUE(pipeline.has_value());
  ASSERT_TRUE(pipeline.value()->start().has_value());
  ASSERT_TRUE(pipeline.value()->wait_until_idle(std::chrono::milliseconds{10'000}));
  pipeline.value()->stop();
  const std::string text = events.str();
  EXPECT_EQ(std::count(text.begin(), text.end(), '\n'), 3);
  expect_clean(text);
  expect_clean(health.str());
}

TEST(Privacy, NormalizedEventHasNoFilenameOrArgvField) {
  const NormalizedEvent event;
  const std::string json = to_json_line(event);
  EXPECT_EQ(json.find("filename"), std::string::npos);
  EXPECT_EQ(json.find("argv"), std::string::npos);
  EXPECT_EQ(json.find("\"args"), std::string::npos);
  EXPECT_EQ(json.find("env"), std::string::npos);
}

}  // namespace
}  // namespace agentforge::sensor
