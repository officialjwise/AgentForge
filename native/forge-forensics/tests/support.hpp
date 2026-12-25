#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <utility>

#include <gtest/gtest.h>

#include "agentforge/evidence/errors.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/memory_file_system.hpp"
#include "agentforge/forensics/vault.hpp"

namespace agentforge::forensics::testing {

inline constexpr std::string_view kTenantA = "tnt_01j0000000e008000000000001";
inline constexpr std::string_view kTenantB = "tnt_01j0000000e008000000000002";
inline constexpr std::string_view kSpki =
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

/// Counts down to the one call that a test lets fail. 1: the next one. 0: none.
class FailingCall {
 public:
  void fail_at_call(std::size_t number) noexcept { calls_left_ = number; }

 protected:
  [[nodiscard]] bool fails_now() noexcept {
    if (calls_left_ == 0) {
      return false;
    }
    --calls_left_;
    return calls_left_ == 0;
  }
  [[nodiscard]] static evidence::Error failure() {
    return {.code = evidence::ErrorCode::randomness_unavailable, .detail = "a test"};
  }

 private:
  std::size_t calls_left_ = 0;
};
class TestRandom final : public evidence::RandomSource, public FailingCall {
 public:
  explicit TestRandom(std::string seed) : random_(std::move(seed)) {}
  [[nodiscard]] evidence::Result<void> fill(std::span<std::uint8_t> buffer) override {
    return fails_now() ? evidence::Result<void>::failure(failure()) : random_.fill(buffer);
  }

 private:
  evidence::testing::DeterministicRandom random_;
};
class TestIds final : public evidence::IdGenerator, public FailingCall {
 public:
  [[nodiscard]] evidence::Result<evidence::Uuid> next() override {
    return fails_now() ? evidence::Result<evidence::Uuid>::failure(failure()) : ids_.next();
  }

 private:
  evidence::testing::SequentialIdGenerator ids_;
};

/// Clock, randomness and identifiers that give the same vault every time.
struct TestSources {
  explicit TestSources(std::string seed = "forensics") : random(std::move(seed)) {}
  evidence::testing::FixedClock clock{evidence::testing::utc("2026-03-01T12:00:00Z")};
  TestRandom random;
  TestIds ids;

  [[nodiscard]] Sources get() { return {.clock = &clock, .random = &random, .ids = &ids}; }
  void advance(std::int64_t seconds) { clock.set(evidence::add_seconds(clock.now_utc(), seconds)); }
};

inline const std::string kRoot = "/lab/vault";

[[nodiscard]] inline InitRequest init_request() {
  InitRequest request;
  request.root = kRoot;
  request.config.vault_id = "test-vault";
  request.config.development_actor_id = "usr_01j0000000e008000000000009";
  request.config.keystore_directory = "/lab/keys";
  request.config.anchor_directory = "/lab/anchors";
  request.config.accept_unsigned = true;
  request.config.allow_test_keys = true;
  return request;
}

[[nodiscard]] inline Tool test_tool() { return {.name = "forensics-tests", .version = "0"}; }

/// A new file system with an empty /lab, whose existence is durable.
[[nodiscard]] inline std::unique_ptr<MemoryFileSystem> new_file_system() {
  auto files = std::make_unique<MemoryFileSystem>();
  EXPECT_TRUE(files->create_directory("/lab"));
  EXPECT_TRUE(files->sync_directory("/"));
  return files;
}

template <typename T>
[[nodiscard]] std::string why(const VaultResult<T>& result) {
  return result ? "ok" : std::string(to_string(result.error().code)) + ": " + result.error().detail;
}

[[nodiscard]] inline CollectorEnrollment enrollment_request(std::string_view tenant,
                                                            std::string_view collector,
                                                            std::string_view key_label) {
  CollectorEnrollment request;
  request.collector_id = collector;
  request.tenant_id = tenant;
  request.certificate_spki_sha256 = kSpki;
  request.source_ids = {"src-b", "src-a"};
  request.signing_keys = {evidence::testing::test_key(key_label).public_key().value()};
  request.test_keys = true;
  return request;
}

[[nodiscard]] inline Justification because(std::string reason, std::string change_ref = "") {
  return {.reason = std::move(reason), .change_ref = std::move(change_ref)};
}

}  // namespace agentforge::forensics::testing
