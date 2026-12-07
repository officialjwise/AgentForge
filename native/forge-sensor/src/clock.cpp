#include "agentforge/sensor/clock.hpp"

#include <array>
#include <chrono>
#include <cstdint>
#include <limits>
#include <mutex>
#include <optional>
#include <string>

namespace agentforge::sensor {
namespace {

constexpr std::int64_t kNanosPerSecond = 1'000'000'000;
constexpr std::int64_t kSecondsPerDay = 86'400;

struct CivilDate {
  std::int64_t year;
  unsigned month;
  unsigned day;
};

// Days since 1970-01-01 to a proleptic Gregorian date (H. Hinnant's civil_from_days).
constexpr CivilDate civil_from_days(std::int64_t days) noexcept {
  days += 719'468;
  const std::int64_t era = (days >= 0 ? days : days - 146'096) / 146'097;
  const auto day_of_era = static_cast<std::uint64_t>(days - (era * 146'097));
  const std::uint64_t year_of_era =
      (day_of_era - (day_of_era / 1460) + (day_of_era / 36'524) - (day_of_era / 146'096)) / 365;
  const std::int64_t year = static_cast<std::int64_t>(year_of_era) + (era * 400);
  const std::uint64_t day_of_year =
      day_of_era - ((365 * year_of_era) + (year_of_era / 4) - (year_of_era / 100));
  const std::uint64_t month_index = ((5 * day_of_year) + 2) / 153;
  const auto day = static_cast<unsigned>(day_of_year - (((153 * month_index) + 2) / 5) + 1);
  const auto month = static_cast<unsigned>(month_index < 10 ? month_index + 3 : month_index - 9);
  return CivilDate{month <= 2 ? year + 1 : year, month, day};
}

void append_digits(std::string& out, std::uint64_t value, std::size_t width) {
  std::array<char, 20> digits{};
  for (std::size_t index = 0; index < width; ++index) {
    digits[width - 1 - index] = static_cast<char>('0' + (value % 10));
    value /= 10;
  }
  out.append(digits.data(), width);
}

}  // namespace

std::optional<std::string> format_rfc3339_utc(UtcTime time) {
  std::int64_t seconds = time.unix_ns / kNanosPerSecond;
  std::int64_t nanos = time.unix_ns % kNanosPerSecond;
  if (nanos < 0) {
    nanos += kNanosPerSecond;
    --seconds;
  }
  std::int64_t days = seconds / kSecondsPerDay;
  std::int64_t second_of_day = seconds % kSecondsPerDay;
  if (second_of_day < 0) {
    second_of_day += kSecondsPerDay;
    --days;
  }
  const CivilDate date = civil_from_days(days);
  if (date.year < 0 || date.year > 9999) {
    return std::nullopt;
  }
  std::string text;
  text.reserve(30);
  append_digits(text, static_cast<std::uint64_t>(date.year), 4);
  text.push_back('-');
  append_digits(text, date.month, 2);
  text.push_back('-');
  append_digits(text, date.day, 2);
  text.push_back('T');
  append_digits(text, static_cast<std::uint64_t>(second_of_day / 3600), 2);
  text.push_back(':');
  append_digits(text, static_cast<std::uint64_t>((second_of_day / 60) % 60), 2);
  text.push_back(':');
  append_digits(text, static_cast<std::uint64_t>(second_of_day % 60), 2);
  text.push_back('.');
  append_digits(text, static_cast<std::uint64_t>(nanos), 9);
  text.push_back('Z');
  return text;
}

std::optional<UtcTime> map_monotonic_to_utc(const Clock& clock,
                                            std::uint64_t monotonic_ns) noexcept {
  const auto utc = clock.utc_now();
  if (!utc.has_value()) {
    return std::nullopt;
  }
  const std::uint64_t now = clock.monotonic_ns();
  constexpr auto kMax = static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max());
  // UTC of the event = UTC now - (monotonic now - monotonic of the event).
  if (now >= monotonic_ns) {
    const std::uint64_t age = now - monotonic_ns;
    if (age > kMax ||
        utc->unix_ns < std::numeric_limits<std::int64_t>::min() + static_cast<std::int64_t>(age)) {
      return std::nullopt;
    }
    return UtcTime{utc->unix_ns - static_cast<std::int64_t>(age)};
  }
  const std::uint64_t ahead = monotonic_ns - now;
  if (ahead > kMax ||
      utc->unix_ns > std::numeric_limits<std::int64_t>::max() - static_cast<std::int64_t>(ahead)) {
    return std::nullopt;
  }
  return UtcTime{utc->unix_ns + static_cast<std::int64_t>(ahead)};
}

std::uint64_t SystemClock::monotonic_ns() const noexcept {
  const auto now = std::chrono::steady_clock::now().time_since_epoch();
  return static_cast<std::uint64_t>(
      std::chrono::duration_cast<std::chrono::nanoseconds>(now).count());
}

std::optional<UtcTime> SystemClock::utc_now() const noexcept {
  const auto now = std::chrono::system_clock::now().time_since_epoch();
  return UtcTime{std::chrono::duration_cast<std::chrono::nanoseconds>(now).count()};
}

FakeClock::FakeClock(BootId boot_id, std::uint64_t monotonic_ns, std::optional<UtcTime> utc,
                     TimeUncertainty uncertainty) noexcept
    : boot_id_(boot_id), monotonic_ns_(monotonic_ns), utc_(utc), uncertainty_(uncertainty) {}

std::uint64_t FakeClock::monotonic_ns() const noexcept {
  const std::lock_guard lock(mutex_);
  return monotonic_ns_;
}

std::optional<UtcTime> FakeClock::utc_now() const noexcept {
  const std::lock_guard lock(mutex_);
  return utc_;
}

BootId FakeClock::boot_id() const noexcept {
  const std::lock_guard lock(mutex_);
  return boot_id_;
}

TimeUncertainty FakeClock::mapping_uncertainty() const noexcept {
  const std::lock_guard lock(mutex_);
  return uncertainty_;
}

void FakeClock::advance(std::uint64_t nanoseconds) noexcept {
  const std::lock_guard lock(mutex_);
  monotonic_ns_ += nanoseconds;
  if (utc_.has_value()) {
    utc_->unix_ns += static_cast<std::int64_t>(nanoseconds);
  }
}

void FakeClock::skew_utc(std::int64_t nanoseconds) noexcept {
  const std::lock_guard lock(mutex_);
  if (utc_.has_value()) {
    utc_->unix_ns += nanoseconds;
  }
}

void FakeClock::set_utc(std::optional<UtcTime> utc) noexcept {
  const std::lock_guard lock(mutex_);
  utc_ = utc;
}

void FakeClock::set_uncertainty(TimeUncertainty uncertainty) noexcept {
  const std::lock_guard lock(mutex_);
  uncertainty_ = uncertainty;
}

void FakeClock::reboot(BootId new_boot_id, std::uint64_t monotonic_ns) noexcept {
  const std::lock_guard lock(mutex_);
  boot_id_ = new_boot_id;
  monotonic_ns_ = monotonic_ns;
}

}  // namespace agentforge::sensor
