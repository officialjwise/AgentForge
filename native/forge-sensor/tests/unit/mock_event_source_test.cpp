// MockEventSource replays a validated synthetic fixture as real raw_event_v1 wire records,
// deterministically, labels itself synthetic, and injects only the faults its plan names.

#include "agentforge/sensor/mock/mock_event_source.hpp"

#include <array>
#include <chrono>
#include <cstddef>
#include <memory>
#include <set>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/fixture_loader.hpp"
#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor::mock {
namespace {

std::unique_ptr<MockEventSource> make_source(FaultPlan plan = {}, MockHooks hooks = {}) {
  auto created =
      MockEventSource::from_fixture(test::main_fixture(), std::move(plan), std::move(hooks));
  const bool loaded = created.has_value();
  EXPECT_TRUE(loaded) << ::testing::PrintToString(loaded ? std::vector<test::ErrorKey>{}
                                                         : test::error_keys(created.error()));
  if (!loaded) {
    return nullptr;
  }
  auto source = std::move(created).value();
  EXPECT_TRUE(source->start({}).has_value());
  return source;
}

// Drains a source through the EventSource interface only, as the pipeline would.
std::vector<RawRecord> drain(EventSource& source, std::size_t batch_size = 4) {
  std::vector<RawRecord> records;
  std::vector<RawRecord> batch(batch_size);
  for (int guard = 0; guard < 100'000 && !source.exhausted(); ++guard) {
    const auto polled = source.poll(batch, std::chrono::milliseconds{1});
    EXPECT_TRUE(polled.has_value());
    if (!polled.has_value()) {
      break;
    }
    records.insert(records.end(), batch.begin(),
                   batch.begin() + static_cast<std::ptrdiff_t>(polled.value()));
  }
  return records;
}

std::vector<wire::ParsedEvent> parse_all(const std::vector<RawRecord>& records,
                                         std::size_t* rejected = nullptr) {
  std::vector<wire::ParsedEvent> parsed;
  for (const auto& record : records) {
    const auto result = wire::parse_raw_event(record.view());
    if (result.has_value()) {
      parsed.push_back(result.value());
    } else if (rejected != nullptr) {
      ++*rejected;
    }
  }
  return parsed;
}

TEST(MockEventSource, ReplaysTheFixtureInFileOrderWithoutChangingAField) {
  const auto loaded = load_process_fixture(test::main_fixture());
  ASSERT_TRUE(loaded.has_value());
  const auto source = make_source();
  ASSERT_NE(source, nullptr);
  EXPECT_EQ(source->input_size(), loaded.value().events.size());
  const auto parsed = parse_all(drain(*source));
  ASSERT_EQ(parsed.size(), loaded.value().events.size());
  for (std::size_t index = 0; index < parsed.size(); ++index) {
    auto expected = to_wire_form(loaded.value().events[index], index + 1);
    ASSERT_TRUE(expected.has_value());
    EXPECT_EQ(parsed[index], expected.value()) << index;
  }
  EXPECT_TRUE(source->exhausted());
  EXPECT_EQ(source->counters(), (SourceCounters{14, 0, 0}));
}

TEST(MockEventSource, IsDeterministicAcrossInstancesAndBatchSizes) {
  FaultPlan plan;
  plan.seed = 42;
  plan.repeat = 3;
  plan.malformed_per_mille = 100;
  plan.drop_per_mille = 100;
  plan.duplicate_per_mille = 100;
  const auto first = make_source(plan);
  const auto second = make_source(plan);
  ASSERT_NE(first, nullptr);
  ASSERT_NE(second, nullptr);
  const auto a = drain(*first, 1);
  const auto b = drain(*second, 64);
  ASSERT_EQ(a.size(), b.size());
  for (std::size_t index = 0; index < a.size(); ++index) {
    EXPECT_EQ(a[index].length, b[index].length);
    EXPECT_EQ(a[index].bytes, b[index].bytes) << index;
  }
}

TEST(MockEventSource, LabelsItselfSyntheticAndReportsItsHook) {
  auto created = MockEventSource::from_fixture(test::main_fixture());
  ASSERT_TRUE(created.has_value());
  const auto source = std::move(created).value();
  EXPECT_EQ(source->kind(), SourceKind::synthetic_fixture);
  ASSERT_EQ(source->capabilities().hooks.size(), 1U);
  EXPECT_EQ(source->capabilities().hooks.front().status, HookStatus::not_attempted);
  ASSERT_TRUE(source->start({}).has_value());
  EXPECT_EQ(source->capabilities().hooks.front().name, "mock.fixture_replay");
  EXPECT_EQ(source->capabilities().hooks.front().status, HookStatus::attached);
}

TEST(MockEventSource, PollBeforeStartIsAnError) {
  auto created = MockEventSource::from_fixture(test::main_fixture());
  ASSERT_TRUE(created.has_value());
  const auto source = std::move(created).value();
  std::array<RawRecord, 2> batch{};
  const auto polled = source->poll(batch, std::chrono::milliseconds{1});
  ASSERT_FALSE(polled.has_value());
  EXPECT_EQ(polled.error().code, ErrorCode::invalid_state);
}

TEST(MockEventSource, EndOfStreamAndStop) {
  const auto source = make_source();
  ASSERT_NE(source, nullptr);
  EXPECT_EQ(drain(*source).size(), 14U);
  std::array<RawRecord, 2> batch{};
  const auto after_end = source->poll(batch, std::chrono::milliseconds{1});
  ASSERT_TRUE(after_end.has_value());
  EXPECT_EQ(after_end.value(), 0U);

  const auto stopped = make_source();
  ASSERT_NE(stopped, nullptr);
  stopped->stop();
  const auto after_stop = stopped->poll(batch, std::chrono::milliseconds{1});
  ASSERT_TRUE(after_stop.has_value());
  EXPECT_EQ(after_stop.value(), 0U);
}

TEST(MockEventSource, KeepsReusedPidsDistinctByStartTime) {
  const auto source = make_source();
  ASSERT_NE(source, nullptr);
  std::set<std::uint64_t> start_times_for_reused_pid;
  for (const auto& event : parse_all(drain(*source))) {
    if (event.pid == 4102U) {
      start_times_for_reused_pid.insert(event.start_time_ns);
    }
  }
  EXPECT_EQ(start_times_for_reused_pid.size(), 2U);
}

TEST(MockEventSource, RefusesAnInvalidFixtureAndCreatesNoSource) {
  const auto created = MockEventSource::from_fixture(test::sensor_fixtures_dir() / "invalid" /
                                                     "fixture-source-kind-live-kernel.jsonl");
  ASSERT_FALSE(created.has_value());
  EXPECT_EQ(test::error_keys(created.error()),
            (std::vector<test::ErrorKey>{{1, "source_kind", "fixture_policy"}}));
}

TEST(MockEventSource, AcceptsLaterMinorVersionFixtures) {
  auto created = MockEventSource::from_fixture(test::sensor_fixtures_dir() / "compat" /
                                               "minor-version-unknown-fields.synthetic.v1.jsonl");
  ASSERT_TRUE(created.has_value());
  auto source = std::move(created).value();
  ASSERT_TRUE(source->start({}).has_value());
  std::size_t rejected = 0;
  EXPECT_EQ(parse_all(drain(*source), &rejected).size(), source->input_size());
  EXPECT_EQ(rejected, 0U);
}

TEST(MockEventSource, RefusesCommLongerThanTheWireField) {
  auto loaded = load_process_fixture(test::main_fixture());
  ASSERT_TRUE(loaded.has_value());
  auto events = std::move(loaded).value().events;
  events[2].process.comm = "sixteen-bytes-xx";
  const auto created = MockEventSource::from_events(events);
  ASSERT_FALSE(created.has_value());
  EXPECT_EQ(created.error().front().line, 3U);
  EXPECT_EQ(created.error().front().code, FixtureErrorCode::constraint_violation);
}

TEST(MockEventSource, InjectedFaultsAtFixedPositions) {
  FaultPlan plan;
  plan.malformed_at = {1, 5};
  plan.drop_at = {3};
  plan.duplicate_at = {7};
  plan.bursts = {Burst{9, 2}};
  const auto source = make_source(plan);
  ASSERT_NE(source, nullptr);
  const auto records = drain(*source);
  // 14 - 1 dropped + 1 duplicate + 2 burst copies.
  EXPECT_EQ(records.size(), 16U);
  std::size_t rejected = 0;
  const auto parsed = parse_all(records, &rejected);
  EXPECT_EQ(rejected, 2U);
  EXPECT_EQ(parsed.size(), 14U);
  EXPECT_EQ(source->counters(), (SourceCounters{16, 1, 0}));

  // The dropped record still used kernel sequence 4, as a kernel-side drop would.
  std::set<std::uint64_t> kernel_seqs;
  for (const auto& event : parsed) {
    kernel_seqs.insert(event.kernel_seq);
  }
  EXPECT_FALSE(kernel_seqs.contains(4));
  // Burst copies get fresh kernel sequence numbers; the duplicate repeats one.
  EXPECT_EQ(kernel_seqs.size(), 13U);
}

TEST(MockEventSource, PidReuseAndClockSkew) {
  FaultPlan plan;
  plan.pid_reuse_at = {4};
  plan.clock_skews = {ClockSkew{10, -500'000'000}};
  const auto source = make_source(plan);
  ASSERT_NE(source, nullptr);
  const auto parsed = parse_all(drain(*source));
  ASSERT_EQ(parsed.size(), 14U);
  EXPECT_EQ(parsed[4].pid, parsed[0].pid);
  EXPECT_NE(parsed[4].start_time_ns, parsed[0].start_time_ns);
  EXPECT_LT(parsed[10].monotonic_ns, parsed[9].monotonic_ns);
}

TEST(MockEventSource, RepeatShiftsTimesSoProcessesStayDistinct) {
  FaultPlan plan;
  plan.repeat = 3;
  const auto source = make_source(plan);
  ASSERT_NE(source, nullptr);
  EXPECT_EQ(source->input_size(), 42U);
  const auto parsed = parse_all(drain(*source));
  ASSERT_EQ(parsed.size(), 42U);
  for (std::size_t index = 1; index < parsed.size(); ++index) {
    if (index % 14 == 0) {
      EXPECT_GT(parsed[index].monotonic_ns, parsed[index - 1].monotonic_ns);
    }
  }
  EXPECT_NE(parsed[0].start_time_ns, parsed[14].start_time_ns);
}

TEST(MockEventSource, BootChangeCallsTheHookAndEndsTheBatch) {
  FaultPlan plan;
  plan.boot_change_at = 6;
  int calls = 0;
  MockHooks hooks;
  hooks.on_boot_change = [&calls] { ++calls; };
  const auto source = make_source(plan, hooks);
  ASSERT_NE(source, nullptr);
  std::array<RawRecord, 64> batch{};
  const auto first = source->poll(batch, std::chrono::milliseconds{1});
  ASSERT_TRUE(first.has_value());
  EXPECT_EQ(first.value(), 6U);
  EXPECT_EQ(calls, 0);
  const auto second = source->poll(batch, std::chrono::milliseconds{1});
  ASSERT_TRUE(second.has_value());
  EXPECT_EQ(second.value(), 8U);
  EXPECT_EQ(calls, 1);
  // The monotonic clock restarted near zero at the change.
  const auto parsed = wire::parse_raw_event(batch[0].view());
  ASSERT_TRUE(parsed.has_value());
  EXPECT_LT(parsed.value().monotonic_ns, 10'000'000U);
}

TEST(MockEventSource, InjectedStartFailure) {
  FaultPlan plan;
  plan.fail_start = true;
  auto created = MockEventSource::from_fixture(test::main_fixture(), plan);
  ASSERT_TRUE(created.has_value());
  const auto source = std::move(created).value();
  const auto started = source->start({});
  ASSERT_FALSE(started.has_value());
  EXPECT_EQ(started.error().code, ErrorCode::start_failed);
  EXPECT_EQ(source->capabilities().hooks.front().status, HookStatus::failed);
  std::array<RawRecord, 2> batch{};
  EXPECT_FALSE(source->poll(batch, std::chrono::milliseconds{1}).has_value());
}

TEST(MockEventSource, EveryCorruptionIsRejectedByTheParser) {
  FaultPlan plan;
  plan.repeat = 20;
  plan.malformed_per_mille = 1000;
  for (std::uint64_t seed = 0; seed < 8; ++seed) {
    plan.seed = seed;
    const auto source = make_source(plan);
    ASSERT_NE(source, nullptr);
    std::size_t rejected = 0;
    EXPECT_TRUE(parse_all(drain(*source), &rejected).empty());
    EXPECT_EQ(rejected, source->input_size());
  }
}

TEST(SplitMix64, IsDeterministic) {
  SplitMix64 first(7);
  SplitMix64 second(7);
  for (int index = 0; index < 100; ++index) {
    EXPECT_EQ(first.next(), second.next());
  }
  SplitMix64 bounded(1);
  for (int index = 0; index < 1000; ++index) {
    EXPECT_LT(bounded.below(10), 10U);
  }
}

}  // namespace
}  // namespace agentforge::sensor::mock
