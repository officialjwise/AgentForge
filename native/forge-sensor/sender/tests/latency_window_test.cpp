#include "agentforge/sensor/sender/latency_window.hpp"

#include <chrono>
#include <cstdint>
#include <optional>

#include <gtest/gtest.h>

namespace agentforge::sensor::sender {
namespace {

using std::chrono::milliseconds;

constexpr std::uint64_t kMs = 1'000'000;

TEST(LatencyWindow, EmptyWindowReportsNoPercentile) {
  const LatencyWindow window(milliseconds{1'000}, 16);
  const auto summary = window.summary(5 * kMs);
  EXPECT_EQ(summary.window_ms, 1'000U);
  EXPECT_EQ(summary.samples, 0U);
  EXPECT_FALSE(summary.p50_ns.has_value());
  EXPECT_FALSE(summary.p95_ns.has_value());
  EXPECT_FALSE(summary.p99_ns.has_value());
  EXPECT_FALSE(summary.max_ns.has_value());
}

TEST(LatencyWindow, NearestRankOverOneHundredSamples) {
  LatencyWindow window(milliseconds{60'000}, 1'000);
  // Latencies 1 to 100, added out of order.
  for (std::uint64_t value = 100; value >= 1; --value) {
    window.add(kMs, value);
  }
  const auto summary = window.summary(kMs);
  EXPECT_EQ(summary.samples, 100U);
  EXPECT_EQ(summary.p50_ns, std::optional<std::uint64_t>(50));
  EXPECT_EQ(summary.p95_ns, std::optional<std::uint64_t>(95));
  EXPECT_EQ(summary.p99_ns, std::optional<std::uint64_t>(99));
  EXPECT_EQ(summary.max_ns, std::optional<std::uint64_t>(100));
}

TEST(LatencyWindow, OneSampleIsEveryPercentile) {
  LatencyWindow window(milliseconds{1'000}, 4);
  window.add(kMs, 7);
  const auto summary = window.summary(kMs);
  EXPECT_EQ(summary.samples, 1U);
  EXPECT_EQ(summary.p50_ns, std::optional<std::uint64_t>(7));
  EXPECT_EQ(summary.p99_ns, std::optional<std::uint64_t>(7));
  EXPECT_EQ(summary.max_ns, std::optional<std::uint64_t>(7));
}

TEST(LatencyWindow, SamplesLeaveTheWindowWithTime) {
  LatencyWindow window(milliseconds{10}, 16);
  window.add(0, 1);
  window.add(5 * kMs, 2);
  EXPECT_EQ(window.summary(9 * kMs).samples, 2U);
  // At 10 ms the first sample is exactly one window old: out.
  const auto at_ten = window.summary(10 * kMs);
  EXPECT_EQ(at_ten.samples, 1U);
  EXPECT_EQ(at_ten.max_ns, std::optional<std::uint64_t>(2));
  EXPECT_EQ(window.summary(15 * kMs).samples, 0U);
  // A later sample drops the expired ones from memory; the bound counter is untouched.
  window.add(20 * kMs, 3);
  EXPECT_EQ(window.summary(20 * kMs).samples, 1U);
  EXPECT_EQ(window.bounded_out(), 0U);
}

TEST(LatencyWindow, ASampleTakenAfterTheSummaryTimeIsLeftOut) {
  LatencyWindow window(milliseconds{1'000}, 16);
  window.add(2 * kMs, 9);
  EXPECT_EQ(window.summary(kMs).samples, 0U);
  EXPECT_EQ(window.summary(2 * kMs).samples, 1U);
}

TEST(LatencyWindow, TheBoundDropsTheOldestAndCountsIt) {
  LatencyWindow window(milliseconds{60'000}, 3);
  for (std::uint64_t value = 1; value <= 5; ++value) {
    window.add(kMs, value);
  }
  const auto summary = window.summary(kMs);
  EXPECT_EQ(summary.samples, 3U);
  EXPECT_EQ(summary.p50_ns, std::optional<std::uint64_t>(4));
  EXPECT_EQ(summary.max_ns, std::optional<std::uint64_t>(5));
  EXPECT_EQ(window.bounded_out(), 2U);
}

TEST(LatencyWindow, TooSmallSettingsAreRaisedToTheMinimum) {
  LatencyWindow window(milliseconds{0}, 0);
  window.add(kMs, 4);
  window.add(kMs, 5);
  const auto summary = window.summary(kMs);
  EXPECT_EQ(summary.window_ms, 1U);
  EXPECT_EQ(summary.samples, 1U) << "one sample at most";
  EXPECT_EQ(summary.max_ns, std::optional<std::uint64_t>(5));
  EXPECT_EQ(window.bounded_out(), 1U);
}

}  // namespace
}  // namespace agentforge::sensor::sender
