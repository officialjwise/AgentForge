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
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/evidence/verification.hpp"

namespace agentforge::evidence {

/// Checkpoint v1 (packages/contracts/schemas/evidence/checkpoint.v1.schema.json): a signed
/// statement of a ledger head. checkpoint_hash = H(checkpoint, canonical(checkpoint)); the
/// signature covers canonical(checkpoint) under sig/checkpoint by a checkpoint_signing key.
///
/// 2A defines the statement and the checks between successive checkpoints. Whether the ledger at
/// `position` really extends the ledger of the previous checkpoint (a consistency proof over
/// ledger entries) needs the ledger, which 2B builds.
struct Checkpoint {
  std::string ledger_id;
  std::uint64_t position = 0;  // Number of ledger entries covered, at least 1.
  Sha256Digest head_hash;
  std::optional<Sha256Digest> prev_checkpoint_hash;
  std::optional<std::string> created_utc_claimed;  // The signer's claim; informational only.
  std::string key_id;
  std::string alg;
};

struct SignedCheckpoint {
  Checkpoint checkpoint;
  SignatureValue signature;
};

[[nodiscard]] JsonValue checkpoint_to_json(const Checkpoint& checkpoint);
[[nodiscard]] Result<Checkpoint> decode_checkpoint(const JsonValue& value);
[[nodiscard]] Result<std::string> canonical_checkpoint(const Checkpoint& checkpoint);
[[nodiscard]] Result<Sha256Digest> checkpoint_hash(const Checkpoint& checkpoint);

[[nodiscard]] Result<SignedCheckpoint> sign_checkpoint(Checkpoint checkpoint,
                                                       const Ed25519PrivateKey& key);
[[nodiscard]] JsonValue signed_checkpoint_to_json(const SignedCheckpoint& signed_checkpoint);
[[nodiscard]] Result<SignedCheckpoint> decode_signed_checkpoint(const JsonValue& value);

/// Verifies a sequence of checkpoints of one or more ledgers: each signature (checkpoint_signing
/// keys, policy v1), and per ledger, in position order: the first names no predecessor, each later
/// one names the previous checkpoint's hash and a greater position, and two checkpoints at one
/// position must be identical (checkpoint_inconsistent otherwise). Subject
/// "checkpoint:<checkpoint_hash>", checks "signature" and "checkpoint_chain".
[[nodiscard]] Result<std::vector<VerificationItem>> verify_checkpoints(
    std::span<const SignedCheckpoint> checkpoints, const VerificationPolicy& policy,
    const KeyRegistry& trust, const SignatureContext& context);

/// What an anchor sink returns after storing a checkpoint outside the evidence store.
struct AnchorReceipt {
  Sha256Digest checkpoint_hash;
  std::string anchor_type;  // "local_file" for LocalFileAnchorSink; later "s3_object_lock", ...
  std::string location;     // Where the anchored copy is, in the sink's own terms.
  UtcTime anchored_utc;     // The sink's clock, not the signer's.
  /// False when the anchor is controlled by the same party as the evidence store. Only
  /// independent anchors establish time under a policy that does not allow otherwise.
  bool independent = false;
};

[[nodiscard]] JsonValue anchor_receipt_to_json(const AnchorReceipt& receipt);
[[nodiscard]] Result<AnchorReceipt> decode_anchor_receipt(const JsonValue& value);

/// Stores a signed checkpoint outside the evidence store and returns a receipt.
class AnchorSink {
 public:
  AnchorSink() = default;
  AnchorSink(const AnchorSink&) = delete;
  AnchorSink& operator=(const AnchorSink&) = delete;
  AnchorSink(AnchorSink&&) = delete;
  AnchorSink& operator=(AnchorSink&&) = delete;
  virtual ~AnchorSink() = default;

  [[nodiscard]] virtual Result<AnchorReceipt> anchor(const SignedCheckpoint& checkpoint) = 0;
};

/// Checks a receipt against the checkpoint it claims to anchor (check "anchor"): verified
/// anchor_matches when the hash matches and the anchor is independent; warning
/// anchor_not_independent when it matches but is not independent; failed anchor_mismatch
/// otherwise.
[[nodiscard]] Result<VerificationItem> verify_anchor_receipt(const AnchorReceipt& receipt,
                                                             const SignedCheckpoint& checkpoint);

/// The existence proof a verified receipt gives for everything the checkpoint covers.
[[nodiscard]] ExistenceProof existence_from_receipt(const AnchorReceipt& receipt) noexcept;

}  // namespace agentforge::evidence
