#include "agentforge/forensics/custody_state.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
using evidence::JsonValue;
using evidence::Sha256Digest;

constexpr VaultErrorCode kCorrupt = VaultErrorCode::log_corrupt;
constexpr std::int64_t kMaxAttempt = 1'000;
constexpr std::int64_t kMaxCount = 9'007'199'254'740'991;
constexpr std::size_t kMaxEvidenceIds = 100;

constexpr std::string_view kAttempted = "release_attempted";
constexpr std::string_view kRefused = "release_refused";
constexpr std::string_view kRecorded = "access_recorded";
constexpr std::string_view kControlPlane = "control_plane";

[[nodiscard]] bool states_an_outcome(std::string_view phase) {
  constexpr std::array<std::string_view, 3> kOutcomes{"release_completed", "release_failed",
                                                      "outcome_indeterminate"};
  return std::ranges::find(kOutcomes, phase) != kOutcomes.end();
}

/// Its object_hashes are originals, and it says something about them whoever asks.
[[nodiscard]] bool names_originals(std::string_view action) {
  return action == "acquisition" || action == "verification" || action == "disposition";
}

/// The members that every record has, as far as the state depends on them. Empty means null.
struct Record {
  std::string custody_id;
  std::string action;
  std::string phase;
  evidence::UtcTime at;
  std::string case_id;
  std::string reason;
  std::string approval_id;
  std::optional<std::int64_t> evidence_count;
  std::vector<Sha256Digest> objects;
  std::optional<std::uint64_t> policy_version;
  const JsonValue* access = nullptr;
  const JsonValue* details = nullptr;
};

[[nodiscard]] VaultResult<std::vector<Sha256Digest>> read_hashes(const JsonValue& value) {
  using Hashes = std::vector<Sha256Digest>;
  const auto* items = value.if_array();
  if (items == nullptr) {
    return vault_fail<Hashes>(kCorrupt, "custody record: object_hashes is not an array");
  }
  Hashes hashes;
  hashes.reserve(items->size());
  for (const auto& item : *items) {
    const auto* text = item.if_string();
    auto hash = evidence::parse_hash_string(text == nullptr ? std::string() : *text);
    if (!hash) {
      return vault_fail<Hashes>(kCorrupt, "custody record: object_hashes holds no hash");
    }
    hashes.push_back(hash.value());
  }
  return VaultResult<Hashes>::success(std::move(hashes));
}

[[nodiscard]] VaultResult<Record> read_record(const JsonValue& body) {
  detail::StrictObject object(
      body, "custody record", kCorrupt,
      {"custody_id", "action", "phase", "recorded_at_utc", "actor", "case_id", "purpose", "reason",
       "approval_id", "outcome_code", "evidence_count", "object_hashes", "retention_policy",
       "access", "tool", "details"});
  Record record{.custody_id = object.string("custody_id"),
                .action = object.string("action"),
                .phase = object.nullable_string("phase").value_or(""),
                .at = object.time("recorded_at_utc"),
                .case_id = object.nullable_string("case_id").value_or(""),
                .reason = object.nullable_string("reason").value_or(""),
                .approval_id = object.nullable_string("approval_id").value_or(""),
                .evidence_count = std::nullopt,
                .objects = {},
                .policy_version = std::nullopt,
                .access = &object.member("access"),
                .details = &object.member("details")};
  if (!object.member("evidence_count").is_null()) {
    record.evidence_count = object.integer("evidence_count", 0, kMaxCount);
  }
  if (const auto& policy = object.member("retention_policy"); !policy.is_null()) {
    detail::StrictObject reference(policy, "custody record: retention_policy", kCorrupt,
                                   {"policy_version", "policy_hash"});
    record.policy_version = reference.decimal("policy_version");
    static_cast<void>(reference.digest("policy_hash"));
    if (!reference.ok()) {
      return reference.failure<Record>();
    }
  }
  if (!object.ok()) {
    return object.failure<Record>();
  }
  auto hashes = read_hashes(object.member("object_hashes"));
  if (!hashes) {
    return VaultResult<Record>::failure(hashes.error());
  }
  record.objects = std::move(hashes).value();
  return VaultResult<Record>::success(std::move(record));
}

/// The access a record belongs to.
struct AccessOfRecord {
  AttemptKey attempt;
  AccessMark mark;
};

[[nodiscard]] VaultResult<AccessOfRecord> read_access(const Record& record) {
  detail::StrictObject object(
      *record.access, "custody record: access", kCorrupt,
      {"access_id", "idempotency_key", "attempt", "operation", "service_id", "session_ref",
       "client_id", "auth_time_utc", "mfa", "decision_id", "decision_policy_version",
       "correlation_id", "scope_version", "scope_digest", "query_hash"});
  AccessOfRecord access{
      .attempt = {object.string("access_id"), object.integer("attempt", 1, kMaxAttempt)},
      .mark = {.service_id = object.nullable_string("service_id").value_or(""),
               .idempotency_key = object.string("idempotency_key"),
               .case_id = record.case_id,
               .operation = object.string("operation"),
               .query_hash = object.digest("query_hash")}};
  return object.ok() ? VaultResult<AccessOfRecord>::success(std::move(access))
                     : object.failure<AccessOfRecord>();
}

[[nodiscard]] VaultResult<std::vector<std::string>> read_evidence_ids(const JsonValue& value) {
  using Ids = std::vector<std::string>;
  Ids ids;
  if (value.is_null()) {
    return VaultResult<Ids>::success(std::move(ids));
  }
  const auto* items = value.if_array();
  if (items == nullptr || items->size() > kMaxEvidenceIds) {
    return vault_fail<Ids>(kCorrupt, "access: evidence_ids");
  }
  for (const auto& item : *items) {
    const auto* text = item.if_string();
    if (text == nullptr || (!ids.empty() && *text <= ids.back())) {
      return vault_fail<Ids>(kCorrupt, "access: evidence_ids are not sorted identifiers");
    }
    ids.push_back(*text);
  }
  return VaultResult<Ids>::success(std::move(ids));
}

[[nodiscard]] VaultResult<std::optional<access::ScopeResolution>> read_resolution(
    const JsonValue& value) {
  using Resolution = std::optional<access::ScopeResolution>;
  if (value.is_null()) {
    return VaultResult<Resolution>::success(std::nullopt);
  }
  detail::StrictObject object(value, "resolution", kCorrupt,
                              {"conflict_id", "superseded", "decision_id"});
  access::ScopeResolution resolution{.conflict_id = object.string("conflict_id"),
                                     .superseded = std::nullopt,
                                     .decision_id = object.string("decision_id")};
  if (const auto& member = object.member("superseded"); !member.is_null()) {
    detail::StrictObject range(member, "resolution", kCorrupt, {"first", "last"});
    resolution.superseded =
        access::VersionRange{.first = range.decimal("first"), .last = range.decimal("last")};
    if (!range.ok()) {
      return range.failure<Resolution>();
    }
  }
  return object.ok() ? VaultResult<Resolution>::success(std::move(resolution))
                     : object.failure<Resolution>();
}

template <typename Map, typename Key>
[[nodiscard]] const typename Map::mapped_type* find_in(const Map& map, const Key& key) {
  const auto found = map.find(key);
  return found == map.end() ? nullptr : &found->second;
}

}  // namespace

/// What each action means for the state. Every function first checks the record against what is
/// there and returns what it changes.
struct CustodyRules {
  using Change = CustodyState::Change;
  using Place = CustodyState::Place;
  using Outcome = VaultResult<Change>;

  const CustodyState* state;
  const Record* record;

  [[nodiscard]] Outcome wrong(std::string_view what) const {
    return vault_fail<Change>(kCorrupt, record->action + ": " + std::string(what));
  }
  template <typename T>
  [[nodiscard]] static Outcome pass_on(const VaultResult<T>& failed) {
    return Outcome::failure(failed.error());
  }

  // ---- Records without an access ---------------------------------------------------------------

  [[nodiscard]] Outcome acquisition() const {
    detail::StrictObject details(*record->details, "acquisition", kCorrupt,
                                 {"batch_id", "collector_id", "source_id", "stream_epoch",
                                  "first_sequence", "last_sequence", "commit_position", "basis"});
    const auto position = details.decimal("commit_position");
    if (!details.ok()) {
      return details.failure<Change>();
    }
    if (state->acquired_commits_.contains(position)) {
      return wrong("two records for one commit");
    }
    return Outcome::success([position](CustodyState& changed, const Place&) {
      changed.acquired_commits_.insert(position);
    });
  }
  [[nodiscard]] Outcome registry_change() const {
    auto details = record->action == "key_change"
                       ? detail::StrictObject(*record->details, record->action, kCorrupt,
                                              {"registry_position", "key_id"})
                       : detail::StrictObject(*record->details, record->action, kCorrupt,
                                              {"registry_position"});
    const auto position = details.decimal("registry_position");
    if (!details.ok()) {
      return details.failure<Change>();
    }
    return Outcome::success([position](CustodyState& changed, const Place&) {
      changed.registry_positions_.insert(position);
    });
  }
  [[nodiscard]] static Outcome listed_only() { return Outcome::success({}); }

  [[nodiscard]] Outcome verification() const {
    detail::StrictObject details(*record->details, "verification", kCorrupt,
                                 {"report_hash", "verdict"});
    static_cast<void>(details.digest("report_hash"));
    static_cast<void>(details.string("verdict"));
    return details.ok() ? listed_only() : details.failure<Change>();
  }
  [[nodiscard]] Outcome derivative_creation() const {
    const detail::StrictObject details(*record->details, "derivative_creation", kCorrupt,
                                       {"transformation", "export_id"});
    return details.ok() ? listed_only() : details.failure<Change>();
  }

  [[nodiscard]] Outcome hold_placed() const {
    const detail::StrictObject details(*record->details, "hold_placed", kCorrupt, {});
    if (!details.ok()) {
      return details.failure<Change>();
    }
    const auto* held = state->find_case(record->case_id);
    if (held == nullptr || record->reason.empty()) {
      return wrong("without a registered case or a reason");
    }
    Hold hold{.custody_id = record->custody_id,
              .case_id = record->case_id,
              .first_version = held->versions.size() - 1};
    return Outcome::success([hold = std::move(hold)](CustodyState& changed, const Place& place) {
      changed.holds_.push_back(hold);
      changed.holds_.back().records = {place.position};
    });
  }
  [[nodiscard]] Outcome hold_released() const {
    detail::StrictObject details(*record->details, "hold_released", kCorrupt, {"hold_custody_id"});
    const auto hold_id = details.string("hold_custody_id");
    if (!details.ok()) {
      return details.failure<Change>();
    }
    const auto* hold = state->hold(hold_id);
    if (hold == nullptr || hold->released || hold->case_id != record->case_id) {
      return wrong("not an active hold of this case");
    }
    if (record->reason.empty() || record->approval_id.empty()) {
      return wrong("without a reason or an approval");
    }
    const auto index = static_cast<std::size_t>(hold - state->holds_.data());
    return Outcome::success([index](CustodyState& changed, const Place& place) {
      changed.holds_[index].released = true;
      changed.holds_[index].records.push_back(place.position);
    });
  }

  [[nodiscard]] Outcome disposition() const {
    detail::StrictObject details(*record->details, "disposition", kCorrupt,
                                 {"batch_id", "tombstone_position"});
    auto batch_id = details.string("batch_id");
    const auto position = details.nullable_decimal("tombstone_position");
    if (!details.ok()) {
      return details.failure<Change>();
    }
    if (!position.has_value()) {
      return listed_only();  // Refused. The record says why.
    }
    if (record->reason.empty() || record->approval_id.empty() ||
        !record->policy_version.has_value() || record->objects.size() != 1) {
      return wrong("without a reason, an approval, a policy or its original");
    }
    if (state->dispositions_.contains(batch_id)) {
      return wrong("two dispositions of one batch");
    }
    Disposition disposition{.custody_id = record->custody_id,
                            .tombstone_position = *position,
                            .policy_version = *record->policy_version};
    return Outcome::success([batch_id = std::move(batch_id), disposition = std::move(disposition)](
                                CustodyState& changed, const Place&) {
      changed.dispositions_[batch_id] = disposition;
    });
  }
  [[nodiscard]] Outcome retained_copy_removed() const {
    detail::StrictObject details(*record->details, "retained_copy_removed", kCorrupt, {"kind"});
    const auto kind = details.string("kind");
    if (!details.ok()) {
      return details.failure<Change>();
    }
    if (kind != "recovered_bytes") {
      return listed_only();
    }
    return Outcome::success([hashes = record->objects](CustodyState& changed, const Place&) {
      for (const auto& hash : hashes) {
        ++changed.removed_ends_[hash];
      }
    });
  }

  // ---- Attempts --------------------------------------------------------------------------------

  /// The first record about an attempt. `open`: its outcome is still to come.
  [[nodiscard]] Outcome new_attempt(bool open, std::vector<std::string> evidence_ids) const {
    auto read = read_access(*record);
    if (!read) {
      return pass_on(read);
    }
    if (!state->admits(read.value().attempt, read.value().mark)) {
      return wrong("the attempt or its idempotency key was used before");
    }
    return Outcome::success(
        [access = std::move(read).value(), open, at = record->at, custody_id = record->custody_id,
         evidence_ids = std::move(evidence_ids)](CustodyState& changed, const Place& place) {
          const auto& mark = access.mark;
          changed.accesses_.insert_or_assign(access.attempt.first, mark);
          changed.keys_.insert_or_assign({mark.service_id, mark.idempotency_key},
                                         access.attempt.first);
          changed.attempts_[access.attempt] = {
              .release = {.position = place.position,
                          .custody_id = custody_id,
                          .outcome_custody_id = open ? std::string() : custody_id},
              .records = {place.position}};
          for (const auto& evidence_id : evidence_ids) {
            changed.attempts_by_evidence_[evidence_id].push_back(access.attempt);
          }
          if (open) {
            changed.open_releases_.emplace(place.position, at);
          }
        });
  }
  static void close(CustodyState& changed, ReleaseMark& release, const std::string& custody_id) {
    release.outcome_custody_id = custody_id;
    changed.open_releases_.erase(release.position);
  }

  [[nodiscard]] Outcome access() const {
    detail::StrictObject details(*record->details, "access", kCorrupt,
                                 {"target_access_id", "target_attempt", "stated_by", "access_kind",
                                  "occurred_at_utc", "evidence_ids"});
    const bool reported = details.string("stated_by") == kControlPlane;
    const auto target_id = details.nullable_string("target_access_id");
    const auto& target_attempt = details.member("target_attempt");
    std::optional<AttemptKey> target;
    if (target_id.has_value() && !target_attempt.is_null()) {
      target = {*target_id, details.integer("target_attempt", 1, kMaxAttempt)};
    } else if (target_id.has_value() || !target_attempt.is_null()) {
      details.problem("half a target");
    }
    if (!details.ok()) {
      return details.failure<Change>();
    }
    auto evidence_ids = read_evidence_ids(details.member("evidence_ids"));
    if (!evidence_ids) {
      return pass_on(evidence_ids);
    }
    if (record->phase == kAttempted || record->phase == kRefused || record->phase == kRecorded) {
      if (target.has_value() || reported != (record->phase == kRecorded)) {
        return wrong("a target, or stated by the wrong side");
      }
      return new_attempt(record->phase == kAttempted, std::move(evidence_ids).value());
    }
    if (!states_an_outcome(record->phase)) {
      return wrong("unknown phase");
    }
    if (reported != target.has_value()) {
      return wrong("an outcome of another attempt is stated by the control plane alone");
    }
    return reported ? reported_outcome(*target) : own_outcome();
  }

  /// The vault states how its own release ended, in the name of the same attempt.
  [[nodiscard]] Outcome own_outcome() const {
    const auto read = read_access(*record);
    if (!read) {
      return pass_on(read);
    }
    const auto& attempt = read.value().attempt;
    const auto* release = state->attempt(attempt);
    const auto* mark = state->access(attempt.first);
    if (release == nullptr || !release->outcome_custody_id.empty() || mark == nullptr ||
        *mark != read.value().mark) {
      return wrong("no release that waits for this outcome");
    }
    return Outcome::success([attempt = attempt, custody_id = record->custody_id](
                                CustodyState& changed, const Place& place) {
      auto& found = changed.attempts_[attempt];
      close(changed, found.release, custody_id);
      found.records.push_back(place.position);
    });
  }
  /// The control plane states it later, in an access of its own.
  [[nodiscard]] Outcome reported_outcome(const AttemptKey& target) const {
    const auto read = read_access(*record);
    if (!read) {
      return pass_on(read);
    }
    const auto* release = state->attempt(target);
    const auto* mark = state->access(target.first);
    if (release == nullptr || !release->outcome_custody_id.empty() || mark == nullptr ||
        mark->service_id != read.value().mark.service_id || mark->case_id != record->case_id) {
      return wrong("no release of this service and case that waits for an outcome");
    }
    auto own = new_attempt(false, {});
    if (!own) {
      return own;
    }
    return Outcome::success([target = target, custody_id = record->custody_id,
                             add_own = own.value()](CustodyState& changed, const Place& place) {
      auto& found = changed.attempts_[target];
      close(changed, found.release, custody_id);
      found.records.push_back(place.position);
      add_own(changed, place);
    });
  }

  // ---- Cases -----------------------------------------------------------------------------------

  [[nodiscard]] Outcome case_scope_registered() const {
    detail::StrictObject details(*record->details, "case_scope_registered", kCorrupt,
                                 {"scope_digest", "case_scope", "resolution"});
    const auto stated = details.digest("scope_digest");
    if (!details.ok()) {
      return details.failure<Change>();
    }
    const auto scope = access::decode_case_scope(details.member("case_scope"));
    const auto resolution = read_resolution(details.member("resolution"));
    if (!resolution) {
      return pass_on(resolution);
    }
    if (!scope || scope.value().case_id != record->case_id) {
      return wrong("not a scope of its case");
    }
    const auto digest = access::case_scope_digest(scope.value());
    if (!digest || digest.value() != stated) {
      return wrong("another digest than the scope's");
    }
    const auto* existing = state->find_case(record->case_id);
    const auto* registered = existing == nullptr ? nullptr : &existing->registered;
    if (access::decide_registration(registered, scope.value(), stated, resolution.value()).action !=
        access::RegistrationAction::append) {
      return wrong("not the next version of its case");
    }
    Change attempt;
    if (!record->access->is_null()) {
      auto marked = new_attempt(false, {});
      if (!marked) {
        return marked;
      }
      attempt = std::move(marked).value();
    }
    ScopeVersion version{.scope = scope.value(), .registered_at_utc = record->at};
    return Outcome::success(
        [registered = access::with_version(registered, scope.value(), stated, resolution.value()),
         version = std::move(version),
         attempt = std::move(attempt)](CustodyState& changed, const Place& place) {
          auto& found = changed.cases_[registered.case_id];
          found.registered = registered;
          found.versions.push_back(version);
          found.conflict.reset();
          if (attempt) {
            attempt(changed, place);
          }
        });
  }
  /// The refusal of the request that met the conflict is a record of its own.
  [[nodiscard]] Outcome case_scope_conflict() const {
    detail::StrictObject details(
        *record->details, "case_scope_conflict", kCorrupt,
        {"conflict_id", "scope_version", "registered_digest", "offered_digest"});
    ScopeConflict conflict{.conflict_id = details.string("conflict_id"),
                           .scope_version = details.decimal("scope_version"),
                           .registered_digest = details.digest("registered_digest"),
                           .offered_digest = details.digest("offered_digest"),
                           .recorded_at_utc = record->at};
    if (!details.ok()) {
      return details.failure<Change>();
    }
    const auto* existing = state->find_case(record->case_id);
    if (existing == nullptr || existing->conflict.has_value()) {
      return wrong("no case, or its conflict is open already");
    }
    const auto& last = existing->registered.versions.back();
    if (last.version != conflict.scope_version || last.digest != conflict.registered_digest ||
        last.digest == conflict.offered_digest) {
      return wrong("not about the registered version");
    }
    return Outcome::success([case_id = record->case_id, conflict = std::move(conflict)](
                                CustodyState& changed, const Place&) {
      auto& found = changed.cases_[case_id];
      found.registered = access::with_conflict(std::move(found.registered), conflict.conflict_id);
      found.conflict = conflict;
    });
  }

  // ---- Exports ---------------------------------------------------------------------------------

  [[nodiscard]] Outcome export_bundle() const {
    detail::StrictObject details(*record->details, "export", kCorrupt,
                                 {"export_id", "mode", "manifest_hash"});
    auto export_id = details.string("export_id");
    const auto manifest = details.nullable_digest("manifest_hash");
    if (!details.ok()) {
      return details.failure<Change>();
    }
    const auto* known = find_in(state->exports_, export_id);
    if (record->phase == kRefused) {
      return known == nullptr && !manifest.has_value() ? listed_only()
                                                       : wrong("a refusal of an existing export");
    }
    if (record->case_id.empty() || !manifest.has_value()) {
      return wrong("without its case or its manifest");
    }
    if (record->phase == kAttempted) {
      if (known != nullptr || !record->evidence_count.has_value()) {
        return wrong("an export that exists, or without its count");
      }
      ExportMark mark{.case_id = record->case_id,
                      .evidence_count = static_cast<std::uint64_t>(*record->evidence_count),
                      .originals = record->objects,
                      .manifest_hash = *manifest,
                      .release = {.position = 0, .custody_id = record->custody_id}};
      return Outcome::success([export_id = std::move(export_id), mark = std::move(mark),
                               at = record->at](CustodyState& changed, const Place& place) {
        auto& added = changed.exports_[export_id] = mark;
        added.release.position = place.position;
        changed.open_releases_.emplace(place.position, at);
      });
    }
    if (!states_an_outcome(record->phase) || known == nullptr ||
        known->case_id != record->case_id || known->manifest_hash != *manifest ||
        !known->release.outcome_custody_id.empty()) {
      return wrong("no export that waits for this outcome");
    }
    return Outcome::success([export_id = std::move(export_id), custody_id = record->custody_id](
                                CustodyState& changed, const Place&) {
      close(changed, changed.exports_[export_id].release, custody_id);
    });
  }

  [[nodiscard]] Outcome change() const {
    using Rule = Outcome (CustodyRules::*)() const;
    constexpr std::array<std::pair<std::string_view, Rule>, 13> kRules{{
        {"acquisition", &CustodyRules::acquisition},
        {"verification", &CustodyRules::verification},
        {"access", &CustodyRules::access},
        {"case_scope_registered", &CustodyRules::case_scope_registered},
        {"case_scope_conflict", &CustodyRules::case_scope_conflict},
        {"hold_placed", &CustodyRules::hold_placed},
        {"hold_released", &CustodyRules::hold_released},
        {"disposition", &CustodyRules::disposition},
        {"retained_copy_removed", &CustodyRules::retained_copy_removed},
        {"enrollment_change", &CustodyRules::registry_change},
        {"key_change", &CustodyRules::registry_change},
        {"export", &CustodyRules::export_bundle},
        {"derivative_creation", &CustodyRules::derivative_creation},
    }};
    const auto* rule =
        std::ranges::find(kRules, record->action, &std::pair<std::string_view, Rule>::first);
    return rule == kRules.end() ? listed_only() : (this->*(rule->second))();
  }
};

VaultResult<CustodyState::Change> CustodyState::change_of(const JsonValue& body) const {
  const auto read = read_record(body);
  if (!read) {
    return VaultResult<Change>::failure(read.error());
  }
  const auto& record = read.value();
  if (!record.case_id.empty() && !cases_.contains(record.case_id) &&
      record.action != "case_scope_registered") {
    return vault_fail<Change>(kCorrupt, record.action + ": of a case that is not registered");
  }
  auto change = CustodyRules{.state = this, .record = &record}.change();
  if (!change) {
    return change;
  }
  auto objects = names_originals(record.action) ? record.objects : std::vector<Sha256Digest>{};
  // Whatever the action, the record is listed.
  return VaultResult<Change>::success(
      [change = std::move(change).value(), case_id = record.case_id, objects = std::move(objects)](
          CustodyState& changed, const Place& place) {
        if (change) {
          change(changed, place);
        }
        changed.locations_.push_back(place.location);
        if (!case_id.empty()) {
          changed.cases_[case_id].records.push_back(place.position);
        }
        for (const auto& object : objects) {
          changed.records_by_object_[object].push_back(place.position);
        }
      });
}

VaultResult<void> CustodyState::apply(const JsonValue& body, const Place& place) {
  if (place.position != locations_.size() + 1) {
    return vault_fail<void>(VaultErrorCode::internal_error, "a custody record out of order");
  }
  const auto change = change_of(body);
  if (!change) {
    return VaultResult<void>::failure(change.error());
  }
  change.value()(*this, place);
  return VaultResult<void>::success();
}

VaultResult<void> CustodyState::check(const JsonValue& body) const {
  const auto change = change_of(body);
  return change ? VaultResult<void>::success() : VaultResult<void>::failure(change.error());
}

const CaseRecord* CustodyState::find_case(std::string_view case_id) const {
  return find_in(cases_, case_id);
}

const Hold* CustodyState::hold(std::string_view custody_id) const {
  const auto found = std::ranges::find(holds_, custody_id, &Hold::custody_id);
  return found == holds_.end() ? nullptr : &*found;
}

bool CustodyState::admits(const AttemptKey& attempt, const AccessMark& access) const {
  if (attempts_.contains(attempt)) {
    return false;
  }
  if (const auto* known = find_in(accesses_, attempt.first); known != nullptr && *known != access) {
    return false;
  }
  const auto* owner = find_in(keys_, std::pair{access.service_id, access.idempotency_key});
  return owner == nullptr || *owner == attempt.first;
}

const AccessMark* CustodyState::access(std::string_view access_id) const {
  return find_in(accesses_, access_id);
}

const ReleaseMark* CustodyState::attempt(const AttemptKey& attempt) const {
  const auto* found = find_in(attempts_, attempt);
  return found == nullptr ? nullptr : &found->release;
}

std::uint64_t CustodyState::removed_ends(const Sha256Digest& hash) const {
  const auto* found = find_in(removed_ends_, hash);
  return found == nullptr ? 0 : *found;
}

std::vector<std::uint64_t> CustodyState::records_of_evidence(std::string_view evidence_id,
                                                             std::string_view case_id) const {
  std::vector<std::uint64_t> positions;
  const auto* attempts = find_in(attempts_by_evidence_, evidence_id);
  if (attempts == nullptr) {
    return positions;
  }
  for (const auto& attempt : *attempts) {
    const auto* mark = access(attempt.first);
    if (!case_id.empty() && (mark == nullptr || mark->case_id != case_id)) {
      continue;
    }
    if (const auto* found = find_in(attempts_, attempt)) {
      std::ranges::copy(found->records, std::back_inserter(positions));
    }
  }
  std::ranges::sort(positions);
  return positions;
}

std::vector<std::uint64_t> CustodyState::records_of_object(const Sha256Digest& hash) const {
  const auto* found = find_in(records_by_object_, hash);
  return found == nullptr ? std::vector<std::uint64_t>{} : *found;
}

}  // namespace agentforge::forensics
