#pragma once

#include <array>
#include <compare>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"

/// Spool on-disk format (native/forge-sensor/spool/FORMAT.md; ADR-0023 decision 6): segments
/// version 2.0, the counter and commit state version 1.0.
///
/// Pure functions: building and parsing segment headers, record frames and record bodies, and
/// sealing and opening records with AES-256-GCM (or, in the test-only unencrypted mode, a SHA-256
/// checksum). Every multi-byte integer is big-endian. Parsers bound every length before allocating.
namespace agentforge::sensor::spool {

/// Segment format. Version 2.0 adds the stream nonce to every record body (DC-SEN-034); a segment
/// of another major version makes open fail, and is left as it is.
inline constexpr std::uint16_t kSegmentMajor = 2;
inline constexpr std::uint16_t kSegmentMinor = 0;
/// Format of the counter and commit state files, unchanged by segment version 2.0.
inline constexpr std::uint16_t kStateFileMajor = 1;
inline constexpr std::uint16_t kStateFileMinor = 0;

inline constexpr std::size_t kKeyBytes = 32;
inline constexpr std::size_t kKeyIdBytes = 16;
/// Random bytes in each encrypted segment's header, the salt of its key derivation.
inline constexpr std::size_t kSegmentSaltBytes = 32;
inline constexpr std::size_t kRecordIdBytes = 16;
/// The stream nonce of a record (DC-SEN-034): 128 random bits the collector draws once per run.
inline constexpr std::size_t kStreamNonceBytes = 16;
inline constexpr std::size_t kNonceBytes = 12;
inline constexpr std::size_t kGcmTagBytes = 16;
inline constexpr std::size_t kChecksumBytes = 32;
inline constexpr std::size_t kMaxCollectorIdBytes = 128;
/// Bytes before the variable-length collector ID in a segment header.
inline constexpr std::size_t kSegmentHeaderFixedBytes = 78;
inline constexpr std::size_t kMaxSegmentHeaderBytes =
    kSegmentHeaderFixedBytes + kMaxCollectorIdBytes;
/// The record frame's length prefix and record index.
inline constexpr std::size_t kRecordPrefixBytes = 12;
/// Fixed bytes of a record body before its payload.
inline constexpr std::size_t kRecordBodyFixedBytes = 96;
/// Absolute bound on a record payload, whatever the configuration says.
inline constexpr std::size_t kMaxRecordPayloadBytes = std::size_t{16} * 1024 * 1024;

/// A 128-bit record identity: the batch ID of a batch, a random ID for a loss marker.
struct RecordId {
  std::array<std::uint8_t, kRecordIdBytes> bytes{};

  /// 32 lowercase hexadecimal digits.
  [[nodiscard]] std::string hex() const;
  friend auto operator<=>(const RecordId&, const RecordId&) = default;
};

enum class RecordKind : std::uint8_t {
  batch = 1,
  loss_marker = 2,
};

/// Why records were not spooled. Version 2.0 has one reason.
enum class LossReason : std::uint8_t {
  none = 0,
  spool_budget = 1,
};

[[nodiscard]] std::string_view to_string(RecordKind kind) noexcept;
[[nodiscard]] std::string_view to_string(LossReason reason) noexcept;

/// Metadata stored, encrypted, with every record.
struct RecordMeta {
  RecordKind kind{RecordKind::batch};
  RecordId id;
  BootId boot_id;
  std::uint64_t stream_epoch{0};
  /// With collector_id, boot_id and stream_epoch, the stream's identity.
  std::array<std::uint8_t, kStreamNonceBytes> stream_nonce{};
  /// Sequence range of the events of a batch, or of the events a loss marker reports as lost.
  std::uint64_t first_sequence{0};
  std::uint64_t last_sequence{0};
  /// Events in the batch, or events lost.
  std::uint32_t event_count{0};
  /// Batches lost (loss markers only; 0 for a batch).
  std::uint32_t dropped_batches{0};
  LossReason reason{LossReason::none};
  std::uint64_t created_monotonic_ns{0};

  friend bool operator==(const RecordMeta&, const RecordMeta&) = default;
};

struct SegmentHeader {
  std::uint16_t major{kSegmentMajor};
  std::uint16_t minor{kSegmentMinor};
  bool encrypted{true};
  std::uint32_t segment_id{0};
  std::uint64_t stream_epoch{0};
  std::array<std::uint8_t, kKeyIdBytes> key_id{};
  /// Random when encrypted, zero otherwise. Records are sealed under a key derived from the spool
  /// key and this salt, so a segment ID reused after the state directory was rolled back (a VM
  /// snapshot or backup restore) never reuses a key and nonce pair.
  std::array<std::uint8_t, kSegmentSaltBytes> salt{};
  std::string collector_id;

  friend bool operator==(const SegmentHeader&, const SegmentHeader&) = default;
};

/// The spool key. Copies are not allowed; the bytes are cleansed when it is destroyed.
class SpoolKey {
 public:
  explicit SpoolKey(const std::array<std::uint8_t, kKeyBytes>& bytes) noexcept : bytes_(bytes) {}
  SpoolKey(const SpoolKey&) = delete;
  SpoolKey& operator=(const SpoolKey&) = delete;
  SpoolKey(SpoolKey&&) = delete;
  SpoolKey& operator=(SpoolKey&&) = delete;
  ~SpoolKey();

  /// 32 bytes from the OpenSSL private random generator (RAND_priv_bytes).
  [[nodiscard]] static Result<std::array<std::uint8_t, kKeyBytes>> generate();
  /// First 16 bytes of SHA-256 over a domain-separation label and the key. Never reveals the key.
  [[nodiscard]] std::array<std::uint8_t, kKeyIdBytes> key_id() const;
  [[nodiscard]] std::span<const std::uint8_t, kKeyBytes> bytes() const noexcept { return bytes_; }

 private:
  std::array<std::uint8_t, kKeyBytes> bytes_;
};

/// Random bytes from the OpenSSL public random generator (RAND_bytes), for loss-marker IDs.
[[nodiscard]] Result<RecordId> random_record_id();

/// A fresh segment salt from the OpenSSL public random generator (RAND_bytes).
[[nodiscard]] Result<std::array<std::uint8_t, kSegmentSaltBytes>> random_segment_salt();

[[nodiscard]] Bytes encode_segment_header(const SegmentHeader& header);

enum class HeaderParseError : std::uint8_t {
  truncated,
  bad_magic,
  newer_major,
  /// A segment of an earlier major version (1.0, written by a pre-release build): never read.
  older_major,
  bad_flags,
  bad_collector_id,
};

struct ParsedHeader {
  SegmentHeader header;
  /// Bytes the header occupies at the start of the segment.
  std::size_t length{0};
};

[[nodiscard]] Result<ParsedHeader, HeaderParseError> parse_segment_header(
    std::span<const std::uint8_t> bytes);

/// Size of a sealed record frame for a payload of the given size.
[[nodiscard]] std::size_t record_frame_bytes(std::size_t payload_bytes, bool encrypted) noexcept;

/// The 12-byte AES-GCM nonce: segment ID then record index, both big-endian.
[[nodiscard]] std::array<std::uint8_t, kNonceBytes> record_nonce(
    std::uint32_t segment_id, std::uint64_t record_index) noexcept;

/// Seals a record into its frame: length, index, ciphertext and tag (or plaintext and checksum).
/// `header_bytes` are the encoded header of the segment it goes into; `key` is required when the
/// header says encrypted.
[[nodiscard]] Result<Bytes> seal_record(std::span<const std::uint8_t> header_bytes,
                                        const SegmentHeader& header, const SpoolKey* key,
                                        std::uint64_t record_index, const RecordMeta& meta,
                                        std::span<const std::uint8_t> payload);

enum class FrameStatus : std::uint8_t {
  /// A whole frame was found.
  complete,
  /// The bytes end before the frame does: a torn write at the end of a segment.
  torn,
  /// The length prefix is impossible; nothing after it can be trusted.
  corrupt,
};

struct RecordFrame {
  FrameStatus status{FrameStatus::complete};
  std::uint64_t record_index{0};
  /// The whole frame, including its prefix.
  std::span<const std::uint8_t> frame;
  /// Ciphertext (or plaintext) followed by the tag (or checksum).
  std::span<const std::uint8_t> sealed;
};

/// Splits the frame that starts at `bytes`. `max_payload_bytes` bounds the length prefix.
[[nodiscard]] RecordFrame next_record_frame(std::span<const std::uint8_t> bytes,
                                            std::size_t max_payload_bytes, bool encrypted) noexcept;

struct OpenedRecord {
  RecordMeta meta;
  Bytes payload;
};

enum class OpenError : std::uint8_t {
  /// Tag or checksum mismatch, wrong key or a modified header.
  unauthenticated,
  /// Authenticated, but the body is not a valid version 2 record body.
  malformed_body,
  /// Encrypted segment without a key.
  no_key,
};

[[nodiscard]] Result<OpenedRecord, OpenError> open_record(
    std::span<const std::uint8_t> header_bytes, const SegmentHeader& header, const SpoolKey* key,
    const RecordFrame& frame);

}  // namespace agentforge::sensor::spool
