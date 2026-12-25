#include "agentforge/forensics/release.hpp"

#include <algorithm>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/custody.hpp"
#include "agentforge/forensics/tenant_store.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;

constexpr std::string_view kNotRecorded = "outcome_not_recorded";

[[nodiscard]] JsonValue no_target_details() {
  return JsonValue::object({{"target_access_id", nullptr},
                            {"target_attempt", nullptr},
                            {"stated_by", "vault"},
                            {"access_kind", nullptr},
                            {"occurred_at_utc", nullptr},
                            {"evidence_ids", nullptr}});
}

/// The record of the outcome repeats what the first one says of the release.
[[nodiscard]] VaultResult<CustodyEntry> outcome_entry(const JsonValue& attempted) {
  detail::StrictObject body(attempted, "custody record of a release", VaultErrorCode::log_corrupt,
                            {"custody_id", "action", "phase", "recorded_at_utc", "actor", "case_id",
                             "purpose", "reason", "approval_id", "outcome_code", "evidence_count",
                             "object_hashes", "retention_policy", "access", "tool", "details"});
  CustodyEntry entry;
  entry.action = body.string("action");
  entry.case_id = body.nullable_string("case_id").value_or("");
  entry.purpose = body.nullable_string("purpose").value_or("");
  entry.reason = body.nullable_string("reason").value_or("");
  entry.approval_id = body.nullable_string("approval_id").value_or("");
  if (const auto* count = body.member("evidence_count").if_integer(); count != nullptr) {
    entry.evidence_count = static_cast<std::uint64_t>(*count);
  }
  entry.access = body.member("access");
  entry.details = entry.action == "access" ? no_target_details() : body.member("details");
  if (!body.ok()) {
    return body.failure<CustodyEntry>();
  }
  if (const auto* hashes = body.member("object_hashes").if_array(); hashes != nullptr) {
    for (const auto& item : *hashes) {
      const auto* text = item.if_string();
      const auto hash = evidence::parse_hash_string(text == nullptr ? std::string() : *text);
      if (!hash) {
        return vault_fail<CustodyEntry>(VaultErrorCode::log_corrupt, "object_hashes of a release");
      }
      entry.object_hashes.push_back(hash.value());
    }
  }
  return VaultResult<CustodyEntry>::success(std::move(entry));
}

}  // namespace

VaultResult<void> record_outcome(TenantStore& store, std::uint64_t position, std::string_view phase,
                                 std::string_view code, const Actor& actor) {
  auto& custody = store.custody();
  if (!custody.state().open_releases().contains(position)) {
    return vault_fail<void>(VaultErrorCode::already_exists, "the release has an outcome");
  }
  const auto attempted =
      custody.log().read(custody.state().locations()[static_cast<std::size_t>(position - 1)]);
  if (!attempted) {
    return VaultResult<void>::failure(attempted.error());
  }
  auto entry = outcome_entry(attempted.value().body);
  if (!entry) {
    return VaultResult<void>::failure(entry.error());
  }
  entry.value().phase = phase;
  entry.value().outcome_code = code;
  entry.value().actor = actor;
  const auto stored = custody.append({std::move(entry).value()});
  return stored ? VaultResult<void>::success() : VaultResult<void>::failure(stored.error());
}

VaultResult<std::uint64_t> close_abandoned_releases(TenantStore& store,
                                                    const evidence::UtcTime& now,
                                                    std::int64_t deadline_seconds) {
  std::vector<std::uint64_t> abandoned;
  for (const auto& [position, began_at] : store.custody().state().open_releases()) {
    if (evidence::add_seconds(began_at, deadline_seconds) < now) {
      abandoned.push_back(position);
    }
  }
  const auto vault = vault_actor(store.vault().config().vault_id);
  for (const auto position : abandoned) {
    if (auto closed = record_outcome(store, position, kOutcomeIndeterminate, kNotRecorded, vault);
        !closed) {
      return VaultResult<std::uint64_t>::failure(closed.error());
    }
  }
  return VaultResult<std::uint64_t>::success(abandoned.size());
}

}  // namespace agentforge::forensics
