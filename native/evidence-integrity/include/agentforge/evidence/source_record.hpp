#pragma once

#include <compare>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::evidence {

/// A source stream: records are ordered, chained and gap-checked only within one stream.
struct StreamKey {
  std::string source_id;
  std::uint64_t stream_epoch = 0;

  friend bool operator==(const StreamKey&, const StreamKey&) = default;
  friend auto operator<=>(const StreamKey&, const StreamKey&) = default;
};

struct SourceOrdering {
  std::string source_id;
  std::uint64_t stream_epoch = 0;
  /// Numbering starts at 1 in every epoch and never repeats (ADR-0007 sequence addendum).
  std::uint64_t source_sequence = 0;
  /// Host boot identifier for host sources; null for sources without one.
  std::optional<std::string> boot_id;
};

/// Source record v1 (packages/contracts/schemas/evidence/source-record.v1.schema.json):
/// {record_version: "1", ordering, salt, predecessor_hash, event_type, event}.
///
/// content_hash = H(source-record, canonical(record)). `salt` is 16 random bytes in lowercase hex,
/// chosen per record, so a record hash cannot be confirmed by guessing low-entropy metadata.
/// `predecessor_hash` is the content_hash of the previous record of the same stream that the
/// source chained, or null only for the first record the source chained in the epoch.
struct SourceRecord {
  SourceOrdering ordering;
  std::string salt;
  std::optional<Sha256Digest> predecessor_hash;
  std::string event_type;
  /// The event as the source produced it (for ForgeSensor, the sensor record). Must not contain a
  /// member named tenant_id or tenant at any depth (FR-EVD-002).
  JsonValue event;
};

inline constexpr std::size_t kSaltBytes = 16;

[[nodiscard]] StreamKey stream_of(const SourceRecord& record);

/// A new salt from the given randomness (32 lowercase hex characters).
[[nodiscard]] Result<std::string> generate_salt(RandomSource& random);

/// An event type: dot-separated snake_case names with at least two parts, for example
/// sensor.process (contracts: event-types.v1.json registers the known ones).
[[nodiscard]] bool is_valid_event_type(std::string_view text) noexcept;

/// True when the value contains an object member named tenant_id or tenant at any depth.
[[nodiscard]] bool contains_tenant_field(const JsonValue& value) noexcept;

[[nodiscard]] JsonValue source_record_to_json(const SourceRecord& record);

/// Strict decoding of a source record (invalid_record, or tenant_field_forbidden for a tenant
/// member in the event). Also enforces: sequence at least 1; salt of 32 lowercase hex; a simple
/// source_id; a valid event type; the event is an object.
[[nodiscard]] Result<SourceRecord> decode_source_record(const JsonValue& value);

/// The exact bytes hashed: canonicalize(source_record_to_json(record)), after the same checks as
/// decode_source_record().
[[nodiscard]] Result<std::string> canonical_source_record(const SourceRecord& record);
[[nodiscard]] Result<Sha256Digest> source_record_hash(const SourceRecord& record);

/// Builds one stream's chain at the source: assigns the predecessor of each record and a fresh
/// salt. Sequences are supplied by the source (a sensor numbers events before its queue, so a
/// chain may skip numbers that were lost before chaining; those are declared by loss markers).
/// Not thread-safe.
class RecordChainBuilder {
 public:
  RecordChainBuilder(std::string source_id, std::uint64_t stream_epoch,
                     std::optional<std::string> boot_id);

  /// Appends a record with this sequence, which must exceed every earlier one (invalid_argument).
  [[nodiscard]] Result<SourceRecord> append(std::uint64_t source_sequence, std::string event_type,
                                            JsonValue event, RandomSource& random);

  [[nodiscard]] const std::optional<Sha256Digest>& last_hash() const noexcept { return last_hash_; }
  [[nodiscard]] std::uint64_t last_sequence() const noexcept { return last_sequence_; }

 private:
  std::string source_id_;
  std::uint64_t stream_epoch_;
  std::optional<std::string> boot_id_;
  std::optional<Sha256Digest> last_hash_;
  std::uint64_t last_sequence_ = 0;
};

}  // namespace agentforge::evidence
