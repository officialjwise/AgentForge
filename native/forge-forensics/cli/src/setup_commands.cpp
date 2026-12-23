// The vault itself, who may submit to it and who may ask it: vault, policy, enroll, enrollment,
// key, service and service-key.

#include <algorithm>
#include <array>
#include <map>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/forensics/config.hpp"
#include "agentforge/forensics/enrollment.hpp"
#include "agentforge/forensics/retention_policy.hpp"
#include "agentforge/forensics/service_key.hpp"
#include "agentforge/forensics/unattributed.hpp"
#include "agentforge/forensics/vault.hpp"
#include "agentforge/sensor/tls/tls.hpp"
#include "command.hpp"

namespace agentforge::forensics::cli {
namespace {

using evidence::JsonArray;
using evidence::JsonValue;
using evidence::to_decimal;

constexpr std::string_view kUserIdPrefix = "usr";
constexpr std::string_view kTenantIdPrefix = "tnt";
constexpr std::size_t kMaxPolicyBytes = 65'536;
constexpr std::uint64_t kLongestGraceSeconds = std::uint64_t{366} * 24 * 60 * 60;
constexpr std::uint64_t kMostCheckpointEntries = 1'000'000;
constexpr std::uint64_t kLongestCheckpointSeconds = 86'400;

// ---- vault init, vault status ---------------------------------------------------------------

[[nodiscard]] VaultResult<InitRequest> read_init(const Invocation& run) {
  using Read = VaultResult<InitRequest>;
  const auto& arguments = *run.arguments;
  InitRequest request;
  auto& config = request.config;
  for (const auto& [name, target] :
       {std::pair{"--root", &request.root}, std::pair{"--keystore", &config.keystore_directory},
        std::pair{"--anchors", &config.anchor_directory}}) {
    auto value = arguments.required(name);
    if (!value) {
      return Read::failure(value.error());
    }
    *target = std::move(value).value();
  }
  config.vault_id = arguments.text("--vault-id", "dev-vault");
  config.development_actor_id = arguments.text("--actor");
  if (config.development_actor_id.empty()) {
    auto actor = new_id(*run.sources.ids, kUserIdPrefix);
    if (!actor) {
      return Read::failure(actor.error());
    }
    config.development_actor_id = std::move(actor).value();
  }
  config.accept_unsigned = arguments.has("--accept-unsigned");
  config.allow_test_keys = arguments.has("--allow-test-keys");
  const auto entries = arguments.number("--checkpoint-entries", config.checkpoint_entries, 1,
                                        kMostCheckpointEntries);
  const auto seconds = arguments.number("--checkpoint-seconds", config.checkpoint_seconds, 1,
                                        kLongestCheckpointSeconds);
  for (const auto* number : {&entries, &seconds}) {
    if (!*number) {
      return Read::failure(number->error());
    }
  }
  config.checkpoint_entries = static_cast<std::uint32_t>(entries.value());
  config.checkpoint_seconds = static_cast<std::uint32_t>(seconds.value());
  return Read::success(std::move(request));
}

[[nodiscard]] Outcome vault_init(const Invocation& run) {
  auto request = read_init(run);
  if (!request) {
    return fail(request);
  }
  const auto mode =
      run.arguments->has("--process-crash-only") ? SyncMode::process_crash_only : SyncMode::full;
  const auto files = make_posix_file_system(mode);
  const auto root = request.value().root;
  const auto created = init_vault(*files, std::move(request).value(), run.sources);
  if (!created) {
    return fail(created);
  }
  return done(
      JsonValue::object({{"root", root}, {"configuration", config_to_json(created.value())}}));
}

/// Several statuses for one number: how much of a quota is used.
[[nodiscard]] JsonValue use_of(std::uint64_t used, std::optional<std::uint64_t> quota,
                               const TenantPolicies& policies) {
  return JsonValue::object(
      {{"used", to_decimal(used)},
       {"quota", quota.has_value() ? JsonValue(to_decimal(*quota)) : JsonValue(nullptr)},
       {"level", quota.has_value() ? capacity_level(used, *quota, policies) : "no_quota"}});
}

[[nodiscard]] JsonValue counts(const std::map<std::string, std::uint64_t, std::less<>>& numbers) {
  auto object = JsonValue::object({});
  for (const auto& [name, count] : numbers) {
    object.set(name, to_decimal(count));
  }
  return object;
}

[[nodiscard]] JsonValue refusals(const RejectionLog& log) {
  return JsonValue::object(
      {{"listed", counts(log.counts().listed)}, {"summarized", counts(log.counts().summarized)}});
}

[[nodiscard]] JsonValue describe_evidence(const LedgerState& state) {
  std::uint64_t records = 0;
  std::uint64_t disposed = 0;
  for (const auto& batch : state.batches()) {
    records += batch.record_count;
    disposed += batch.disposed() ? 1U : 0U;
  }
  std::uint64_t gaps = 0;
  std::uint64_t silent = 0;
  for (const auto& [key, stream] : state.streams()) {
    gaps += stream.open_gaps.size();
    silent += stream.heartbeat_missing.has_value() ? 1U : 0U;
  }
  return JsonValue::object({
      {"batches", to_decimal(state.batches().size())},
      {"records", to_decimal(records)},
      {"originals_disposed", to_decimal(disposed)},
      {"streams", to_decimal(state.streams().size())},
      {"open_gaps", to_decimal(gaps)},
      {"conflicts", to_decimal(state.conflicts())},
      {"silent_streams", to_decimal(silent)},
      {"last_checkpoint_at", state.checkpoint().has_value()
                                 ? JsonValue(to_decimal(state.checkpoint()->position))
                                 : JsonValue(nullptr)},
  });
}

[[nodiscard]] JsonValue describe_custody(const CustodyState& state) {
  std::vector<std::string> cases;
  for (const auto& [case_id, record] : state.cases()) {
    cases.push_back(case_id);
  }
  JsonArray holds;
  for (const auto& hold : state.holds()) {
    if (!hold.released) {
      holds.push_back(
          JsonValue::object({{"custody_id", hold.custody_id}, {"case_id", hold.case_id}}));
    }
  }
  return JsonValue::object({{"records", to_decimal(state.locations().size())},
                            {"cases", strings(cases)},
                            {"holds", std::move(holds)},
                            {"exports", to_decimal(state.exports().size())},
                            {"open_releases", to_decimal(state.open_releases().size())}});
}

/// Reads the tenant as it is. Nothing is repaired: `error` says when recovery has to run first.
[[nodiscard]] JsonValue describe_tenant(Vault& vault, const std::string& tenant_id,
                                        std::uint64_t& vault_bytes,
                                        std::optional<TenantPolicies>& policies) {
  auto document = JsonValue::object({{"tenant_id", tenant_id}, {"error", JsonValue(nullptr)}});
  const auto opened = TenantStore::open(vault, tenant_id);
  if (!opened) {
    document.set("error", describe(opened.error()));
    return document;
  }
  auto& store = *opened.value();
  const auto& tenant = store.policies().tenant;
  policies = store.policies();
  vault_bytes += store.evidence_bytes();
  document.set("evidence", describe_evidence(store.ledger().state()));
  document.set("custody", describe_custody(store.custody().state()));
  document.set("refusals", refusals(store.rejections()));
  document.set("storage", use_of(store.evidence_bytes(), tenant.tenant_bytes, *policies));
  document.set("quarantine", use_of(store.quarantine_bytes(), tenant.quarantine_bytes, *policies));
  document.set("retention_policy_version", to_decimal(policies->tenant_version.version));
  return document;
}

[[nodiscard]] Outcome vault_status(const Invocation& run) {
  const auto opened = open_root_as_it_is(run);
  if (!opened) {
    return fail(opened);
  }
  auto& vault = *opened.value().vault;
  auto status = ToolStatus::ok;
  std::uint64_t bytes = 0;
  std::optional<TenantPolicies> policies;
  JsonArray tenants;
  for (const auto& tenant_id : vault.registry().state().tenants()) {
    tenants.push_back(describe_tenant(vault, tenant_id, bytes, policies));
    if (!tenants.back().find("error")->is_null()) {
      status = ToolStatus::vault;
    }
  }
  JsonValue unattributed(nullptr);
  if (const auto lock = vault.lock_unattributed(); lock) {
    const auto log = open_unattributed(vault);
    unattributed = log ? refusals(*log.value()) : describe(log.error());
  }
  return done(
      JsonValue::object({
          {"configuration", config_to_json(vault.config())},
          {"storage", policies.has_value() ? use_of(bytes, policies->vault.vault_bytes, *policies)
                                           : JsonValue(nullptr)},
          {"tenants", std::move(tenants)},
          {"refusals_without_a_tenant", std::move(unattributed)},
      }),
      status);
}

// ---- policy show, policy set ----------------------------------------------------------------

[[nodiscard]] Outcome policy_show(const Invocation& run) {
  const auto vault = open_root(run);
  if (!vault) {
    return fail(vault);
  }
  const auto scope = run.arguments->text("--scope", kVaultScope);
  const auto& registry = vault.value().vault->registry().state();
  const auto* version = registry.policy_at(scope, run.sources.clock->now_utc());
  if (version == nullptr) {
    return vault_fail<CommandResult>(VaultErrorCode::not_registered, "no policy for this scope");
  }
  const auto policy = vault.value().vault->read_policy(*version);
  if (!policy) {
    return fail(policy);
  }
  return done(JsonValue::object({{"policy_version", to_decimal(version->version)},
                                 {"policy_hash", version->hash.to_string()},
                                 {"policy", policy_to_json(policy.value())}}));
}

[[nodiscard]] Outcome policy_set(const Invocation& run) {
  const auto file = run.arguments->required("--file");
  if (!file) {
    return fail(file);
  }
  const auto text = read_input(file.value(), kMaxPolicyBytes);
  if (!text) {
    return fail(text);
  }
  const auto document = parse_input(text.value(), "the policy");
  if (!document) {
    return fail(document);
  }
  const auto policy = decode_policy(document.value());
  if (!policy) {
    return refuse_usage("the policy: " + policy.error().detail);
  }
  const auto vault = open_root(run);
  if (!vault) {
    return fail(vault);
  }
  auto& opened = *vault.value().vault;
  const auto set =
      opened.set_policy(policy.value(), opened.tool_user(), justification_of(*run.arguments));
  if (!set) {
    return fail(set);
  }
  return done(JsonValue::object({{"scope", policy.value().scope},
                                 {"policy_version", to_decimal(set.value().version)},
                                 {"policy_hash", set.value().hash.to_string()}}));
}

// ---- enroll, enrollment set, service enroll -------------------------------------------------

/// Public keys as key-record.v1 writes them: the 32 bytes in base64url.
[[nodiscard]] VaultResult<std::vector<evidence::Ed25519PublicKey>> keys_option(
    const Arguments& arguments) {
  using Read = std::vector<evidence::Ed25519PublicKey>;
  Read keys;
  for (const auto& text : arguments.all("--signing-key")) {
    const auto raw = evidence::from_base64url(text);
    const auto key = raw ? evidence::Ed25519PublicKey::from_raw(raw.value())
                         : evidence::Result<evidence::Ed25519PublicKey>::failure(raw.error());
    if (!key) {
      return vault_fail<Read>(VaultErrorCode::invalid_argument,
                              "--signing-key must be an Ed25519 public key in base64url");
    }
    keys.push_back(key.value());
  }
  return VaultResult<Read>::success(std::move(keys));
}

/// --tenant, or a new identifier with --tenant-new.
[[nodiscard]] VaultResult<std::string> tenant_to_enroll(const Invocation& run) {
  const bool create = run.arguments->has("--tenant-new");
  if (create == run.arguments->has("--tenant")) {
    return vault_fail<std::string>(VaultErrorCode::invalid_argument,
                                   "either --tenant or --tenant-new is required");
  }
  return create ? new_id(*run.sources.ids, kTenantIdPrefix) : run.arguments->required("--tenant");
}

[[nodiscard]] Outcome enroll(const Invocation& run) {
  const auto& arguments = *run.arguments;
  const auto collector = arguments.required("--collector");
  const auto certificate = arguments.required("--certificate");
  const auto tenant = tenant_to_enroll(run);
  for (const auto* value : {&collector, &certificate, &tenant}) {
    if (!*value) {
      return fail(*value);
    }
  }
  auto keys = keys_option(arguments);
  if (!keys) {
    return fail(keys);
  }
  const auto pin = sensor::tls::certificate_key_sha256(certificate.value());
  if (!pin) {
    return refuse_usage("--certificate: " + pin.error().message);
  }
  CollectorEnrollment request;
  request.collector_id = collector.value();
  request.tenant_id = tenant.value();
  request.certificate_spki_sha256 = pin.value();
  request.source_ids = arguments.all("--source");
  if (request.source_ids.empty()) {
    request.source_ids.push_back(request.collector_id);
  }
  request.signing_keys = std::move(keys).value();
  request.test_keys = arguments.has("--test-keys");
  const auto vault = open_root(run);
  if (!vault) {
    return fail(vault);
  }
  auto& opened = *vault.value().vault;
  const auto record =
      enroll_collector(opened, request, opened.tool_user(), justification_of(arguments));
  return record ? done(enrollment_to_json(record.value())) : fail(record);
}

[[nodiscard]] Outcome enrollment_set(const Invocation& run) {
  constexpr std::array kStatuses{EnrollmentStatus::active, EnrollmentStatus::suspended,
                                 EnrollmentStatus::revoked};
  const auto& arguments = *run.arguments;
  const bool service = arguments.has("--service");
  if (service == arguments.has("--collector")) {
    return refuse_usage("either --collector or --service is required");
  }
  const auto* const status = std::ranges::find(kStatuses, arguments.text("--status"),
                                               [](EnrollmentStatus one) { return to_string(one); });
  if (status == kStatuses.end()) {
    return refuse_usage("--status must be active, suspended or revoked");
  }
  const auto vault = open_root(run);
  if (!vault) {
    return fail(vault);
  }
  auto& opened = *vault.value().vault;
  const auto record =
      set_enrollment_status(opened, service ? SubmitterType::service : SubmitterType::collector,
                            arguments.text(service ? "--service" : "--collector"), *status,
                            opened.tool_user(), justification_of(arguments));
  return record ? done(enrollment_to_json(record.value())) : fail(record);
}

[[nodiscard]] Outcome service_enroll(const Invocation& run) {
  const auto& arguments = *run.arguments;
  const auto service = arguments.required("--service");
  if (!service) {
    return fail(service);
  }
  auto keys = keys_option(arguments);
  if (!keys) {
    return fail(keys);
  }
  const auto until = time_option(arguments, "--valid-until");
  if (!until) {
    return fail(until);
  }
  const auto vault = open_root(run);
  if (!vault) {
    return fail(vault);
  }
  auto& opened = *vault.value().vault;
  const auto record = enroll_service(opened,
                                     {.service_id = service.value(),
                                      .signing_keys = std::move(keys).value(),
                                      .valid_until_utc = until.value(),
                                      .test_keys = arguments.has("--test-keys")},
                                     opened.tool_user(), justification_of(arguments));
  return record ? done(enrollment_to_json(record.value())) : fail(record);
}

// ---- registry, key change -------------------------------------------------------------------

[[nodiscard]] Outcome registry_show(const Invocation& run) {
  const auto vault = open_root(run);
  if (!vault) {
    return fail(vault);
  }
  const auto& registry = vault.value().vault->registry().state();
  JsonArray enrollments;
  for (const auto* record : registry.enrollments()) {
    enrollments.push_back(enrollment_to_json(*record));
  }
  JsonArray keys;
  for (const auto& [key_id, record] : registry.keys()) {
    keys.push_back(evidence::key_record_to_json(record));
  }
  JsonArray service_keys;
  for (const auto& [key_id, record] : registry.service_keys()) {
    service_keys.push_back(service_key_to_json(record));
  }
  return done(JsonValue::object({{"enrollments", std::move(enrollments)},
                                 {"keys", std::move(keys)},
                                 {"service_keys", std::move(service_keys)}}));
}

[[nodiscard]] Outcome key_retire(const Invocation& run) {
  const auto& arguments = *run.arguments;
  const auto key_id = arguments.required("--key");
  const auto given = arguments.required("--grace-seconds");
  for (const auto* value : {&key_id, &given}) {
    if (!*value) {
      return fail(*value);
    }
  }
  const auto grace = arguments.number("--grace-seconds", 0, 0, kLongestGraceSeconds);
  if (!grace) {
    return fail(grace);
  }
  const auto vault = open_root(run);
  if (!vault) {
    return fail(vault);
  }
  auto& opened = *vault.value().vault;
  const auto record =
      change_key(opened,
                 {.key_id = key_id.value(),
                  .retire_with_grace_seconds = static_cast<std::int64_t>(grace.value()),
                  .revoke_reason = {},
                  .revoke_effective_from = std::nullopt},
                 opened.tool_user(), justification_of(arguments));
  return record ? done(evidence::key_record_to_json(record.value())) : fail(record);
}

[[nodiscard]] Outcome key_revoke(const Invocation& run) {
  const auto& arguments = *run.arguments;
  const auto key_id = arguments.required("--key");
  const auto code = arguments.required("--code");
  for (const auto* value : {&key_id, &code}) {
    if (!*value) {
      return fail(*value);
    }
  }
  const auto from = time_option(arguments, "--effective-from");
  if (!from) {
    return fail(from);
  }
  const auto vault = open_root(run);
  if (!vault) {
    return fail(vault);
  }
  auto& opened = *vault.value().vault;
  const auto actor = opened.tool_user();
  if (opened.registry().state().service_key(key_id.value()) != nullptr) {
    if (from.value().has_value()) {
      return refuse_usage("--effective-from does not apply to the key of a service");
    }
    const auto record = revoke_service_key(opened, key_id.value(), code.value(), actor,
                                           justification_of(arguments));
    return record ? done(service_key_to_json(record.value())) : fail(record);
  }
  const auto record = change_key(opened,
                                 {.key_id = key_id.value(),
                                  .retire_with_grace_seconds = std::nullopt,
                                  .revoke_reason = code.value(),
                                  .revoke_effective_from = from.value()},
                                 actor, justification_of(arguments));
  return record ? done(evidence::key_record_to_json(record.value())) : fail(record);
}

}  // namespace

std::vector<Command> setup_commands() {
  return {
      {.name = "vault init",
       .known = {.options = {"--keystore", "--anchors", "--vault-id", "--actor",
                             "--checkpoint-entries", "--checkpoint-seconds"},
                 .repeated = {},
                 .flags = {"--accept-unsigned", "--allow-test-keys", "--process-crash-only"}},
       .run = vault_init,
       .options = "--keystore DIR --anchors DIR [--vault-id ID] [--actor usr_ID]\n"
                  "      [--accept-unsigned] [--allow-test-keys] [--process-crash-only]\n"
                  "      [--checkpoint-entries N] [--checkpoint-seconds N]",
       .purpose =
           "Creates a vault. The three directories are absolute, new or empty, apart from "
           "each other,\n      and in no Git working tree. --process-crash-only flushes less: a "
           "power loss can then lose\n      evidence that was acknowledged."},
      {.name = "vault status",
       .known = {},
       .run = vault_status,
       .options = "",
       .purpose = "What the vault holds, how full it is and what it refused. Changes nothing."},
      {.name = "policy show",
       .known = {.options = {"--scope"}, .repeated = {}, .flags = {}},
       .run = policy_show,
       .options = "[--scope vault|tnt_ID]",
       .purpose = "The retention policy in force."},
      {.name = "policy set",
       .known = {.options = {"--file", "--reason", "--change-ref"}, .repeated = {}, .flags = {}},
       .run = policy_set,
       .options = "--file FILE --reason TEXT --change-ref ID",
       .purpose = "Puts a retention-policy.v1 document in force. It never removes evidence."},
      {.name = "enroll",
       .known = {.options = {"--tenant", "--collector", "--certificate", "--reason",
                             "--change-ref"},
                 .repeated = {"--source", "--signing-key"},
                 .flags = {"--tenant-new", "--test-keys"}},
       .run = enroll,
       .options = "(--tenant tnt_ID | --tenant-new) --collector ID --certificate FILE\n"
                  "      [--source ID ...] [--signing-key BASE64URL ...] [--test-keys]\n"
                  "      --reason TEXT [--change-ref ID]",
       .purpose = "Lets a collector submit for one tenant, or replaces its certificate, sources "
                  "and keys."},
      {.name = "enrollment set",
       .known = {.options = {"--collector", "--service", "--status", "--reason", "--change-ref"},
                 .repeated = {},
                 .flags = {}},
       .run = enrollment_set,
       .options = "(--collector ID | --service svc_ID) --status active|suspended|revoked\n"
                  "      --reason TEXT [--change-ref ID]",
       .purpose = "Suspends, resumes or revokes an enrollment. Revoked is final."},
      {.name = "service enroll",
       .known = {.options = {"--service", "--valid-until", "--reason", "--change-ref"},
                 .repeated = {"--signing-key"},
                 .flags = {"--test-keys"}},
       .run = service_enroll,
       .options = "--service svc_ID --signing-key BASE64URL [...] [--valid-until TIME]\n"
                  "      [--test-keys] --reason TEXT [--change-ref ID]",
       .purpose = "Lets a service send signed access requests, or replaces its keys."},
      {.name = "registry show",
       .known = {},
       .run = registry_show,
       .options = "",
       .purpose = "Enrollments and public keys."},
      {.name = "key retire",
       .known = {.options = {"--key", "--grace-seconds", "--reason", "--change-ref"},
                 .repeated = {},
                 .flags = {}},
       .run = key_retire,
       .options = "--key kid_ID --grace-seconds N --reason TEXT [--change-ref ID]",
       .purpose = "Ends the use of a collector's key; what it signed before counts for the grace "
                  "period."},
      {.name = "key revoke",
       .known = {.options = {"--key", "--code", "--effective-from", "--reason", "--change-ref"},
                 .repeated = {},
                 .flags = {}},
       .run = key_revoke,
       .options = "--key kid_ID --code CODE [--effective-from TIME] --reason TEXT\n"
                  "      [--change-ref ID]",
       .purpose = "Revokes the key of a collector or a service."},
  };
}

}  // namespace agentforge::forensics::cli
