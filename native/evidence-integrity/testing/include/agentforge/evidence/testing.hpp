#pragma once

// Test support for evidence-integrity: deterministic randomness, a settable clock, a sequential ID
// generator and test keys derived from public labels. Linked only by tests, fuzzers, benchmarks
// and the golden-vector generator; never by the library or a product binary.

#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::evidence::testing {

/// Output block i = SHA-256("agentforge/evidence/test-random/v1" || u32be(len(seed)) || seed ||
/// u64be(i)), concatenated. Deterministic for a seed; not a cryptographic generator for real use.
class DeterministicRandom final : public RandomSource {
 public:
  explicit DeterministicRandom(std::string seed) : seed_(std::move(seed)) {}
  [[nodiscard]] Result<void> fill(std::span<std::uint8_t> buffer) override;

 private:
  std::string seed_;
  std::uint64_t counter_ = 0;
};

/// A random source that always fails, for error-path tests.
class FailingRandom final : public RandomSource {
 public:
  [[nodiscard]] Result<void> fill(std::span<std::uint8_t> buffer) override;
};

class FixedClock final : public Clock {
 public:
  explicit FixedClock(UtcTime now) : now_(now) {}
  [[nodiscard]] UtcTime now_utc() override { return now_; }
  void set(UtcTime now) noexcept { now_ = now; }

 private:
  UtcTime now_;
};

/// UUIDs 0x0190...7000...8000...<counter>: valid UUIDv7 layout, increasing, deterministic.
class SequentialIdGenerator final : public IdGenerator {
 public:
  [[nodiscard]] Result<Uuid> next() override;

 private:
  std::uint64_t counter_ = 0;
};

/// The documented public seed of a test key: SHA-256("agentforge/evidence/test-key/v1/" + label).
/// Anyone can derive the private key from the label, which is the point: these keys are marked
/// test_only and policy v1 rejects them by default. No key file is ever committed.
[[nodiscard]] std::string test_seed_hex(std::string_view label);
[[nodiscard]] Ed25519PrivateKey test_key(std::string_view label);

/// Parses RFC 3339 text that the test knows is valid (aborts otherwise).
[[nodiscard]] UtcTime utc(std::string_view text);

}  // namespace agentforge::evidence::testing
