// MockEventSource replays a validated synthetic fixture deterministically and labels it as such.

#include "agentforge/sensor/mock_event_source.hpp"

#include <cstddef>
#include <filesystem>
#include <memory>
#include <set>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/fixture_loader.hpp"
#include "test_support.hpp"

namespace agentforge::sensor {
namespace {

std::filesystem::path valid_fixture() {
  return test::sensor_fixtures_dir() / "process-exec-exit.synthetic.v1.jsonl";
}

std::unique_ptr<MockEventSource> make_source() {
  auto created = MockEventSource::from_fixture(valid_fixture());
  const bool loaded = created.has_value();
  EXPECT_TRUE(loaded) << ::testing::PrintToString(loaded ? std::vector<test::ErrorKey>{}
                                                         : test::error_keys(created.error()));
  return loaded ? std::move(created).value() : nullptr;
}

// Drains a source through the interface only, as a consumer would.
std::vector<ProcessEventV1> drain(EventSource& source) {
  std::vector<ProcessEventV1> events;
  ProcessEventV1 event;
  while (source.next(event) == SourceStatus::ok) {
    events.push_back(event);
  }
  return events;
}

TEST(MockEventSource, ReplaysTheFixtureInFileOrderWithoutChangingAField) {
  const auto loaded = load_process_fixture(valid_fixture());
  ASSERT_TRUE(loaded.has_value());
  const auto source = make_source();
  ASSERT_NE(source, nullptr);
  EXPECT_EQ(source->size(), loaded.value().events.size());
  EXPECT_EQ(drain(*source), loaded.value().events);
  EXPECT_EQ(source->remaining(), 0U);
}

TEST(MockEventSource, IsDeterministicAcrossInstances) {
  const auto first = make_source();
  const auto second = make_source();
  ASSERT_NE(first, nullptr);
  ASSERT_NE(second, nullptr);
  const auto first_events = drain(*first);
  EXPECT_EQ(first_events.size(), 14U);
  EXPECT_EQ(first_events, drain(*second));
}

TEST(MockEventSource, LabelsItselfAndEveryEventAsSyntheticFixture) {
  const auto source = make_source();
  ASSERT_NE(source, nullptr);
  EXPECT_EQ(source->kind(), SourceKind::synthetic_fixture);
  for (const auto& event : drain(*source)) {
    EXPECT_EQ(event.source_kind, SourceKind::synthetic_fixture);
  }
}

TEST(MockEventSource, ReportsEndOfStreamAndLeavesTheOutputUnchanged) {
  const auto source = make_source();
  ASSERT_NE(source, nullptr);
  const auto events = drain(*source);
  ASSERT_FALSE(events.empty());
  ProcessEventV1 out = events.front();
  EXPECT_EQ(source->next(out), SourceStatus::end_of_stream);
  EXPECT_EQ(source->next(out), SourceStatus::end_of_stream);
  EXPECT_EQ(out, events.front());
}

TEST(MockEventSource, KeepsReusedPidsDistinctByProcessKey) {
  const auto source = make_source();
  ASSERT_NE(source, nullptr);
  std::set<ProcessKey> keys_for_reused_pid;
  for (const auto& event : drain(*source)) {
    if (event.process.pid == 4102U) {
      keys_for_reused_pid.insert(event.process_key());
    }
  }
  EXPECT_EQ(keys_for_reused_pid.size(), 2U);
}

TEST(MockEventSource, RefusesAnInvalidFixtureAndCreatesNoSource) {
  const auto created = MockEventSource::from_fixture(test::sensor_fixtures_dir() / "invalid" /
                                                     "fixture-source-kind-live-kernel.jsonl");
  ASSERT_FALSE(created.has_value());
  EXPECT_EQ(test::error_keys(created.error()),
            (std::vector<test::ErrorKey>{{1, "source_kind", "fixture_policy"}}));
}

TEST(MockEventSource, RecordsFieldsIgnoredInLaterMinorVersions) {
  auto created = MockEventSource::from_fixture(test::sensor_fixtures_dir() / "compat" /
                                               "minor-version-unknown-fields.synthetic.v1.jsonl");
  ASSERT_TRUE(created.has_value());
  const auto source = std::move(created).value();
  EXPECT_EQ(source->ignored_fields().size(), 2U);
  for (const auto& event : drain(*source)) {
    EXPECT_EQ(event.schema_minor, 1U);
  }
}

}  // namespace
}  // namespace agentforge::sensor
