#pragma once

// Framing of the ForgeSensor transport protocol v1 (Phase 1D, ADR-0023 decision 1).
//
//   offset 0  uint32 big-endian  length: the payload length in bytes (the type byte is not
//   counted);
//                                1 <= length <= limit
//   offset 4  uint8              message type (MessageType)
//   offset 5  length bytes       payload: one UTF-8 JSON object
//
// A frame is therefore 5 + length bytes on the wire. The protocol limit of the length field is
// kMaxFrameLength (1 MiB of payload). A receiver may announce a smaller limit in HELLO_ACK; a
// larger one is never valid. The length is checked before any payload memory is reserved, so an
// oversized announcement costs nothing. A zero length is rejected: no message is empty.

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/protocol_error.hpp"

namespace agentforge::sensor::transport {

/// Bytes of the length field.
inline constexpr std::size_t kFrameLengthFieldBytes = 4;
/// Bytes of the frame header (length field and type byte).
inline constexpr std::size_t kFrameHeaderBytes = 5;
/// Protocol maximum of the length field (the payload length): 1 MiB.
inline constexpr std::uint32_t kMaxFrameLength = 1U << 20U;
/// Smallest frame limit a receiver may announce (so that HELLO and ERROR always fit).
inline constexpr std::uint32_t kMinFrameLengthLimit = 16U * 1024U;

enum class MessageType : std::uint8_t {
  hello = 0x01,
  hello_ack = 0x02,
  batch = 0x03,
  ack = 0x04,
  heartbeat = 0x05,
  error = 0x06,
};

[[nodiscard]] std::optional<MessageType> message_type_from_byte(std::uint8_t value) noexcept;
[[nodiscard]] std::string_view to_string(MessageType type) noexcept;

struct Frame {
  MessageType type{MessageType::heartbeat};
  std::string payload;

  friend bool operator==(const Frame&, const Frame&) = default;
};

/// Header and payload of one frame. Fails with frame_empty for an empty payload and with
/// frame_too_large when payload.size() exceeds `limit` (itself clamped to kMaxFrameLength).
[[nodiscard]] Result<std::string, ProtocolError> encode_frame(
    MessageType type, std::string_view payload, std::uint32_t limit = kMaxFrameLength);

/// Incremental decoder over a byte stream (a TLS connection delivers arbitrary chunks).
///
/// feed() consumes bytes until one frame is complete or the input is exhausted and returns how
/// many it consumed; a complete frame is held until take() and no further input is consumed
/// meanwhile, so the reader never buffers more than one frame (at most the limit plus the header).
/// After any error the stream is out of step and the reader is poisoned: every later feed() fails
/// with the same error and the connection must be closed.
class FrameReader {
 public:
  explicit FrameReader(std::uint32_t limit = kMaxFrameLength) noexcept;

  [[nodiscard]] Result<std::size_t, ProtocolError> feed(std::span<const std::uint8_t> bytes);
  [[nodiscard]] Result<std::size_t, ProtocolError> feed(std::string_view bytes);

  [[nodiscard]] bool has_frame() const noexcept { return complete_; }
  /// The completed frame; precondition has_frame().
  [[nodiscard]] Frame take();

  /// True when no partial frame is buffered (a clean point to close the connection).
  [[nodiscard]] bool idle() const noexcept { return !complete_ && header_used_ == 0; }
  [[nodiscard]] std::uint32_t limit() const noexcept { return limit_; }

 private:
  [[nodiscard]] Result<void, ProtocolError> header_complete();

  std::uint32_t limit_;
  std::array<std::uint8_t, kFrameHeaderBytes> header_{};
  std::size_t header_used_{0};
  std::size_t payload_expected_{0};
  MessageType type_{MessageType::heartbeat};
  std::string payload_;
  bool complete_{false};
  std::optional<ProtocolError> poisoned_;
};

}  // namespace agentforge::sensor::transport
