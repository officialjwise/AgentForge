#pragma once

// Reconnect backoff with full jitter (Phase 1D, ADR-0023): the delay before attempt n (counted
// from 0) is uniform in [0, min(cap, base * factor^n)]. A successful session calls reset().

#include <chrono>
#include <cstdint>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/protocol_error.hpp"

namespace agentforge::sensor::transport {

/// Uniform 64-bit random values; OpenSslRandomSource in production, a fixed sequence in tests.
class RandomSource {
 public:
  virtual ~RandomSource() = default;
  RandomSource(const RandomSource&) = delete;
  RandomSource& operator=(const RandomSource&) = delete;
  RandomSource(RandomSource&&) = delete;
  RandomSource& operator=(RandomSource&&) = delete;

  [[nodiscard]] virtual Result<std::uint64_t, ProtocolError> next_u64() = 0;

 protected:
  RandomSource() = default;
};

/// Eight bytes from OpenSSL's RAND_bytes per value; fails with internal_error when it does.
class OpenSslRandomSource final : public RandomSource {
 public:
  OpenSslRandomSource() = default;
  [[nodiscard]] Result<std::uint64_t, ProtocolError> next_u64() override;
};

struct BackoffOptions {
  std::chrono::milliseconds base{500};
  /// Integer growth factor, 1 to 10.
  std::uint32_t factor{2};
  std::chrono::milliseconds cap{30000};
};

class Backoff {
 public:
  /// Fails with malformed_message unless 1 ms <= base <= cap <= 24 h and 1 <= factor <= 10.
  [[nodiscard]] static Result<Backoff, ProtocolError> create(BackoffOptions options);

  /// The upper bound of the next delay: min(cap, base * factor^attempts()).
  [[nodiscard]] std::chrono::milliseconds ceiling() const noexcept;
  /// Draws the next delay and counts the attempt. The attempt is not counted when the random
  /// source fails.
  [[nodiscard]] Result<std::chrono::milliseconds, ProtocolError> next_delay(RandomSource& random);
  /// Monotonic time of the next attempt: now plus next_delay().
  [[nodiscard]] Result<std::uint64_t, ProtocolError> next_attempt_at(const Clock& clock,
                                                                     RandomSource& random);
  void reset() noexcept { attempts_ = 0; }
  [[nodiscard]] std::uint32_t attempts() const noexcept { return attempts_; }

 private:
  explicit Backoff(BackoffOptions options) noexcept : options_(options) {}

  BackoffOptions options_;
  std::uint32_t attempts_{0};
};

}  // namespace agentforge::sensor::transport
