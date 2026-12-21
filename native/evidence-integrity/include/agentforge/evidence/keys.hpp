#pragma once

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/evidence/verification.hpp"

namespace agentforge::evidence {

/// key_id = "kid_" + hex(H(key-id, alg || 0x00 || raw_public_key)) (ADR-0025).
[[nodiscard]] Result<std::string> derive_key_id(std::string_view alg, const Ed25519PublicKey& key);

enum class KeyPurpose : std::uint8_t {
  batch_signing,
  checkpoint_signing,
  custody_signing,
  export_signing
};
enum class KeyOwnerType : std::uint8_t { collector, vault, service };
enum class KeyStatus : std::uint8_t { active, retired, revoked };

[[nodiscard]] std::string_view to_string(KeyPurpose purpose) noexcept;
[[nodiscard]] std::string_view to_string(KeyOwnerType owner) noexcept;
[[nodiscard]] std::string_view to_string(KeyStatus status) noexcept;

struct KeyRetirement {
  UtcTime retired_at_utc;
  /// New submissions signed by the key are accepted until this time (grace for spooled batches).
  UtcTime accept_until_utc;
};

struct KeyRevocation {
  UtcTime revoked_at_utc;
  /// From when the key is treated as untrustworthy; may be earlier than revoked_at_utc (backdated
  /// to a suspected compromise), never later.
  UtcTime effective_from_utc;
  std::string reason;
};

/// The retirement grace for planned rotation in development: 24 hours (prompt 2A section 9
/// item 8; owner-approved for development only, 2026-12-21). It is not a default: retire_key()
/// takes the grace explicitly, and the production value is an owner decision (ADR-0025 4A).
inline constexpr std::int64_t kDevelopmentRetirementGraceSeconds = 86'400;

/// Key record v1 (packages/contracts/schemas/evidence/key-record.v1.schema.json). A key record is
/// a trust input: it comes from the verifier's trust store, never from the evidence being
/// verified.
struct KeyRecord {
  std::string key_id;
  std::string alg;
  Ed25519PublicKey public_key;
  KeyPurpose purpose = KeyPurpose::batch_signing;
  KeyOwnerType owner_type = KeyOwnerType::collector;
  std::string owner_id;
  UtcTime valid_from_utc;
  std::optional<UtcTime> valid_until_utc;
  KeyStatus status = KeyStatus::active;
  std::optional<KeyRetirement> retirement;
  std::optional<KeyRevocation> revocation;
  bool test_only = false;
};

/// A new active key record; key_id is derived.
[[nodiscard]] Result<KeyRecord> make_key_record(const Ed25519PublicKey& key, KeyPurpose purpose,
                                                KeyOwnerType owner_type, std::string owner_id,
                                                UtcTime valid_from_utc,
                                                std::optional<UtcTime> valid_until_utc,
                                                bool test_only);

/// Returns the record retired at `retired_at` (planned rotation). From `retired_at` the key must
/// sign nothing new; batches it signed earlier and still spooled are accepted at ingestion until
/// accept_until_utc = retired_at + grace_seconds, inclusive. Stored evidence stays verifiable
/// afterwards through an anchored existence proof. invalid_argument if the key is revoked or
/// already retired, or the grace is outside 0 to 366 days. A suspected compromise is a
/// revocation, never a retirement: revoke_key() ends acceptance at once, grace or not.
[[nodiscard]] Result<KeyRecord> retire_key(KeyRecord record, UtcTime retired_at,
                                           std::int64_t grace_seconds);
/// Returns the record revoked at `revoked_at`, effective from `effective_from` (at most
/// `revoked_at`).
[[nodiscard]] Result<KeyRecord> revoke_key(KeyRecord record, UtcTime revoked_at,
                                           UtcTime effective_from, std::string reason);

[[nodiscard]] JsonValue key_record_to_json(const KeyRecord& record);
/// Strict decoding: every field of the v1 contract, no others; status consistent with retirement
/// and revocation; key_id equal to its derivation from alg and public_key (invalid_record or
/// invalid_key otherwise).
[[nodiscard]] Result<KeyRecord> decode_key_record(const JsonValue& value);

/// The verifier's trust set: key records by key_id. Not thread-safe for writes; const lookups are.
class KeyRegistry {
 public:
  /// Adds a record (invalid_argument when a different record with the same key_id exists).
  [[nodiscard]] Result<void> add(KeyRecord record);
  [[nodiscard]] const KeyRecord* find(std::string_view key_id) const noexcept;
  [[nodiscard]] std::size_t size() const noexcept { return records_.size(); }

 private:
  std::map<std::string, KeyRecord, std::less<>> records_;
};

/// Verification policy version 1 (ADR-0025). The algorithm allowlist is part of the version:
/// v1 allows ed25519 only; another suite needs a new policy version.
inline constexpr std::string_view kVerificationPolicyVersion = "1";

enum class UnknownKeyOutcome : std::uint8_t { failed, unverifiable };

struct VerificationPolicy {
  /// Test-only keys fail (test_key_rejected) unless allowed; only tests and fixtures allow them.
  bool allow_test_keys = false;
  /// A key outside the trust set fails (key_untrusted) unless the caller explicitly downgrades
  /// the outcome to unverifiable; the report records the choice.
  UnknownKeyOutcome unknown_key = UnknownKeyOutcome::failed;
  /// Whether an anchor that is not independent (LocalFileAnchorSink) may establish time.
  bool allow_non_independent_anchors = false;
  /// Whether warnings still allow a `pass` verdict.
  bool allow_warnings = false;
};

/// Submission: new evidence arriving at ingestion, judged at the verifier's trusted current time.
/// Historical: stored evidence, where only an anchored existence proof establishes when it
/// existed.
enum class VerificationMode : std::uint8_t { submission, historical };

/// Proof that the signed object existed by `anchored_utc`: derived by the caller from an anchored
/// checkpoint covering it (2B ledger inclusion plus a verified anchor receipt). Never taken from
/// times the signer claims.
struct ExistenceProof {
  UtcTime anchored_utc;
  bool independent = false;
};

struct SignatureContext {
  VerificationMode mode = VerificationMode::historical;
  /// The verifier's trusted current time. Required in submission mode.
  std::optional<UtcTime> verification_time_utc;
  std::optional<ExistenceProof> existence;
};

/// A signature as carried in signed documents: {key_id, alg, value} with value in base64url.
struct SignatureValue {
  std::string key_id;
  std::string alg;
  std::string value;
};

[[nodiscard]] JsonValue signature_to_json(const SignatureValue& signature);
[[nodiscard]] Result<SignatureValue> decode_signature(const JsonValue& value);

/// Applies policy v1 to a signature over `canonical` under `tag`, by a key that must have
/// `purpose`. Checks, in order: algorithm allowlist; key in the trust set; key algorithm equals
/// the signature's; purpose; test-only keys; signature encoding and cryptographic validity; then
/// key status and validity against the context's trusted times (signer-claimed times are never
/// consulted). Revocation takes precedence over retirement and expiry and never improves an
/// outcome: a revoked key accepts no submission, and in historical mode evidence must be proven
/// to predate effective_from_utc (exclusive) and to fall within every limit the key already had.
/// Returns one item (check "signature"). Fails (invalid_argument) only when the context is
/// incomplete: submission mode without a verification time.
[[nodiscard]] Result<VerificationItem> verify_signature(
    const VerificationPolicy& policy, const KeyRegistry& trust, const SignatureValue& signature,
    KeyPurpose purpose, SignatureTag tag, std::string_view canonical,
    const SignatureContext& context, std::string subject);

/// The ReportContext describing a policy and a signature context.
[[nodiscard]] ReportContext report_context(const VerificationPolicy& policy,
                                           const SignatureContext& context);

}  // namespace agentforge::evidence
