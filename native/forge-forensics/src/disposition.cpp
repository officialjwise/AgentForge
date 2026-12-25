#include "agentforge/forensics/disposition.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/custody.hpp"
#include "agentforge/forensics/retention.hpp"
#include "recovery_area.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::Sha256Digest;

/// What one tombstone can name.
constexpr std::size_t kMaxExports = 1'024;

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

[[nodiscard]] std::vector<std::string> exports_with(const CustodyState& custody,
                                                    const Sha256Digest& original) {
  std::vector<std::string> found;
  for (const auto& [export_id, mark] : custody.exports()) {
    if (std::ranges::find(mark.originals, original) != mark.originals.end()) {
      found.push_back(export_id);
    }
  }
  return found;
}

/// Why this batch keeps its original, or empty.
[[nodiscard]] std::string_view refusal_of(TenantStore& store, const HeldBatch* batch,
                                          const DispositionRequest& request) {
  if (request.approval_id.empty()) {
    return kApprovalMissing;
  }
  if (batch == nullptr) {
    return kBatchNotFound;
  }
  switch (retention_of(store, *batch, store.vault().sources().clock->now_utc()).state) {
    case RetentionState::original_disposed:
      return kAlreadyDisposed;
    case RetentionState::held:
      return kEvidenceHeld;
    case RetentionState::retained:
      return kWithinRetention;
    case RetentionState::eligible:
      return {};
  }
  return kWithinRetention;
}

[[nodiscard]] LedgerDraft tombstone(const HeldBatch& batch, const Disposition& disposition,
                                    const std::vector<std::string>& exports) {
  evidence::JsonArray export_ids;
  export_ids.reserve(exports.size());
  for (const auto& export_id : exports) {
    export_ids.emplace_back(export_id);
  }
  return {
      .type = "disposition_tombstone",
      .members = JsonValue::object(
          {{"batch_id", batch.batch_id},
           {"disposed_object_hash", batch.acquired.hash.to_string()},
           {"disposed_object_bytes", evidence::to_decimal(batch.acquired.bytes)},
           {"custody_id", disposition.custody_id},
           {"retention_policy_version_at_ingest",
            evidence::to_decimal(batch.retention_policy_version)},
           {"retention_policy_version_applied", evidence::to_decimal(disposition.policy_version)},
           {"erasure", false},
           {"remaining",
            JsonValue::object({{"envelope_count", static_cast<std::int64_t>(batch.record_count)},
                               {"export_ids", std::move(export_ids)}})}})};
}

/// Is this an object that recovery listed as belonging to no batch?
[[nodiscard]] bool is_listed_orphan(const LedgerState& ledger, const Sha256Digest& hash) {
  const auto named = ledger.named_objects().find(hash);
  return named != ledger.named_objects().end() && named->second == 0 &&
         std::ranges::none_of(ledger.batches(), [&hash](const HeldBatch& batch) {
           return batch.acquired.hash == hash;
         });
}

/// The store that has the copy, or null. Of the recovery area there is none.
[[nodiscard]] VaultResult<ObjectStore*> store_of_copy(TenantStore& store, RetainedCopy kind,
                                                      const Sha256Digest& hash) {
  std::vector<ObjectStore*> candidates;
  if (kind == RetainedCopy::quarantine_copy) {
    candidates = {&store.quarantine()};
  } else if (kind == RetainedCopy::orphan_object &&
             is_listed_orphan(store.ledger().state(), hash)) {
    candidates = {&store.acquired(), &store.derived()};
  }
  for (auto* objects : candidates) {
    const auto there = objects->contains(hash);
    if (!there) {
      return pass_on<ObjectStore*>(there.error());
    }
    if (there.value()) {
      return VaultResult<ObjectStore*>::success(objects);
    }
  }
  return VaultResult<ObjectStore*>::success(nullptr);
}

}  // namespace

VaultResult<DispositionOutcome> dispose_original(TenantStore& store,
                                                 const DispositionRequest& request,
                                                 const Actor& actor) {
  using Disposed = VaultResult<DispositionOutcome>;
  if (request.reason.empty() || !evidence::parse_id(evidence::kBatchIdPrefix, request.batch_id) ||
      (!request.approval_id.empty() && !is_approval_id(request.approval_id))) {
    return vault_fail<DispositionOutcome>(VaultErrorCode::invalid_argument,
                                          "a disposition names a batch, a reason and an approval");
  }
  const auto lock = store.lock_current();
  if (!lock) {
    return pass_on<DispositionOutcome>(lock.error());
  }
  const auto* batch = store.ledger().state().batch(request.batch_id);
  DispositionOutcome outcome;
  outcome.refusal = refusal_of(store, batch, request);
  if (batch != nullptr) {
    outcome.object = batch->acquired.hash;
    outcome.remaining_envelopes = batch->record_count;
    outcome.remaining_exports = exports_with(store.custody().state(), batch->acquired.hash);
    if (outcome.remaining_exports.size() > kMaxExports) {
      return vault_fail<DispositionOutcome>(
          VaultErrorCode::invalid_argument,
          "more exports hold the batch than a tombstone can name");
    }
  }
  const auto position = store.ledger().log().head().position + 1;
  CustodyEntry entry;
  entry.action = "disposition";
  entry.actor = actor;
  entry.reason = request.reason;
  entry.approval_id = request.approval_id;
  entry.outcome_code = outcome.refusal.empty() ? "ok" : outcome.refusal;
  entry.retention_policy = store.policy_reference();
  if (batch != nullptr) {
    entry.evidence_count = batch->record_count;
    entry.object_hashes = {batch->acquired.hash};
  }
  entry.details = JsonValue::object(
      {{"batch_id", request.batch_id},
       {"tombstone_position",
        outcome.refusal.empty() ? JsonValue(evidence::to_decimal(position)) : JsonValue(nullptr)}});
  const auto recorded = store.custody().append({std::move(entry)});
  if (!recorded) {
    return pass_on<DispositionOutcome>(recorded.error());
  }
  outcome.custody_id = custody_id_of(recorded.value().front().entry);
  if (!outcome.refusal.empty()) {
    return Disposed::success(std::move(outcome));
  }
  outcome.tombstone_position = position;
  if (const auto completed = complete_disposition(store); !completed) {
    return pass_on<DispositionOutcome>(completed.error());
  }
  if (auto removed = store.acquired().remove(outcome.object); !removed) {
    return pass_on<DispositionOutcome>(removed.error());
  }
  return Disposed::success(std::move(outcome));
}

VaultResult<std::uint64_t> complete_disposition(TenantStore& store) {
  const auto pending = store.pending_disposition();
  if (!pending.has_value()) {
    return VaultResult<std::uint64_t>::success(0);
  }
  const auto& [batch_id, disposition] = *pending;
  const auto* batch = store.ledger().state().batch(batch_id);
  if (batch == nullptr) {
    return vault_fail<std::uint64_t>(VaultErrorCode::log_corrupt,
                                     "a disposition of a batch the ledger does not hold");
  }
  const auto exports = exports_with(store.custody().state(), batch->acquired.hash);
  const auto stored = store.ledger().append({tombstone(*batch, disposition, exports)},
                                            store.vault().sources().clock->now_utc());
  return stored ? VaultResult<std::uint64_t>::success(1) : pass_on<std::uint64_t>(stored.error());
}

VaultResult<std::uint64_t> remove_disposed_originals(TenantStore& store) {
  std::uint64_t removed = 0;
  for (const auto& batch : store.ledger().state().batches()) {
    if (!batch.disposed()) {
      continue;
    }
    const auto there = store.acquired().contains(batch.acquired.hash);
    if (!there) {
      return pass_on<std::uint64_t>(there.error());
    }
    if (there.value()) {
      if (auto gone = store.acquired().remove(batch.acquired.hash); !gone) {
        return pass_on<std::uint64_t>(gone.error());
      }
      ++removed;
    }
  }
  return VaultResult<std::uint64_t>::success(removed);
}

std::string_view to_string(RetainedCopy kind) noexcept {
  switch (kind) {
    case RetainedCopy::quarantine_copy:
      return "quarantine_copy";
    case RetainedCopy::recovered_bytes:
      return "recovered_bytes";
    case RetainedCopy::orphan_object:
      return "orphan_object";
  }
  return "quarantine_copy";
}

VaultResult<std::string> remove_retained_copy(TenantStore& store, RetainedCopy kind,
                                              const Sha256Digest& hash, const std::string& reason,
                                              const Actor& actor) {
  if (reason.empty()) {
    return vault_fail<std::string>(VaultErrorCode::invalid_argument, "a removal needs a reason");
  }
  const auto lock = store.lock_current();
  if (!lock) {
    return pass_on<std::string>(lock.error());
  }
  const auto layout = store.vault().layout().tenant(store.tenant_id());
  if (!layout) {
    return pass_on<std::string>(layout.error());
  }
  const RecoveryArea area(store.vault().files(), layout.value().recovery);
  std::optional<std::string> moved_end;
  const auto objects = store_of_copy(store, kind, hash);
  if (!objects) {
    return pass_on<std::string>(objects.error());
  }
  if (kind == RetainedCopy::recovered_bytes) {
    auto found = area.find(hash);
    if (!found) {
      return pass_on<std::string>(found.error());
    }
    moved_end = std::move(found).value();
  }
  if (objects.value() == nullptr && !moved_end.has_value()) {
    return vault_fail<std::string>(VaultErrorCode::not_found, "no such copy is kept");
  }
  CustodyEntry entry;
  entry.action = "retained_copy_removed";
  entry.actor = actor;
  entry.reason = reason;
  entry.outcome_code = "ok";
  entry.object_hashes = {hash};
  entry.details = JsonValue::object({{"kind", to_string(kind)}});
  const auto recorded = store.custody().append({std::move(entry)});
  if (!recorded) {
    return pass_on<std::string>(recorded.error());
  }
  auto removed = moved_end.has_value() ? area.remove(*moved_end) : objects.value()->remove(hash);
  if (removed) {
    removed = store.check_objects();  // The bytes no longer count.
  }
  return removed ? VaultResult<std::string>::success(custody_id_of(recorded.value().front().entry))
                 : pass_on<std::string>(removed.error());
}

}  // namespace agentforge::forensics
