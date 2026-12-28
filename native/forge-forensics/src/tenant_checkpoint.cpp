// The checkpoints of a tenant's evidence ledger (ADR-0040 section 8).

#include <optional>
#include <string>
#include <utility>

#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/tenant_store.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;

[[nodiscard]] JsonValue head_to_json(const SegmentedLog& log) {
  const auto& head = log.synced_head();
  return JsonValue::object({{"log_id", log.options().log_id},
                            {"position", evidence::to_decimal(head.position)},
                            {"entry_hash", head.entry_hash.to_string()}});
}

[[nodiscard]] VaultError anchor_error(const evidence::Error& cause) {
  return {.code = VaultErrorCode::anchor_failed,
          .detail = std::string(evidence::to_string(cause.code)) + ": " + cause.detail};
}

}  // namespace

bool TenantStore::checkpoint_due(const evidence::UtcTime& now, bool any_entry) const {
  const auto& state = ledger_->state();
  const auto& since = state.uncovered_since();
  if (!since.has_value()) {
    return false;
  }
  if (any_entry) {
    return true;
  }
  const auto& config = vault_->config();
  // A clock that went back counts as time that has passed: one checkpoint too many is harmless.
  const auto elapsed = [&now, &config](const evidence::UtcTime& start) {
    return now < start || now.seconds - start.seconds >= config.checkpoint_seconds;
  };
  if (anchor_problem_.has_value()) {
    return elapsed(anchor_failed_at_);
  }
  const auto& mark = state.checkpoint();
  const auto covered = mark.has_value() ? mark->entry_position : 0;
  return ledger_->log().head().position - covered >= config.checkpoint_entries || elapsed(*since);
}

VaultResult<void> TenantStore::write_checkpoint(const evidence::UtcTime& now) {
  // An anchored end that the ledger loses again would look like removed evidence, so nothing is
  // signed before it is durable. The same holds for the ends of the other logs. Trouble with the
  // rejection log does not stop this: its last durable end is named.
  if (auto synced = ledger_->sync(); !synced) {
    return synced;
  }
  if (auto synced = custody_->sync(); !synced) {
    return synced;
  }
  if (auto synced = rejections_->sync(); !synced) {
    note_rejections_problem(synced.error());
  }
  if (!offered_.has_value()) {
    const auto& mark = ledger_->state().checkpoint();
    const auto newest = anchor_->newest();
    if (!newest) {
      anchor_problem_ = newest.error();
      anchor_failed_at_ = now;
      return vault_fail<void>(VaultErrorCode::anchor_failed, newest.error().detail);
    }
    if (const auto& held = newest.value();
        held.has_value() && held->head().position > (mark.has_value() ? mark->position : 0)) {
      return vault_fail<void>(VaultErrorCode::recovery_needed, "a checkpoint without its entry");
    }
    const auto& key = vault_->keys().checkpoint;
    const auto& head = ledger_->log().head();
    evidence::Checkpoint checkpoint;
    checkpoint.ledger_id = ledger_->log().options().log_id;
    checkpoint.position = head.position;
    checkpoint.head_hash = head.entry_hash;
    checkpoint.prev_checkpoint_hash = mark.has_value() ? std::optional(mark->hash) : std::nullopt;
    checkpoint.created_utc_claimed = evidence::format_utc(now);
    checkpoint.key_id = key.key_id;
    checkpoint.alg = std::string(evidence::kAlgEd25519);
    auto made = evidence::sign_checkpoint(std::move(checkpoint), key.private_key);
    if (!made) {
      return VaultResult<void>::failure(
          vault_error(VaultErrorCode::internal_error, "checkpoint", made.error()));
    }
    offered_ = std::move(made).value();
  }
  auto recorded = offer_and_record(*offered_, now);
  if (recorded) {
    offered_.reset();
  }
  return recorded;
}

VaultResult<void> TenantStore::adopt_checkpoint(const evidence::UtcTime& now) {
  return anchored_.has_value() && has_unrecorded_checkpoint()
             ? offer_and_record(anchored_->checkpoint, now)
             : VaultResult<void>::success();
}

VaultResult<void> TenantStore::offer_and_record(const evidence::SignedCheckpoint& checkpoint,
                                                const evidence::UtcTime& now) {
  const auto receipt = anchor_->store(checkpoint);
  if (!receipt) {
    // Time that ran out is not the anchor's trouble, so it is not noted as such.
    if (receipt.error().code == VaultErrorCode::lock_timeout) {
      return VaultResult<void>::failure(receipt.error());
    }
    anchor_problem_ = anchor_error(LedgerAnchor::error_of_anchor(receipt.error()));
    anchor_failed_at_ = now;
    return VaultResult<void>::failure(*anchor_problem_);
  }
  anchor_problem_.reset();
  evidence::JsonArray receipts{evidence::anchor_receipt_to_json(receipt.value())};
  const auto stored =
      ledger_->append({{.type = "checkpoint_written",
                        .members = JsonValue::object({
                            {"checkpoint_hash", receipt.value().checkpoint_hash.to_string()},
                            {"signed_checkpoint", evidence::signed_checkpoint_to_json(checkpoint)},
                            {"anchor_receipts", JsonValue(std::move(receipts))},
                            {"custody_head", head_to_json(custody_->log())},
                            {"rejections_head", head_to_json(rejections_->log())},
                        })}},
                      now);
  return stored ? VaultResult<void>::success() : VaultResult<void>::failure(stored.error());
}

}  // namespace agentforge::forensics
