#include "agentforge/evidence/checkpoint.hpp"

#include <algorithm>
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "decode.hpp"

namespace agentforge::evidence {
namespace {

using Status = VerificationStatus;

Result<void> check_checkpoint(const Checkpoint& c) {
  const auto bad = [](const char* detail) {
    return Result<void>::failure(Error{ErrorCode::invalid_record, detail});
  };
  if (!detail::is_simple_id(c.ledger_id)) {
    return bad("checkpoint.ledger_id: not a simple identifier");
  }
  if (c.position == 0) {
    return bad("checkpoint.position: at least 1");
  }
  if (c.created_utc_claimed.has_value() && !parse_utc(*c.created_utc_claimed)) {
    return bad("checkpoint.created_utc_claimed: not RFC 3339 UTC");
  }
  if (c.alg != kAlgEd25519 || c.key_id.substr(0, 4) != "kid_" || c.key_id.size() != 68) {
    return bad("checkpoint: invalid key_id or alg");
  }
  return Result<void>::success();
}

}  // namespace

JsonValue checkpoint_to_json(const Checkpoint& c) {
  return JsonValue::object({
      {"checkpoint_version", "1"},
      {"ledger_id", c.ledger_id},
      {"position", to_decimal(c.position)},
      {"head_hash", c.head_hash.to_string()},
      {"prev_checkpoint_hash", detail::nullable_hash_json(c.prev_checkpoint_hash)},
      {"created_utc_claimed", detail::nullable(c.created_utc_claimed)},
      {"key_id", c.key_id},
      {"alg", c.alg},
  });
}

Result<Checkpoint> decode_checkpoint(const JsonValue& value) {
  const detail::ObjectReader r(value, "checkpoint");
  if (auto ok = r.expect_members({"checkpoint_version", "ledger_id", "position", "head_hash",
                                  "prev_checkpoint_hash", "created_utc_claimed", "key_id", "alg"});
      !ok) {
    return Result<Checkpoint>::failure(std::move(ok).error());
  }
  auto version = r.string("checkpoint_version");
  if (!version || version.value() != "1") {
    return r.failure<Checkpoint>("checkpoint_version", "\"1\"");
  }
  auto ledger_id = r.string("ledger_id");
  auto position = r.decimal_u64("position");
  auto head = r.hash("head_hash");
  auto previous = r.nullable_hash("prev_checkpoint_hash");
  auto created = r.nullable_string("created_utc_claimed");
  auto key_id = r.string("key_id");
  auto alg = r.string("alg");
  if (!ledger_id || !position || !head || !previous || !created || !key_id || !alg) {
    return fail<Checkpoint>(ErrorCode::invalid_record, "checkpoint: a member has the wrong type");
  }
  Checkpoint c{std::move(ledger_id).value(),
               position.value(),
               head.value(),
               previous.value(),
               std::move(created).value(),
               std::move(key_id).value(),
               std::move(alg).value()};
  if (auto checked = check_checkpoint(c); !checked) {
    return Result<Checkpoint>::failure(std::move(checked).error());
  }
  return Result<Checkpoint>::success(std::move(c));
}

Result<std::string> canonical_checkpoint(const Checkpoint& checkpoint) {
  if (auto checked = check_checkpoint(checkpoint); !checked) {
    return Result<std::string>::failure(std::move(checked).error());
  }
  return canonicalize(checkpoint_to_json(checkpoint));
}

Result<Sha256Digest> checkpoint_hash(const Checkpoint& checkpoint) {
  auto canonical = canonical_checkpoint(checkpoint);
  if (!canonical) {
    return Result<Sha256Digest>::failure(std::move(canonical).error());
  }
  return tagged_hash(HashTag::checkpoint, std::string_view{canonical.value()});
}

Result<SignedCheckpoint> sign_checkpoint(Checkpoint checkpoint, const Ed25519PrivateKey& key) {
  auto public_key = key.public_key();
  if (!public_key) {
    return Result<SignedCheckpoint>::failure(std::move(public_key).error());
  }
  auto key_id = derive_key_id(kAlgEd25519, public_key.value());
  if (!key_id) {
    return Result<SignedCheckpoint>::failure(std::move(key_id).error());
  }
  if (key_id.value() != checkpoint.key_id) {
    return fail<SignedCheckpoint>(ErrorCode::invalid_argument,
                                  "the checkpoint names a different key_id than the signing key");
  }
  auto canonical = canonical_checkpoint(checkpoint);
  if (!canonical) {
    return Result<SignedCheckpoint>::failure(std::move(canonical).error());
  }
  auto signature = sign_in_domain(key, SignatureTag::checkpoint, canonical.value());
  if (!signature) {
    return Result<SignedCheckpoint>::failure(std::move(signature).error());
  }
  SignatureValue value{checkpoint.key_id, checkpoint.alg,
                       to_base64url(ByteView{signature.value().data(), signature.value().size()})};
  return Result<SignedCheckpoint>::success(
      SignedCheckpoint{std::move(checkpoint), std::move(value)});
}

JsonValue signed_checkpoint_to_json(const SignedCheckpoint& signed_checkpoint) {
  return JsonValue::object({
      {"checkpoint", checkpoint_to_json(signed_checkpoint.checkpoint)},
      {"signature", signature_to_json(signed_checkpoint.signature)},
  });
}

Result<SignedCheckpoint> decode_signed_checkpoint(const JsonValue& value) {
  const detail::ObjectReader r(value, "signed_checkpoint");
  if (auto ok = r.expect_members({"checkpoint", "signature"}); !ok) {
    return Result<SignedCheckpoint>::failure(std::move(ok).error());
  }
  auto checkpoint = decode_checkpoint(r.member("checkpoint"));
  if (!checkpoint) {
    return Result<SignedCheckpoint>::failure(std::move(checkpoint).error());
  }
  auto signature = decode_signature(r.member("signature"));
  if (!signature) {
    return Result<SignedCheckpoint>::failure(std::move(signature).error());
  }
  return Result<SignedCheckpoint>::success(
      SignedCheckpoint{std::move(checkpoint).value(), std::move(signature).value()});
}

namespace {

struct CheckpointEntry {
  const Checkpoint* checkpoint;
  Sha256Digest hash;
};

// The signature item of one checkpoint.
Result<VerificationItem> checkpoint_signature_item(const SignedCheckpoint& signed_checkpoint,
                                                   std::string_view canonical,
                                                   const std::string& subject,
                                                   const VerificationPolicy& policy,
                                                   const KeyRegistry& trust,
                                                   const SignatureContext& context) {
  const Checkpoint& c = signed_checkpoint.checkpoint;
  if (signed_checkpoint.signature.key_id != c.key_id || signed_checkpoint.signature.alg != c.alg) {
    return Result<VerificationItem>::success(
        VerificationItem{subject, "signature", Status::failed, ReasonCode::field_mismatch,
                         "signature key_id or alg differs from the checkpoint's"});
  }
  return verify_signature(policy, trust, signed_checkpoint.signature,
                          KeyPurpose::checkpoint_signing, SignatureTag::checkpoint, canonical,
                          context, subject);
}

// The link of a checkpoint to the previous distinct position of its ledger (nullptr: none).
VerificationItem checkpoint_link_item(const std::string& subject, const Checkpoint& c,
                                      const CheckpointEntry* previous,
                                      const std::set<Sha256Digest>& supplied) {
  const auto item = [&](Status status, ReasonCode reason, const char* detail) {
    return VerificationItem{subject, "checkpoint_chain", status, reason, detail};
  };
  constexpr const char* kNotSupplied = "the previous checkpoint is not among those supplied";
  if (previous == nullptr) {
    return c.prev_checkpoint_hash.has_value()
               ? item(Status::unverifiable, ReasonCode::checkpoint_inconsistent, kNotSupplied)
               : item(Status::verified, ReasonCode::checkpoint_consistent,
                      "first checkpoint of the ledger");
  }
  if (!c.prev_checkpoint_hash.has_value()) {
    return item(Status::failed, ReasonCode::checkpoint_inconsistent,
                "a later checkpoint without prev_checkpoint_hash");
  }
  if (*c.prev_checkpoint_hash == previous->hash) {
    return item(Status::verified, ReasonCode::checkpoint_consistent, "");
  }
  // Naming another supplied checkpoint is a fork; naming one not supplied may be a checkpoint
  // that was left out.
  return supplied.contains(*c.prev_checkpoint_hash)
             ? item(Status::failed, ReasonCode::checkpoint_inconsistent,
                    "prev_checkpoint_hash names a checkpoint other than the previous one")
             : item(Status::unverifiable, ReasonCode::checkpoint_inconsistent, kNotSupplied);
}

void verify_ledger(std::vector<CheckpointEntry>& entries, std::vector<VerificationItem>& items) {
  std::sort(entries.begin(), entries.end(),
            [](const CheckpointEntry& left, const CheckpointEntry& right) {
              return std::tie(left.checkpoint->position, left.hash) <
                     std::tie(right.checkpoint->position, right.hash);
            });
  std::set<Sha256Digest> supplied;
  for (const auto& entry : entries) {
    supplied.insert(entry.hash);
  }
  const CheckpointEntry* previous = nullptr;
  for (const auto& entry : entries) {
    const Checkpoint& c = *entry.checkpoint;
    const std::string subject = "checkpoint:" + entry.hash.to_string();
    if (previous != nullptr && previous->checkpoint->position == c.position) {
      items.push_back(previous->hash != entry.hash
                          ? VerificationItem{subject, "checkpoint_chain", Status::failed,
                                             ReasonCode::checkpoint_inconsistent,
                                             "two different checkpoints at one position"}
                          : VerificationItem{subject, "checkpoint_chain", Status::warning,
                                             ReasonCode::duplicate,
                                             "the same checkpoint more than once"});
      continue;
    }
    items.push_back(checkpoint_link_item(subject, c, previous, supplied));
    previous = &entry;
  }
}

}  // namespace

Result<std::vector<VerificationItem>> verify_checkpoints(
    std::span<const SignedCheckpoint> checkpoints, const VerificationPolicy& policy,
    const KeyRegistry& trust, const SignatureContext& context) {
  std::vector<VerificationItem> items;
  std::map<std::string, std::vector<CheckpointEntry>> ledgers;
  for (const auto& signed_checkpoint : checkpoints) {
    const Checkpoint& c = signed_checkpoint.checkpoint;
    auto canonical = canonical_checkpoint(c);
    if (!canonical) {
      return Result<std::vector<VerificationItem>>::failure(std::move(canonical).error());
    }
    auto digest = tagged_hash(HashTag::checkpoint, std::string_view{canonical.value()});
    if (!digest) {
      return Result<std::vector<VerificationItem>>::failure(std::move(digest).error());
    }
    const std::string subject = "checkpoint:" + digest.value().to_string();
    auto signature = checkpoint_signature_item(signed_checkpoint, canonical.value(), subject,
                                               policy, trust, context);
    if (!signature) {
      return Result<std::vector<VerificationItem>>::failure(std::move(signature).error());
    }
    items.push_back(std::move(signature).value());
    ledgers[c.ledger_id].push_back(CheckpointEntry{&c, digest.value()});
  }
  for (auto& [ledger, entries] : ledgers) {
    verify_ledger(entries, items);
  }
  return Result<std::vector<VerificationItem>>::success(std::move(items));
}

JsonValue anchor_receipt_to_json(const AnchorReceipt& receipt) {
  return JsonValue::object({
      {"receipt_version", "1"},
      {"checkpoint_hash", receipt.checkpoint_hash.to_string()},
      {"anchor_type", receipt.anchor_type},
      {"location", receipt.location},
      {"anchored_utc", format_utc(receipt.anchored_utc)},
      {"independent", receipt.independent},
  });
}

Result<AnchorReceipt> decode_anchor_receipt(const JsonValue& value) {
  const detail::ObjectReader r(value, "anchor_receipt");
  if (auto ok = r.expect_members({"receipt_version", "checkpoint_hash", "anchor_type", "location",
                                  "anchored_utc", "independent"});
      !ok) {
    return Result<AnchorReceipt>::failure(std::move(ok).error());
  }
  auto version = r.string("receipt_version");
  if (!version || version.value() != "1") {
    return r.failure<AnchorReceipt>("receipt_version", "\"1\"");
  }
  auto hash = r.hash("checkpoint_hash");
  auto type = r.string("anchor_type");
  auto location = r.string("location");
  auto anchored = r.time("anchored_utc");
  auto independent = r.boolean("independent");
  if (!hash || !type || !location || !anchored || !independent) {
    return fail<AnchorReceipt>(ErrorCode::invalid_record,
                               "anchor_receipt: a member has the wrong type");
  }
  if (!detail::is_snake_name(type.value()) || location.value().empty() ||
      location.value().size() > 1024) {
    return fail<AnchorReceipt>(ErrorCode::invalid_record,
                               "anchor_receipt: invalid type or location");
  }
  return Result<AnchorReceipt>::success(AnchorReceipt{hash.value(), std::move(type).value(),
                                                      std::move(location).value(), anchored.value(),
                                                      independent.value()});
}

Result<VerificationItem> verify_anchor_receipt(const AnchorReceipt& receipt,
                                               const SignedCheckpoint& checkpoint) {
  auto digest = checkpoint_hash(checkpoint.checkpoint);
  if (!digest) {
    return Result<VerificationItem>::failure(std::move(digest).error());
  }
  const std::string subject = "checkpoint:" + digest.value().to_string();
  if (receipt.checkpoint_hash != digest.value()) {
    return Result<VerificationItem>::success(
        VerificationItem{subject, "anchor", Status::failed, ReasonCode::anchor_mismatch,
                         "the receipt names another checkpoint"});
  }
  if (!receipt.independent) {
    return Result<VerificationItem>::success(VerificationItem{
        subject, "anchor", Status::warning, ReasonCode::anchor_not_independent,
        "anchor_type " + receipt.anchor_type + " is not independent of the evidence store"});
  }
  return Result<VerificationItem>::success(
      VerificationItem{subject, "anchor", Status::verified, ReasonCode::anchor_matches, ""});
}

ExistenceProof existence_from_receipt(const AnchorReceipt& receipt) noexcept {
  return ExistenceProof{receipt.anchored_utc, receipt.independent};
}

}  // namespace agentforge::evidence
