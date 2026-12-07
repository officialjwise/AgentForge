#include "agentforge/sensor/clock.hpp"

#include <cstdint>
#include <limits>
#include <optional>

#include <gtest/gtest.h>

#include "sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

constexpr std::int64_t kSecond = 1'000'000'000;

TEST(Rfc3339, FormatsNineFractionalDigits) {
  EXPECT_EQ(format_rfc3339_utc(UtcTime{0}), "1970-01-01T00:00:00.000000000Z");
  EXPECT_EQ(format_rfc3339_utc(UtcTime{test::kFixtureUtcAtZeroNs + 1'000'050'000}),
            "2026-01-01T00:00:01.000050000Z");
  // Leap day and end of a day.
  EXPECT_EQ(format_rfc3339_utc(UtcTime{(951'868'800 * kSecond) - 1}),
            "2000-02-29T23:59:59.999999999Z");
}

TEST(Rfc3339, HandlesTimesBeforeTheEpoch) {
  EXPECT_EQ(format_rfc3339_utc(UtcTime{-1}), "1969-12-31T23:59:59.999999999Z");
  EXPECT_EQ(format_rfc3339_utc(UtcTime{-kSecond}), "1969-12-31T23:59:59.000000000Z");
}

// Signed 64-bit nanoseconds span 1677-09-21 to 2262-04-11, inside the four-digit years RFC 3339
// allows, so every UtcTime can be written; both ends are checked.
TEST(Rfc3339, FormatsTheWholeInt64Range) {
  EXPECT_EQ(format_rfc3339_utc(UtcTime{std::numeric_limits<std::int64_t>::min()}),
            "1677-09-21T00:12:43.145224192Z");
  EXPECT_EQ(format_rfc3339_utc(UtcTime{std::numeric_limits<std::int64_t>::max()}),
            "2262-04-11T23:47:16.854775807Z");
}

TEST(Clock, MapsMonotonicToUtcWithTheCurrentOffset) {
  FakeClock clock(test::boot(1), 2'000'000'000, UtcTime{test::kFixtureUtcAtZeroNs + 2 * kSecond});
  EXPECT_EQ(map_monotonic_to_utc(clock, 1'000'050'000),
            UtcTime{test::kFixtureUtcAtZeroNs + 1'000'050'000});
  // A timestamp ahead of "now" maps forwards.
  EXPECT_EQ(map_monotonic_to_utc(clock, 3 * kSecond),
            UtcTime{test::kFixtureUtcAtZeroNs + 3 * kSecond});
}

TEST(Clock, UnknownUtcMapsToUnknown) {
  FakeClock clock(test::boot(1), 5, std::nullopt);
  EXPECT_FALSE(map_monotonic_to_utc(clock, 1).has_value());
  clock.set_utc(UtcTime{100});
  EXPECT_EQ(map_monotonic_to_utc(clock, 1), UtcTime{96});
}

TEST(Clock, MappingOverflowIsUnknown) {
  FakeClock early(test::boot(1), std::numeric_limits<std::uint64_t>::max(),
                  UtcTime{std::numeric_limits<std::int64_t>::min() + 10});
  EXPECT_FALSE(map_monotonic_to_utc(early, 0).has_value());
  FakeClock late(test::boot(1), 0, UtcTime{std::numeric_limits<std::int64_t>::max() - 10});
  EXPECT_FALSE(map_monotonic_to_utc(late, 100).has_value());
}

TEST(Clock, SkewChangesLaterMappingsOnly) {
  FakeClock clock(test::boot(1), 1000, UtcTime{1'000'000});
  const auto before = map_monotonic_to_utc(clock, 900);
  clock.skew_utc(-500'000);  // wall clock stepped back
  const auto after = map_monotonic_to_utc(clock, 900);
  ASSERT_TRUE(before.has_value() && after.has_value());
  EXPECT_EQ(before->unix_ns - after->unix_ns, 500'000);
  EXPECT_EQ(clock.monotonic_ns(), 1000U);  // monotonic time never moves with UTC
}

TEST(Clock, AdvanceMovesBothClocks) {
  FakeClock clock(test::boot(1), 1000, UtcTime{5000});
  clock.advance(250);
  EXPECT_EQ(clock.monotonic_ns(), 1250U);
  EXPECT_EQ(clock.utc_now(), UtcTime{5250});
}

TEST(Clock, RebootChangesBootAndMonotonicDomain) {
  FakeClock clock(test::boot(1), 9'000'000, UtcTime{5000});
  clock.reboot(test::boot(2), 10);
  EXPECT_EQ(clock.boot_id(), test::boot(2));
  EXPECT_EQ(clock.monotonic_ns(), 10U);
  EXPECT_EQ(clock.utc_now(), UtcTime{5000});
}

TEST(Clock, UncertaintyIsUnknownUnlessStated) {
  FakeClock clock(test::boot(1), 0, UtcTime{0});
  EXPECT_FALSE(clock.mapping_uncertainty().bound_ns.has_value());
  clock.set_uncertainty(TimeUncertainty{250});
  EXPECT_EQ(clock.mapping_uncertainty().bound_ns, 250U);
}

TEST(SystemClock, IsMonotonicAndReportsUnknownUncertainty) {
  const SystemClock clock;
  const std::uint64_t first = clock.monotonic_ns();
  const std::uint64_t second = clock.monotonic_ns();
  EXPECT_LE(first, second);
  EXPECT_TRUE(clock.utc_now().has_value());
  EXPECT_FALSE(clock.mapping_uncertainty().bound_ns.has_value());
  EXPECT_EQ(clock.boot_id(), BootId{});
}

}  // namespace
}  // namespace agentforge::sensor
