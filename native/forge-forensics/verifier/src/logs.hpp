#pragma once

#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/time.hpp"
#include "examination.hpp"

namespace agentforge::forensics::verifier {

/// An excerpt of a log that was walked from its stated start to its stated end.
struct LogWalk {
  std::string log_id;
  evidence::ledger::LogHead after;
  /// The entry hashes that follow it, one per line.
  std::vector<evidence::Sha256Digest> hashes;

  /// The hash of the log after `position` entries, where the excerpt shows it.
  [[nodiscard]] std::optional<evidence::Sha256Digest> head_at(std::uint64_t position) const;
  [[nodiscard]] std::uint64_t last_position() const { return after.position + hashes.size(); }
};

struct AcceptedBatch {
  std::uint64_t position = 0;
  std::optional<evidence::Sha256Digest> manifest_hash;  // Unset for an unsigned batch.
  std::string collector_id;
  std::string source_id;
  std::uint64_t stream_epoch = 0;
  std::uint64_t first_sequence = 0;
  std::uint64_t last_sequence = 0;
  std::uint64_t record_count = 0;
  evidence::Sha256Digest original_hash;
  std::optional<std::string> signing_key_id;
  std::string authenticity;
  std::optional<evidence::UtcTime> ingested_at;
  std::optional<evidence::UtcTime> recorded_at;
};
struct CommittedBatch {
  std::uint64_t position = 0;
  std::uint64_t accepted_position = 0;
  std::string first_evidence_id;
  std::string last_evidence_id;
  std::uint64_t envelope_count = 0;
  std::string builder_version;
  std::optional<evidence::UtcTime> recorded_at;
};
struct EnvelopeRef {
  std::uint64_t position = 0;
  std::string batch_id;
  std::uint64_t leaf_index = 0;
  std::uint64_t sequence = 0;
  evidence::Sha256Digest content_hash;
  evidence::Sha256Digest envelope_hash;
};
struct Tombstone {
  evidence::Sha256Digest original_hash;
};
/// What the vault wrote down when it signed a checkpoint.
struct WrittenCheckpoint {
  std::uint64_t position = 0;  // Of the entry, which is after the entries the checkpoint covers.
  evidence::Sha256Digest checkpoint_hash;
  evidence::ledger::LogHead custody_head;
};

/// What the shown entries of the evidence ledger say. By batch_id or evidence_id where they have
/// one.
struct EvidenceLog {
  LogWalk walk;
  std::map<std::string, AcceptedBatch, std::less<>> accepted;
  std::map<std::string, CommittedBatch, std::less<>> committed;
  std::map<std::string, EnvelopeRef, std::less<>> refs;
  std::map<std::string, Tombstone, std::less<>> tombstones;
  std::vector<WrittenCheckpoint> checkpoints;
};

struct CustodyEntry {
  std::uint64_t position = 0;
  std::optional<evidence::UtcTime> recorded_at;
  std::string action;
  evidence::JsonValue details;
  std::optional<evidence::SignatureValue> signature;
  evidence::Sha256Digest entry_hash;
};
struct CustodyLog {
  LogWalk walk;
  /// By custody_id.
  std::map<std::string, CustodyEntry, std::less<>> entries;
};

[[nodiscard]] EvidenceLog read_evidence_log(const Examination& examination);
[[nodiscard]] CustodyLog read_custody_log(const Examination& examination);

[[nodiscard]] std::string log_subject(const LogWalk& walk);

}  // namespace agentforge::forensics::verifier
