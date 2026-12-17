#pragma once

// Shared helpers of the transport tests.

#include <cstdint>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "agentforge/sensor/transport/batcher.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::transport::test {

inline constexpr const char* kBootText = "0f1e2d3c-4b5a-4968-8776-655443322110";

inline BootId boot() { return BootId::parse(kBootText).value(); }

/// The stream nonce of the test streams: bytes a0 to af.
inline constexpr const char* kNonceText = "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf";

inline RandomId nonce() { return RandomId::parse(kNonceText).value(); }

inline StreamIdentity stream(std::uint64_t epoch = 1, std::string collector = "collector-01") {
  return StreamIdentity{std::move(collector), boot(), epoch, nonce()};
}

inline RandomId id_of(std::uint8_t seed) {
  RandomId id;
  for (std::size_t index = 0; index < id.bytes.size(); ++index) {
    id.bytes[index] = static_cast<std::uint8_t>(seed + index);
  }
  return id;
}

inline BatchEvent event(std::uint64_t sequence, std::size_t padding = 0) {
  return BatchEvent{sequence, R"({"sequence":")" + std::to_string(sequence) + R"(","pad":")" +
                                  std::string(padding, 'x') + R"("})"};
}

/// Batch identifiers 1, 2, 3, ... in the first byte.
class CountingIds final : public BatchIdSource {
 public:
  [[nodiscard]] Result<RandomId, ProtocolError> next() override {
    if (fail_) {
      return Result<RandomId, ProtocolError>::failure(
          ProtocolError{ProtocolErrorCode::internal_error, "test failure"});
    }
    ++issued_;
    RandomId id;
    id.bytes[0] = static_cast<std::uint8_t>(issued_);
    return Result<RandomId, ProtocolError>::success(id);
  }
  void fail(bool value) { fail_ = value; }
  [[nodiscard]] int issued() const { return issued_; }

 private:
  int issued_{0};
  bool fail_{false};
};

/// Returns the given values in order, then repeats the last one.
class FixedRandom final : public RandomSource {
 public:
  explicit FixedRandom(std::vector<std::uint64_t> values) : values_(std::move(values)) {}
  [[nodiscard]] Result<std::uint64_t, ProtocolError> next_u64() override {
    if (fail_) {
      return Result<std::uint64_t, ProtocolError>::failure(
          ProtocolError{ProtocolErrorCode::internal_error, "test failure"});
    }
    const std::uint64_t value = values_.at(index_ < values_.size() ? index_ : values_.size() - 1);
    ++index_;
    return Result<std::uint64_t, ProtocolError>::success(value);
  }
  void fail(bool value) { fail_ = value; }

 private:
  std::vector<std::uint64_t> values_;
  std::size_t index_{0};
  bool fail_{false};
};

}  // namespace agentforge::sensor::transport::test
