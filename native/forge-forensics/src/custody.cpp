#include "agentforge/forensics/custody.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;

constexpr std::size_t kMaxObjectHashes = 1'024;

[[nodiscard]] JsonValue text_or_null(const std::string& text) {
  return text.empty() ? JsonValue(nullptr) : JsonValue(text);
}

[[nodiscard]] VaultResult<void> check_rules(const CustodyEntry& entry) {
  const auto* rule = find_custody_action(entry.action);
  const auto refuse = [&entry](std::string_view what) {
    return vault_fail<void>(VaultErrorCode::invalid_argument,
                            "custody record " + entry.action + ": " + std::string(what));
  };
  if (rule == nullptr) {
    return vault_fail<void>(VaultErrorCode::invalid_argument, "unknown custody action");
  }
  if (rule->phase_required == entry.phase.empty()) {
    return refuse("phase");
  }
  if ((rule->access == Presence::required && entry.access.is_null()) ||
      (rule->access == Presence::never && !entry.access.is_null())) {
    return refuse("access");
  }
  if (entry.reason.empty() ? rule->reason_required : !is_valid_reason(entry.reason)) {
    return refuse("reason");
  }
  // That an approval was missing is recorded, and can only be recorded without one.
  if (rule->approval_required && entry.approval_id.empty() &&
      (entry.action != "disposition" || entry.outcome_code != kApprovalMissing)) {
    return refuse("approval");
  }
  if (entry.object_hashes.size() > kMaxObjectHashes) {
    return refuse("too many object hashes");
  }
  if (entry.details.if_object() == nullptr) {
    return refuse("details");
  }
  return VaultResult<void>::success();
}

}  // namespace

const CustodyActionRule* find_custody_action(std::string_view name) noexcept {
  const auto* found = std::ranges::find(kCustodyActions, name, &CustodyActionRule::name);
  return found == kCustodyActions.end() ? nullptr : found;
}

VaultResult<JsonValue> custody_body(const CustodyEntry& entry, std::string_view custody_id,
                                    const evidence::UtcTime& now, const Tool& tool) {
  if (auto valid = check_rules(entry); !valid) {
    return VaultResult<JsonValue>::failure(valid.error());
  }
  evidence::JsonArray hashes;
  hashes.reserve(entry.object_hashes.size());
  for (const auto& hash : entry.object_hashes) {
    hashes.emplace_back(hash.to_string());
  }
  JsonValue policy(nullptr);
  if (entry.retention_policy.has_value()) {
    policy = JsonValue::object(
        {{"policy_version", evidence::to_decimal(entry.retention_policy->version)},
         {"policy_hash", entry.retention_policy->hash.to_string()}});
  }
  return VaultResult<JsonValue>::success(JsonValue::object({
      {"custody_id", custody_id},
      {"action", entry.action},
      {"phase", text_or_null(entry.phase)},
      {"recorded_at_utc", evidence::format_utc(now)},
      {"actor", actor_to_json(entry.actor)},
      {"case_id", text_or_null(entry.case_id)},
      {"purpose", text_or_null(entry.purpose)},
      {"reason", text_or_null(entry.reason)},
      {"approval_id", text_or_null(entry.approval_id)},
      {"outcome_code", text_or_null(entry.outcome_code)},
      {"evidence_count", entry.evidence_count.has_value()
                             ? JsonValue(static_cast<std::int64_t>(*entry.evidence_count))
                             : JsonValue(nullptr)},
      {"object_hashes", JsonValue(std::move(hashes))},
      {"retention_policy", std::move(policy)},
      {"access", entry.access},
      {"tool", JsonValue::object({{"name", tool.name}, {"version", tool.version}})},
      {"details", entry.details},
  }));
}

std::string custody_id_of(const LogEntry& entry) {
  const auto* member = entry.body.find("custody_id");
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string() : *text;
}

JsonValue acquisition_details(const Acquisition& acquisition) {
  return JsonValue::object({
      {"batch_id", acquisition.batch_id},
      {"collector_id", acquisition.collector_id},
      {"source_id", acquisition.source_id},
      {"stream_epoch", evidence::to_decimal(acquisition.stream_epoch)},
      {"first_sequence", evidence::to_decimal(acquisition.first_sequence)},
      {"last_sequence", evidence::to_decimal(acquisition.last_sequence)},
      {"commit_position", evidence::to_decimal(acquisition.commit_position)},
      {"basis", acquisition.basis},
  });
}

CustodyEntry enrollment_change_entry(const Actor& actor, std::string reason,
                                     std::uint64_t registry_position) {
  CustodyEntry entry;
  entry.action = "enrollment_change";
  entry.actor = actor;
  entry.reason = std::move(reason);
  entry.outcome_code = "ok";
  entry.details =
      JsonValue::object({{"registry_position", evidence::to_decimal(registry_position)}});
  return entry;
}

CustodyEntry key_change_entry(const Actor& actor, std::string reason,
                              std::uint64_t registry_position, std::string_view key_id) {
  auto entry = enrollment_change_entry(actor, std::move(reason), registry_position);
  entry.action = "key_change";
  entry.details.set("key_id", key_id);
  return entry;
}

VaultResult<std::unique_ptr<CustodyLedger>> CustodyLedger::open(VaultFileSystem& files,
                                                                LogOptions options, Sources sources,
                                                                Tool tool) {
  using Opened = VaultResult<std::unique_ptr<CustodyLedger>>;
  std::unique_ptr<CustodyLedger> ledger(new CustodyLedger(sources, std::move(tool)));
  auto log = SegmentedLog::open(files, std::move(options),
                                [&](const StoredEntry& stored) { return ledger->apply(stored); });
  if (!log) {
    return Opened::failure(std::move(log).error());
  }
  ledger->log_ = std::move(log).value();
  return Opened::success(std::move(ledger));
}

VaultResult<void> CustodyLedger::apply(const StoredEntry& stored) {
  auto applied = state_.apply(stored.entry.body,
                              {.position = stored.entry.position, .location = stored.location});
  if (!applied) {
    return vault_fail<void>(
        applied.error().code,
        "custody record " + std::to_string(stored.entry.position) + ": " + applied.error().detail);
  }
  return applied;
}

VaultResult<void> CustodyLedger::refresh() {
  return log_->refresh([this](const StoredEntry& stored) { return apply(stored); });
}

VaultResult<std::vector<StoredEntry>> CustodyLedger::append(
    const std::vector<CustodyEntry>& entries) {
  using Appended = VaultResult<std::vector<StoredEntry>>;
  const auto now = sources_.clock->now_utc();
  std::vector<JsonValue> bodies;
  bodies.reserve(entries.size());

  for (const auto& entry : entries) {
    const auto id = new_id(*sources_.ids, kCustodyIdPrefix);
    if (!id) {
      return Appended::failure(id.error());
    }
    auto body = custody_body(entry, id.value(), now, tool_);
    if (!body) {
      return Appended::failure(body.error());
    }
    if (const auto fits = state_.check(body.value()); !fits) {
      return vault_fail<std::vector<StoredEntry>>(VaultErrorCode::invalid_argument,
                                                  fits.error().detail);
    }
    bodies.push_back(std::move(body).value());
  }
  auto stored = log_->append(std::move(bodies));
  if (!stored) {
    return stored;
  }
  if (auto synced = log_->sync(); !synced) {
    return Appended::failure(synced.error());
  }
  for (const auto& record : stored.value()) {
    if (auto applied = apply(record); !applied) {
      return Appended::failure(applied.error());
    }
  }
  return stored;
}

}  // namespace agentforge::forensics
