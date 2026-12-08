// The C++ fixture loader produces exactly the results listed in
// packages/contracts/fixtures/sensor/expectations.json, the same file the TypeScript reader is
// tested against, and follows the shared reader rules beyond those files.

#include "agentforge/sensor/fixture_loader.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <istream>
#include <memory>
#include <set>
#include <streambuf>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/event.hpp"
#include "test_support.hpp"

namespace agentforge::sensor {
namespace {

using nlohmann::json;
using test::ErrorKey;

std::string line_of(const json& record) { return record.dump() + "\n"; }

std::vector<ErrorKey> errors_of(const FixtureResult& result) {
  return result.has_value() ? std::vector<ErrorKey>{} : test::error_keys(result.error());
}

ErrorKey key(std::size_t line, std::string_view field, std::string_view code) {
  return {line, std::string{field}, std::string{code}};
}

std::vector<std::string> listed_fixture_files() {
  std::vector<std::string> files;
  // other_contracts: files of the file and network event contracts, which this loader does not
  // read (tests/unit/file_net_normalizer_test.cpp writes and checks them).
  for (const auto* group : {"valid", "invalid", "other_contracts"}) {
    for (const auto& entry : test::expectations().at(group)) {
      files.push_back(entry.at("file").get<std::string>());
    }
  }
  return files;
}

TEST(FixtureLoader, ExpectationsListEveryFixtureFileExactlyOnce) {
  auto listed = listed_fixture_files();
  std::sort(listed.begin(), listed.end());
  EXPECT_EQ(std::adjacent_find(listed.begin(), listed.end()), listed.end());

  std::vector<std::string> on_disk;
  const auto root = test::sensor_fixtures_dir();
  for (const auto& entry : std::filesystem::recursive_directory_iterator(root)) {
    if (entry.is_regular_file() && entry.path().extension() == ".jsonl") {
      on_disk.push_back(entry.path().lexically_relative(root).generic_string());
    }
  }
  std::sort(on_disk.begin(), on_disk.end());
  EXPECT_EQ(listed, on_disk);
}

TEST(FixtureLoader, ValidFixturesMatchSharedExpectations) {
  for (const auto& expected : test::expectations().at("valid")) {
    const auto file = expected.at("file").get<std::string>();
    SCOPED_TRACE(file);
    const auto result = load_process_fixture(test::sensor_fixtures_dir() / file);
    ASSERT_TRUE(result.has_value()) << ::testing::PrintToString(errors_of(result));
    const auto& events = result.value().events;
    ASSERT_EQ(events.size(), expected.at("record_count").get<std::size_t>());

    std::vector<std::string> event_types;
    std::vector<json> process_keys;
    for (const auto& event : events) {
      event_types.emplace_back(to_string(event.event_type));
      const auto process_key = event.process_key();
      process_keys.push_back(json{{"pid", process_key.pid},
                                  {"start_time_ns", std::to_string(process_key.start_time_ns)},
                                  {"boot_id", process_key.boot_id.to_string()}});
      EXPECT_EQ(event.source_kind, SourceKind::synthetic_fixture);
    }
    EXPECT_EQ(event_types, expected.at("event_types").get<std::vector<std::string>>());
    EXPECT_EQ(json(process_keys), expected.at("process_keys"));

    std::set<std::pair<std::size_t, std::string>> ignored;
    for (const auto& field : result.value().ignored_fields) {
      ignored.emplace(field.line, field.field);
    }
    std::set<std::pair<std::size_t, std::string>> expected_ignored;
    for (const auto& field : expected.at("ignored_fields")) {
      expected_ignored.emplace(field.at("line").get<std::size_t>(),
                               field.at("field").get<std::string>());
    }
    EXPECT_EQ(ignored, expected_ignored);
  }
}

TEST(FixtureLoader, InvalidFixturesReportExactlyTheExpectedErrors) {
  for (const auto& expected : test::expectations().at("invalid")) {
    const auto file = expected.at("file").get<std::string>();
    SCOPED_TRACE(file);
    const auto result = load_process_fixture(test::sensor_fixtures_dir() / file);
    ASSERT_FALSE(result.has_value());
    EXPECT_EQ(test::error_keys(result.error()), test::expected_error_keys(expected.at("errors")));
  }
}

TEST(FixtureLoader, MapsEveryFieldOfARecord) {
  const auto result =
      load_process_fixture(test::sensor_fixtures_dir() / "process-exec-exit.synthetic.v1.jsonl");
  ASSERT_TRUE(result.has_value());
  const auto& events = result.value().events;
  ASSERT_GE(events.size(), 4U);

  const auto& first = events[0];
  EXPECT_EQ(first.schema_minor, 0U);
  EXPECT_EQ(first.event_type, EventType::process_exec);
  EXPECT_EQ(first.source_kind, SourceKind::synthetic_fixture);
  EXPECT_EQ(first.collector_id, "synthetic-collector-0001");
  EXPECT_EQ(first.boot_id.to_string(), "00000000-0000-4000-8000-000000000001");
  EXPECT_EQ(first.stream_epoch, 1U);
  EXPECT_EQ(first.sequence, 1U);
  EXPECT_EQ(first.monotonic_ns, 1000050000U);
  EXPECT_EQ(first.observed_time_utc, "2026-01-01T00:00:01.000050000Z");
  EXPECT_EQ(first.process, (ProcessInfo{4100, 1000000000, 1000, "syn-shell"}));
  EXPECT_FALSE(first.parent.has_value());
  EXPECT_EQ(first.cgroup_id, std::uint64_t{4242});
  EXPECT_FALSE(first.exit_code.has_value());
  EXPECT_EQ(first.synthetic_workload_id, "wl-synthetic-0001");

  const auto& unknown_time = events[2];
  EXPECT_FALSE(unknown_time.observed_time_utc.has_value());
  EXPECT_EQ(unknown_time.parent, (ProcessRef{4101, 1100000000}));

  const auto& exit = events[3];
  EXPECT_EQ(exit.event_type, EventType::process_exit);
  EXPECT_EQ(exit.exit_code, 0);
}

TEST(FixtureLoader, AcceptsTheLargestUnsigned64BitValueAndRejectsTheNext) {
  auto record = test::first_valid_record();
  record["sequence"] = "18446744073709551615";
  const auto largest = test::read_text(line_of(record));
  ASSERT_TRUE(largest.has_value()) << ::testing::PrintToString(errors_of(largest));
  EXPECT_EQ(largest.value().events.at(0).sequence, UINT64_MAX);

  record["sequence"] = "18446744073709551616";
  EXPECT_EQ(errors_of(test::read_text(line_of(record))),
            (std::vector<ErrorKey>{key(1, "sequence", "invalid_value")}));
}

TEST(FixtureLoader, TreatsIntegralNumbersWithAFractionAsIntegers) {
  auto text = line_of(test::first_valid_record());
  const auto pid = text.find(R"("pid":4100)");
  ASSERT_NE(pid, std::string::npos);
  auto integral = text;
  integral.replace(pid, 10, R"("pid":4100.0)");
  const auto accepted = test::read_text(integral);
  ASSERT_TRUE(accepted.has_value()) << ::testing::PrintToString(errors_of(accepted));
  EXPECT_EQ(accepted.value().events.at(0).process.pid, 4100U);

  auto fractional = text;
  fractional.replace(pid, 10, R"("pid":4100.5)");
  EXPECT_EQ(errors_of(test::read_text(fractional)),
            (std::vector<ErrorKey>{key(1, "process.pid", "invalid_type")}));
}

TEST(FixtureLoader, ReadsALastLineWithoutNewlineAndAnEmptyInput) {
  const auto unterminated = test::read_text(test::first_valid_record().dump());
  ASSERT_TRUE(unterminated.has_value());
  EXPECT_EQ(unterminated.value().events.size(), 1U);

  const auto empty = test::read_text("");
  ASSERT_TRUE(empty.has_value());
  EXPECT_TRUE(empty.value().events.empty());
  EXPECT_TRUE(empty.value().ignored_fields.empty());
}

TEST(FixtureLoader, RejectsABlankLineAfterTheFinalRecord) {
  EXPECT_EQ(errors_of(test::read_text(line_of(test::first_valid_record()) + "\n")),
            (std::vector<ErrorKey>{key(2, "", "malformed_json")}));
}

TEST(FixtureLoader, StopsAtRecordAndErrorLimitsOnTheFirstLineNotRead) {
  const FixtureLimits few_records{4096, 2, 3};
  EXPECT_EQ(errors_of(test::read_text("{\n{\n{\n{\n{\n", few_records)),
            (std::vector<ErrorKey>{key(1, "", "malformed_json"), key(2, "", "malformed_json"),
                                   key(3, "", "too_many_records")}));

  const FixtureLimits few_errors{4096, 10, 3};
  EXPECT_EQ(errors_of(test::read_text("{\n{\n{\n{\n", few_errors)),
            (std::vector<ErrorKey>{key(1, "", "malformed_json"), key(2, "", "malformed_json"),
                                   key(3, "", "malformed_json"), key(4, "", "too_many_errors")}));
  EXPECT_EQ(errors_of(test::read_text("{\n{\n{\n", few_errors)),
            (std::vector<ErrorKey>{key(1, "", "malformed_json"), key(2, "", "malformed_json"),
                                   key(3, "", "malformed_json")}));
}

TEST(FixtureLoader, ReadsALineOfExactlyMaxLineBytesAndStopsAtOneByteMore) {
  const FixtureLimits small{5, 10, 10};
  EXPECT_EQ(errors_of(test::read_text("12345\n123456\n1\n", small)),
            (std::vector<ErrorKey>{key(1, "", "invalid_type"), key(2, "", "line_too_long")}));
}

// An endless line: the reader must give up after a bounded number of bytes.
class EndlessLineBuffer : public std::streambuf {
 public:
  [[nodiscard]] std::size_t delivered() const { return delivered_; }

 protected:
  int_type underflow() override {
    chunk_.fill('x');
    setg(chunk_.data(), chunk_.data(), std::to_address(chunk_.end()));
    delivered_ += chunk_.size();
    return traits_type::to_int_type(chunk_.front());
  }

 private:
  std::array<char, 1024> chunk_{};
  std::size_t delivered_{0};
};

TEST(FixtureLoader, RejectsAnOversizedLineWithoutReadingUnboundedInput) {
  EndlessLineBuffer buffer;
  std::istream input(&buffer);
  const auto result = read_process_fixture(input);
  EXPECT_EQ(errors_of(result), (std::vector<ErrorKey>{key(1, "", "line_too_long")}));
  EXPECT_LE(buffer.delivered(), std::size_t{64} * 1024);
}

TEST(FixtureLoader, ReportsNestedDuplicateKeysWithTheirPath) {
  const auto record = line_of(test::first_valid_record());
  auto nested = record;
  nested.replace(nested.find(R"("pid":4100)"), 10, R"("pid":4100,"pid":4101)");
  EXPECT_EQ(errors_of(test::read_text(nested)),
            (std::vector<ErrorKey>{key(1, "process.pid", "duplicate_key")}));

  // Same names in different objects or inside strings are not duplicates.
  EXPECT_EQ(errors_of(test::read_text(R"({"a":"\"a\"","b":[{"a":1}],"c":{"a":1}})"
                                      "\n")),
            (std::vector<ErrorKey>{key(1, "schema", "missing_field")}));
  // Keys are compared after unescaping.
  EXPECT_EQ(errors_of(test::read_text(R"({"a":1,"a":2})"
                                      "\n")),
            (std::vector<ErrorKey>{key(1, "a", "duplicate_key")}));
  EXPECT_EQ(errors_of(test::read_text(R"([{"a":1,"a":2}])"
                                      "\n")),
            (std::vector<ErrorKey>{key(1, "[].a", "duplicate_key")}));
}

TEST(FixtureLoader, ChecksCalendarValidityOfObservedTime) {
  auto record = test::first_valid_record();
  const auto check = [&record](const char* time) {
    record["observed_time_utc"] = time;
    return errors_of(test::read_text(line_of(record)));
  };
  const std::vector<ErrorKey> invalid{key(1, "observed_time_utc", "invalid_value")};
  EXPECT_TRUE(check("2028-02-29T23:59:59.123456789Z").empty());
  EXPECT_TRUE(check("2026-12-31T23:59:59Z").empty());
  EXPECT_EQ(check("2026-02-29T00:00:00Z"), invalid);
  EXPECT_EQ(check("2026-01-01T24:00:00Z"), invalid);
  EXPECT_EQ(check("2026-12-31T23:59:60Z"), invalid);
  EXPECT_EQ(check("2026-01-01T00:00:00+00:00"), invalid);
  EXPECT_EQ(check("2026-01-01T00:00:00.Z"), invalid);
  EXPECT_EQ(check("2026-01-01T00:00:00.1234567890Z"), invalid);
  EXPECT_EQ(check("2026-01-01t00:00:00Z"), invalid);
}

TEST(FixtureLoader, ReportsIoErrorsForMissingFilesAndDirectories) {
  const auto missing = load_process_fixture(test::sensor_fixtures_dir() / "does-not-exist.jsonl");
  EXPECT_EQ(errors_of(missing), (std::vector<ErrorKey>{key(0, "", "io_error")}));
  const auto directory = load_process_fixture(test::sensor_fixtures_dir());
  EXPECT_EQ(errors_of(directory), (std::vector<ErrorKey>{key(0, "", "io_error")}));
}

TEST(FixtureLoader, ReportsEveryInvalidRecordAndLoadsNothing) {
  auto record = test::first_valid_record();
  std::string text = line_of(record);
  record["process"]["uid"] = -1;
  record["sequence"] = "2";
  text += line_of(record);
  record["process"]["uid"] = 1000;
  record["source_kind"] = "mock";
  record["sequence"] = "3";
  text += line_of(record);
  EXPECT_EQ(errors_of(test::read_text(text)),
            (std::vector<ErrorKey>{key(2, "process.uid", "invalid_value"),
                                   key(3, "source_kind", "fixture_policy")}));
}

}  // namespace
}  // namespace agentforge::sensor
