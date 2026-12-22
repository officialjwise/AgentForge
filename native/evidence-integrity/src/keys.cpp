#include "agentforge/evidence/keys.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/hash.hpp"
#include "decode.hpp"

namespace agentforge::evidence {
namespace {

constexpr std::string_view kKeyIdPrefix = "kid_";

template <typename Enum, std::size_t N>
std::optional<Enum> enum_from(std::string_view text, const std::array<std::string_view, N>& names) {
  for (std::size_t index = 0; index < N; ++index) {
    if (names[index] == text) {
      return static_cast<Enum>(index);
    }
  }
  return std::nullopt;
}

constexpr std::array<std::string_view, 4> kPurposeNames{"batch_signing", "checkpoint_signing",
                                                        "custody_signing", "export_signing"};
constexpr std::array<std::string_view, 3> kOwnerNames{"collector", "vault", "service"};
constexpr std::array<std::string_view, 3> kStatusNames{"active", "retired", "revoked"};

VerificationItem item(std::string subject, VerificationStatus status, ReasonCode reason,
                      std::string detail) {
  return VerificationItem{std::move(subject), "signature", status, reason, std::move(detail)};
}

Result<void> check_consistency(const KeyRecord& record) {
  const auto bad = [](const char* detail) {
    return Result<void>::failure(Error{ErrorCode::invalid_record, detail});
  };
  if (record.alg != kAlgEd25519) {
    return bad("key record: alg must be ed25519 in key record v1");
  }
  if (!detail::is_simple_id(record.owner_id)) {
    return bad("key record: owner.id is not a simple identifier");
  }
  if (record.valid_until_utc.has_value() && *record.valid_until_utc < record.valid_from_utc) {
    return bad("key record: valid_until_utc precedes valid_from_utc");
  }
  switch (record.status) {
    case KeyStatus::active:
      if (record.retirement.has_value() || record.revocation.has_value()) {
        return bad("key record: an active key has no retirement or revocation");
      }
      break;
    case KeyStatus::retired:
      if (!record.retirement.has_value() || record.revocation.has_value()) {
        return bad("key record: a retired key has a retirement and no revocation");
      }
      break;
    case KeyStatus::revoked:
      if (!record.revocation.has_value()) {
        return bad("key record: a revoked key has a revocation");
      }
      break;
  }
  if (record.retirement.has_value() &&
      record.retirement->accept_until_utc < record.retirement->retired_at_utc) {
    return bad("key record: accept_until_utc precedes retired_at_utc");
  }
  if (record.revocation.has_value()) {
    if (record.revocation->revoked_at_utc < record.revocation->effective_from_utc) {
      return bad("key record: effective_from_utc is later than revoked_at_utc");
    }
    if (!detail::is_snake_name(record.revocation->reason)) {
      return bad("key record: revocation reason is not a snake_case name");
    }
  }
  return Result<void>::success();
}

}  // namespace

std::string_view to_string(KeyPurpose purpose) noexcept {
  return kPurposeNames.at(static_cast<std::size_t>(purpose));
}
std::string_view to_string(KeyOwnerType owner) noexcept {
  return kOwnerNames.at(static_cast<std::size_t>(owner));
}
std::string_view to_string(KeyStatus status) noexcept {
  return kStatusNames.at(static_cast<std::size_t>(status));
}

Result<std::string> derive_key_id(std::string_view alg, const Ed25519PublicKey& key) {
  Bytes input(alg.begin(), alg.end());
  input.push_back(0x00);
  input.insert(input.end(), key.raw().begin(), key.raw().end());
  auto digest = tagged_hash(HashTag::key_id, input);
  if (!digest) {
    return Result<std::string>::failure(std::move(digest).error());
  }
  return Result<std::string>::success(std::string(kKeyIdPrefix) + to_hex(digest.value().view()));
}

Result<KeyRecord> make_key_record(const Ed25519PublicKey& key, KeyPurpose purpose,
                                  KeyOwnerType owner_type, std::string owner_id,
                                  UtcTime valid_from_utc, std::optional<UtcTime> valid_until_utc,
                                  bool test_only) {
  auto key_id = derive_key_id(kAlgEd25519, key);
  if (!key_id) {
    return Result<KeyRecord>::failure(std::move(key_id).error());
  }
  KeyRecord record;
  record.key_id = std::move(key_id).value();
  record.alg = std::string(kAlgEd25519);
  record.public_key = key;
  record.purpose = purpose;
  record.owner_type = owner_type;
  record.owner_id = std::move(owner_id);
  record.valid_from_utc = valid_from_utc;
  record.valid_until_utc = valid_until_utc;
  record.test_only = test_only;
  auto consistent = check_consistency(record);
  if (!consistent) {
    return Result<KeyRecord>::failure(std::move(consistent).error());
  }
  return Result<KeyRecord>::success(std::move(record));
}

Result<KeyRecord> retire_key(KeyRecord record, UtcTime retired_at, std::int64_t grace_seconds) {
  if (record.status != KeyStatus::active) {
    return fail<KeyRecord>(ErrorCode::invalid_argument, "only an active key can be retired");
  }
  if (grace_seconds < 0 || grace_seconds > 366LL * 86'400) {
    return fail<KeyRecord>(ErrorCode::invalid_argument, "grace must be 0 to 366 days");
  }
  record.status = KeyStatus::retired;
  record.retirement = KeyRetirement{retired_at, add_seconds(retired_at, grace_seconds)};
  auto consistent = check_consistency(record);
  if (!consistent) {
    return Result<KeyRecord>::failure(std::move(consistent).error());
  }
  return Result<KeyRecord>::success(std::move(record));
}

Result<KeyRecord> revoke_key(KeyRecord record, UtcTime revoked_at, UtcTime effective_from,
                             std::string reason) {
  if (record.status == KeyStatus::revoked) {
    return fail<KeyRecord>(ErrorCode::invalid_argument, "the key is already revoked");
  }
  record.status = KeyStatus::revoked;
  record.revocation = KeyRevocation{revoked_at, effective_from, std::move(reason)};
  auto consistent = check_consistency(record);
  if (!consistent) {
    return Result<KeyRecord>::failure(
        Error{ErrorCode::invalid_argument, consistent.error().detail});
  }
  return Result<KeyRecord>::success(std::move(record));
}

JsonValue key_record_to_json(const KeyRecord& record) {
  JsonValue retirement(nullptr);
  if (record.retirement.has_value()) {
    retirement = JsonValue::object({
        {"retired_at_utc", format_utc(record.retirement->retired_at_utc)},
        {"accept_until_utc", format_utc(record.retirement->accept_until_utc)},
    });
  }
  JsonValue revocation(nullptr);
  if (record.revocation.has_value()) {
    revocation = JsonValue::object({
        {"revoked_at_utc", format_utc(record.revocation->revoked_at_utc)},
        {"effective_from_utc", format_utc(record.revocation->effective_from_utc)},
        {"reason", record.revocation->reason},
    });
  }
  return JsonValue::object({
      {"key_record_version", "1"},
      {"key_id", record.key_id},
      {"alg", record.alg},
      {"public_key",
       to_base64url(ByteView{record.public_key.raw().data(), record.public_key.raw().size()})},
      {"purpose", to_string(record.purpose)},
      {"owner",
       JsonValue::object({{"type", to_string(record.owner_type)}, {"id", record.owner_id}})},
      {"valid_from_utc", format_utc(record.valid_from_utc)},
      {"valid_until_utc", detail::nullable_time_json(record.valid_until_utc)},
      {"status", to_string(record.status)},
      {"retirement", std::move(retirement)},
      {"revocation", std::move(revocation)},
      {"test_only", record.test_only},
  });
}

namespace {

Result<std::optional<KeyRetirement>> decode_retirement(const JsonValue& value) {
  using Out = Result<std::optional<KeyRetirement>>;
  if (value.is_null()) {
    return Out::success(std::nullopt);
  }
  const detail::ObjectReader retirement(value, "key_record.retirement");
  if (auto ok = retirement.expect_members({"retired_at_utc", "accept_until_utc"}); !ok) {
    return Out::failure(std::move(ok).error());
  }
  auto retired_at = retirement.time("retired_at_utc");
  auto accept_until = retirement.time("accept_until_utc");
  if (!retired_at || !accept_until) {
    return Out::failure(Error{ErrorCode::invalid_record, "key_record.retirement: invalid time"});
  }
  return Out::success(KeyRetirement{retired_at.value(), accept_until.value()});
}

Result<std::optional<KeyRevocation>> decode_revocation(const JsonValue& value) {
  using Out = Result<std::optional<KeyRevocation>>;
  if (value.is_null()) {
    return Out::success(std::nullopt);
  }
  const detail::ObjectReader revocation(value, "key_record.revocation");
  if (auto ok = revocation.expect_members({"revoked_at_utc", "effective_from_utc", "reason"});
      !ok) {
    return Out::failure(std::move(ok).error());
  }
  auto revoked_at = revocation.time("revoked_at_utc");
  auto effective_from = revocation.time("effective_from_utc");
  auto reason = revocation.string("reason");
  if (!revoked_at || !effective_from || !reason) {
    return Out::failure(Error{ErrorCode::invalid_record, "key_record.revocation: invalid member"});
  }
  return Out::success(
      KeyRevocation{revoked_at.value(), effective_from.value(), std::move(reason).value()});
}

}  // namespace

Result<KeyRecord> decode_key_record(const JsonValue& value) {
  const detail::ObjectReader reader(value, "key_record");
  if (auto ok = reader.expect_members({"key_record_version", "key_id", "alg", "public_key",
                                       "purpose", "owner", "valid_from_utc", "valid_until_utc",
                                       "status", "retirement", "revocation", "test_only"});
      !ok) {
    return Result<KeyRecord>::failure(std::move(ok).error());
  }
  KeyRecord record;
  auto version = reader.string("key_record_version");
  if (!version || version.value() != "1") {
    return reader.failure<KeyRecord>("key_record_version", "\"1\"");
  }
  auto key_id = reader.string("key_id");
  auto alg = reader.string("alg");
  auto public_key_text = reader.string("public_key");
  auto purpose_text = reader.string("purpose");
  auto status_text = reader.string("status");
  auto valid_from = reader.time("valid_from_utc");
  auto valid_until = reader.nullable_time("valid_until_utc");
  auto test_only = reader.boolean("test_only");
  if (!key_id || !alg || !public_key_text || !purpose_text || !status_text || !valid_from ||
      !valid_until || !test_only) {
    return fail<KeyRecord>(ErrorCode::invalid_record, "key_record: a member has the wrong type");
  }
  const auto purpose = enum_from<KeyPurpose>(purpose_text.value(), kPurposeNames);
  const auto status = enum_from<KeyStatus>(status_text.value(), kStatusNames);
  if (!purpose.has_value() || !status.has_value()) {
    return fail<KeyRecord>(ErrorCode::invalid_record, "key_record: unknown purpose or status");
  }
  const detail::ObjectReader owner(reader.member("owner"), "key_record.owner");
  if (auto ok = owner.expect_members({"type", "id"}); !ok) {
    return Result<KeyRecord>::failure(std::move(ok).error());
  }
  auto owner_type_text = owner.string("type");
  auto owner_id = owner.string("id");
  if (!owner_type_text || !owner_id) {
    return fail<KeyRecord>(ErrorCode::invalid_record, "key_record.owner: wrong member type");
  }
  const auto owner_type = enum_from<KeyOwnerType>(owner_type_text.value(), kOwnerNames);
  if (!owner_type.has_value()) {
    return fail<KeyRecord>(ErrorCode::invalid_record, "key_record.owner: unknown type");
  }
  auto raw = from_base64url(public_key_text.value());
  if (!raw) {
    return fail<KeyRecord>(ErrorCode::invalid_key, "key_record.public_key: not base64url");
  }
  auto public_key = Ed25519PublicKey::from_raw(raw.value());
  if (!public_key) {
    return Result<KeyRecord>::failure(std::move(public_key).error());
  }
  auto retirement = decode_retirement(reader.member("retirement"));
  if (!retirement) {
    return Result<KeyRecord>::failure(std::move(retirement).error());
  }
  record.retirement = std::move(retirement).value();
  auto revocation = decode_revocation(reader.member("revocation"));
  if (!revocation) {
    return Result<KeyRecord>::failure(std::move(revocation).error());
  }
  record.revocation = std::move(revocation).value();
  record.key_id = std::move(key_id).value();
  record.alg = std::move(alg).value();
  record.public_key = public_key.value();
  record.purpose = *purpose;
  record.owner_type = *owner_type;
  record.owner_id = std::move(owner_id).value();
  record.valid_from_utc = valid_from.value();
  record.valid_until_utc = valid_until.value();
  record.status = *status;
  record.test_only = test_only.value();
  if (auto consistent = check_consistency(record); !consistent) {
    return Result<KeyRecord>::failure(std::move(consistent).error());
  }
  auto derived = derive_key_id(record.alg, record.public_key);
  if (!derived) {
    return Result<KeyRecord>::failure(std::move(derived).error());
  }
  if (derived.value() != record.key_id) {
    return fail<KeyRecord>(ErrorCode::invalid_key,
                           "key_record.key_id does not match its derivation");
  }
  return Result<KeyRecord>::success(std::move(record));
}

Result<void> KeyRegistry::add(KeyRecord record) {
  const auto existing = records_.find(record.key_id);
  if (existing != records_.end()) {
    if (key_record_to_json(existing->second) == key_record_to_json(record)) {
      return Result<void>::success();
    }
    return Result<void>::failure(
        Error{ErrorCode::invalid_argument, "a different record with this key_id exists"});
  }
  std::string key_id = record.key_id;
  records_.emplace(std::move(key_id), std::move(record));
  return Result<void>::success();
}

const KeyRecord* KeyRegistry::find(std::string_view key_id) const noexcept {
  const auto found = records_.find(key_id);
  return found == records_.end() ? nullptr : &found->second;
}

JsonValue signature_to_json(const SignatureValue& signature) {
  return JsonValue::object({
      {"key_id", signature.key_id},
      {"alg", signature.alg},
      {"value", signature.value},
  });
}

Result<SignatureValue> decode_signature(const JsonValue& value) {
  const detail::ObjectReader reader(value, "signature");
  if (auto ok = reader.expect_members({"key_id", "alg", "value"}); !ok) {
    return Result<SignatureValue>::failure(std::move(ok).error());
  }
  auto key_id = reader.string("key_id");
  auto alg = reader.string("alg");
  auto text = reader.string("value");
  if (!key_id || !alg || !text) {
    return fail<SignatureValue>(ErrorCode::invalid_record, "signature: members must be strings");
  }
  return Result<SignatureValue>::success(
      SignatureValue{std::move(key_id).value(), std::move(alg).value(), std::move(text).value()});
}

namespace {

// The outcome of one signature check, before it becomes a verification item.
struct Outcome {
  VerificationStatus status;
  ReasonCode reason;
  std::string detail;
};

// Steps 3 to 5 of verify_signature: the key record's algorithm, purpose and test-only status.
std::optional<Outcome> key_record_problem(const VerificationPolicy& policy, const KeyRecord& key,
                                          const SignatureValue& signature, KeyPurpose purpose) {
  using Status = VerificationStatus;
  if (key.alg != signature.alg) {
    return Outcome{Status::failed, ReasonCode::algorithm_mismatch,
                   "signature alg differs from the key record"};
  }
  if (key.purpose != purpose) {
    return Outcome{Status::failed, ReasonCode::key_purpose_mismatch,
                   "key purpose " + std::string(to_string(key.purpose)) + ", required " +
                       std::string(to_string(purpose))};
  }
  if (key.test_only && !policy.allow_test_keys) {
    return Outcome{Status::failed, ReasonCode::test_key_rejected,
                   "test_only key under a policy without test keys"};
  }
  return std::nullopt;
}

// Step 7 in submission mode: the key's status and validity at the verifier's trusted time.
Outcome submission_outcome(const KeyRecord& key, UtcTime now) {
  using Status = VerificationStatus;
  if (key.revocation.has_value()) {
    return {Status::failed, ReasonCode::key_revoked, "revoked keys accept no new submissions"};
  }
  if (now < key.valid_from_utc) {
    return {Status::failed, ReasonCode::key_not_yet_valid, "before valid_from_utc"};
  }
  if (key.valid_until_utc.has_value() && now > *key.valid_until_utc) {
    return {Status::failed, ReasonCode::key_expired, "after valid_until_utc"};
  }
  if (key.retirement.has_value()) {
    if (now <= key.retirement->accept_until_utc) {
      return {Status::verified, ReasonCode::key_retired_within_grace,
              "retired key within accept_until_utc"};
    }
    return {Status::failed, ReasonCode::key_retired, "after accept_until_utc"};
  }
  return {Status::verified, ReasonCode::signature_valid, ""};
}

// The latest time at which an object must provably have existed for a historical check:
// valid_until_utc when the key may have expired (no trusted time, or a trusted time after it),
// accept_until_utc when the key is retired; the earlier of the two when both apply.
struct AcceptanceDeadline {
  std::optional<UtcTime> at;
  ReasonCode proven = ReasonCode::signature_valid;
};

AcceptanceDeadline acceptance_deadline(const KeyRecord& key, const SignatureContext& context) {
  AcceptanceDeadline deadline;
  if (key.valid_until_utc.has_value() && (!context.verification_time_utc.has_value() ||
                                          *context.verification_time_utc > *key.valid_until_utc)) {
    deadline.at = key.valid_until_utc;
    deadline.proven = ReasonCode::key_expired_proven_before;
  }
  if (key.retirement.has_value() &&
      (!deadline.at.has_value() || key.retirement->accept_until_utc < *deadline.at)) {
    deadline.at = key.retirement->accept_until_utc;
    deadline.proven = ReasonCode::key_retired_proven_before;
  }
  return deadline;
}

// Step 7 in historical mode: only a usable existence proof says when the object existed.
Outcome historical_outcome(const VerificationPolicy& policy, const KeyRecord& key,
                           const SignatureContext& context) {
  using Status = VerificationStatus;
  const bool usable = context.existence.has_value() &&
                      (context.existence->independent || policy.allow_non_independent_anchors);
  std::string anchor_note;
  if (!context.existence.has_value()) {
    anchor_note = "no anchored existence proof";
  } else if (!usable) {
    anchor_note = "the existence proof's anchor is not independent";
  }
  const auto anchored_before = [&](UtcTime limit) {
    return usable && context.existence->anchored_utc < limit;
  };
  if (anchored_before(key.valid_from_utc)) {
    return {Status::failed, ReasonCode::key_not_yet_valid, "anchored before valid_from_utc"};
  }
  const AcceptanceDeadline deadline = acceptance_deadline(key, context);
  const bool within_deadline =
      !deadline.at.has_value() || (usable && context.existence->anchored_utc <= *deadline.at);
  const auto unproven = [&]() -> Outcome {
    return {Status::unverifiable, ReasonCode::key_validity_unproven,
            anchor_note.empty() ? "anchored after the key stopped being acceptable" : anchor_note};
  };
  if (key.revocation.has_value()) {
    if (!anchored_before(key.revocation->effective_from_utc)) {
      return {Status::failed, ReasonCode::key_revoked,
              anchor_note.empty() ? "not proven to predate effective_from_utc" : anchor_note};
    }
    // Revocation never improves an outcome: a key that had also expired or been retired keeps
    // that limit, so evidence anchored after it stays unverifiable instead of becoming a warning.
    if (!within_deadline) {
      return unproven();
    }
    return {Status::warning, ReasonCode::key_revoked_later,
            "anchored before the revocation's effective_from_utc"};
  }
  if (!deadline.at.has_value()) {
    return {Status::verified, ReasonCode::signature_valid, ""};
  }
  if (within_deadline) {
    return {Status::verified, deadline.proven,
            deadline.proven == ReasonCode::key_retired_proven_before
                ? "anchored before accept_until_utc"
                : "anchored before valid_until_utc"};
  }
  return unproven();
}

}  // namespace

Result<VerificationItem> verify_signature(const VerificationPolicy& policy,
                                          const KeyRegistry& trust, const SignatureValue& signature,
                                          KeyPurpose purpose, SignatureTag tag,
                                          std::string_view canonical,
                                          const SignatureContext& context, std::string subject) {
  using Status = VerificationStatus;
  if (context.mode == VerificationMode::submission && !context.verification_time_utc.has_value()) {
    return fail<VerificationItem>(ErrorCode::invalid_argument,
                                  "submission mode needs the verifier's trusted time");
  }
  const auto done = [&](Outcome outcome) {
    return Result<VerificationItem>::success(
        item(std::move(subject), outcome.status, outcome.reason, std::move(outcome.detail)));
  };
  // 1. Algorithm allowlist of policy v1. Unknown algorithms are rejected, never ignored.
  if (signature.alg != kAlgEd25519) {
    return done(
        {Status::failed, ReasonCode::algorithm_not_allowed, "policy v1 allows ed25519 only"});
  }
  // 2. Trust set lookup. The evidence never vouches for its own key.
  const KeyRecord* key = trust.find(signature.key_id);
  if (key == nullptr) {
    return done(
        {policy.unknown_key == UnknownKeyOutcome::failed ? Status::failed : Status::unverifiable,
         ReasonCode::key_untrusted, "key_id not in the supplied trust set"});
  }
  // 3. to 5. Algorithm, purpose and test-only status of the key record.
  if (auto problem = key_record_problem(policy, *key, signature, purpose); problem.has_value()) {
    return done(std::move(*problem));
  }
  // 6. Encoding and cryptographic validity.
  auto raw = from_base64url(signature.value);
  if (!raw || raw.value().size() != kEd25519SignatureSize) {
    return done({Status::failed, ReasonCode::signature_malformed,
                 "signature value is not 64 bytes of base64url"});
  }
  auto valid = verify_in_domain(key->public_key, tag, canonical, raw.value());
  if (!valid) {
    return Result<VerificationItem>::failure(std::move(valid).error());
  }
  if (!valid.value()) {
    return done({Status::failed, ReasonCode::signature_invalid, "signature does not verify"});
  }
  // 7. Status and validity, against trusted times only.
  if (context.mode == VerificationMode::submission) {
    return done(submission_outcome(*key, *context.verification_time_utc));
  }
  return done(historical_outcome(policy, *key, context));
}

ReportContext report_context(const VerificationPolicy& policy, const SignatureContext& context) {
  ReportContext out;
  out.policy_version = std::string(kVerificationPolicyVersion);
  out.allow_test_keys = policy.allow_test_keys;
  out.unknown_key_outcome =
      policy.unknown_key == UnknownKeyOutcome::failed ? "failed" : "unverifiable";
  out.allow_non_independent_anchors = policy.allow_non_independent_anchors;
  out.allow_warnings = policy.allow_warnings;
  out.mode = context.mode == VerificationMode::submission ? "submission" : "historical";
  if (context.verification_time_utc.has_value()) {
    out.verification_time_utc = format_utc(*context.verification_time_utc);
  }
  return out;
}

}  // namespace agentforge::evidence
