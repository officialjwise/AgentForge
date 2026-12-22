#include "agentforge/evidence/time.hpp"

#include <climits>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string>
#include <string_view>

#include <openssl/rand.h>

namespace agentforge::evidence {
namespace {

constexpr std::int64_t kSecondsPerDay = 86'400;
constexpr std::uint32_t kNanosPerSecond = 1'000'000'000;

// Days since 1970-01-01 of a proleptic Gregorian date (H. Hinnant's days_from_civil).
std::int64_t days_from_civil(std::int64_t year, unsigned month, unsigned day) noexcept {
  year -= month <= 2 ? 1 : 0;
  const std::int64_t era = (year >= 0 ? year : year - 399) / 400;
  const auto year_of_era = static_cast<unsigned>(year - era * 400);
  const unsigned day_of_year = (153 * (month > 2 ? month - 3 : month + 9) + 2) / 5 + day - 1;
  const unsigned day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
  return era * 146'097 + static_cast<std::int64_t>(day_of_era) - 719'468;
}

struct CivilDate {
  std::int64_t year;
  unsigned month;
  unsigned day;
};

CivilDate civil_from_days(std::int64_t days) noexcept {
  days += 719'468;
  const std::int64_t era = (days >= 0 ? days : days - 146'096) / 146'097;
  const auto day_of_era = static_cast<unsigned>(days - era * 146'097);
  const unsigned year_of_era =
      (day_of_era - day_of_era / 1460 + day_of_era / 36'524 - day_of_era / 146'096) / 365;
  const std::int64_t year = static_cast<std::int64_t>(year_of_era) + era * 400;
  const unsigned day_of_year =
      day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
  const unsigned mp = (5 * day_of_year + 2) / 153;
  const unsigned day = day_of_year - (153 * mp + 2) / 5 + 1;
  const unsigned month = mp < 10 ? mp + 3 : mp - 9;
  return {year + (month <= 2 ? 1 : 0), month, day};
}

bool is_leap(std::int64_t year) noexcept {
  return (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
}

unsigned days_in_month(std::int64_t year, unsigned month) noexcept {
  switch (month) {
    case 2:
      return is_leap(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

bool read_digits(std::string_view text, std::size_t pos, std::size_t count,
                 unsigned& out) noexcept {
  out = 0;
  for (std::size_t index = 0; index < count; ++index) {
    const char c = text[pos + index];
    if (c < '0' || c > '9') {
      return false;
    }
    out = out * 10 + static_cast<unsigned>(c - '0');
  }
  return true;
}

void append_padded(std::string& out, std::int64_t value, std::size_t width) {
  std::string digits = std::to_string(value);
  if (digits.size() < width) {
    out.append(width - digits.size(), '0');
  }
  out += digits;
}

}  // namespace

Result<UtcTime> parse_utc(std::string_view text) {
  const auto invalid = [] {
    return fail<UtcTime>(ErrorCode::invalid_time, "expected RFC 3339 UTC");
  };
  // YYYY-MM-DDTHH:MM:SS is 19 characters, then an optional fraction, then Z.
  if (text.size() < 20 || text.size() > 30 || text.back() != 'Z') {
    return invalid();
  }
  if (text[4] != '-' || text[7] != '-' || text[10] != 'T' || text[13] != ':' || text[16] != ':') {
    return invalid();
  }
  unsigned year = 0;
  unsigned month = 0;
  unsigned day = 0;
  unsigned hour = 0;
  unsigned minute = 0;
  unsigned second = 0;
  if (!read_digits(text, 0, 4, year) || !read_digits(text, 5, 2, month) ||
      !read_digits(text, 8, 2, day) || !read_digits(text, 11, 2, hour) ||
      !read_digits(text, 14, 2, minute) || !read_digits(text, 17, 2, second)) {
    return invalid();
  }
  if (year < 1 || month < 1 || month > 12 || day < 1 ||
      day > days_in_month(static_cast<std::int64_t>(year), month) || hour > 23 || minute > 59 ||
      second > 59) {
    return invalid();
  }
  std::uint32_t nanoseconds = 0;
  const std::size_t fraction_end = text.size() - 1;
  if (fraction_end > 19) {
    if (text[19] != '.' || fraction_end - 20 < 1 || fraction_end - 20 > 9) {
      return invalid();
    }
    unsigned fraction = 0;
    const std::size_t digits = fraction_end - 20;
    if (!read_digits(text, 20, digits, fraction)) {
      return invalid();
    }
    nanoseconds = fraction;
    for (std::size_t index = digits; index < 9; ++index) {
      nanoseconds *= 10;
    }
  }
  const std::int64_t days = days_from_civil(static_cast<std::int64_t>(year), month, day);
  const std::int64_t seconds = days * kSecondsPerDay + static_cast<std::int64_t>(hour) * 3600 +
                               static_cast<std::int64_t>(minute) * 60 +
                               static_cast<std::int64_t>(second);
  return Result<UtcTime>::success(UtcTime{seconds, nanoseconds});
}

std::string format_utc(const UtcTime& time) {
  const std::int64_t days =
      (time.seconds >= 0 ? time.seconds : time.seconds - (kSecondsPerDay - 1)) / kSecondsPerDay;
  const std::int64_t of_day = time.seconds - days * kSecondsPerDay;
  const CivilDate date = civil_from_days(days);
  std::string out;
  out.reserve(30);
  append_padded(out, date.year, 4);
  out.push_back('-');
  append_padded(out, date.month, 2);
  out.push_back('-');
  append_padded(out, date.day, 2);
  out.push_back('T');
  append_padded(out, of_day / 3600, 2);
  out.push_back(':');
  append_padded(out, (of_day / 60) % 60, 2);
  out.push_back(':');
  append_padded(out, of_day % 60, 2);
  if (time.nanoseconds != 0) {
    std::string fraction;
    append_padded(fraction, time.nanoseconds % kNanosPerSecond, 9);
    while (!fraction.empty() && fraction.back() == '0') {
      fraction.pop_back();
    }
    out.push_back('.');
    out += fraction;
  }
  out.push_back('Z');
  return out;
}

UtcTime add_seconds(const UtcTime& time, std::int64_t seconds) noexcept {
  if (seconds < 0 || time.seconds > INT64_MAX - seconds) {
    std::abort();  // Programming error: the policy adds only bounded, non-negative durations.
  }
  return UtcTime{time.seconds + seconds, time.nanoseconds};
}

Result<void> OpenSslRandomSource::fill(std::span<std::uint8_t> buffer) {
  if (buffer.empty()) {
    return Result<void>::success();
  }
  if (buffer.size() > static_cast<std::size_t>(INT_MAX) ||
      RAND_bytes(buffer.data(), static_cast<int>(buffer.size())) != 1) {
    return Result<void>::failure(
        Error{ErrorCode::randomness_unavailable, "OpenSSL RAND_bytes failed"});
  }
  return Result<void>::success();
}

}  // namespace agentforge::evidence
