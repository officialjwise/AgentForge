// What belongs to a case: case create, case change, query, hold place, hold release and export.

#include <algorithm>
#include <array>
#include <utility>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/forensics/access.hpp"
#include "agentforge/forensics/custody_state.hpp"
#include "agentforge/forensics/export.hpp"
#include "agentforge/forensics/retention.hpp"
#include "command.hpp"
#include "release_to.hpp"

namespace agentforge::forensics::cli {
namespace {

using evidence::JsonValue;
using evidence::to_decimal;
using evidence::access::CaseScope;
using evidence::access::CaseStatus;
using evidence::exports::ExportMode;

constexpr std::string_view kCaseIdPrefix = "case";
/// Removes a bound of a scope.
constexpr std::string_view kNoBound = "none";

// ---- case create, case change ---------------------------------------------------------------

/// Registers `scope` as the control plane would, through the same checks.
[[nodiscard]] Outcome register_scope(const Invocation& run, TenantStore& store,
                                     const CaseScope& scope) {
  const auto document = evidence::access::case_scope_to_json(scope);
  const auto call = development_call(
      store.vault(),
      {.operation = "case_scope.register",
       .case_id = scope.case_id,
       .reason = run.arguments->text("--reason"),
       .query = JsonValue::object({{"case_scope", document}, {"resolution", nullptr}})});
  if (!call) {
    return refuse_usage("the scope: " + call.error().detail);
  }
  EvidenceAccess access(store);
  const auto answer = access.serve(call.value());
  if (answer.operator_alert) {
    warn_of_foreign_case(*run.err);
  }
  const auto& refused = answer.refusal;
  return done(JsonValue::object({{"registered", !refused.has_value()},
                                 {"case_scope", document},
                                 {"response", access_response(call.value().context, answer)}}),
              refused.has_value() ? status_of(refused->code) : ToolStatus::ok);
}

/// --source, --from and --until over what `scope` has.
[[nodiscard]] VaultResult<void> read_bounds(const Arguments& arguments, CaseScope& scope) {
  if (arguments.has("--source")) {
    scope.source_ids = arguments.all("--source");
    std::ranges::sort(scope.source_ids);
    const auto repeated = std::ranges::unique(scope.source_ids);
    scope.source_ids.erase(repeated.begin(), repeated.end());
  }
  for (const auto& [name, bound] : {std::pair{"--from", &scope.ingest_from_utc},
                                    std::pair{"--until", &scope.ingest_until_utc}}) {
    if (arguments.text(name) == kNoBound) {
      bound->reset();
      continue;
    }
    const auto time = time_option(arguments, name);
    if (!time) {
      return VaultResult<void>::failure(time.error());
    }
    if (time.value().has_value()) {
      *bound = time.value();
    }
  }
  return VaultResult<void>::success();
}

[[nodiscard]] Outcome case_create(const Invocation& run) {
  const auto& arguments = *run.arguments;
  const auto purpose = arguments.required("--purpose");
  if (!purpose) {
    return fail(purpose);
  }
  CaseScope scope;
  scope.scope_version = 1;
  scope.status = CaseStatus::open;
  scope.purpose = purpose.value();
  scope.case_id = arguments.text("--case");
  if (scope.case_id.empty()) {
    auto case_id = new_id(*run.sources.ids, kCaseIdPrefix);
    if (!case_id) {
      return fail(case_id);
    }
    scope.case_id = std::move(case_id).value();
  }
  if (const auto bounds = read_bounds(arguments, scope); !bounds) {
    return fail(bounds);
  }
  const auto opened = open_tenant(run);
  if (!opened) {
    return fail(opened);
  }
  scope.tenant_id = opened.value().store->tenant_id();
  return register_scope(run, *opened.value().store, scope);
}

[[nodiscard]] Outcome case_change(const Invocation& run) {
  constexpr std::array kStatuses{CaseStatus::open, CaseStatus::closed, CaseStatus::revoked};
  const auto& arguments = *run.arguments;
  const auto case_id = arguments.required("--case");
  if (!case_id) {
    return fail(case_id);
  }
  const auto opened = open_tenant(run);
  if (!opened) {
    return fail(opened);
  }
  auto& store = *opened.value().store;
  const auto* const held = store.custody().state().find_case(case_id.value());
  if (held == nullptr) {
    return vault_fail<CommandResult>(VaultErrorCode::not_registered,
                                     "this tenant has no such case");
  }
  auto scope = held->scope();
  ++scope.scope_version;
  scope.purpose = arguments.text("--purpose", scope.purpose);
  if (arguments.has("--status")) {
    const auto* const status =
        std::ranges::find(kStatuses, arguments.text("--status"),
                          [](CaseStatus one) { return evidence::access::to_string(one); });
    if (status == kStatuses.end()) {
      return refuse_usage("--status must be open, closed or revoked");
    }
    scope.status = *status;
  }
  if (const auto bounds = read_bounds(arguments, scope); !bounds) {
    return fail(bounds);
  }
  return register_scope(run, store, scope);
}

// ---- query ----------------------------------------------------------------------------------

/// The members of the operation's query that say "no filter, first page". What the user states
/// replaces them.
[[nodiscard]] JsonValue whole_query(std::string_view operation) {
  constexpr std::int64_t kLargestPage = 100;
  if (operation == "evidence.list") {
    return JsonValue::object({{"limit", kLargestPage},
                              {"cursor", nullptr},
                              {"source_ids", nullptr},
                              {"event_types", nullptr},
                              {"ingest_from_utc", nullptr},
                              {"ingest_until_utc", nullptr}});
  }
  if (operation == "custody.history") {
    return JsonValue::object(
        {{"limit", kLargestPage}, {"cursor", nullptr}, {"evidence_id", nullptr}});
  }
  return JsonValue::object({});
}

[[nodiscard]] Outcome query(const Invocation& run) {
  const auto& arguments = *run.arguments;
  const auto operation = arguments.required("--operation");
  if (!operation) {
    return fail(operation);
  }
  const auto stated = parse_input(arguments.text("--query", "{}"), "--query");
  if (!stated) {
    return fail(stated);
  }
  const auto* const members = stated.value().if_object();
  if (members == nullptr) {
    return refuse_usage("--query must be a JSON object");
  }
  auto asked = whole_query(operation.value());
  for (const auto& member : *members) {
    asked.set(member.name, member.value);
  }
  const auto opened = open_tenant(run);
  if (!opened) {
    if (opened.error().code == VaultErrorCode::lock_timeout) {
      // Another program holds a lock of the vault. The answer is a refusal document, as a service
      // gets it, and not only a line for a person.
      return Outcome::success({.status = refuse_to(refusal_of(opened.error()), *run.out, *run.err),
                               .document = std::nullopt});
    }
    return fail(opened);
  }
  auto& store = *opened.value().store;
  const auto call = development_call(store.vault(), {.operation = operation.value(),
                                                     .case_id = arguments.text("--case"),
                                                     .reason = arguments.text("--reason"),
                                                     .query = std::move(asked)});
  if (!call) {
    return refuse_usage(call.error().detail);
  }
  EvidenceAccess access(store);
  return Outcome::success(
      {.status = serve_to(access, call.value(), *run.sources.clock, *run.out, *run.err),
       .document = std::nullopt});
}

// ---- hold place, hold release ---------------------------------------------------------------

[[nodiscard]] Outcome hold_place(const Invocation& run) {
  const auto case_id = run.arguments->required("--case");
  const auto reason = run.arguments->required("--reason");
  for (const auto* value : {&case_id, &reason}) {
    if (!*value) {
      return fail(*value);
    }
  }
  const auto opened = open_tenant(run);
  if (!opened) {
    return fail(opened);
  }
  auto& store = *opened.value().store;
  const auto hold = place_hold(store, case_id.value(), reason.value(), store.vault().tool_user());
  return hold ? done(JsonValue::object({{"hold_id", hold.value()}, {"case_id", case_id.value()}}))
              : fail(hold);
}

[[nodiscard]] Outcome hold_release(const Invocation& run) {
  const auto hold = run.arguments->required("--hold");
  const auto approval = run.arguments->required("--approval");
  const auto reason = run.arguments->required("--reason");
  for (const auto* value : {&hold, &approval, &reason}) {
    if (!*value) {
      return fail(*value);
    }
  }
  const auto opened = open_tenant(run);
  if (!opened) {
    return fail(opened);
  }
  auto& store = *opened.value().store;
  const auto released = release_hold(store, hold.value(), reason.value(), approval.value(),
                                     store.vault().tool_user());
  return released ? done(JsonValue::object(
                        {{"hold_id", hold.value()}, {"custody_id", released.value()}}))
                  : fail(released);
}

// ---- export ---------------------------------------------------------------------------------

[[nodiscard]] Outcome export_run(const Invocation& run) {
  constexpr std::array kModes{ExportMode::redacted, ExportMode::full};
  const auto& arguments = *run.arguments;
  const auto case_id = arguments.required("--case");
  const auto output = arguments.required("--output");
  const auto reason = arguments.required("--reason");
  for (const auto* value : {&case_id, &output, &reason}) {
    if (!*value) {
      return fail(*value);
    }
  }
  const auto* const mode =
      std::ranges::find(kModes, arguments.text("--mode", "redacted"),
                        [](ExportMode one) { return evidence::exports::to_string(one); });
  if (mode == kModes.end()) {
    return refuse_usage("--mode must be redacted or full");
  }
  const auto opened = open_tenant(run);
  if (!opened) {
    return fail(opened);
  }
  auto& store = *opened.value().store;
  const auto outcome = export_case(store,
                                   {.case_id = case_id.value(),
                                    .mode = *mode,
                                    .evidence_ids = arguments.all("--evidence"),
                                    .reason = reason.value(),
                                    .approval_id = arguments.text("--approval"),
                                    .directory = output.value()},
                                   store.vault().tool_user());
  if (!outcome) {
    return fail(outcome);
  }
  const auto& result = outcome.value();
  if (!result.refusal.empty()) {
    return done(JsonValue::object({{"exported", false},
                                   {"refusal", result.refusal},
                                   {"custody_id", text_or_null(result.custody_id)}}),
                result.refusal == "limit_exceeded" ? ToolStatus::vault : ToolStatus::refused);
  }
  // "Redacted" speaks of the evidence records alone. Whoever passes the bundle on is told here, in
  // the answer and on standard error, what the manifest says in not_redacted: the custody records
  // and the manifest's own names are as they were given.
  const auto parts = evidence::exports::parts_not_redacted();
  *run.err << kEvidenceToolName
           << ": WARNING: the custody records in this bundle and the actor, purpose, reason and "
              "approval in its manifest are not redacted"
           << (*mode == ExportMode::redacted ? ", although the export is" : "")
           << ". They name people and reasons as they were given. For development with synthetic "
              "data only.\n";
  return done(JsonValue::object({{"exported", true},
                                 {"mode", std::string(evidence::exports::to_string(*mode))},
                                 {"not_redacted", evidence::JsonArray(parts.begin(), parts.end())},
                                 {"export_id", result.export_id},
                                 {"custody_id", result.custody_id},
                                 {"directory", result.directory},
                                 {"manifest_hash", result.manifest_hash.to_string()},
                                 {"records", to_decimal(result.evidence_count)},
                                 {"batches", to_decimal(result.batch_count)}}));
}

}  // namespace

std::vector<Command> case_commands() {
  return {
      {.name = "case create",
       .known = {.options = {"--tenant", "--case", "--purpose", "--from", "--until", "--reason"},
                 .repeated = {"--source"},
                 .flags = {}},
       .run = case_create,
       .options = "--tenant tnt_ID --purpose CODE --source ID [--source ID ...]\n"
                  "      [--from TIME] [--until TIME] [--case case_ID] [--reason TEXT]",
       .purpose = "Registers a case and what it covers: sources, and times of arrival."},
      {.name = "case change",
       .known = {.options = {"--tenant", "--case", "--purpose", "--from", "--until", "--status",
                             "--reason"},
                 .repeated = {"--source"},
                 .flags = {}},
       .run = case_change,
       .options = "--tenant tnt_ID --case case_ID [--source ID ...] [--from TIME|none]\n"
                  "      [--until TIME|none] [--status open|closed|revoked] [--purpose CODE]\n"
                  "      [--reason TEXT]",
       .purpose = "Registers the next version of a case's scope. Revoked is final."},
      {.name = "query",
       .known = {.options = {"--tenant", "--operation", "--query", "--case", "--reason"},
                 .repeated = {},
                 .flags = {}},
       .run = query,
       .options = "--tenant tnt_ID --operation NAME [--query JSON] (--case case_ID |\n"
                  "      --reason TEXT)",
       .purpose = "Asks as a service would (evidence-access-v1), for example with "
                  "--operation evidence.list.\n      The custody ledger records it."},
      {.name = "hold place",
       .known = {.options = {"--tenant", "--case", "--reason"}, .repeated = {}, .flags = {}},
       .run = hold_place,
       .options = "--tenant tnt_ID --case case_ID --reason TEXT",
       .purpose = "Nothing a case covers can be disposed of while a hold is in force."},
      {.name = "hold release",
       .known = {.options = {"--tenant", "--hold", "--approval", "--reason"},
                 .repeated = {},
                 .flags = {}},
       .run = hold_release,
       .options = "--tenant tnt_ID --hold cus_ID --approval apr_ID --reason TEXT",
       .purpose = "Ends one hold."},
      {.name = "export",
       .known = {.options = {"--tenant", "--case", "--output", "--mode", "--approval", "--reason"},
                 .repeated = {"--evidence"},
                 .flags = {}},
       .run = export_run,
       .options = "--tenant tnt_ID --case case_ID --output DIR --reason TEXT\n"
                  "      [--mode redacted|full] [--evidence evd_ID ...] [--approval apr_ID]",
       .purpose =
           "Writes a signed bundle to a new directory outside the vault and outside any "
           "Git working\n      tree. \"redacted\" concerns the evidence records alone: the custody "
           "records in the\n      bundle name actors and reasons as they were given."},
  };
}

}  // namespace agentforge::forensics::cli
