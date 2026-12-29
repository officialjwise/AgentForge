#include "control_pacing.hpp"

#include <cstdint>
#include <utility>

#include <gtest/gtest.h>

namespace agentforge::sensor::lab {
namespace {

constexpr std::uint64_t kPeriod = 100'000'000;  // 10 pairs per second

TEST(ControlPacing, PlansTheFirstPairAtTheStartAndOnePerPeriod) {
  EXPECT_EQ(control_pairs_planned(0, kPeriod), 1U);
  EXPECT_EQ(control_pairs_planned(kPeriod - 1, kPeriod), 1U);
  EXPECT_EQ(control_pairs_planned(kPeriod, kPeriod), 2U);
  EXPECT_EQ(control_pairs_planned(60'000'000'000, kPeriod), 601U);
}

TEST(ControlPacing, TheNextPairIsDueAtTheNextBoundaryNeverNow) {
  EXPECT_EQ(control_next_due_ns(0, kPeriod), kPeriod);
  EXPECT_EQ(control_next_due_ns(kPeriod - 1, kPeriod), kPeriod);
  EXPECT_EQ(control_next_due_ns(kPeriod, kPeriod), 2 * kPeriod);
}

// Woken in time, a run does every pair it planned. Asleep for a second, it skips the pairs of that
// second and does not catch up: they stay visible as planned and not done.
TEST(ControlPacing, SkipsWhatItMissedAndShowsIt) {
  const auto run = [](std::uint64_t pause_at, std::uint64_t pause_ns) {
    std::uint64_t now = 0;
    std::uint64_t done = 0;
    std::uint64_t planned = 0;
    while (now < 10 * kPeriod) {
      planned = control_pairs_planned(now, kPeriod);
      ++done;
      if (done == pause_at) {
        now += pause_ns;
      }
      now = control_next_due_ns(now + 5'000, kPeriod);
    }
    return std::pair{done, planned};
  };
  EXPECT_EQ(run(0, 0), std::pair(std::uint64_t{10}, std::uint64_t{10}));
  EXPECT_EQ(run(4, 3 * kPeriod), std::pair(std::uint64_t{7}, std::uint64_t{10}));
}

}  // namespace
}  // namespace agentforge::sensor::lab
