#include "agentforge/forensics/retention.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/custody.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::access::CaseScope;

/// When a period that began at `basis` ends. nullopt: after every time the vault can write.
[[nodiscard]] std::optional<evidence::UtcTime> end_of(const evidence::UtcTime& basis,
                                                      std::uint64_t seconds) {
  constexpr std::int64_t kLastSecond = 253'402'300'799;  // 9999-12-31T23:59:59Z
  if (basis.seconds > kLastSecond ||
      seconds > static_cast<std::uint64_t>(kLastSecond - basis.seconds)) {
    return std::nullopt;
  }
  return evidence::add_seconds(basis, static_cast<std::int64_t>(seconds));
}

[[nodiscard]] std::size_t active_holds(const CustodyState& custody, std::string_view case_id) {
  return static_cast<std::size_t>(std::ranges::count_if(
      custody.holds(), [case_id](const Hold& h) { return !h.released && h.case_id == case_id; }));
}

/// The evidence records in the scope, one by one where a range cuts a batch.
[[nodiscard]] VaultResult<std::uint64_t> count_in_scope(TenantStore& store,
                                                        const CaseScope& scope) {
  std::uint64_t count = 0;
  for (const auto& batch : store.ledger().state().batches()) {
    if (!scope_touches(scope, batch)) {
      continue;
    }
    if (scope.evidence_ranges.empty()) {
      count += batch.record_count;
      continue;
    }
    const auto refs = store.ledger().log().read_run(batch.first_ref, batch.last_ref);
    if (!refs) {
      return VaultResult<std::uint64_t>::failure(refs.error());
    }
    count += static_cast<std::uint64_t>(
        std::ranges::count_if(refs.value(), [&scope, &batch, &store](const LogEntry& entry) {
          const auto* member = entry.body.find("evidence_id");
          const auto* evidence_id = member == nullptr ? nullptr : member->if_string();
          return evidence_id != nullptr &&
                 scope_contains(scope, {.tenant_id = store.tenant_id(),
                                        .source_id = batch.stream.source_id,
                                        .evidence_id = *evidence_id,
                                        .ingest_time_utc = batch.accepted_at_utc});
        }));
  }
  return VaultResult<std::uint64_t>::success(count);
}

[[nodiscard]] VaultResult<std::string> append_one(TenantStore& store, CustodyEntry entry) {
  const auto stored = store.custody().append({std::move(entry)});
  if (!stored) {
    return VaultResult<std::string>::failure(stored.error());
  }
  return VaultResult<std::string>::success(custody_id_of(stored.value().front().entry));
}

}  // namespace

std::string_view to_string(RetentionState state) noexcept {
  switch (state) {
    case RetentionState::retained:
      return "retained";
    case RetentionState::held:
      return "held";
    case RetentionState::eligible:
      return "eligible";
    case RetentionState::original_disposed:
      return "original_disposed";
  }
  return "retained";
}

bool scope_touches(const CaseScope& scope, const HeldBatch& batch) {
  const auto& at = batch.accepted_at_utc;
  if (!std::ranges::binary_search(scope.source_ids, batch.stream.source_id) ||
      (scope.ingest_from_utc.has_value() && at < *scope.ingest_from_utc) ||
      (scope.ingest_until_utc.has_value() && at >= *scope.ingest_until_utc)) {
    return false;
  }
  return scope.evidence_ranges.empty() ||
         std::ranges::any_of(scope.evidence_ranges, [&batch](const auto& range) {
           return range.first_evidence_id <= batch.last_evidence_id &&
                  batch.first_evidence_id <= range.last_evidence_id;
         });
}

bool hold_covers(const CustodyState& custody, const Hold& hold, const HeldBatch& batch) {
  const auto* held = custody.find_case(hold.case_id);
  if (hold.released || held == nullptr || hold.first_version >= held->versions.size()) {
    return false;
  }
  const auto first =
      std::next(held->versions.begin(), static_cast<std::ptrdiff_t>(hold.first_version));
  return std::any_of(first, held->versions.end(), [&batch](const ScopeVersion& version) {
    return scope_touches(version.scope, batch);
  });
}

RetentionView retention_of(TenantStore& store, const HeldBatch& batch, const evidence::UtcTime& now,
                           std::string_view case_id) {
  RetentionView view;
  view.policy_version = store.policies().tenant_version.version;
  const auto& custody = store.custody().state();
  for (const auto& hold : custody.holds()) {
    if ((case_id.empty() || hold.case_id == case_id) && hold_covers(custody, hold, batch)) {
      view.hold_custody_ids.push_back(hold.custody_id);
    }
  }
  if (batch.disposed()) {
    view.state = RetentionState::original_disposed;
    return view;
  }
  if (!view.hold_custody_ids.empty()) {
    view.state = RetentionState::held;
    return view;
  }
  if (const auto& period = store.policies().tenant.retain_for_seconds; period.has_value()) {
    const auto end = end_of(batch.retention_basis_utc, *period);
    if (end.has_value() && *end <= now) {
      view.state = RetentionState::eligible;
      view.eligible_since = end;
    }
  }
  return view;
}

VaultResult<std::string> place_hold(TenantStore& store, const std::string& case_id,
                                    const std::string& reason, const Actor& actor) {
  using Placed = VaultResult<std::string>;
  const auto lock = store.lock_current();
  if (!lock) {
    return Placed::failure(lock.error());
  }
  const auto& custody = store.custody().state();
  const auto* held = custody.find_case(case_id);
  if (held == nullptr) {
    return vault_fail<std::string>(VaultErrorCode::not_registered, "no such case");
  }
  if (reason.empty() || active_holds(custody, case_id) >= kMaxHoldsPerCase) {
    return vault_fail<std::string>(
        VaultErrorCode::invalid_argument,
        reason.empty() ? "a hold needs a reason" : "the case has too many holds");
  }
  const auto count = count_in_scope(store, held->scope());
  if (!count) {
    return Placed::failure(count.error());
  }
  CustodyEntry entry;
  entry.action = "hold_placed";
  entry.actor = actor;
  entry.case_id = case_id;
  entry.reason = reason;
  entry.outcome_code = "ok";
  entry.evidence_count = count.value();
  entry.retention_policy = store.policy_reference();
  entry.details = JsonValue::object({});
  return append_one(store, std::move(entry));
}

VaultResult<std::string> release_hold(TenantStore& store, const std::string& hold_custody_id,
                                      const std::string& reason, const std::string& approval_id,
                                      const Actor& actor) {
  using Released = VaultResult<std::string>;
  const auto lock = store.lock_current();
  if (!lock) {
    return Released::failure(lock.error());
  }
  const auto& custody = store.custody().state();
  const auto* hold = custody.hold(hold_custody_id);
  if (hold == nullptr || hold->released) {
    return vault_fail<std::string>(VaultErrorCode::not_found, "no such hold is in force");
  }
  if (reason.empty() || !is_approval_id(approval_id)) {
    return vault_fail<std::string>(VaultErrorCode::invalid_argument,
                                   "the end of a hold needs a reason and an approval");
  }
  const auto count = count_in_scope(store, custody.find_case(hold->case_id)->scope());
  if (!count) {
    return Released::failure(count.error());
  }
  CustodyEntry entry;
  entry.action = "hold_released";
  entry.actor = actor;
  entry.case_id = hold->case_id;
  entry.reason = reason;
  entry.approval_id = approval_id;
  entry.outcome_code = "ok";
  entry.evidence_count = count.value();
  entry.retention_policy = store.policy_reference();
  entry.details = JsonValue::object({{"hold_custody_id", hold_custody_id}});
  return append_one(store, std::move(entry));
}

}  // namespace agentforge::forensics
