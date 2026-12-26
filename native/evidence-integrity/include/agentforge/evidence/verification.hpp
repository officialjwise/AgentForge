#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"

namespace agentforge::evidence {

/// Outcome of one check. `warning` is a verified result with a caveat the reader must see;
/// `unverifiable` means the inputs cannot establish the property either way.
enum class VerificationStatus : std::uint8_t { verified, warning, unverifiable, failed };

inline constexpr std::array<std::string_view, 4> kVerificationStatusNames{"verified", "warning",
                                                                          "unverifiable", "failed"};

/// Stable reason codes (verification report v1). Spelling is the contract; append only.
enum class ReasonCode : std::uint8_t {
  // Verified.
  signature_valid,
  key_retired_within_grace,
  key_retired_proven_before,
  key_expired_proven_before,
  hash_matches,
  root_matches,
  fields_match,
  inclusion_valid,
  link_verified,
  first_record_of_epoch,
  first_epoch_declared,
  epoch_link_verified,
  checkpoint_consistent,
  anchor_matches,
  // Signatures and keys.
  algorithm_not_allowed,
  algorithm_mismatch,
  key_untrusted,
  key_purpose_mismatch,
  test_key_rejected,
  signature_malformed,
  signature_invalid,
  key_not_yet_valid,
  key_expired,
  key_retired,
  key_revoked,
  key_revoked_later,
  key_validity_unproven,
  // Content, batches and proofs.
  malformed,
  hash_mismatch,
  root_mismatch,
  field_mismatch,
  inclusion_invalid,
  // Chains (record and manifest chains share these).
  chain_break,
  sequence_gap_declared,
  sequence_gap_undeclared,
  duplicate,
  equivocation,
  epoch_link_missing,
  epoch_link_mismatch,
  ordering_inconsistent,
  // Checkpoints and anchors.
  checkpoint_inconsistent,
  anchor_mismatch,
  anchor_not_independent,
  // Stream ends (appended 2026-12-21; ADR-0026 section 5).
  stream_end_verified,
  stream_end_mismatch,
  record_after_stream_end,
  stream_end_unclean,
  stream_end_unknown,
  stream_end_not_reported,
  // Export bundles (appended by Phase 2C; ADR-0053).
  tenant_mismatch,  // failed: an object names another tenant than the export or the trust file
  record_missing_in_scope,  // failed: the ledger shows a record of the export that the bundle does
                            // not hold
  replay_detected,          // failed: one source record under two evidence IDs
  pinned_checkpoint_mismatch,   // failed: the bundle contradicts a checkpoint pinned in the trust
                                // file
  checkpoint_missing,           // unverifiable; warning: the end of the custody ledger
  anchor_missing,               // unverifiable: a checkpoint without a receipt
  custody_record_missing,       // unverifiable: a step that leaves a custody record shows none
  original_disposed,            // unverifiable: the original bytes were disposed of after ingestion
  derived_fields_unverifiable,  // unverifiable: a redacted record cannot be hashed again
  batch_unsigned,               // unverifiable: nobody signed the batch
  records_outside_export,       // warning: the batch also holds records that the export leaves out
  entries_elided,               // warning: ledger entries whose content the vault left out
  key_record_differs,         // warning; unverifiable: the bundle knows of an end of a trusted key
  not_understood,             // unverifiable: a type or version this verifier does not know
  tenant_unchecked,           // unverifiable: the reader named no tenant to compare with
  vault_notice,               // warning: the vault itself recorded an irregularity
  vault_verification_failed,  // unverifiable: the vault recorded that a check of its own failed
};

inline constexpr std::array<std::string_view, 66> kReasonCodeNames{
    "signature_valid",
    "key_retired_within_grace",
    "key_retired_proven_before",
    "key_expired_proven_before",
    "hash_matches",
    "root_matches",
    "fields_match",
    "inclusion_valid",
    "link_verified",
    "first_record_of_epoch",
    "first_epoch_declared",
    "epoch_link_verified",
    "checkpoint_consistent",
    "anchor_matches",
    "algorithm_not_allowed",
    "algorithm_mismatch",
    "key_untrusted",
    "key_purpose_mismatch",
    "test_key_rejected",
    "signature_malformed",
    "signature_invalid",
    "key_not_yet_valid",
    "key_expired",
    "key_retired",
    "key_revoked",
    "key_revoked_later",
    "key_validity_unproven",
    "malformed",
    "hash_mismatch",
    "root_mismatch",
    "field_mismatch",
    "inclusion_invalid",
    "chain_break",
    "sequence_gap_declared",
    "sequence_gap_undeclared",
    "duplicate",
    "equivocation",
    "epoch_link_missing",
    "epoch_link_mismatch",
    "ordering_inconsistent",
    "checkpoint_inconsistent",
    "anchor_mismatch",
    "anchor_not_independent",
    "stream_end_verified",
    "stream_end_mismatch",
    "record_after_stream_end",
    "stream_end_unclean",
    "stream_end_unknown",
    "stream_end_not_reported",
    "tenant_mismatch",
    "record_missing_in_scope",
    "replay_detected",
    "pinned_checkpoint_mismatch",
    "checkpoint_missing",
    "anchor_missing",
    "custody_record_missing",
    "original_disposed",
    "derived_fields_unverifiable",
    "batch_unsigned",
    "records_outside_export",
    "entries_elided",
    "key_record_differs",
    "not_understood",
    "tenant_unchecked",
    "vault_notice",
    "vault_verification_failed",
};

[[nodiscard]] std::string_view to_string(VerificationStatus status) noexcept;
[[nodiscard]] std::string_view to_string(ReasonCode reason) noexcept;

/// One check of one subject. `subject` names what was checked ("manifest:<hash>",
/// "record:<source_id>/<epoch>/<sequence>", "key:<key_id>", ...); `check` names the property
/// ("signature", "merkle_root", "record_chain", ...); `detail` is bounded and redacted.
struct VerificationItem {
  std::string subject;
  std::string check;
  VerificationStatus status = VerificationStatus::failed;
  ReasonCode reason = ReasonCode::malformed;
  std::string detail;

  friend bool operator==(const VerificationItem&, const VerificationItem&) = default;
};

enum class Verdict : std::uint8_t { pass, fail, incomplete };
[[nodiscard]] std::string_view to_string(Verdict verdict) noexcept;

/// Verdict rules (verification report v1): `fail` when any item failed; otherwise `incomplete`
/// when any item is unverifiable, when any item reports a sequence gap (declared or undeclared)
/// or an unclean stream end (allowing warnings never turns absent or possibly absent records into
/// a pass), when other warnings are present and not explicitly allowed, or when there are no items
/// at all; otherwise `pass`. A failed item is never outweighed: no rule turns `fail` into
/// `incomplete`.
[[nodiscard]] Verdict decide_verdict(const std::vector<VerificationItem>& items,
                                     bool allow_warnings) noexcept;

/// The verdict of one verification scope (chain.hpp, verify_streams) and its item counts per
/// status, in the order of VerificationStatus.
struct ScopeVerdict {
  std::string scope;
  Verdict verdict = Verdict::incomplete;
  std::array<std::int64_t, 4> counts{};

  friend bool operator==(const ScopeVerdict&, const ScopeVerdict&) = default;
};

/// What the report records about the policy and inputs that produced it (never run time).
struct ReportContext {
  std::string policy_version;
  bool allow_test_keys = false;
  std::string unknown_key_outcome;  // "failed" or "unverifiable"
  bool allow_non_independent_anchors = false;
  bool allow_warnings = false;
  std::string mode;                                  // "submission" or "historical"
  std::optional<std::string> verification_time_utc;  // a trust input, not the run time
};

/// A verification report: items in a deterministic order (by subject, check, status, reason,
/// detail), status counts and the verdict. Its canonical JSON is byte-identical for identical
/// inputs on every platform (NFR-FOR-001); run metadata (wall-clock run time, host) belongs in a
/// separate file.
struct VerificationReport {
  ReportContext context;
  std::vector<VerificationItem> items;
  Verdict verdict = Verdict::incomplete;
  /// Per-scope verdicts, sorted by scope name; absent when the verification was not scoped (the
  /// report then has no `scopes` member).
  std::optional<std::vector<ScopeVerdict>> scopes;
};

[[nodiscard]] VerificationReport make_report(ReportContext context,
                                             std::vector<VerificationItem> items);
/// The same, with the scope verdicts of a scoped verification. The scopes must have been decided
/// under the context's allow_warnings.
[[nodiscard]] VerificationReport make_report(ReportContext context,
                                             std::vector<VerificationItem> items,
                                             std::vector<ScopeVerdict> scopes);
[[nodiscard]] JsonValue report_to_json(const VerificationReport& report);
/// canonicalize_unbounded(report_to_json(report)): a report is an output, not a signed evidence
/// object, and may exceed the profile's 1 MiB document size when it has many items.
[[nodiscard]] Result<std::string> canonical_report(const VerificationReport& report);

}  // namespace agentforge::evidence
