#pragma once

// Messages of the ForgeSensor transport protocol v1 (Phase 1D, ADR-0023; specification
// packages/contracts/transport/sensor-transport-v1.md; schemas
// packages/contracts/schemas/transport/*.v1.schema.json).
//
// Every payload is one strict JSON object: duplicate keys, unknown fields, missing fields, wrong
// types and values outside a pattern or range are rejected with malformed_message. 64-bit values
// are canonical decimal strings. A message's "message" field repeats its frame type, so a payload
// sent under the wrong type byte is rejected. No message carries a tenant: the receiver assigns it
// from the enrollment record of the authenticated certificate (Phase 2B).

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/frame.hpp"
#include "agentforge/sensor/transport/protocol_error.hpp"

namespace agentforge::sensor::transport {

inline constexpr std::uint32_t kProtocolMajor = 1;
inline constexpr std::uint32_t kProtocolMinor = 0;

/// Default and protocol maximum batch limits (prompt 01d section 10).
inline constexpr std::uint32_t kDefaultMaxBatchEvents = 1000;
inline constexpr std::uint32_t kDefaultMaxBatchBytes = 512U * 1024U;
/// Smallest batch byte limit a receiver may announce.
inline constexpr std::uint32_t kMinBatchBytes = 4096;
/// Hard ceiling of events per batch, whatever the limits say.
inline constexpr std::uint32_t kMaxBatchEventsCeiling = 100000;
/// Loss markers per batch.
inline constexpr std::size_t kMaxLossMarkersPerBatch = 1024;
/// Heartbeat interval range of HELLO_ACK, in milliseconds.
inline constexpr std::uint32_t kMinHeartbeatIntervalMs = 1000;
inline constexpr std::uint32_t kMaxHeartbeatIntervalMs = 60000;
/// Longest ERROR.detail, in bytes.
inline constexpr std::size_t kMaxErrorDetailBytes = 256;

struct ProtocolVersion {
  std::uint32_t major{kProtocolMajor};
  std::uint32_t minor{kProtocolMinor};

  friend bool operator==(const ProtocolVersion&, const ProtocolVersion&) = default;
};

[[nodiscard]] std::string to_string(ProtocolVersion version);

/// 128-bit random identifiers (batch_id, session_id, stream_nonce) as 32 lowercase hexadecimal
/// characters.
struct RandomId {
  std::array<std::uint8_t, 16> bytes{};

  [[nodiscard]] std::string to_hex() const;
  [[nodiscard]] static std::optional<RandomId> parse(std::string_view hex) noexcept;
  /// 16 bytes from OpenSSL's RAND_bytes; fails only when the generator fails.
  [[nodiscard]] static Result<RandomId, ProtocolError> generate();

  friend auto operator<=>(const RandomId&, const RandomId&) = default;
};

/// Identity of one sequence stream: (collector_id, boot_id, stream_epoch, stream_nonce). With a
/// sequence number it is the dedupe key of an event.
///
/// stream_nonce (DC-SEN-034) is 128 random bits the collector draws once per run. Stream epochs
/// only increase within a state directory that moves forward; a state directory restored from an
/// older copy (a VM snapshot, a backup) can hand out an epoch again. The nonce keeps that run's
/// streams distinct from the earlier run's, so a receiver never answers their batches as
/// duplicates of events it already holds, and a HELLO_ACK of one never trims the other's records.
struct StreamIdentity {
  std::string collector_id;
  BootId boot_id;
  std::uint64_t stream_epoch{0};
  RandomId stream_nonce;

  friend bool operator==(const StreamIdentity&, const StreamIdentity&) = default;
};

struct HelloV1 {
  ProtocolVersion protocol_version;
  std::string collector_id;
  std::optional<std::string> config_version;
  /// SHA-256 of the running executable file, as 64 lowercase hexadecimal characters; nullopt when
  /// it could not be computed. Written on the wire as "sha256:<hex>".
  std::optional<std::string> binary_sha256;
  BootId boot_id;
  std::uint64_t stream_epoch{0};
  /// The stream's nonce (StreamIdentity::stream_nonce).
  RandomId stream_nonce;

  friend bool operator==(const HelloV1&, const HelloV1&) = default;
};

struct ServerLimits {
  std::uint32_t max_frame_bytes{kMaxFrameLength};
  std::uint32_t max_batch_events{kDefaultMaxBatchEvents};
  std::uint32_t max_batch_bytes{kDefaultMaxBatchBytes};
  std::uint32_t heartbeat_interval_ms{10000};

  friend bool operator==(const ServerLimits&, const ServerLimits&) = default;
};

struct HelloAckV1 {
  /// The version the session uses: the receiver's major, and the lower of the two minors.
  ProtocolVersion protocol_version;
  RandomId session_id;
  ServerLimits limits;
  /// Highest n such that the receiver holds every sequence number 1..n of the HELLO's stream;
  /// nullopt when it holds none from 1.
  std::optional<std::uint64_t> highest_contiguous_sequence;

  friend bool operator==(const HelloAckV1&, const HelloAckV1&) = default;
};

enum class LossStage : std::uint8_t { staging, pipeline, spool };
inline constexpr std::array<std::string_view, 3> kLossStageNames{"staging", "pipeline", "spool"};
[[nodiscard]] std::string_view to_string(LossStage stage) noexcept;

/// Sequence numbers inside a batch's range that were lost before the batch was sent, with the
/// stage that lost them. `reason` matches ^[a-z][a-z0-9_]{0,63}$.
struct LossMarker {
  std::uint64_t from_sequence{0};
  std::uint64_t to_sequence{0};
  LossStage stage{LossStage::pipeline};
  std::string reason;

  friend bool operator==(const LossMarker&, const LossMarker&) = default;
};

/// One event of a batch: its sequence number and its contract JSON object as text (for example
/// to_json_line() of a normalized event, or a lifecycle event). The encoder trusts `json` to be
/// one JSON object whose "sequence" field equals `sequence`; the decoder verifies it.
struct BatchEvent {
  std::uint64_t sequence{0};
  std::string json;

  friend bool operator==(const BatchEvent&, const BatchEvent&) = default;
};

/// One BATCH. The batch accounts for every sequence number in [first_sequence, last_sequence]:
/// each is an event in `events`, inside a loss marker, or lost before batching without a marker
/// (a gap the receiver can count as last - first + 1 - count - marked). Events are strictly
/// increasing by sequence, markers are ordered and overlap neither each other nor an event, and a
/// batch without events has at least one marker. The wire field count equals events.size().
struct BatchV1 {
  RandomId batch_id;
  StreamIdentity stream;
  std::uint64_t first_sequence{0};
  std::uint64_t last_sequence{0};
  std::uint64_t created_monotonic_ns{0};
  std::vector<BatchEvent> events;
  std::vector<LossMarker> loss_markers;

  friend bool operator==(const BatchV1&, const BatchV1&) = default;
};

enum class AckStatus : std::uint8_t { accepted, duplicate, rejected };
inline constexpr std::array<std::string_view, 3> kAckStatusNames{"accepted", "duplicate",
                                                                 "rejected"};
[[nodiscard]] std::string_view to_string(AckStatus status) noexcept;

/// Why a batch was rejected. Retryable reasons are retried with backoff; the others quarantine
/// the batch on the collector (ADR-0023 decision 5).
enum class AckReason : std::uint8_t {
  /// The batch violates the batch rules (ranges, ordering, counts, event sequence fields).
  invalid_batch,
  /// The batch's collector_id differs from the session's.
  collector_mismatch,
  /// The range partly overlaps ranges already held: batches are immutable, so a partial overlap
  /// is never a resend.
  sequence_overlap,
  /// The batch exceeds the session's batch limits.
  batch_too_large,
  /// The receiver tracks too many streams; retry later.
  stream_limit_exceeded,
  /// The stream has too many out-of-order ranges; retry later.
  range_limit_exceeded,
  /// The receiver could not store the batch; retry later.
  storage_unavailable,
};
inline constexpr std::array<std::string_view, 7> kAckReasonNames{
    "invalid_batch",         "collector_mismatch",   "sequence_overlap",   "batch_too_large",
    "stream_limit_exceeded", "range_limit_exceeded", "storage_unavailable"};
[[nodiscard]] std::string_view to_string(AckReason reason) noexcept;
[[nodiscard]] bool is_retryable(AckReason reason) noexcept;

struct AckV1 {
  RandomId batch_id;
  AckStatus status{AckStatus::accepted};
  /// True when the receiver has made the batch durable (or, for duplicate, holds it durably).
  /// Only a durable accepted or duplicate ACK lets the collector trim the batch from its spool.
  bool durable{false};
  /// Highest contiguous sequence of the batch's stream after this batch, as in HELLO_ACK.
  std::optional<std::uint64_t> highest_contiguous_sequence;
  /// Set exactly when status is rejected.
  std::optional<AckReason> reason;

  friend bool operator==(const AckV1&, const AckV1&) = default;
};

/// Transport-level liveness message, either direction. Not a stream event: the sensor's own
/// heartbeat lifecycle events travel inside batches.
struct HeartbeatV1 {
  std::uint64_t monotonic_ns{0};

  friend bool operator==(const HeartbeatV1&, const HeartbeatV1&) = default;
};

struct ErrorV1 {
  ProtocolErrorCode code{ProtocolErrorCode::internal_error};
  /// Short diagnostic text, at most kMaxErrorDetailBytes bytes of printable ASCII; never payload
  /// content or secrets.
  std::string detail;

  friend bool operator==(const ErrorV1&, const ErrorV1&) = default;
};

using MessageV1 = std::variant<HelloV1, HelloAckV1, BatchV1, AckV1, HeartbeatV1, ErrorV1>;

[[nodiscard]] MessageType message_type_of(const MessageV1& message) noexcept;

/// The JSON payload of a message (not framed). Fails with malformed_message when the message
/// itself breaks a rule (for example an ACK reason on an accepted status, or an event without a
/// sequence in range).
[[nodiscard]] Result<std::string, ProtocolError> encode_payload(const MessageV1& message);
/// encode_payload() and encode_frame() in one step.
[[nodiscard]] Result<std::string, ProtocolError> encode_message(
    const MessageV1& message, std::uint32_t frame_limit = kMaxFrameLength);

/// Parses a frame of the negotiated version 1.0. HELLO is parsed by decode_hello() instead,
/// because its version decides how the rest is read.
[[nodiscard]] Result<MessageV1, ProtocolError> decode_frame(const Frame& frame);

/// HELLO decoding with version negotiation: an unknown major is unsupported_version, a later
/// minor of major 1 is accepted (HELLO carries only 1.0 fields in every 1.x).
[[nodiscard]] Result<HelloV1, ProtocolError> decode_hello(std::string_view payload);

/// The version a receiver of `ours` answers a HELLO of `theirs` with; unsupported_version when the
/// majors differ.
[[nodiscard]] Result<ProtocolVersion, ProtocolError> negotiate(ProtocolVersion ours,
                                                               ProtocolVersion theirs);

/// The structural batch rules above, as encode_payload() and decode_frame() apply them.
[[nodiscard]] Result<void, ProtocolError> validate_batch(const BatchV1& batch);

/// The batch_id of a BATCH payload that decode_frame() rejected, when the payload is a JSON object
/// whose batch_id member is valid: the receiver then answers ACK rejected invalid_batch instead
/// of ending the session. nullopt when no batch_id can be read.
[[nodiscard]] std::optional<RandomId> peek_batch_id(std::string_view payload);

/// Rules a receiver checks on a decoded batch against the session (ADR-0023 decision 4): the
/// collector_id equals the session's, and the counts fit the limits. Structural rules are checked
/// by decode_frame(). Returns the ACK reason on failure.
[[nodiscard]] std::optional<AckReason> check_batch_against_session(
    const BatchV1& batch, std::string_view session_collector_id, const ServerLimits& limits,
    std::size_t payload_bytes) noexcept;

}  // namespace agentforge::sensor::transport
