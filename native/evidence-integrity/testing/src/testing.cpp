#include "agentforge/evidence/testing.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdlib>
#include <memory>
#include <span>
#include <string>
#include <string_view>

#include <openssl/evp.h>

#include "agentforge/evidence/encoding.hpp"

namespace agentforge::evidence::testing {
namespace {

std::array<std::uint8_t, 32> sha256(ByteView input) {
  std::array<std::uint8_t, 32> out{};
  unsigned int length = 0;
  if (EVP_Digest(input.data(), input.size(), out.data(), &length, EVP_sha256(), nullptr) != 1 ||
      length != out.size()) {
    std::abort();  // Test support: OpenSSL failing here is not a recoverable condition.
  }
  return out;
}

}  // namespace

Result<void> DeterministicRandom::fill(std::span<std::uint8_t> buffer) {
  constexpr std::string_view kDomain = "agentforge/evidence/test-random/v1";
  std::size_t offset = 0;
  while (offset < buffer.size()) {
    Bytes input(kDomain.begin(), kDomain.end());
    const auto seed_length = static_cast<std::uint32_t>(seed_.size());
    for (int shift = 24; shift >= 0; shift -= 8) {
      input.push_back(
          static_cast<std::uint8_t>((seed_length >> static_cast<unsigned>(shift)) & 0xFFU));
    }
    input.insert(input.end(), seed_.begin(), seed_.end());
    for (int shift = 56; shift >= 0; shift -= 8) {
      input.push_back(
          static_cast<std::uint8_t>((counter_ >> static_cast<unsigned>(shift)) & 0xFFU));
    }
    ++counter_;
    const auto block = sha256(input);
    const std::size_t take = std::min(block.size(), buffer.size() - offset);
    std::copy_n(block.begin(), take, buffer.begin() + static_cast<std::ptrdiff_t>(offset));
    offset += take;
  }
  return Result<void>::success();
}

Result<void> FailingRandom::fill(std::span<std::uint8_t> /*buffer*/) {
  return Result<void>::failure(Error{ErrorCode::randomness_unavailable, "test: randomness fails"});
}

Result<Uuid> SequentialIdGenerator::next() {
  ++counter_;
  Uuid uuid{0x01, 0x90, 0x00, 0x00, 0x00, 0x00, 0x70, 0x00, 0x80, 0x00};
  for (std::size_t index = 0; index < 6; ++index) {
    uuid[10 + index] = static_cast<std::uint8_t>((counter_ >> (8U * (5U - index))) & 0xFFU);
  }
  return Result<Uuid>::success(uuid);
}

std::string test_seed_hex(std::string_view label) {
  std::string input = "agentforge/evidence/test-key/v1/";
  input += label;
  const auto seed = sha256(as_bytes(input));
  return to_hex(ByteView{seed.data(), seed.size()});
}

Ed25519PrivateKey test_key(std::string_view label) {
  auto seed = from_hex(test_seed_hex(label));
  auto key = Ed25519PrivateKey::from_seed(seed.value());
  if (!key) {
    std::abort();
  }
  return std::move(key).value();
}

UtcTime utc(std::string_view text) {
  auto parsed = parse_utc(text);
  if (!parsed) {
    std::abort();
  }
  return parsed.value();
}

}  // namespace agentforge::evidence::testing
