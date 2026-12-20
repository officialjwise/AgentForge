#include "agentforge/sensor/transport/backoff.hpp"

#include <chrono>
#include <cstdint>
#include <limits>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "test_support.hpp"

namespace agentforge::sensor::transport {
namespace {

using std::chrono::milliseconds;
using test::FixedRandom;

constexpr std::uint64_t kMax = std::numeric_limits<std::uint64_t>::max();

Backoff make(BackoffOptions options = {}) { return Backoff::create(options).value(); }

TEST(Backoff, CeilingDoublesFromBaseToCap) {
  Backoff backoff = make();
  FixedRandom random({0});
  const std::vector<std::int64_t> expected{500,   1000,  2000,  4000,  8000,
                                           16000, 30000, 30000, 30000, 30000};
  for (const std::int64_t ceiling : expected) {
    EXPECT_EQ(backoff.ceiling(), milliseconds{ceiling});
    ASSERT_TRUE(backoff.next_delay(random).has_value());
  }
  EXPECT_EQ(backoff.attempts(), expected.size());
  backoff.reset();
  EXPECT_EQ(backoff.attempts(), 0U);
  EXPECT_EQ(backoff.ceiling(), milliseconds{500});
}

TEST(Backoff, FullJitterIsUniformInZeroToCeiling) {
  Backoff backoff = make();
  // delay = value % (ceiling + 1), with ceilings 500, 1000, 2000 and 4000.
  FixedRandom random({0, 1000, 2001, 1234});
  EXPECT_EQ(backoff.next_delay(random).value(), milliseconds{0});
  EXPECT_EQ(backoff.next_delay(random).value(), milliseconds{1000});
  EXPECT_EQ(backoff.next_delay(random).value(), milliseconds{0});
  EXPECT_EQ(backoff.next_delay(random).value(), milliseconds{1234 % 4001});
  // Never above the cap, whatever the random value and however many attempts.
  Backoff capped = make();
  FixedRandom extreme({kMax});
  for (int attempt = 0; attempt < 100; ++attempt) {
    const auto delay = capped.next_delay(extreme);
    ASSERT_TRUE(delay.has_value());
    EXPECT_LE(delay.value(), milliseconds{30000});
  }
}

TEST(Backoff, NextAttemptUsesTheInjectedClock) {
  FakeClock clock(test::boot(), 5'000'000'000, std::nullopt);
  Backoff backoff = make();
  FixedRandom random({250});
  const auto at = backoff.next_attempt_at(clock, random);
  ASSERT_TRUE(at.has_value());
  EXPECT_EQ(at.value(), 5'000'000'000U + 250'000'000U);
  clock.advance(1'000'000'000);
  const auto later = backoff.next_attempt_at(clock, random);
  EXPECT_EQ(later.value(), 6'000'000'000U + 250'000'000U);
  FakeClock end(test::boot(), kMax - 1, std::nullopt);
  EXPECT_EQ(backoff.next_attempt_at(end, random).value(), kMax);
}

TEST(Backoff, RandomFailureDoesNotCountAnAttempt) {
  Backoff backoff = make();
  FixedRandom random({1});
  random.fail(true);
  const auto failed = backoff.next_delay(random);
  ASSERT_FALSE(failed.has_value());
  EXPECT_EQ(failed.error().code, ProtocolErrorCode::internal_error);
  EXPECT_EQ(backoff.attempts(), 0U);
}

TEST(Backoff, ConfigurableAndValidated) {
  Backoff linear = make(BackoffOptions{milliseconds{100}, 1, milliseconds{100}});
  FixedRandom random({0});
  for (int attempt = 0; attempt < 5; ++attempt) {
    EXPECT_EQ(linear.ceiling(), milliseconds{100});
    ASSERT_TRUE(linear.next_delay(random).has_value());
  }
  Backoff triple = make(BackoffOptions{milliseconds{10}, 3, milliseconds{100}});
  EXPECT_EQ(triple.ceiling(), milliseconds{10});
  ASSERT_TRUE(triple.next_delay(random).has_value());
  EXPECT_EQ(triple.ceiling(), milliseconds{30});
  ASSERT_TRUE(triple.next_delay(random).has_value());
  EXPECT_EQ(triple.ceiling(), milliseconds{90});
  ASSERT_TRUE(triple.next_delay(random).has_value());
  EXPECT_EQ(triple.ceiling(), milliseconds{100});

  EXPECT_FALSE(Backoff::create(BackoffOptions{milliseconds{0}, 2, milliseconds{10}}).has_value());
  EXPECT_FALSE(Backoff::create(BackoffOptions{milliseconds{20}, 2, milliseconds{10}}).has_value());
  EXPECT_FALSE(Backoff::create(BackoffOptions{milliseconds{1}, 0, milliseconds{10}}).has_value());
  EXPECT_FALSE(Backoff::create(BackoffOptions{milliseconds{1}, 11, milliseconds{10}}).has_value());
  EXPECT_FALSE(
      Backoff::create(BackoffOptions{milliseconds{1}, 2, std::chrono::hours{25}}).has_value());
}

TEST(Backoff, OpenSslSourceProducesValues) {
  OpenSslRandomSource random;
  const auto first = random.next_u64();
  const auto second = random.next_u64();
  ASSERT_TRUE(first.has_value());
  ASSERT_TRUE(second.has_value());
  EXPECT_NE(first.value(), second.value());  // equal with probability 2^-64
}

}  // namespace
}  // namespace agentforge::sensor::transport
