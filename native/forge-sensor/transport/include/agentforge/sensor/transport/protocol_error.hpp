#pragma once

// Typed errors of the ForgeSensor transport protocol v1 (Phase 1D, ADR-0023). The names are part of
// the contract: they appear as ERROR.code on the wire (packages/contracts/transport/
// sensor-transport-v1.md section 6) and are never derived from message text.

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace agentforge::sensor::transport {

enum class ProtocolErrorCode : std::uint8_t {
  /// The 4-byte payload length is 0: no message is empty.
  frame_empty,
  /// The length exceeds the frame limit in force; rejected before any allocation.
  frame_too_large,
  /// The type byte names no message of this protocol version.
  unknown_message_type,
  /// The payload is not a JSON object of the message's schema (syntax, duplicate key, unknown or
  /// missing field, wrong type, pattern, range).
  malformed_message,
  /// A valid message that the receiving side does not accept in its current state (for example a
  /// BATCH before HELLO_ACK, or a second HELLO).
  unexpected_message,
  /// The peer requested a protocol major version this side does not implement.
  unsupported_version,
  /// The certificate identity does not map to an enrollment record.
  unknown_collector,
  /// HELLO.collector_id differs from the identity in the client certificate.
  collector_id_mismatch,
  /// A BATCH payload exceeds the negotiated batch limits.
  batch_too_large,
  /// No message arrived within the agreed liveness interval.
  heartbeat_timeout,
  /// The receiver cannot take a session now; retry later.
  server_busy,
  /// The peer is closing the session in an orderly way.
  shutting_down,
  /// An internal failure of the side that reports it.
  internal_error,
};

inline constexpr std::array<std::string_view, 13> kProtocolErrorCodeNames{
    "frame_empty",        "frame_too_large",     "unknown_message_type", "malformed_message",
    "unexpected_message", "unsupported_version", "unknown_collector",    "collector_id_mismatch",
    "batch_too_large",    "heartbeat_timeout",   "server_busy",          "shutting_down",
    "internal_error"};

[[nodiscard]] constexpr std::string_view to_string(ProtocolErrorCode code) noexcept {
  const auto index = static_cast<std::size_t>(code);
  return index < kProtocolErrorCodeNames.size() ? kProtocolErrorCodeNames[index]
                                                : std::string_view{"unknown"};
}

[[nodiscard]] std::optional<ProtocolErrorCode> parse_protocol_error_code(
    std::string_view text) noexcept;

/// A failure of the protocol layer. `message` is diagnostic text for logs; it never carries
/// payload content and is not a contract.
struct ProtocolError {
  ProtocolErrorCode code{ProtocolErrorCode::internal_error};
  std::string message;

  friend bool operator==(const ProtocolError&, const ProtocolError&) = default;
};

}  // namespace agentforge::sensor::transport
