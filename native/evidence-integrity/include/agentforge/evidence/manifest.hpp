#pragma once

#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/verification.hpp"

namespace agentforge::evidence {

/// The link from the first manifest of an epoch to the end of the previous epoch.
struct PreviousEpoch {
  std::uint64_t stream_epoch = 0;
  std::uint64_t last_sequence = 0;
  Sha256Digest last_record_hash;

  friend bool operator==(const PreviousEpoch&, const PreviousEpoch&) = default;
};

/// Why the first manifest of an epoch carries no previous_epoch.
inline constexpr std::string_view kFirstEpochOfSource = "first_epoch_of_source";
inline constexpr std::string_view kSourceStateLost = "source_state_lost";

/// Batch manifest v1 (packages/contracts/schemas/evidence/batch-manifest.v1.schema.json).
///
/// manifest_hash = H(batch-manifest, canonical(manifest)); the signature covers canonical(manifest)
/// under the sig/batch-manifest domain. `created_utc_claimed` is the signer's claim and is never
/// used to decide key validity.
struct BatchManifest {
  std::string batch_id;  // bat_ ID
  std::string source_id;
  std::string source_type;
  std::optional<std::string> collector_id;
  std::optional<std::string> boot_id;
  std::uint64_t stream_epoch = 0;
  std::uint64_t first_sequence = 0;
  std::uint64_t last_sequence = 0;
  std::int64_t record_count = 0;
  Sha256Digest merkle_root;
  std::optional<Sha256Digest> first_predecessor_hash;
  Sha256Digest last_record_hash;
  /// Null only for the first manifest of an epoch.
  std::optional<Sha256Digest> prev_manifest_hash;
  /// On the first manifest of an epoch: the previous epoch's end, or null with a reason
  /// (first_epoch_of_source, source_state_lost). On later manifests both are null.
  std::optional<PreviousEpoch> previous_epoch;
  std::optional<std::string> previous_epoch_reason;
  std::int64_t loss_marker_count = 0;
  std::optional<std::uint64_t> created_monotonic_ns;
  std::optional<std::string> created_utc_claimed;
  std::optional<std::string> collector_version;
  std::optional<Sha256Digest> collector_binary_digest;
  std::optional<std::string> config_version;
  std::string key_id;
  std::string alg;
};

struct SignedManifest {
  BatchManifest manifest;
  SignatureValue signature;
};

/// Fields of a manifest that do not follow from its records.
struct ManifestParameters {
  std::string batch_id;
  std::string source_type;
  std::optional<std::string> collector_id;
  std::optional<Sha256Digest> prev_manifest_hash;
  std::optional<PreviousEpoch> previous_epoch;
  std::optional<std::string> previous_epoch_reason;
  std::int64_t loss_marker_count = 0;
  std::optional<std::uint64_t> created_monotonic_ns;
  std::optional<std::string> created_utc_claimed;
  std::optional<std::string> collector_version;
  std::optional<Sha256Digest> collector_binary_digest;
  std::optional<std::string> config_version;
  std::string key_id;
};

/// Builds the manifest of one batch: the records (in batch order, at least one) must belong to
/// one stream with one boot ID and have strictly increasing sequences (invalid_argument).
[[nodiscard]] Result<BatchManifest> build_manifest(std::span<const SourceRecord> records,
                                                   ManifestParameters parameters);

[[nodiscard]] JsonValue manifest_to_json(const BatchManifest& manifest);
/// Strict decoding, including the first-manifest rules for previous_epoch and its reason.
[[nodiscard]] Result<BatchManifest> decode_manifest(const JsonValue& value);
[[nodiscard]] Result<std::string> canonical_manifest(const BatchManifest& manifest);
[[nodiscard]] Result<Sha256Digest> manifest_hash(const BatchManifest& manifest);

[[nodiscard]] Result<SignedManifest> sign_manifest(BatchManifest manifest,
                                                   const Ed25519PrivateKey& key);
[[nodiscard]] JsonValue signed_manifest_to_json(const SignedManifest& signed_manifest);
[[nodiscard]] Result<SignedManifest> decode_signed_manifest(const JsonValue& value);

/// Verifies that one record (by its content hash) is leaf `proof.leaf_index` of the batch: the
/// proof's tree_size must equal the manifest's record_count (an inclusion proof binds the size only
/// through its shape) and the path must lead to the manifest's merkle_root. The manifest's own
/// signature is checked separately, by verify_batch or verify_signature. Subject is the caller's
/// (for example "envelope:<evidence_id>"); check "batch_inclusion".
[[nodiscard]] Result<VerificationItem> verify_record_in_batch(const BatchManifest& manifest,
                                                              const Sha256Digest& content_hash,
                                                              const InclusionProof& proof,
                                                              std::string subject);

/// Verifies one batch: the manifest signature under policy v1 (key purpose batch_signing, and
/// signature.key_id and alg equal to the manifest's own), and every field that follows from the
/// records: stream, boot ID, sequence range, record count, Merkle root, first predecessor and last
/// record hash. Subject "manifest:<manifest_hash>".
[[nodiscard]] Result<std::vector<VerificationItem>> verify_batch(
    const SignedManifest& signed_manifest, std::span<const SourceRecord> records,
    const VerificationPolicy& policy, const KeyRegistry& trust, const SignatureContext& context);

}  // namespace agentforge::evidence
