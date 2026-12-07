#include "agentforge/sensor/linux/linux_clock.hpp"

#include <cstddef>
#include <cstdint>
#include <fstream>
#include <ios>
#include <limits>
#include <optional>
#include <string>
#include <string_view>

#include <sys/timex.h>
#include <time.h>

namespace agentforge::sensor::linux_adapter {
namespace {

constexpr int kTimeError = 5;            // TIME_ERROR
constexpr int kStatusUnsynced = 0x0040;  // STA_UNSYNC
constexpr std::uint64_t kNanosPerSecond = 1'000'000'000;

std::optional<std::uint64_t> read_clock(clockid_t clock) noexcept {
  timespec now{};
  if (clock_gettime(clock, &now) != 0 || now.tv_sec < 0 || now.tv_nsec < 0) {
    return std::nullopt;
  }
  const auto seconds = static_cast<std::uint64_t>(now.tv_sec);
  if (seconds > std::numeric_limits<std::uint64_t>::max() / kNanosPerSecond) {
    return std::nullopt;
  }
  return seconds * kNanosPerSecond + static_cast<std::uint64_t>(now.tv_nsec);
}

}  // namespace

Result<BootId> parse_boot_id_file(std::string_view content) {
  if (!content.empty() && content.back() == '\n') {
    content.remove_suffix(1);
  }
  const auto parsed = BootId::parse(content);
  if (!parsed.has_value()) {
    return fail<BootId>(ErrorCode::invalid_record, "boot_id is not a canonical lowercase UUID");
  }
  if (*parsed == BootId{}) {
    return fail<BootId>(ErrorCode::invalid_record, "boot_id is all zero");
  }
  return Result<BootId>::success(*parsed);
}

std::optional<std::uint64_t> mapping_uncertainty_ns(const TimeSyncStatus& status,
                                                    std::uint64_t sample_spread_ns) {
  if (status.clock_state == kTimeError || (status.status_bits & kStatusUnsynced) != 0 ||
      status.max_error_us < 0) {
    return std::nullopt;
  }
  const auto max_error_us = static_cast<std::uint64_t>(status.max_error_us);
  if (max_error_us > (std::numeric_limits<std::uint64_t>::max() - sample_spread_ns) / 1000) {
    return std::nullopt;
  }
  return max_error_us * 1000 + sample_spread_ns;
}

Result<std::unique_ptr<LinuxClock>> LinuxClock::create(const std::filesystem::path& boot_id_path) {
  std::ifstream input(boot_id_path, std::ios::binary);
  if (!input) {
    return fail<std::unique_ptr<LinuxClock>>(ErrorCode::io_error, "cannot open the boot_id file");
  }
  std::string content(64, '\0');
  input.read(content.data(), static_cast<std::streamsize>(content.size()));
  content.resize(static_cast<std::size_t>(input.gcount()));
  auto boot = parse_boot_id_file(content);
  if (!boot.has_value()) {
    return Result<std::unique_ptr<LinuxClock>>::failure(boot.error());
  }
  return Result<std::unique_ptr<LinuxClock>>::success(std::make_unique<LinuxClock>(boot.value()));
}

std::uint64_t LinuxClock::monotonic_ns() const noexcept {
  return read_clock(CLOCK_MONOTONIC).value_or(0);
}

std::optional<UtcTime> LinuxClock::utc_now() const noexcept {
  const auto now = read_clock(CLOCK_REALTIME);
  if (!now.has_value() ||
      *now > static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max())) {
    return std::nullopt;
  }
  return UtcTime{static_cast<std::int64_t>(*now)};
}

TimeUncertainty LinuxClock::mapping_uncertainty() const noexcept {
  const auto before = read_clock(CLOCK_REALTIME);
  const auto monotonic = read_clock(CLOCK_MONOTONIC);
  const auto after = read_clock(CLOCK_REALTIME);
  const auto status = read_time_sync_status();
  if (!before.has_value() || !monotonic.has_value() || !after.has_value() || *after < *before ||
      !status.has_value()) {
    return TimeUncertainty{};
  }
  return TimeUncertainty{mapping_uncertainty_ns(*status, *after - *before)};
}

std::optional<TimeSyncStatus> LinuxClock::read_time_sync_status() noexcept {
  timex query{};
  query.modes = 0;  // read only; never adjusts the clock
  const int state = adjtimex(&query);
  if (state < 0) {
    return std::nullopt;
  }
  return TimeSyncStatus{state, query.status, static_cast<std::int64_t>(query.maxerror)};
}

}  // namespace agentforge::sensor::linux_adapter
