// The sensor never emits the exec filename, argv, or bytes that sit past a text field's NUL:
// marker strings planted there must not appear in any event or health output (FR-SEN-016).
// Phase 1C adds the same check for the path fields of file records, and checks that file and
// network events have no field that could carry contents, payloads or a returned descriptor.

#include <chrono>
#include <cstring>
#include <deque>
#include <sstream>
#include <string>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/redaction.hpp"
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

// ---- Phase 1C: file and network records ----

constexpr std::string_view kPathTailMarker = "CONTENT-AFTER-PATH-NUL";
constexpr std::string_view kNewPathTailMarker = "TOKEN-AFTER-NEW-PATH-NUL";

RedactionPolicy verbatim_work_policy() {
  RedactionPolicy policy;
  policy.policy_version = "privacy-test-1";
  policy.rules = {{"/srv/synthetic/work", RedactionAction::verbatim}};
  policy.default_action = RedactionAction::prefix_only;
  return policy;
}

// A rename record whose path fields hold bytes after the NUL, as a buggy kernel program could
// leave them there (stale ring buffer memory, or more of the user buffer than the string).
RawRecord planted_rename() {
  RawRecord record = mock::encode(test::sample_file_rename());
  const std::string_view path = "/srv/synthetic/work/alpha.txt";
  const std::string_view new_path = "/srv/synthetic/work/beta.txt";
  const std::size_t path_tail = offsetof(af_raw_file_rename, path) + path.size() + 1;
  std::memcpy(&record.bytes[path_tail], kPathTailMarker.data(), kPathTailMarker.size());
  const std::size_t new_tail = offsetof(af_raw_file_rename, new_path) + new_path.size() + 1;
  std::memcpy(&record.bytes[new_tail], kNewPathTailMarker.data(), kNewPathTailMarker.size());
  const std::size_t comm_tail = offsetof(af_raw_file_rename, comm) + 11;
  std::memcpy(&record.bytes[comm_tail], kCommTailMarker.data(), kCommTailMarker.size());
  return record;
}

void expect_no_tail(const std::string& text) {
  EXPECT_EQ(text.find(kPathTailMarker), std::string::npos) << text;
  EXPECT_EQ(text.find(kNewPathTailMarker), std::string::npos) << text;
  EXPECT_EQ(text.find(kCommTailMarker), std::string::npos) << text;
  EXPECT_EQ(text.find("CONTENT"), std::string::npos) << text;
  EXPECT_EQ(text.find("TOKEN"), std::string::npos) << text;
}

TEST(Privacy, BytesAfterAPathTerminatorAreNeverEmitted) {
  const RawRecord record = planted_rename();
  const auto parsed = wire::parse_raw_event(record.view());
  ASSERT_TRUE(parsed.has_value()) << wire::to_string(parsed.error());
  const auto& file = std::get<wire::ParsedFile>(parsed.value().detail);
  // The parsed text ends at the declared length, even though the record holds more bytes.
  EXPECT_EQ(file.path.text.view(), "/srv/synthetic/work/alpha.txt");
  EXPECT_EQ(file.new_path.text.view(), "/srv/synthetic/work/beta.txt");

  auto clock = test::fixture_clock();
  StaticWorkloadResolver resolver(test::fixture_workloads(), std::nullopt);
  // Even a policy that writes these paths in full writes only the path.
  FileNetNormalizer normalizer(*clock, resolver, std::nullopt, verbatim_work_policy());
  const NormalizationContext context{test::kCollector, test::boot(1), 1, SourceKind::mock};
  const auto normalized = normalizer.normalize(parsed.value(), context);
  ASSERT_TRUE(normalized.has_value());
  const std::string json = to_json_line(normalized.value());
  EXPECT_NE(json.find("/srv/synthetic/work/alpha.txt"), std::string::npos);
  expect_no_tail(json);
}

TEST(Privacy, FileAndNetworkPipelineOutputAndHealthStayClean) {
  std::vector<RawRecord> records{planted_rename(), mock::encode(test::sample_tcp_connect()),
                                 planted_exec(), planted_rename()};
  auto clock = test::fixture_clock();
  RecordSource source(std::move(records));
  StaticWorkloadResolver resolver(test::fixture_workloads(), std::nullopt);
  // The default policy: no path is written at all.
  FileNetNormalizer normalizer(*clock, resolver, std::string{"cfg"}, redact_everything_policy());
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
  EXPECT_EQ(std::count(text.begin(), text.end(), '\n'), 4);
  expect_clean(text);
  expect_no_tail(text);
  EXPECT_EQ(text.find("/srv/synthetic"), std::string::npos) << text;
  EXPECT_EQ(text.find("alpha.txt"), std::string::npos) << text;
  expect_clean(health.str());
  expect_no_tail(health.str());
  EXPECT_EQ(health.str().find("/srv/synthetic"), std::string::npos);
}

TEST(Privacy, FileAndNetworkEventsHaveNoContentPayloadOrDescriptorField) {
  auto clock = test::fixture_clock();
  StaticWorkloadResolver resolver(test::fixture_workloads(), std::nullopt);
  FileNetNormalizer normalizer(*clock, resolver, std::nullopt, verbatim_work_policy());
  const NormalizationContext context{test::kCollector, test::boot(1), 1, SourceKind::mock};
  for (const wire::ParsedEvent& event :
       {test::sample_file_open(), test::sample_file_unlink(), test::sample_file_rename(),
        test::sample_tcp_connect(), test::sample_tcp_established(), test::sample_tcp_close()}) {
    const auto normalized = normalizer.normalize(event, context);
    ASSERT_TRUE(normalized.has_value());
    const std::string json = to_json_line(normalized.value());
    for (const std::string_view key :
         {"\"content", "\"payload", "\"data\"", "\"argv", "\"args", "\"env", "\"filename",
          "\"bytes", "\"returned_fd", "\"hash", "\"hostname", "\"url"}) {
      EXPECT_EQ(json.find(key), std::string::npos) << key << " in " << json;
    }
  }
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
