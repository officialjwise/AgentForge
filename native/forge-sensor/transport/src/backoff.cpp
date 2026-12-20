#include "agentforge/sensor/transport/backoff.hpp"

#include <array>
#include <limits>

#include <openssl/rand.h>

namespace agentforge::sensor::transport {
namespace {

constexpr std::chrono::milliseconds kMaxCap{std::chrono::hours{24}};
constexpr std::uint32_t kMaxFactor = 10;

}  // namespace

Result<std::uint64_t, ProtocolError> OpenSslRandomSource::next_u64() {
  std::array<unsigned char, sizeof(std::uint64_t)> bytes{};
  if (RAND_bytes(bytes.data(), static_cast<int>(bytes.size())) != 1) {
    return Result<std::uint64_t, ProtocolError>::failure(
        ProtocolError{ProtocolErrorCode::internal_error, "RAND_bytes failed"});
  }
  std::uint64_t value = 0;
  for (const unsigned char byte : bytes) {
    value = (value << 8U) | byte;
  }
  return Result<std::uint64_t, ProtocolError>::success(value);
}

Result<Backoff, ProtocolError> Backoff::create(BackoffOptions options) {
  if (options.base < std::chrono::milliseconds{1} || options.cap < options.base ||
      options.cap > kMaxCap || options.factor < 1 || options.factor > kMaxFactor) {
    return Result<Backoff, ProtocolError>::failure(
        ProtocolError{ProtocolErrorCode::malformed_message, "backoff options are out of range"});
  }
  return Result<Backoff, ProtocolError>::success(Backoff(options));
}

std::chrono::milliseconds Backoff::ceiling() const noexcept {
  // Grows step by step and stops at the cap, so the product never overflows.
  const auto cap = static_cast<std::uint64_t>(options_.cap.count());
  auto value = static_cast<std::uint64_t>(options_.base.count());
  for (std::uint32_t step = 0; step < attempts_ && value < cap; ++step) {
    value *= options_.factor;
    if (options_.factor == 1) {
      break;
    }
  }
  return std::chrono::milliseconds{static_cast<std::int64_t>(value < cap ? value : cap)};
}

Result<std::chrono::milliseconds, ProtocolError> Backoff::next_delay(RandomSource& random) {
  using DelayResult = Result<std::chrono::milliseconds, ProtocolError>;
  const auto bound = static_cast<std::uint64_t>(ceiling().count());
  auto drawn = random.next_u64();
  if (!drawn.has_value()) {
    return DelayResult::failure(std::move(drawn).error());
  }
  // Modulo bias is below 2^-37 for any bound up to 24 h in milliseconds: irrelevant for jitter.
  const std::uint64_t delay = drawn.value() % (bound + 1);
  if (attempts_ < std::numeric_limits<std::uint32_t>::max()) {
    ++attempts_;
  }
  return DelayResult::success(std::chrono::milliseconds{static_cast<std::int64_t>(delay)});
}

Result<std::uint64_t, ProtocolError> Backoff::next_attempt_at(const Clock& clock,
                                                              RandomSource& random) {
  using AtResult = Result<std::uint64_t, ProtocolError>;
  auto delay = next_delay(random);
  if (!delay.has_value()) {
    return AtResult::failure(std::move(delay).error());
  }
  const auto delay_ns = static_cast<std::uint64_t>(
      std::chrono::duration_cast<std::chrono::nanoseconds>(delay.value()).count());
  const std::uint64_t now = clock.monotonic_ns();
  const std::uint64_t max = std::numeric_limits<std::uint64_t>::max();
  return AtResult::success(now > max - delay_ns ? max : now + delay_ns);
}

}  // namespace agentforge::sensor::transport
