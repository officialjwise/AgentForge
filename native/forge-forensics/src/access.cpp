#include "agentforge/forensics/access.hpp"

#include <algorithm>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "access_reads.hpp"
#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/access/scope_registration.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/custody.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/release.hpp"
#include "agentforge/forensics/retention.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
using access::AccessErrorCode;
using access::AccessRefusal;
using evidence::JsonValue;

constexpr std::string_view kAccess = "access";
constexpr std::string_view kOtherTenant = "the request was signed for another tenant";

/// What the development tool asks is for the tenant whose store it opened.
[[nodiscard]] bool is_for(const TenantStore& store, const AccessContext& context) {
  return !context.caller.has_value() || context.caller->tenant_id == store.tenant_id();
}

[[nodiscard]] JsonValue text_or_null(const std::optional<std::string>& text) {
  return text.has_value() && !text->empty() ? JsonValue(*text) : JsonValue(nullptr);
}
[[nodiscard]] JsonValue time_or_null(const std::optional<evidence::UtcTime>& time) {
  return time.has_value() ? JsonValue(evidence::format_utc(*time)) : JsonValue(nullptr);
}

[[nodiscard]] AccessRefusal refusal(AccessErrorCode code, std::string detail) {
  return {.code = code, .detail = std::move(detail), .registered_scope_version = std::nullopt};
}

/// One scope version, as a request or the registry of cases names it.
struct ScopeReference {
  std::uint64_t version = 0;
  evidence::Sha256Digest digest;
};

/// What an access record says beyond its phase. All unset: a release, or its refusal.
struct AccessDetails {
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  std::optional<AttemptKey> target{};
  /// Set: the control plane states it.
  std::optional<evidence::UtcTime> occurred_at{};
  std::optional<std::string> access_kind{};
  std::optional<std::vector<std::string>> evidence_ids{};
  // NOLINTEND(readability-redundant-member-init)

  [[nodiscard]] JsonValue to_json() const {
    JsonValue ids(nullptr);
    if (evidence_ids.has_value()) {
      evidence::JsonArray items;
      for (const auto& evidence_id : *evidence_ids) {
        items.emplace_back(evidence_id);
      }
      ids = std::move(items);
    }
    return JsonValue::object(
        {{"target_access_id", target.has_value() ? JsonValue(target->first) : JsonValue(nullptr)},
         {"target_attempt", target.has_value() ? JsonValue(target->second) : JsonValue(nullptr)},
         {"stated_by", occurred_at.has_value() ? "control_plane" : "vault"},
         {"access_kind", text_or_null(access_kind)},
         {"occurred_at_utc", time_or_null(occurred_at)},
         {"evidence_ids", std::move(ids)}});
  }
};

/// One call from its checks to its custody record. The tenant's lock is held for its whole life.
class ServedCall {
 public:
  ServedCall(TenantStore& store, const AccessOptions& options, const AccessContext& context)
      : store_(&store),
        options_(&options),
        context_(&context),
        began_at_(store.vault().sources().clock->now_utc()),
        deadline_(evidence::add_seconds(context.received_at_utc.value_or(began_at_),
                                        options.deadline_seconds)),
        of_case_(store.custody().state().find_case(context.case_id)) {
    if (context.caller.has_value()) {
      scope_ = {.version = context.caller->scope_version, .digest = context.caller->scope_digest};
    } else if (of_case_ != nullptr) {
      const auto& last = of_case_->registered.versions.back();
      scope_ = {.version = last.version, .digest = last.digest};
    }
  }

  // ---- The operations, one overload for each query --------------------------------------------

  [[nodiscard]] AccessAnswer operator()(const access::EvidenceListQuery& query) {
    return read([&query](const ReadView& view) { return list_evidence(view, query); });
  }
  [[nodiscard]] AccessAnswer operator()(const access::EvidenceGetQuery& query) {
    return read([&query](const ReadView& view) { return get_evidence(view, query); });
  }
  [[nodiscard]] AccessAnswer operator()(const access::CustodyHistoryQuery& query) {
    return read([&query](const ReadView& view) { return custody_history(view, query); });
  }

  [[nodiscard]] AccessAnswer operator()(const access::CaseScopeRegisterQuery& query) {
    const auto& proposed = query.case_scope;
    const auto digest = access::case_scope_digest(proposed);
    if (!digest || proposed.tenant_id != store_->tenant_id() ||
        proposed.case_id != context_->case_id ||
        (context_->caller.has_value() &&
         (!scope_.has_value() || scope_->version != proposed.scope_version ||
          scope_->digest != digest.value()))) {
      return refuse(refusal(AccessErrorCode::request_invalid, "not the scope the request names"));
    }
    scope_ = {.version = proposed.scope_version, .digest = digest.value()};
    std::unique_ptr<FileLock> cases;
    std::optional<access::RegisteredCase> elsewhere;
    if (of_case_ == nullptr) {
      // Held until the case is registered, so that two tenants never get one identifier.
      auto lock = store_->vault().lock_cases();
      if (!lock) {
        return unrecorded(refusal_of(lock.error()));
      }
      cases = std::move(lock).value();
      auto found = find_elsewhere(proposed.case_id);
      if (!found) {
        return unrecorded(refusal_of(found.error()));
      }
      elsewhere = std::move(found).value();
    }
    const access::RegisteredCase* existing = nullptr;
    if (of_case_ != nullptr) {
      existing = &of_case_->registered;
    } else if (elsewhere.has_value()) {
      existing = &*elsewhere;
    }
    auto decision =
        access::decide_registration(existing, proposed, digest.value(), query.resolution);
    switch (decision.action) {
      case access::RegistrationAction::append:
        return append_scope(query, digest.value());
      case access::RegistrationAction::acknowledge:
        return {.result = JsonValue::object({{"appended", false}, {"registered", registered()}})};
      case access::RegistrationAction::record_conflict:
        return record_conflict(std::move(decision.refusal).value_or(AccessRefusal{}));
      case access::RegistrationAction::refuse:
        break;
    }
    auto answer = refuse(std::move(decision.refusal).value_or(AccessRefusal{}));
    answer.operator_alert = decision.operator_alert;
    return answer;
  }

  [[nodiscard]] AccessAnswer operator()(const access::CaseScopeGetQuery& /*query*/) {
    if (of_case_ == nullptr) {
      return refuse(refusal(AccessErrorCode::case_not_registered, "no such case"));
    }
    evidence::JsonArray superseded;
    for (const auto& version : of_case_->registered.versions) {
      if (version.resolution.has_value() && version.resolution->superseded.has_value()) {
        const auto& range = *version.resolution->superseded;
        superseded.push_back(JsonValue::object({{"first", evidence::to_decimal(range.first)},
                                                {"last", evidence::to_decimal(range.last)}}));
      }
    }
    JsonValue conflict(nullptr);
    if (const auto& open = of_case_->conflict; open.has_value()) {
      conflict =
          JsonValue::object({{"conflict_id", open->conflict_id},
                             {"scope_version", evidence::to_decimal(open->scope_version)},
                             {"registered_digest", open->registered_digest.to_string()},
                             {"offered_digest", open->offered_digest.to_string()},
                             {"recorded_at_utc", evidence::format_utc(open->recorded_at_utc)}});
    }
    return {.result = JsonValue::object({{"registered", registered()},
                                         {"superseded", std::move(superseded)},
                                         {"open_conflict", std::move(conflict)}})};
  }

  /// Nothing leaves the vault but what its registry says about the names in the scope, so nothing
  /// is appended to custody. The answer looks at this tenant only: whether another one has a source
  /// is not looked up, and so cannot show.
  [[nodiscard]] AccessAnswer operator()(const access::CaseScopeConfirmSourcesQuery& /*query*/) {
    // First, because check_scope() lets the development tool ask without a case.
    if (of_case_ == nullptr) {
      return refuse(refusal(AccessErrorCode::case_not_registered, "no such case"));
    }
    if (auto refused = check_scope(); refused.has_value()) {
      return std::move(*refused);
    }
    const auto& registry = store_->vault().registry().state();
    evidence::JsonArray sources;
    for (const auto& source_id : of_case_->scope().source_ids) {
      sources.push_back(JsonValue::object(
          {{"source_id", source_id},
           {"enrolled", registry.ever_enrolled(store_->tenant_id(), source_id)}}));
    }
    return {.result =
                JsonValue::object({{"registered", registered()}, {"sources", std::move(sources)}})};
  }

  [[nodiscard]] AccessAnswer operator()(const access::CustodyRecordAccessQuery& query) {
    if (!context_->caller.has_value()) {
      return refuse(only_for_services());
    }
    if (auto refused = check_scope(); refused.has_value()) {
      return std::move(*refused);
    }
    for (const auto& evidence_id : query.evidence_ids) {
      const auto batch = batch_in_scope(view(), evidence_id);
      if (!batch) {
        return refuse(refusal_of(batch.error()));
      }
      if (batch.value() == nullptr) {
        return refuse(refusal(AccessErrorCode::not_found, "no such record in scope"));
      }
    }
    auto evidence_ids = query.evidence_ids;
    std::ranges::sort(evidence_ids);
    auto entry = access_entry("access_recorded", "ok",
                              {.occurred_at = query.occurred_at_utc,
                               .access_kind = query.access_kind,
                               .evidence_ids = std::move(evidence_ids)});
    entry.evidence_count = query.evidence_ids.size();
    return state_fact(std::move(entry));
  }

  [[nodiscard]] AccessAnswer operator()(const access::CustodyRecordOutcomeQuery& query) {
    if (!context_->caller.has_value()) {
      return refuse(only_for_services());
    }
    const auto& custody = store_->custody().state();
    const AttemptKey target{query.target_access_id, query.target_attempt};
    const auto* release = custody.attempt(target);
    const auto* mark = custody.access(query.target_access_id);
    if (release == nullptr || mark == nullptr || of_case_ == nullptr ||
        mark->service_id != context_->caller->service_id || mark->case_id != context_->case_id) {
      return refuse(refusal(AccessErrorCode::not_found, "no such attempt"));
    }
    if (!release->outcome_custody_id.empty()) {
      return {.result = JsonValue::object(
                  {{"recorded_custody_id", release->outcome_custody_id}, {"appended", false}})};
    }
    const auto phase = query.phase == access::ReportedPhase::release_failed ? kReleaseFailed
                                                                            : kOutcomeIndeterminate;
    return state_fact(access_entry(phase, query.outcome_code,
                                   {.target = target, .occurred_at = query.observed_at_utc}));
  }

  /// The attempt or its idempotency key was used before. Nothing is added to the custody ledger,
  /// which holds the first use.
  [[nodiscard]] bool is_replay() const {
    return !store_->custody().state().admits(
        {context_->access_id, context_->attempt},
        {.service_id = context_->caller.has_value() ? context_->caller->service_id : std::string(),
         .idempotency_key = context_->idempotency_key,
         .case_id = context_->case_id,
         .operation = context_->operation,
         .query_hash = context_->query_hash});
  }

  /// A refusal that the custody ledger does not hold: in the rejection log.
  [[nodiscard]] AccessAnswer reject(AccessRefusal refused) const {
    Refusal entry;
    entry.channel = kAccessChannel;
    entry.reason = to_string(refused.code);
    if (context_->caller.has_value()) {
      entry.submitter_id = context_->caller->service_id;
    }
    entry.received_hash = context_->received_hash;
    entry.received_bytes = context_->received_bytes;
    entry.detail = refused.detail;
    if (const auto recorded = store_->rejections().record(entry, now()); !recorded) {
      store_->note_rejections_problem(recorded.error());  // The refusal stands all the same.
    }
    return unrecorded(std::move(refused));
  }

  /// An operation that this entry does not serve. Recorded as every refusal of a call is.
  [[nodiscard]] AccessAnswer not_served_here() {
    return refuse(refusal(AccessErrorCode::operation_unsupported, "this entry serves reads only"));
  }

 private:
  [[nodiscard]] static AccessAnswer unrecorded(AccessRefusal refused) {
    return {.refusal = std::move(refused)};
  }
  [[nodiscard]] static AccessRefusal only_for_services() {
    return refusal(AccessErrorCode::operation_unsupported,
                   "a statement of the control plane, which the development tool is not");
  }
  [[nodiscard]] evidence::UtcTime now() const { return store_->vault().sources().clock->now_utc(); }
  [[nodiscard]] ReadView view() const {
    return {.store = store_,
            .of_case = of_case_,
            .now = began_at_,
            .batches_per_page = options_->batches_per_page};
  }

  // ---- Records --------------------------------------------------------------------------------

  [[nodiscard]] JsonValue access_json() const {
    const auto& caller = context_->caller;
    JsonValue mfa(nullptr);
    if (caller.has_value() && caller->mfa.has_value()) {
      mfa = JsonValue::object(
          {{"fresh", caller->mfa->fresh}, {"method_class", caller->mfa->method_class}});
    }
    const auto stated = [&caller](const std::string& text) {
      return caller.has_value() ? JsonValue(text) : JsonValue(nullptr);
    };
    const AttestedCaller none;
    const auto& known = caller.has_value() ? *caller : none;
    return JsonValue::object({
        {"access_id", context_->access_id},
        {"idempotency_key", context_->idempotency_key},
        {"attempt", context_->attempt},
        {"operation", context_->operation},
        {"service_id", stated(known.service_id)},
        {"session_ref", text_or_null(known.session_ref)},
        {"client_id", stated(known.client_id)},
        {"auth_time_utc", time_or_null(known.auth_time_utc)},
        {"mfa", std::move(mfa)},
        {"decision_id", stated(known.decision.decision_id)},
        {"decision_policy_version", stated(known.decision.policy_version)},
        {"correlation_id", stated(known.correlation_id)},
        {"scope_version", scope_.has_value() ? JsonValue(evidence::to_decimal(scope_->version))
                                             : JsonValue(nullptr)},
        {"scope_digest",
         scope_.has_value() ? JsonValue(scope_->digest.to_string()) : JsonValue(nullptr)},
        {"query_hash", context_->query_hash.to_string()},
    });
  }
  [[nodiscard]] CustodyEntry entry_of(std::string_view action, std::string_view outcome) const {
    CustodyEntry entry;
    entry.action = action;
    entry.actor = context_->actor;
    entry.case_id = context_->case_id;
    entry.purpose = purpose();
    entry.reason = context_->reason;
    if (context_->caller.has_value()) {
      entry.approval_id = context_->caller->decision.approval_id.value_or("");
    }
    entry.outcome_code = outcome;
    entry.access = access_json();
    return entry;
  }
  [[nodiscard]] CustodyEntry access_entry(std::string_view phase, std::string_view outcome,
                                          const AccessDetails& details = {}) const {
    auto entry = entry_of(kAccess, outcome);
    entry.phase = phase;
    entry.details = details.to_json();
    return entry;
  }
  [[nodiscard]] std::string purpose() const {
    return context_->purpose.empty() && of_case_ != nullptr ? of_case_->scope().purpose
                                                            : context_->purpose;
  }

  /// Durable when it returns. An error means that nothing may be released or acknowledged.
  [[nodiscard]] VaultResult<StoredEntry> append(CustodyEntry entry) {
    auto stored = store_->custody().append({std::move(entry)});
    return stored ? VaultResult<StoredEntry>::success(std::move(stored).value().front())
                  : VaultResult<StoredEntry>::failure(stored.error());
  }
  /// The custody ledger did not take a record.
  [[nodiscard]] static AccessAnswer without_custody(const VaultError& error) {
    const bool own_mistake = error.code == VaultErrorCode::invalid_argument;
    return unrecorded(refusal(
        own_mistake ? AccessErrorCode::internal_error : AccessErrorCode::custody_unavailable,
        std::string(to_string(error.code)) + ": " + error.detail));
  }

  /// The refusal of an authenticated request is a custody record. Of a case the tenant does not
  /// have there is no custody, so that one goes to the rejection log.
  [[nodiscard]] AccessAnswer refuse(AccessRefusal refused) {
    if (of_case_ == nullptr && !context_->case_id.empty()) {
      return reject(std::move(refused));
    }
    const auto stored = append(access_entry("release_refused", to_string(refused.code)));
    if (!stored) {
      return without_custody(stored.error());
    }
    return {.refusal = std::move(refused), .custody_id = custody_id_of(stored.value().entry)};
  }

  /// A statement of the control plane becomes a record. Like a read, a statement that comes to
  /// this point after the time limit of its call is refused, and the refusal is recorded.
  [[nodiscard]] AccessAnswer state_fact(CustodyEntry entry) {
    if (deadline_ <= now()) {
      return refuse(refusal(AccessErrorCode::limit_exceeded, "the call took too long"));
    }
    const auto stored = append(std::move(entry));
    if (!stored) {
      return without_custody(stored.error());
    }
    auto custody_id = custody_id_of(stored.value().entry);
    auto result = JsonValue::object({{"recorded_custody_id", custody_id}, {"appended", true}});
    return {.custody_id = std::move(custody_id), .result = std::move(result)};
  }

  // ---- Reads ----------------------------------------------------------------------------------

  /// Set: the scope the request was authorized against is not the registered one, or there is
  /// none, and this is the answer.
  [[nodiscard]] std::optional<AccessAnswer> check_scope() {
    if (context_->case_id.empty()) {
      if (!context_->caller.has_value() && !context_->reason.empty()) {
        return std::nullopt;
      }
      return refuse(refusal(context_->caller.has_value() ? AccessErrorCode::request_invalid
                                                         : AccessErrorCode::reason_required,
                            "an access without a case"));
    }
    const auto reference = scope_.value_or(ScopeReference{});
    auto check = access::check_request_scope(of_case_ == nullptr ? nullptr : &of_case_->registered,
                                             store_->tenant_id(), reference.version,
                                             reference.digest, purpose());
    if (!check.refusal.has_value()) {
      return std::nullopt;
    }
    return check.record_conflict ? record_conflict(std::move(*check.refusal))
                                 : refuse(std::move(*check.refusal));
  }

  template <typename Read>
  [[nodiscard]] AccessAnswer read(const Read& find) {
    if (auto refused = check_scope(); refused.has_value()) {
      return std::move(*refused);
    }
    auto found = find(view());
    if (!found) {
      return refuse(found.error());
    }
    // A program that stays open looks at the files once more. What was read lies between two
    // looks under one lock, and an attempt is recorded only for what was shown to be intact.
    if (options_->still_intact) {
      if (auto intact = options_->still_intact(*store_); !intact) {
        return unrecorded(refusal_of(intact.error()));
      }
    }
    if (deadline_ <= now()) {
      return refuse(refusal(AccessErrorCode::limit_exceeded, "the call took too long"));
    }
    auto& data = found.value();
    auto entry = access_entry("release_attempted", "", {.evidence_ids = data.evidence_ids});
    if (data.evidence_ids.has_value()) {
      entry.evidence_count = data.evidence_ids->size();
    }
    const auto stored = append(std::move(entry));
    if (!stored) {
      return without_custody(stored.error());
    }
    return {.custody_id = custody_id_of(stored.value().entry),
            .result = std::move(data.result),
            .release_until = deadline_,
            .release_position = stored.value().entry.position};
  }

  // ---- Cases ----------------------------------------------------------------------------------

  [[nodiscard]] JsonValue registered() const {
    const auto& last = of_case_->registered.versions.back();
    return JsonValue::object(
        {{"scope_version", evidence::to_decimal(last.version)},
         {"scope_digest", last.digest.to_string()},
         {"status", to_string(last.status)},
         {"registered_at_utc", evidence::format_utc(of_case_->versions.back().registered_at_utc)}});
  }

  /// The case as another tenant of the vault holds it. An error when one of the other custody
  /// ledgers cannot be read: then the vault does not know.
  [[nodiscard]] VaultResult<std::optional<access::RegisteredCase>> find_elsewhere(
      const std::string& case_id) const {
    using Answer = VaultResult<std::optional<access::RegisteredCase>>;
    const auto& vault = store_->vault();
    for (const auto& tenant_id : vault.registry().state().tenants()) {
      if (tenant_id == store_->tenant_id()) {
        continue;
      }
      const auto custody = vault.open_custody(tenant_id);
      if (!custody) {
        return Answer::failure(custody.error());
      }
      if (const auto* found = custody.value()->state().find_case(case_id); found != nullptr) {
        return Answer::success(found->registered);
      }
    }
    return Answer::success(std::nullopt);
  }

  [[nodiscard]] AccessAnswer append_scope(const access::CaseScopeRegisterQuery& query,
                                          const evidence::Sha256Digest& digest) {
    JsonValue resolution(nullptr);
    if (const auto& stated = query.resolution; stated.has_value()) {
      JsonValue superseded(nullptr);
      if (stated->superseded.has_value()) {
        superseded = JsonValue::object({{"first", evidence::to_decimal(stated->superseded->first)},
                                        {"last", evidence::to_decimal(stated->superseded->last)}});
      }
      resolution = JsonValue::object({{"conflict_id", stated->conflict_id},
                                      {"superseded", std::move(superseded)},
                                      {"decision_id", stated->decision_id}});
    }
    auto entry = entry_of("case_scope_registered", "ok");
    if (entry.purpose.empty()) {
      entry.purpose = query.case_scope.purpose;
    }
    entry.details = JsonValue::object({{"scope_digest", digest.to_string()},
                                       {"case_scope", case_scope_to_json(query.case_scope)},
                                       {"resolution", std::move(resolution)}});
    // Finding out that no other tenant has the case can take long. A registration that comes to
    // this point after the time limit of its call is refused like a read, on record.
    if (deadline_ <= now()) {
      return refuse(refusal(AccessErrorCode::limit_exceeded, "the call took too long"));
    }
    const auto stored = append(std::move(entry));
    if (!stored) {
      return without_custody(stored.error());
    }
    of_case_ = store_->custody().state().find_case(context_->case_id);
    return {.custody_id = custody_id_of(stored.value().entry),
            .result = JsonValue::object({{"appended", true}, {"registered", registered()}})};
  }

  /// One version with two contents: a fact of its own, and then the refusal. From now on every
  /// read of the case is refused.
  [[nodiscard]] AccessAnswer record_conflict(AccessRefusal refused) {
    auto conflict_id = new_id(*store_->vault().sources().ids, kConflictIdPrefix);
    if (!conflict_id) {
      return without_custody(conflict_id.error());
    }
    const auto& last = of_case_->registered.versions.back();
    const auto offered = scope_.value_or(ScopeReference{});
    auto entry = entry_of("case_scope_conflict", to_string(refused.code));
    entry.details = JsonValue::object({{"conflict_id", std::move(conflict_id).value()},
                                       {"scope_version", evidence::to_decimal(last.version)},
                                       {"registered_digest", last.digest.to_string()},
                                       {"offered_digest", offered.digest.to_string()}});
    if (const auto stored = append(std::move(entry)); !stored) {
      return without_custody(stored.error());
    }
    return refuse(std::move(refused));
  }

  TenantStore* store_;
  const AccessOptions* options_;
  const AccessContext* context_;
  evidence::UtcTime began_at_;
  evidence::UtcTime deadline_;
  /// Null: the tenant has no such case, or the call names none.
  const CaseRecord* of_case_;
  /// What the request was authorized against; for the development tool what is registered.
  std::optional<ScopeReference> scope_;
};

}  // namespace

VaultResult<AccessCall> attested_call(const access::VerifiedAccessRequest& verified,
                                      std::string_view document) {
  const auto hash = object_hash(evidence::as_bytes(document));
  if (!hash) {
    return VaultResult<AccessCall>::failure(hash.error());
  }
  const auto& request = verified.request;
  const auto& principal = request.principal;
  const bool person = principal.type == access::PrincipalType::user;
  return VaultResult<AccessCall>::success(
      {.context = {.operation = request.operation,
                   .access_id = request.access_id,
                   .idempotency_key = request.idempotency_key,
                   .attempt = request.attempt,
                   .actor = {.type = person ? ActorType::user : ActorType::service,
                             .id = principal.id,
                             .authentication = std::string(kControlPlaneAttested)},
                   .case_id = request.case_id,
                   .purpose = request.purpose,
                   .reason = request.reason.value_or(""),
                   .query_hash = request.query_hash,
                   .caller = AttestedCaller{.service_id = request.service_id,
                                            .tenant_id = request.tenant_id,
                                            .session_ref = principal.session_ref,
                                            .client_id = principal.client_id,
                                            .auth_time_utc = principal.auth_time_utc,
                                            .mfa = principal.mfa,
                                            .decision = request.decision,
                                            .correlation_id = request.correlation_id,
                                            .scope_version = request.scope_version,
                                            .scope_digest = request.scope_digest},
                   .received_hash = hash.value(),
                   .received_bytes = document.size()},
       .query = verified.query});
}

evidence::Result<AccessCall, AccessRefusal> development_call(const Vault& vault,
                                                             const DevelopmentRequest& request) {
  using Call = evidence::Result<AccessCall, AccessRefusal>;
  auto query = access::decode_access_query(request.operation, request.query);
  if (!query.has_value()) {
    return Call::failure(refusal(AccessErrorCode::operation_unsupported, "an unknown operation"));
  }
  const auto query_hash = access::access_query_hash(request.query);
  if (!*query || !query_hash) {
    return Call::failure(
        refusal(AccessErrorCode::request_invalid, "not a query of this operation"));
  }
  if (!request.reason.empty() && !is_valid_reason(request.reason)) {
    return Call::failure(refusal(AccessErrorCode::request_invalid, "reason"));
  }
  const auto access_id = new_id(*vault.sources().ids, kAccessIdPrefix);
  if (!access_id) {
    return Call::failure(refusal_of(access_id.error()));
  }
  return Call::success({.context = {.operation = request.operation,
                                    .access_id = access_id.value(),
                                    .idempotency_key = access_id.value(),
                                    .attempt = 1,
                                    .actor = vault.tool_user(),
                                    .case_id = request.case_id,
                                    .purpose = {},
                                    .reason = request.reason,
                                    .query_hash = query_hash.value()},
                        .query = std::move(*query).value()});
}

access::AccessRefusal refusal_of(const VaultError& error) {
  const auto answer = [&error] {
    switch (error.code) {
      case VaultErrorCode::lock_timeout:
        return AccessErrorCode::lock_timeout;
      case VaultErrorCode::vault_format_unsupported:
        return AccessErrorCode::vault_format_unsupported;
      case VaultErrorCode::writer_stopped:
        return AccessErrorCode::custody_unavailable;
      case VaultErrorCode::log_corrupt:
      case VaultErrorCode::log_truncated:
      case VaultErrorCode::log_tail_damaged:
      case VaultErrorCode::log_changed:
      case VaultErrorCode::registry_invalid:
      case VaultErrorCode::recovery_needed:
      case VaultErrorCode::anchor_invalid:
      case VaultErrorCode::vault_incomplete:
      case VaultErrorCode::vault_format_invalid:
      case VaultErrorCode::config_invalid:
      case VaultErrorCode::keystore_invalid:
        return AccessErrorCode::vault_unverified;
      default:
        return AccessErrorCode::internal_error;
    }
  }();
  return {.code = answer,
          .detail = std::string(to_string(error.code)) + ": " + error.detail,
          .registered_scope_version = std::nullopt};
}

JsonValue access_response(const AccessContext& context, const AccessAnswer& answer) {
  JsonValue error(nullptr);
  if (const auto& refused = answer.refusal; refused.has_value()) {
    const auto& version = refused->registered_scope_version;
    error = JsonValue::object(
        {{"code", to_string(refused->code)},
         {"registered_scope_version",
          version.has_value() ? JsonValue(evidence::to_decimal(*version)) : JsonValue(nullptr)}});
  }
  return JsonValue::object({{"access_response_version", "1"},
                            {"access_id", context.access_id},
                            {"attempt", context.attempt},
                            {"operation", context.operation},
                            {"status", answer.refusal.has_value() ? "refused" : "served"},
                            {"custody_id", text_or_null(answer.custody_id)},
                            {"error", std::move(error)},
                            {"result", answer.result}});
}

VaultResult<std::string> encode_access_response(const AccessContext& context,
                                                const AccessAnswer& answer) {
  auto text = evidence::canonicalize(access_response(context, answer));
  if (!text || text.value().size() >= kMaxResponseBytes) {
    return vault_fail<std::string>(VaultErrorCode::internal_error, "a response that is too large");
  }
  text.value() += '\n';
  return VaultResult<std::string>::success(std::move(text).value());
}

namespace {

/// Kind read or state in operations.json: nothing but a custody record of the read is appended.
[[nodiscard]] bool only_reads(const access::AccessQuery& query) noexcept {
  return std::holds_alternative<access::EvidenceListQuery>(query) ||
         std::holds_alternative<access::EvidenceGetQuery>(query) ||
         std::holds_alternative<access::CustodyHistoryQuery>(query) ||
         std::holds_alternative<access::CaseScopeGetQuery>(query) ||
         std::holds_alternative<access::CaseScopeConfirmSourcesQuery>(query);
}

}  // namespace

AccessAnswer EvidenceAccess::serve(const AccessCall& call) {
  const auto unavailable = [](const VaultError& error) {
    return AccessAnswer{.refusal = refusal_of(error)};
  };
  if (!is_for(*store_, call.context)) {
    return {.refusal = refusal(AccessErrorCode::internal_error, std::string(kOtherTenant))};
  }
  const auto lock = store_->lock_current();
  if (!lock) {
    return unavailable(lock.error());
  }
  // What another process wrote may not have been flushed yet, and nothing leaves the vault that a
  // power failure could still take back.
  if (const auto& log = store_->ledger().log(); log.synced_head() != log.head()) {
    if (auto synced = store_->ledger().sync(); !synced) {
      return unavailable(synced.error());
    }
  }
  if (options_.still_intact) {
    if (auto intact = options_.still_intact(*store_); !intact) {
      return unavailable(intact.error());
    }
  }
  ServedCall served(*store_, options_, call.context);
  if (served.is_replay()) {
    return served.reject(
        refusal(AccessErrorCode::request_replayed, "the attempt or its key was used before"));
  }
  if (options_.reads_only && !only_reads(call.query)) {
    return served.not_served_here();
  }
  return std::visit(served, call.query);
}

VaultResult<bool> EvidenceAccess::finish(const AccessContext& context, const AccessAnswer& answer,
                                         std::string_view failure) {
  if (!answer.release_until.has_value()) {
    return VaultResult<bool>::success(!answer.refusal.has_value() && failure.empty());
  }
  if (!is_for(*store_, context)) {
    return vault_fail<bool>(VaultErrorCode::invalid_argument, std::string(kOtherTenant));
  }
  const auto lock = store_->lock_current();
  if (!lock) {
    return VaultResult<bool>::failure(lock.error());
  }
  if (failure.empty() && store_->vault().sources().clock->now_utc() >= *answer.release_until) {
    // All of the answer was written, and only then was it too late. The caller is told to discard
    // it, and the record must not read as if nothing had left the vault.
    failure = kSentAfterDeadline;
  }
  const bool completed = failure.empty();
  const auto recorded = record_outcome(*store_, answer.release_position,
                                       completed ? kReleaseCompleted : kReleaseFailed,
                                       completed ? "ok" : failure, context.actor);
  return recorded ? VaultResult<bool>::success(completed)
                  : VaultResult<bool>::failure(recorded.error());
}

}  // namespace agentforge::forensics
