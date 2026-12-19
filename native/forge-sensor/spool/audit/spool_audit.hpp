#pragma once

// Independent, read-only audit of a ForgeSensor spool state directory (Phase 1D pre-merge
// validation, scenario C1; docs/planning/phase-1d-premerge-validation.md section 4.2).
//
// TEST-ONLY. This library is never linked into a collector. It is written from the on-disk format
// specification (native/forge-sensor/spool/FORMAT.md) and calls OpenSSL directly. It deliberately
// includes and links nothing of the spool library under test, so that what it reports about a state
// directory does not depend on the code that wrote it.
//
// Read-only: it opens files for reading and lists the directory. It never writes, renames, locks
// or deletes. It refuses a state directory, a state file or a key file that is a symbolic link.
//
// What it establishes, per segment in ID order: the header, then each frame (bounds-checked length,
// record index, AES-256-GCM authentication under the HKDF-SHA256 segment key, or the SHA-256
// checksum of the unencrypted test mode, and the 96-byte body). Only a frame that authenticates and
// parses is a record. Everything else is reported separately and never counted as a record.
//
// The commit state is checksummed and bound to the key ID, not authenticated (FORMAT.md): a reader
// that can write the directory can forge it. The audit reports it as it is.

#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <vector>

namespace agentforge::sensor::spool_audit {

enum class RecordKind : std::uint8_t {
  batch = 1,
  loss_marker = 2,
};

/// Derived from the commit state. A record at or before the settled-through position is
/// `acknowledged` (the commit state does not say whether one of them was quarantined instead).
enum class SettledState : std::uint8_t {
  unsettled,
  acknowledged,
  quarantined,
};

struct AuditRecord {
  std::uint32_t segment_id{0};
  std::uint64_t record_index{0};
  RecordKind kind{RecordKind::batch};
  /// "none" for a batch, "spool_budget" for a loss marker.
  std::string loss_reason;
  std::string record_id_hex;
  /// Boot ID as lowercase UUID text.
  std::string boot_id;
  std::uint64_t stream_epoch{0};
  std::string stream_nonce_hex;
  std::uint64_t first_sequence{0};
  std::uint64_t last_sequence{0};
  std::uint32_t event_count{0};
  std::uint32_t dropped_batches{0};
  std::uint64_t created_monotonic_ns{0};
  std::uint32_t payload_length{0};
  std::string payload_sha256_hex;
  /// The payload's bytes, only when the audit was asked to keep them (keep_payloads); empty
  /// otherwise.
  std::vector<std::uint8_t> payload;
  SettledState settled{SettledState::unsettled};
  /// True when an earlier authenticated record of this audit has the same record ID (a batch
  /// appended again after a failed write). Informational; the record still counts.
  bool duplicate_record_id{false};
};

/// A frame that is not a record: it failed authentication, has an invalid body, a repeated or
/// decreasing index, or an impossible length.
struct UnauthenticatedFrame {
  std::uint32_t segment_id{0};
  std::uint64_t offset{0};
  std::string reason;
};

/// An incomplete frame at the end of a segment, or a header cut short.
struct TornFrame {
  std::uint32_t segment_id{0};
  std::uint64_t offset{0};
  std::string detail;
};

/// A segment whose header cannot be trusted, so none of its frames were read.
struct BadSegment {
  std::string file_name;
  std::optional<std::uint32_t> segment_id;
  std::string reason;
};

/// The record index skipped ahead: records `expected` to `found - 1` are absent.
struct IndexGap {
  std::uint32_t segment_id{0};
  std::uint64_t expected{0};
  std::uint64_t found{0};
};

struct SegmentReport {
  std::uint32_t segment_id{0};
  std::string file_name;
  std::uint64_t size_bytes{0};
  bool encrypted{false};
  std::string collector_id;
  std::uint64_t stream_epoch{0};
  std::string key_id_hex;
  /// Encrypted segments only: the header's key ID equals the ID derived from the key.
  bool key_id_matches{true};
  std::uint64_t authenticated_records{0};
  std::uint64_t unauthenticated_frames{0};
  std::uint64_t torn_frames{0};
};

struct SettledEntry {
  std::uint32_t segment_id{0};
  std::uint64_t record_index{0};
  SettledState state{SettledState::acknowledged};
};

struct SettledThrough {
  std::uint32_t segment_id{0};
  std::uint64_t record_index{0};
};

struct CommitReport {
  /// The file exists. A directory in which nothing was acknowledged has none; that is normal.
  bool present{false};
  /// Present, intact (checksum, layout, version) and bound to the key's ID. Every record is
  /// unsettled otherwise.
  bool valid{false};
  /// Why it is not valid, when it is present but not valid.
  std::string problem;
  std::string key_id_hex;
  std::optional<SettledThrough> settled_through;
  std::vector<SettledEntry> out_of_order;
};

struct AuditSummary {
  std::uint64_t segments{0};
  std::uint64_t records{0};
  std::uint64_t batches{0};
  std::uint64_t loss_markers{0};
  std::uint64_t unsettled{0};
  std::uint64_t acknowledged{0};
  std::uint64_t quarantined{0};
  std::uint64_t unauthenticated{0};
  std::uint64_t torn{0};
  std::uint64_t bad_segments{0};
  std::uint64_t index_gaps{0};
  std::uint64_t duplicate_record_ids{0};
};

struct AuditReport {
  /// Set when the audit could not run (unreadable directory or key, a symbolic link, a segment
  /// that needs a key that is not available). Everything else in the report is then incomplete.
  std::optional<std::string> fatal_error;
  /// True when every segment read is encrypted, false when every one is unencrypted; empty when
  /// there is no readable segment or the two kinds are mixed.
  std::optional<bool> encrypted;
  /// The key ID derived from the key (first 16 bytes of the SHA-256 labelled digest), lowercase
  /// hex; empty when no key was read.
  std::string key_id_hex;
  std::vector<SegmentReport> segments;
  /// Authenticated records in (segment ID, record index) order.
  std::vector<AuditRecord> records;
  std::vector<UnauthenticatedFrame> unauthenticated;
  std::vector<TornFrame> torn;
  std::vector<BadSegment> bad_segments;
  std::vector<IndexGap> index_gaps;
  CommitReport commit;
  /// Directory entries that are not segments or the commit state, by name.
  std::vector<std::string> ignored_entries;
  AuditSummary summary;

  /// The number of findings that make the audit fail: unauthenticated or torn frames, bad
  /// segments, record-index gaps and a commit state that is present but invalid.
  [[nodiscard]] std::size_t integrity_findings() const noexcept;
};

/// Audits the state directory. `key_file` names the spool key (32 raw bytes); without it the key
/// is `<dir>/spool.key`, which may be absent when no segment is encrypted. An explicit key file
/// must be readable. With `keep_payloads` every record also holds its decrypted payload, for a
/// test that compares the records with what a receiver stored. Never throws for bad input; see
/// AuditReport::fatal_error.
[[nodiscard]] AuditReport audit_state_directory(
    const std::filesystem::path& state_dir, const std::optional<std::filesystem::path>& key_file,
    bool keep_payloads = false);

}  // namespace agentforge::sensor::spool_audit
