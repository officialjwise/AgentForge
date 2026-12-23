#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/event_validator.hpp"
#include "agentforge/forensics/ledger_state.hpp"
#include "agentforge/forensics/registry.hpp"
#include "agentforge/transport/protocol_v1.hpp"

/// What a source hands in, and every check that needs only the submission and the registry
/// (ADR-0040 section 7). Whether it fits what the vault already holds is decided at the commit.
namespace agentforge::forensics {

/// Who submits, as the channel established it.
struct Submitter {
  /// Of the enrollment the channel's credentials led to, never of a claim in the submission.
  std::string collector_id;
  std::string session_id;
  /// kAuthenticatedByMtls or kNotAuthenticated.
  std::string authentication;
  /// With kAuthenticatedByMtls: the key of the certificate the peer presented, as 64 hexadecimal
  /// digits. It has to be the enrolled one. Empty never matches.
  std::string certificate_spki_sha256;
};

/// A decoded batch. Nothing in it has been checked against the registry.
struct Submission {
  /// The payload bytes as received. They are what the vault stores as the original.
  std::string received;
  std::string batch_id;
  std::string collector_id;
  evidence::StreamKey stream;
  std::optional<std::string> boot_id;
  /// 32 hexadecimal digits that tell two runs under one epoch apart.
  std::string stream_nonce;
  /// The sequence numbers the submission accounts for.
  SequenceRange covered;
  /// Unset for an unsigned batch.
  std::optional<evidence::SignedManifest> manifest;
  /// In order of sequence. An unsigned batch can have none: only statements about lost numbers.
  std::vector<evidence::SourceRecord> records;

  /// Null for an unsigned batch.
  [[nodiscard]] const evidence::BatchManifest* stated() const noexcept {
    return manifest.has_value() ? &manifest->manifest : nullptr;
  }
};

/// A refusal, with a reason of rejection-reasons.json and a detail that repeats nothing of the
/// submission.
struct Refused {
  std::string reason;
  std::string detail;
  /// Whose rejection log it goes to. Empty: no tenant could be assigned.
  std::string tenant_id;
  /// The vault holds a part of the range already. A batch is immutable, so this is no resend.
  bool partly_held = false;
};

template <typename T>
using Checked = std::variant<T, Refused>;

/// Reads a batch of transport protocol 1.0. It carries no signature, so the vault builds the source
/// records itself: with a salt of its own, and without a predecessor, because the source states no
/// chain. `received` is the payload `batch` was decoded from. The result takes it over; after a
/// refusal it stays with the caller, who records its hash.
[[nodiscard]] VaultResult<Checked<Submission>> read_transport_batch(std::string& received,
                                                                    const transport::BatchV1& batch,
                                                                    evidence::RandomSource& random);

/// A signed batch as a file: what the command-line tool ingests, and what the development client
/// writes. JSON Lines, every line canonical and ended by a line feed. The first is
///   {"type": "agentforge.signed_batch", "version": "1", "stream_nonce": ..., "signed_manifest":
///    batch-manifest.v1 with its signature}
/// and every other one a source-record.v1, in order of sequence. One document for all of it would
/// be bound to the size that the profile allows for a single record.
inline constexpr std::size_t kMaxSignedBatchBytes = std::size_t{16} << 20U;
[[nodiscard]] VaultResult<std::string> encode_signed_batch(
    const evidence::SignedManifest& manifest, const std::vector<evidence::SourceRecord>& records,
    std::string_view stream_nonce);
/// Takes over `received` like read_transport_batch().
[[nodiscard]] Checked<Submission> read_signed_batch(std::string& received);

/// One statement of a source that records were lost.
struct LossStatement {
  std::size_t leaf_index = 0;
  std::string stage;
  std::string reason;
  std::optional<SequenceRange> range;
  std::optional<std::uint64_t> count;
};

/// A submission that passed every check of its own.
struct CheckedBatch {
  std::string tenant_id;
  Submitter submitter;
  Submission submission;
  std::optional<evidence::Sha256Digest> manifest_hash;
  std::vector<evidence::Sha256Digest> record_hashes;
  /// Complete except for evidence_id and ingest_time_utc, which the commit sets.
  std::vector<evidence::JsonValue> envelopes;
  std::vector<LossStatement> losses;

  [[nodiscard]] bool is_signed() const noexcept { return submission.manifest.has_value(); }
  /// From the first record to the last. Unset when there is none.
  [[nodiscard]] std::optional<SequenceRange> range() const;
};

struct CheckRules {
  bool accept_unsigned = false;
  bool allow_test_keys = false;
};

/// Applies the registry, the signature policy and the contracts, in the order ADR-0040 gives. The
/// result takes over `submission`; after a refusal or an error it stays with the caller, who may
/// have to keep a copy of the bytes.
[[nodiscard]] VaultResult<Checked<CheckedBatch>> check_submission(
    const RegistryState& registry, const EventValidator& validator, const CheckRules& rules,
    const Submitter& submitter, Submission& submission, const evidence::UtcTime& now);

/// Only the first part of it: may this peer submit at all? For a refusal before a batch is read.
[[nodiscard]] Checked<EnrollmentRecord> check_submitter(const RegistryState& registry,
                                                        const Submitter& submitter);

/// Is this record the source's statement of a loss? The members are those of the sensor's
/// lifecycle event.
[[nodiscard]] std::optional<LossStatement> loss_statement(const evidence::SourceRecord& record,
                                                          std::size_t leaf_index);

}  // namespace agentforge::forensics
