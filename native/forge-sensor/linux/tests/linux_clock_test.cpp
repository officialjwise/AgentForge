#include "agentforge/sensor/linux/linux_clock.hpp"

#include <cstdint>
#include <filesystem>
#include <optional>

#include <gtest/gtest.h>

namespace agentforge::sensor::linux_adapter {
namespace {

TEST(LinuxClock, ParsesTheBootIdFile) {
  const auto boot = parse_boot_id_file("0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6\n");
  ASSERT_TRUE(boot.has_value());
  EXPECT_EQ(boot.value().to_string(), "0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6");
  EXPECT_FALSE(parse_boot_id_file("0F1E2D3C-4B5A-4968-8778-A1B2C3D4E5F6\n").has_value());
  EXPECT_FALSE(parse_boot_id_file("00000000-0000-0000-0000-000000000000\n").has_value());
  EXPECT_FALSE(parse_boot_id_file("").has_value());
  EXPECT_FALSE(parse_boot_id_file("0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6\n\n").has_value());
}

TEST(LinuxClock, UncertaintyIsUnknownWhenUnsynchronized) {
  EXPECT_EQ(mapping_uncertainty_ns(TimeSyncStatus{5, 0, 100}, 10), std::nullopt);  // TIME_ERROR
  EXPECT_EQ(mapping_uncertainty_ns(TimeSyncStatus{0, 0x0040, 100}, 10),
            std::nullopt);  // STA_UNSYNC
  EXPECT_EQ(mapping_uncertainty_ns(TimeSyncStatus{0, 0, -1}, 10), std::nullopt);
  EXPECT_EQ(mapping_uncertainty_ns(TimeSyncStatus{0, 0x2001, 250}, 40), 250'040U);
}

TEST(LinuxClock, ReadsThisHostsBootIdAndClocks) {
  auto clock = LinuxClock::create();
  ASSERT_TRUE(clock.has_value()) << clock.error().message;
  const LinuxClock& linux_clock = *clock.value();
  EXPECT_NE(linux_clock.boot_id(), BootId{});
  const std::uint64_t first = linux_clock.monotonic_ns();
  const std::uint64_t second = linux_clock.monotonic_ns();
  EXPECT_GT(first, 0U);
  EXPECT_LE(first, second);
  const auto utc = linux_clock.utc_now();
  ASSERT_TRUE(utc.has_value());
  EXPECT_GT(utc->unix_ns, std::int64_t{1'600'000'000} * 1'000'000'000);  // after September 2020
  // Unknown or a bound; never a claim of zero error.
  const auto uncertainty = linux_clock.mapping_uncertainty();
  if (uncertainty.bound_ns.has_value()) {
    EXPECT_GT(*uncertainty.bound_ns, 0U);
  }
}

TEST(LinuxClock, AMissingBootIdFileIsAnIoError) {
  const auto clock = LinuxClock::create(std::filesystem::path{"/nonexistent/agentforge/boot_id"});
  ASSERT_FALSE(clock.has_value());
  EXPECT_EQ(clock.error().code, ErrorCode::io_error);
}

}  // namespace
}  // namespace agentforge::sensor::linux_adapter
