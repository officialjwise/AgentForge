#pragma once

// Shared helpers of the codec tests. The sensor's transport tests keep their own copy.

#include <cstdint>
#include <string>
#include <utility>

#include "agentforge/transport/ids.hpp"
#include "agentforge/transport/protocol_v1.hpp"

namespace agentforge::transport::test {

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

}  // namespace agentforge::transport::test
