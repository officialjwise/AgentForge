// libFuzzer harness: the transport protocol v1 message decoder (Phase 1D). The first input byte is
// the frame type byte, the rest the payload. A payload the decoder accepts must encode again and
// decode to the same message (no accepted message can change on a resend), and a decoded BATCH
// must satisfy the batch rules.

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <span>
#include <string>
#include <utility>
#include <variant>

#include "agentforge/sensor/transport/frame.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace transport = agentforge::sensor::transport;

// NOLINTNEXTLINE(readability-identifier-naming): the libFuzzer entry point name is fixed.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  if (size == 0) {
    return 0;
  }
  const std::span<const std::uint8_t> input(data, size);
  const auto type = transport::message_type_from_byte(input[0]);
  if (!type.has_value()) {
    return 0;
  }
  const auto rest = input.subspan(1);
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as characters
  std::string payload(reinterpret_cast<const char*>(rest.data()), rest.size());
  const auto decoded = transport::decode_frame(transport::Frame{*type, std::move(payload)});
  if (!decoded.has_value()) {
    return 0;
  }
  if (transport::message_type_of(decoded.value()) != *type) {
    std::abort();
  }
  if (const auto* batch = std::get_if<transport::BatchV1>(&decoded.value());
      batch != nullptr && !transport::validate_batch(*batch).has_value()) {
    std::abort();
  }
  const auto encoded = transport::encode_payload(decoded.value());
  if (!encoded.has_value()) {
    std::abort();
  }
  const auto again = transport::decode_frame(transport::Frame{*type, encoded.value()});
  if (!again.has_value() || again.value() != decoded.value()) {
    std::abort();
  }
  return 0;
}
