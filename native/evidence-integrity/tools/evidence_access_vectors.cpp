// Golden-vector generator for the evidence access interface (Phase 2B).
//
//   evidence_access_vectors --write <contracts-dir> <corpus-dir>
//   evidence_access_vectors --check <contracts-dir> <corpus-dir>
//
// Builds every file under <contracts-dir>/fixtures/evidence-access/ in memory from the library,
// then writes them or compares them byte for byte with what is checked in (--check also fails on
// extra files). The vectors are never hand-edited. Every expected outcome is stated here by hand
// and compared with the library's own answer before a file is produced, so a vector cannot record
// a library mistake as the expectation. <corpus-dir> receives the request documents of the
// verification vectors as they are, one file each: the seeds of fuzz_access_request.
//
// All keys are public test keys (seed = SHA-256("agentforge/evidence/test-key/v1/" + label)); no
// seed or private key is written to any file. All data is synthetic.
//
// Exit codes: 0 written or identical, 1 drift or a self-check failed, 2 usage or I/O error.

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <exception>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/access/scope_registration.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/testing.hpp"
#include "refusal_reasons.hpp"

namespace {

namespace fs = std::filesystem;
using namespace agentforge::evidence;          // NOLINT(google-build-using-namespace)
using namespace agentforge::evidence::access;  // NOLINT(google-build-using-namespace)
using testing::utc;
using vectors::RefusalReason;
using vectors::refused_as_expected;

[[noreturn]] void die(const std::string& what) {
  std::cerr << "evidence_access_vectors: " << what << '\n';
  std::exit(1);  // NOLINT(concurrency-mt-unsafe): single-threaded tool
}

template <typename T>
T must(Result<T> result, const std::string& what) {
  if (!result) {
    die(what + ": " + std::string(to_string(result.error().code)) + " " + result.error().detail);
  }
  return std::move(result).value();
}

// ---- Output -------------------------------------------------------------------------------------

using Files = std::map<std::string, std::string>;

void pretty(const JsonValue& value, std::string& out, std::size_t indent) {
  const std::string pad(indent, ' ');
  const std::string inner(indent + 2, ' ');
  const auto* object = value.if_object();
  const auto* array = value.if_array();
  if (object != nullptr && !object->empty()) {
    out += "{\n";
    for (std::size_t index = 0; index < object->size(); ++index) {
      const auto& member = (*object)[index];
      out += inner + must(canonicalize(JsonValue(member.name)), "name") + ": ";
      pretty(member.value, out, indent + 2);
      out += index + 1 < object->size() ? ",\n" : "\n";
    }
    out += pad + "}";
  } else if (array != nullptr && !array->empty()) {
    out += "[\n";
    for (std::size_t index = 0; index < array->size(); ++index) {
      out += inner;
      pretty((*array)[index], out, indent + 2);
      out += index + 1 < array->size() ? ",\n" : "\n";
    }
    out += pad + "]";
  } else {
    out += must(canonicalize(value), "scalar");
  }
}

void add(Files& files, const std::string& path, const JsonValue& value) {
  std::string out;
  pretty(value, out, 0);
  out += '\n';
  if (!files.emplace(path, std::move(out)).second) {
    die("generated twice: " + path);
  }
}

// ---- Synthetic values
// -----------------------------------------------------------------------------

constexpr std::string_view kVault = "vault-dev-golden";
constexpr std::string_view kServiceKeyLabel = "control-plane-a";
constexpr std::string_view kIssued = "2026-03-01T12:00:00Z";
constexpr std::string_view kExpires = "2026-03-01T12:00:10Z";
constexpr std::string_view kReceived = "2026-03-01T12:00:01Z";

// A valid UUIDv7 layout whose last byte is `n`, as an ID with this prefix.
std::string id(std::string_view prefix, std::uint8_t n) {
  Uuid uuid{0x01, 0x90, 0x00, 0x00, 0x00, 0x00, 0x70, 0x00, 0x80, 0x00};
  uuid[15] = n;
  return format_id(prefix, uuid);
}

// NOLINTBEGIN(cert-err58-cpp): if a constant cannot be built, ending the tool is the right answer.
const std::string kTenantA = id("tnt", 1);
const std::string kTenantB = id("tnt", 2);
const std::string kCase = id("case", 1);
const std::string kService = id("svc", 1);
// NOLINTEND(cert-err58-cpp)

std::string key_id_of(std::string_view label) {
  const auto key = testing::test_key(label);
  return must(derive_key_id(kAlgEd25519, must(key.public_key(), "public key")), "key id");
}

CaseScope golden_scope(std::uint64_t version = 1) {
  CaseScope scope;
  scope.tenant_id = kTenantA;
  scope.case_id = kCase;
  scope.scope_version = version;
  scope.purpose = "incident_investigation";
  scope.source_ids = {"sensor-golden-1", "sensor-golden-2"};
  scope.ingest_from_utc = utc("2026-02-01T00:00:00Z");
  return scope;
}

Sha256Digest digest_of(const CaseScope& scope) { return must(case_scope_digest(scope), "digest"); }

AccessRequest golden_request(std::string operation, JsonValue query) {
  const CaseScope scope = golden_scope();
  AccessRequest q;
  q.audience = kVault;
  q.service_id = kService;
  q.operation = std::move(operation);
  q.tenant_id = kTenantA;
  q.case_id = kCase;
  q.scope_version = scope.scope_version;
  q.scope_digest = digest_of(scope);
  q.principal =
      AccessPrincipal{PrincipalType::user,           id("usr", 1),
                      to_base64url(Bytes(32, 0x5A)), "forge-web",
                      utc("2026-03-01T11:30:00Z"),   MfaStatement{true, "phishing_resistant"}};
  q.decision = AccessDecision{id("pdc", 1), "policy-7", std::nullopt};
  q.purpose = "incident_investigation";
  q.correlation_id = id("req", 1);
  q.access_id = id("acc", 1);
  q.idempotency_key = "access-golden-1";
  q.query_hash = must(access_query_hash(query), "query hash");
  q.query = std::move(query);
  q.issued_at_utc = utc(kIssued);
  q.expires_at_utc = utc(kExpires);
  q.nonce = to_base64url(Bytes(16, 0x17));
  q.key_id = key_id_of(kServiceKeyLabel);
  q.alg = kAlgEd25519;
  return q;
}

AccessRequest golden_get() {
  return golden_request("evidence.get", JsonValue::object({{"evidence_id", id("evd", 9)}}));
}

JsonValue register_query(const CaseScope& scope, const std::optional<ScopeResolution>& resolution) {
  JsonValue stated(nullptr);
  if (resolution.has_value()) {
    JsonValue superseded(nullptr);
    if (resolution->superseded.has_value()) {
      superseded = JsonValue::object({{"first", to_decimal(resolution->superseded->first)},
                                      {"last", to_decimal(resolution->superseded->last)}});
    }
    stated = JsonValue::object({{"conflict_id", resolution->conflict_id},
                                {"superseded", std::move(superseded)},
                                {"decision_id", resolution->decision_id}});
  }
  return JsonValue::object(
      {{"case_scope", case_scope_to_json(scope)}, {"resolution", std::move(stated)}});
}

JsonValue sign(AccessRequest request, std::string_view label = kServiceKeyLabel) {
  request.key_id = key_id_of(label);
  return signed_access_request_to_json(
      must(sign_access_request(std::move(request), testing::test_key(label)), "sign"));
}

// ---- Case scopes
// ----------------------------------------------------------------------------------

void valid_scope(Files& files, const std::string& name, const std::string& description,
                 const CaseScope& scope) {
  const auto json = case_scope_to_json(scope);
  if (must(decode_case_scope(json), "round trip " + name) != scope) {
    die("round trip changed " + name);
  }
  add(files, "case-scope/valid/" + name + ".json",
      JsonValue::object({{"vector_version", "1"},
                         {"description", description},
                         {"case_scope", json},
                         {"canonical", must(canonical_case_scope(scope), name)},
                         {"scope_digest", digest_of(scope).to_string()}}));
}

constexpr auto kReasons = std::to_array<RefusalReason>({
    {"altered-attempt", "the signature does not verify"},
    {"altered-case", "the signature does not verify"},
    {"altered-expiry", "the signature does not verify"},
    {"altered-query", "the signature does not verify"},
    {"altered-tenant", "the signature does not verify"},
    {"completion-stated-by-caller", "query.phase"},
    {"confirm-sources-with-a-list", "query: unknown member"},
    {"control-character-in-reason", "access_request.reason"},
    {"duplicate-member", "json_duplicate_key"},
    {"duplicate-source", "source_ids: not sorted or not unique"},
    {"empty", "json_"},
    {"empty-ranges", "expected null or a non-empty array"},
    {"empty-time-window", "ingest_until_utc is not after"},
    {"exactly-at-expiry", "at or after the expiry"},
    {"expired", "at or after the expiry"},
    {"expired-key", "outside its validity"},
    {"future-key", "outside its validity"},
    {"history-of-something-else", "expected an evidence ID or null"},
    {"impossible-date", "ingest_from_utc"},
    {"issued-ahead-beyond-skew", "issued in the future"},
    {"issued-in-the-future", "issued in the future"},
    {"key-of-another-service", "enrolled for another service"},
    {"lifetime-over-maximum", "the lifetime exceeds the maximum"},
    {"list-bound-not-a-date", "ingest_until_utc"},
    {"list-bounds-equal", "not after ingest_from_utc"},
    {"missing-decision", "access_request.decision"},
    {"no-sources", "expected 1 to 256"},
    {"non-canonical-time", "ingest_from_utc"},
    {"overlapping-ranges", "not sorted or overlapping"},
    {"page-over-maximum", "query.limit"},
    {"principal-email", "does not match the principal type"},
    {"principal-type-mismatch", "does not match the principal type"},
    {"query-hash-mismatch", "query_hash is not"},
    {"query-of-another-operation", "query: unknown member"},
    {"recorded-records-over-maximum", "expected 1 to 100"},
    {"registration-digest-mismatch", "scope_digest is not"},
    {"registration-for-another-tenant", "names another tenant"},
    {"reversed-range", "a range ends before it starts"},
    {"revoked-key", "is revoked"},
    {"short-nonce", "access_request.nonce"},
    {"skew-does-not-extend-expiry", "at or after the expiry"},
    {"superseded-range-reversed", "expected an ascending range"},
    {"test-key-not-allowed", "test keys are not allowed"},
    {"title-present", "case_scope: unknown member"},
    {"truncated", "json_"},
    {"unknown-key", "not enrolled"},
    {"unknown-member", "access_request: unknown member"},
    {"unknown-operation", "the operation is not known"},
    {"unknown-request-version", "access_request_version"},
    {"unknown-status", "not a known status"},
    {"unsorted-sources", "source_ids: not sorted or not unique"},
    {"uppercase-tenant", "invalid tenant_id or case_id"},
    {"user-without-session", "session_ref: set for a user"},
    {"version-as-number", "a member has the wrong type"},
    {"version-too-large", "a member has the wrong type"},
    {"version-zero", "scope_version: at least 1"},
    {"wrong-audience", "names another vault"},
    {"wrong-signature-domain", "the signature does not verify"},
});

/// Set when an example was refused for another reason than its own; the tool then fails.
bool& unexplained() {
  static bool value = false;
  return value;
}

void invalid_scope(Files& files, const std::string& name, const std::string& violation,
                   bool schema_rejects, const std::function<void(JsonValue&)>& mutate) {
  CaseScope scope = golden_scope();
  scope.evidence_ranges = {{id("evd", 1), id("evd", 5)}, {id("evd", 7), id("evd", 9)}};
  JsonValue json = case_scope_to_json(scope);
  mutate(json);
  const auto decoded = decode_case_scope(json);
  if (decoded) {
    die("invalid case scope accepted: " + name);
  }
  unexplained() |= !refused_as_expected(kReasons, name, decoded.error().detail);
  add(files, "case-scope/invalid/" + name + ".json",
      JsonValue::object({{"vector_version", "1"},
                         {"violation", violation},
                         {"schema_rejects", schema_rejects},
                         {"case_scope", json}}));
}

// Changes one member of the document's "scope" object.
std::function<void(JsonValue&)> in_selector(const std::string& name, const JsonValue& value) {
  return [name = std::string(name), value = JsonValue(value)](JsonValue& document) {
    JsonValue selector = *document.find("scope");
    selector.set(name, value);
    document.set("scope", selector);
  };
}

JsonValue range(std::uint8_t first, std::uint8_t last) {
  return JsonValue::object(
      {{"first_evidence_id", id("evd", first)}, {"last_evidence_id", id("evd", last)}});
}

void case_scope_vectors(Files& files) {
  valid_scope(files, "minimal", "One lower time bound, no evidence ranges.", golden_scope());
  CaseScope full = golden_scope(18446744073709551615U);
  full.status = CaseStatus::closed;
  full.ingest_until_utc = utc("2026-02-28T23:59:59.5Z");
  full.evidence_ranges = {{id("evd", 1), id("evd", 5)}, {id("evd", 7), id("evd", 7)}};
  valid_scope(files, "every-field", "Every field set, the largest version number, closed.", full);
  CaseScope unbounded = golden_scope(2);
  unbounded.ingest_from_utc.reset();
  unbounded.source_ids = {"sensor-golden-1"};
  valid_scope(files, "no-time-bounds", "Both time bounds are null.", unbounded);
  CaseScope revoked = golden_scope(3);
  revoked.status = CaseStatus::revoked;
  valid_scope(files, "revoked", "A revocation: the last version of a case.", revoked);

  invalid_scope(
      files, "unsorted-sources", "source_ids are sorted, so one scope has one digest", false,
      in_selector("source_ids", JsonValue::array({"sensor-golden-2", "sensor-golden-1"})));
  invalid_scope(
      files, "duplicate-source", "source_ids are unique", true,
      in_selector("source_ids", JsonValue::array({"sensor-golden-1", "sensor-golden-1"})));
  invalid_scope(files, "no-sources", "a scope names at least one source", true,
                in_selector("source_ids", JsonValue(JsonArray{})));
  invalid_scope(files, "empty-ranges", "no restriction is written as null, never as an empty array",
                true, in_selector("evidence_ranges", JsonValue(JsonArray{})));
  invalid_scope(files, "overlapping-ranges", "ranges do not overlap", false,
                in_selector("evidence_ranges", JsonValue::array({range(1, 5), range(5, 9)})));
  invalid_scope(files, "reversed-range", "a range ends at or after its start", false,
                in_selector("evidence_ranges", JsonValue::array({range(5, 1)})));
  invalid_scope(files, "empty-time-window", "ingest_until_utc is after ingest_from_utc", false,
                in_selector("ingest_until_utc", "2026-02-01T00:00:00Z"));
  invalid_scope(files, "non-canonical-time", "times use the shortest fraction", true,
                in_selector("ingest_from_utc", "2026-02-01T00:00:00.000Z"));
  invalid_scope(files, "impossible-date", "times are real calendar dates", false,
                in_selector("ingest_from_utc", "2026-02-30T00:00:00Z"));
  invalid_scope(files, "version-zero", "versions start at 1", true,
                [](JsonValue& d) { d.set("scope_version", "0"); });
  invalid_scope(files, "version-as-number", "64-bit values are decimal strings", true,
                [](JsonValue& d) { d.set("scope_version", 1); });
  invalid_scope(files, "version-too-large", "versions are at most 18446744073709551615", false,
                [](JsonValue& d) { d.set("scope_version", "18446744073709551616"); });
  invalid_scope(files, "unknown-status", "the status is open, closed or revoked", true,
                [](JsonValue& d) { d.set("status", "archived"); });
  invalid_scope(files, "title-present", "a title is never sent to the vault", true,
                [](JsonValue& d) { d.set("title", "A case title"); });
  invalid_scope(files, "uppercase-tenant", "identifiers are lowercase", true,
                [](JsonValue& d) { d.set("tenant_id", "tnt_01J0000000E0080000000000G1"); });
}

// ---- Access requests
// ------------------------------------------------------------------------------

ServiceKeyRegistry golden_keys() {
  const auto add_key = [](ServiceKeyRegistry& keys, std::string_view label, std::uint8_t service,
                          const std::function<void(ServiceKey&)>& change) {
    ServiceKey key{id("svc", service),
                   must(testing::test_key(label).public_key(), "public key"),
                   utc("2026-01-01T00:00:00Z"),
                   std::nullopt,
                   std::nullopt,
                   true};
    change(key);
    if (!keys.add(std::move(key))) {
      die("service key not accepted");
    }
  };
  ServiceKeyRegistry keys;
  add_key(keys, kServiceKeyLabel, 1, [](ServiceKey&) {});
  add_key(keys, "control-plane-other-service", 2, [](ServiceKey&) {});
  add_key(keys, "control-plane-revoked", 1,
          [](ServiceKey& k) { k.revoked_at_utc = utc("2026-02-01T00:00:00Z"); });
  add_key(keys, "control-plane-expired", 1,
          [](ServiceKey& k) { k.valid_until_utc = utc(kReceived); });
  add_key(keys, "control-plane-future", 1,
          [](ServiceKey& k) { k.valid_from_utc = utc("2026-04-01T00:00:00Z"); });
  add_key(keys, "control-plane-new", 1, [](ServiceKey& k) { k.valid_from_utc = utc(kReceived); });
  return keys;
}

JsonValue key_statement(std::string_view label, std::uint8_t service, const JsonValue& valid_until,
                        const JsonValue& revoked_at,
                        std::string_view valid_from = "2026-01-01T00:00:00Z") {
  const auto public_key = must(testing::test_key(label).public_key(), "public key");
  return JsonValue::object(
      {{"label", label},
       {"service_id", id("svc", service)},
       {"key_id", key_id_of(label)},
       {"public_key", to_base64url(ByteView{public_key.raw().data(), public_key.raw().size()})},
       {"valid_from_utc", valid_from},
       {"valid_until_utc", valid_until},
       {"revoked_at_utc", revoked_at},
       {"test_only", true}});
}

void add_keys_file(Files& files) {
  add(files, "access-request/keys.json",
      JsonValue::object(
          {{"vector_version", "1"},
           {"description",
            "Service keys every verification vector trusts. Public test keys: the seed is "
            "SHA-256(\"agentforge/evidence/test-key/v1/\" + label). Never valid outside tests."},
           {"keys",
            JsonValue::array({
                key_statement(kServiceKeyLabel, 1, nullptr, nullptr),
                key_statement("control-plane-other-service", 2, nullptr, nullptr),
                key_statement("control-plane-revoked", 1, nullptr, "2026-02-01T00:00:00Z"),
                key_statement("control-plane-expired", 1, kReceived, nullptr),
                key_statement("control-plane-future", 1, nullptr, nullptr, "2026-04-01T00:00:00Z"),
                key_statement("control-plane-new", 1, nullptr, nullptr, kReceived),
            })}}));
}

struct Scenario {
  std::string received_at{kReceived};
  std::int64_t max_lifetime_s = 10;
  std::int64_t skew_s = 0;
  bool allow_test_keys = true;
};

void verification(Files& files, const std::string& name, const std::string& description,
                  const std::string& document, const std::string& expected,
                  const Scenario& scenario = {}) {
  static const ServiceKeyRegistry keys = golden_keys();
  AccessRequestPolicy policy;
  policy.vault_id = kVault;
  policy.request_max_lifetime = std::chrono::seconds{scenario.max_lifetime_s};
  policy.clock_skew_allowance = std::chrono::seconds{scenario.skew_s};
  policy.allow_test_keys = scenario.allow_test_keys;
  const auto result = verify_access_request(document, keys, policy, utc(scenario.received_at));
  const std::string outcome = result ? "accepted" : std::string(to_string(result.error().code));
  if (outcome != expected) {
    die("verification vector " + name + ": got " + outcome +
        (result ? "" : " (" + result.error().detail + ")"));
  }
  if (!result) {
    unexplained() |= !refused_as_expected(kReasons, name, result.error().detail);
  }
  add(files, "access-request/verification/" + name + ".json",
      JsonValue::object({{"vector_version", "1"},
                         {"description", description},
                         {"policy", JsonValue::object({
                                        {"vault_id", kVault},
                                        {"request_max_lifetime_seconds", scenario.max_lifetime_s},
                                        {"clock_skew_allowance_seconds", scenario.skew_s},
                                        {"allow_test_keys", scenario.allow_test_keys},
                                    })},
                         {"received_at_utc", scenario.received_at},
                         {"document_text", document},
                         {"expected", expected}}));
}

std::string text(const JsonValue& value) { return must(canonicalize(value), "canonical document"); }

void signed_request(Files& files, const std::string& name, const std::string& description,
                    const AccessRequest& request) {
  const JsonValue document = sign(request);
  add(files, "access-request/valid/" + name + ".json",
      JsonValue::object({{"vector_version", "1"},
                         {"description", description},
                         {"signing_key_label", kServiceKeyLabel},
                         {"canonical_query", must(canonicalize(request.query), "query")},
                         {"canonical_request", must(canonical_access_request(request), "request")},
                         {"document", document}}));
  verification(files, "accepted-" + name, "The valid document " + name + ", received in time.",
               text(document), "accepted");
}

JsonValue history_query(std::int64_t limit, const JsonValue& evidence_id) {
  return JsonValue::object({{"limit", limit}, {"cursor", nullptr}, {"evidence_id", evidence_id}});
}

JsonValue bounded_list(const JsonValue& from, const JsonValue& until) {
  return JsonValue::object({{"limit", 10},
                            {"cursor", nullptr},
                            {"source_ids", nullptr},
                            {"event_types", nullptr},
                            {"ingest_from_utc", from},
                            {"ingest_until_utc", until}});
}

void valid_requests(Files& files) {
  signed_request(
      files, "evidence-list", "First page of a filtered list.",
      golden_request(
          "evidence.list",
          JsonValue::object({{"limit", 50},
                             {"cursor", nullptr},
                             {"source_ids", JsonValue::array({"sensor-golden-1"})},
                             {"event_types", JsonValue::array({"sensor.file", "sensor.process"})},
                             {"ingest_from_utc", "2026-02-10T00:00:00Z"},
                             {"ingest_until_utc", nullptr}})));
  auto next_page =
      golden_request("evidence.list", JsonValue::object({{"limit", 100},
                                                         {"cursor", "b3BhcXVlLWN1cnNvcg"},
                                                         {"source_ids", nullptr},
                                                         {"event_types", nullptr},
                                                         {"ingest_from_utc", nullptr},
                                                         {"ingest_until_utc", nullptr}}));
  next_page.access_id = id("acc", 2);
  next_page.idempotency_key = "access-golden-2";
  signed_request(files, "evidence-list-next-page", "A later page: its own access.", next_page);
  signed_request(files, "evidence-get", "One envelope.", golden_get());
  auto retry = golden_get();
  retry.attempt = 2;
  retry.nonce = to_base64url(Bytes(16, 0x18));
  retry.decision.decision_id = id("pdc", 2);
  signed_request(
      files, "evidence-get-retry",
      "A retry of evidence-get: same access and idempotency key, the next attempt, a new "
      "decision and a new nonce.",
      retry);
  auto reasoned = golden_get();
  reasoned.reason = "Confirm the process start time \u2014 step 3";
  reasoned.decision.approval_id = id("apr", 1);
  reasoned.principal.mfa.reset();
  signed_request(files, "evidence-get-with-reason",
                 "A stated reason with a character outside ASCII, an approval, no multi-factor "
                 "authentication.",
                 reasoned);
  signed_request(files, "custody-history", "Custody records of the case.",
                 golden_request("custody.history", history_query(100, nullptr)));
  signed_request(files, "custody-history-of-one-record", "Custody records of one evidence record.",
                 golden_request("custody.history", history_query(100, id("evd", 3))));
  signed_request(
      files, "case-scope-register", "Registers version 1.",
      golden_request("case_scope.register", register_query(golden_scope(), std::nullopt)));
  CaseScope resolving = golden_scope(8);
  auto resolution = golden_request(
      "case_scope.register",
      register_query(resolving, ScopeResolution{id("cfl", 1), VersionRange{6, 7}, id("pdc", 7)}));
  resolution.scope_version = 8;
  resolution.scope_digest = digest_of(resolving);
  signed_request(files, "case-scope-register-resolution",
                 "Version 8 resolves a conflict and supersedes 6 and 7.", resolution);
  auto reconcile = golden_request("case_scope.get", JsonValue(JsonObject{}));
  reconcile.principal = AccessPrincipal{PrincipalType::service, kService,     std::nullopt,
                                        "case-reconciler",      std::nullopt, std::nullopt};
  reconcile.purpose = "scope_reconciliation";
  signed_request(files, "case-scope-get", "A service principal reconciles a case.", reconcile);
  auto confirm = golden_request("case_scope.confirm_sources", JsonValue(JsonObject{}));
  confirm.principal = reconcile.principal;
  signed_request(files, "case-scope-confirm-sources",
                 "A service principal asks which sources belong to the tenant. The purpose is the "
                 "one of the scope, which is compared.",
                 confirm);
  signed_request(
      files, "custody-record-access", "An access served without a release by the vault.",
      golden_request(
          "custody.record_access",
          JsonValue::object({{"evidence_ids", JsonValue::array({id("evd", 3), id("evd", 4)})},
                             {"access_kind", "cached_metadata"},
                             {"occurred_at_utc", "2026-03-01T11:59:59.25Z"}})));
  signed_request(files, "custody-record-outcome",
                 "The reconciler states that an outcome is not known.",
                 golden_request("custody.record_outcome",
                                JsonValue::object({{"target_access_id", id("acc", 1)},
                                                   {"target_attempt", 1},
                                                   {"phase", "outcome_indeterminate"},
                                                   {"outcome_code", "caller_restarted"},
                                                   {"observed_at_utc", "2026-03-01T11:59:00Z"}})));
}

void authentication_vectors(Files& files) {
  const auto get = golden_get();
  const std::string document = text(sign(get));
  verification(files, "unknown-key", "A key the vault has not enrolled.",
               text(sign(get, "control-plane-unknown")), "caller_not_authenticated");
  verification(files, "key-of-another-service", "The key is enrolled for another service.",
               text(sign(get, "control-plane-other-service")), "caller_not_authenticated");
  verification(files, "revoked-key", "A revoked key.", text(sign(get, "control-plane-revoked")),
               "caller_not_authenticated");
  verification(files, "expired-key", "Received exactly when the key's validity ends.",
               text(sign(get, "control-plane-expired")), "caller_not_authenticated");
  verification(files, "future-key", "The key is not valid yet.",
               text(sign(get, "control-plane-future")), "caller_not_authenticated");
  verification(files, "new-key", "Received exactly when the key's validity begins.",
               text(sign(get, "control-plane-new")), "accepted");
  Scenario production;
  production.allow_test_keys = false;
  verification(files, "test-key-not-allowed", "A test key where the policy does not allow them.",
               document, "caller_not_authenticated", production);
  // Altered after signing: the signature no longer covers the content.
  const auto altered = [&](const std::string& name, const std::string& what,
                           const std::function<void(JsonValue&)>& change) {
    JsonValue signed_document = sign(get);
    JsonValue request = *signed_document.find("request");
    change(request);
    signed_document.set("request", request);
    verification(files, "altered-" + name, "Altered after signing: " + what + ".",
                 text(signed_document), "caller_not_authenticated");
  };
  altered("tenant", "another tenant", [](JsonValue& r) { r.set("tenant_id", kTenantB); });
  altered("case", "another case", [](JsonValue& r) { r.set("case_id", id("case", 2)); });
  altered("attempt", "another attempt number", [](JsonValue& r) { r.set("attempt", 2); });
  altered("expiry", "a later expiry",
          [](JsonValue& r) { r.set("expires_at_utc", "2026-03-01T12:00:11Z"); });
  altered("query", "another evidence ID", [](JsonValue& r) {
    r.set("query", JsonValue::object({{"evidence_id", id("evd", 10)}}));
  });
  JsonValue wrong_domain = sign(get);
  const auto signature =
      must(sign_in_domain(testing::test_key(kServiceKeyLabel), SignatureTag::checkpoint,
                          must(canonical_access_request(get), "canonical")),
           "wrong domain");
  JsonValue signature_json = *wrong_domain.find("signature");
  signature_json.set("value", to_base64url(ByteView{signature.data(), signature.size()}));
  wrong_domain.set("signature", signature_json);
  verification(files, "wrong-signature-domain", "Signed under the checkpoint domain.",
               text(wrong_domain), "caller_not_authenticated");
}

void freshness_vectors(Files& files) {
  const auto get = golden_get();
  const std::string document = text(sign(get));
  const auto at = [](std::string received, std::int64_t skew = 0, std::int64_t lifetime = 10) {
    return Scenario{std::move(received), lifetime, skew, true};
  };
  verification(files, "last-valid-instant", "One nanosecond before the expiry.", document,
               "accepted", at("2026-03-01T12:00:09.999999999Z"));
  verification(files, "exactly-at-expiry", "Received exactly at the expiry.", document,
               "request_expired", at(std::string(kExpires)));
  verification(files, "expired", "Received after the expiry.", document, "request_expired",
               at("2026-03-01T12:01:00Z"));
  verification(files, "skew-does-not-extend-expiry",
               "The skew allowance concerns the issue time only.", document, "request_expired",
               at(std::string(kExpires), 5));
  verification(files, "issued-exactly-now", "Received at the issue time.", document, "accepted",
               at(std::string(kIssued)));
  verification(files, "issued-in-the-future", "Issued one second ahead, no skew allowed.", document,
               "request_invalid", at("2026-03-01T11:59:59Z"));
  verification(files, "issued-ahead-within-skew", "Issued two seconds ahead, two allowed.",
               document, "accepted", at("2026-03-01T11:59:58Z", 2));
  verification(files, "issued-ahead-beyond-skew",
               "Issued just over two seconds ahead, two allowed.", document, "request_invalid",
               at("2026-03-01T11:59:57.999999999Z", 2));
  verification(files, "lifetime-at-maximum", "A lifetime of exactly the maximum.", document,
               "accepted", at(std::string(kReceived), 0, 10));
  verification(files, "lifetime-over-maximum", "The same document where the maximum is 9 seconds.",
               document, "request_invalid", at(std::string(kReceived), 0, 9));
}

void binding_vectors(Files& files) {
  auto other_vault = golden_get();
  other_vault.audience = "vault-dev-other";
  verification(files, "wrong-audience", "Correctly signed for another vault.",
               text(sign(other_vault)), "request_invalid");
  auto wrong_hash = golden_get();
  wrong_hash.query_hash = digest_of(golden_scope());
  verification(files, "query-hash-mismatch", "Signed with the hash of something else.",
               text(sign(wrong_hash)), "request_invalid");
  verification(files, "unknown-operation", "An operation this contract version does not define.",
               text(sign(golden_request("evidence.delete",
                                        JsonValue::object({{"evidence_id", id("evd", 9)}})))),
               "operation_unsupported");
  verification(files, "query-of-another-operation", "evidence.get with a list query.",
               text(sign(golden_request("evidence.get",
                                        JsonValue::object({{"limit", 10}, {"cursor", nullptr}})))),
               "request_invalid");
  verification(files, "confirm-sources-with-a-list",
               "The sources are those of the registered scope. A request cannot name others.",
               text(sign(golden_request(
                   "case_scope.confirm_sources",
                   JsonValue::object({{"source_ids", JsonValue::array({"sensor-golden-9"})}})))),
               "request_invalid");
  verification(files, "page-over-maximum", "A page of 101 entries.",
               text(sign(golden_request("custody.history", history_query(101, nullptr)))),
               "request_invalid");
  verification(files, "history-of-something-else", "The history of a batch, not of a record.",
               text(sign(golden_request("custody.history", history_query(100, id("bat", 1))))),
               "request_invalid");
  verification(files, "list-bounds-equal", "Two ingestion bounds with nothing between them.",
               text(sign(golden_request("evidence.list", bounded_list(kIssued, kIssued)))),
               "request_invalid");
  verification(files, "list-bounds-one-nanosecond", "The smallest interval two bounds can hold.",
               text(sign(golden_request("evidence.list",
                                        bounded_list(kIssued, "2026-03-01T12:00:00.000000001Z")))),
               "accepted");
  verification(
      files, "list-bound-not-a-date", "A bound on 30 February.",
      text(sign(golden_request("evidence.list", bounded_list(nullptr, "2026-02-30T00:00:00Z")))),
      "request_invalid");
  verification(files, "completion-stated-by-caller",
               "The control plane can never state that a release completed.",
               text(sign(golden_request("custody.record_outcome",
                                        JsonValue::object({{"target_access_id", id("acc", 1)},
                                                           {"target_attempt", 1},
                                                           {"phase", "release_completed"},
                                                           {"outcome_code", "delivered"},
                                                           {"observed_at_utc", kIssued}})))),
               "request_invalid");
  const auto recorded_access = [](std::uint8_t count) {
    JsonArray ids;
    for (std::uint8_t n = 1; n <= count; ++n) {
      ids.emplace_back(id("evd", n));
    }
    return golden_request("custody.record_access",
                          JsonValue::object({{"evidence_ids", std::move(ids)},
                                             {"access_kind", "cached_metadata"},
                                             {"occurred_at_utc", kIssued}}));
  };
  verification(files, "recorded-records-at-maximum", "An access to 100 records.",
               text(sign(recorded_access(100))), "accepted");
  verification(files, "recorded-records-over-maximum", "An access to 101 records.",
               text(sign(recorded_access(101))), "request_invalid");
  CaseScope reversed = golden_scope(8);
  auto backwards = golden_request(
      "case_scope.register",
      register_query(reversed, ScopeResolution{id("cfl", 1), VersionRange{7, 6}, id("pdc", 7)}));
  backwards.scope_version = 8;
  backwards.scope_digest = digest_of(reversed);
  verification(files, "superseded-range-reversed",
               "A resolution whose superseded range ends before it begins.", text(sign(backwards)),
               "request_invalid");
  CaseScope foreign = golden_scope();
  foreign.tenant_id = kTenantB;
  auto mismatch = golden_request("case_scope.register", register_query(foreign, std::nullopt));
  mismatch.scope_digest = digest_of(foreign);
  verification(files, "registration-for-another-tenant",
               "The case scope names another tenant than the signed request.", text(sign(mismatch)),
               "request_invalid");
  auto digest = golden_request("case_scope.register", register_query(golden_scope(), std::nullopt));
  digest.scope_digest = digest_of(golden_scope(2));
  verification(files, "registration-digest-mismatch",
               "scope_digest is not the digest of the registered document.", text(sign(digest)),
               "request_invalid");
}

void structure_vectors(Files& files) {
  const JsonValue document = sign(golden_get());
  const auto variant = [&](const std::string& name, const std::string& what,
                           const std::function<void(JsonValue&)>& change) {
    JsonValue changed = document;
    JsonValue request = *changed.find("request");
    change(request);
    changed.set("request", request);
    verification(files, name, what, text(changed), "request_invalid");
  };
  const auto in_principal = [](JsonValue& request, std::string_view name, const JsonValue& value) {
    JsonValue principal = *request.find("principal");
    principal.set(name, value);
    request.set("principal", principal);
  };
  variant("user-without-session", "A user principal without a session reference.",
          [&](JsonValue& r) { in_principal(r, "session_ref", nullptr); });
  variant("principal-type-mismatch", "A service principal with a user's identifier.",
          [&](JsonValue& r) { in_principal(r, "type", "service"); });
  variant("principal-email", "An email address in place of an identifier.",
          [&](JsonValue& r) { in_principal(r, "id", "person@example.invalid"); });
  variant("missing-decision", "No authorization decision.",
          [](JsonValue& r) { r.set("decision", nullptr); });
  variant("unknown-member", "A member the contract does not have.",
          [](JsonValue& r) { r.set("note", "extra"); });
  variant("unknown-request-version", "A request version this contract does not define.",
          [](JsonValue& r) { r.set("access_request_version", "2"); });
  variant("short-nonce", "A nonce of fewer than 16 bytes.",
          [](JsonValue& r) { r.set("nonce", to_base64url(Bytes(15, 1))); });
  variant("control-character-in-reason", "A line break in the reason.",
          [](JsonValue& r) { r.set("reason", "first\nsecond"); });
  std::string duplicated = text(document);
  const std::string member = "\"attempt\":1,";
  duplicated.insert(duplicated.find(member), "\"attempt\":2,");
  verification(files, "duplicate-member", "A member name that occurs twice.", duplicated,
               "request_invalid");
  verification(files, "truncated", "A document cut short.",
               text(document).substr(0, text(document).size() - 1), "request_invalid");
  verification(files, "empty", "No document at all.", "", "request_invalid");
}

// ---- Scope registration scenarios
// -------------------------------------------------------------------

// Runs steps against the library and records each with its hand-stated expectation.
class ScopeStory {
 public:
  ScopeStory(std::string name, std::string description)
      : name_(std::move(name)), description_(std::move(description)) {}

  struct Expected {
    std::string action;
    std::optional<std::string> code;
    std::optional<std::uint64_t> registered;
    bool alert = false;
  };

  ScopeStory& register_scope(const CaseScope& scope, const Expected& expected,
                             const std::optional<ScopeResolution>& resolution = std::nullopt,
                             const std::string& conflict_id = "") {
    const Sha256Digest digest = digest_of(scope);
    const auto decision = decide_registration(find(scope.case_id), scope, digest, resolution);
    const Expected actual{std::string(to_string(decision.action)), code_of(decision.refusal),
                          registered_of(decision.refusal), decision.operator_alert};
    expect(expected, actual);
    if (decision.action == RegistrationAction::append) {
      state_[scope.case_id] = with_version(find(scope.case_id), scope, digest, resolution);
    } else if (decision.action == RegistrationAction::record_conflict) {
      state_[scope.case_id] = with_conflict(state_.at(scope.case_id), conflict_id);
    }
    steps_.push_back(JsonValue::object(
        {{"step", "register"},
         {"query", register_query(scope, resolution)},
         {"scope_digest", digest.to_string()},
         {"conflict_id_if_recorded",
          conflict_id.empty() ? JsonValue(nullptr) : JsonValue(conflict_id)},
         {"expected", JsonValue::object({{"action", expected.action},
                                         {"code", nullable(expected.code)},
                                         {"registered_scope_version", decimal(expected.registered)},
                                         {"operator_alert", expected.alert}})}}));
    return *this;
  }

  // The purpose that the reads after this call state.
  ScopeStory& stating(std::string purpose) {
    purpose_ = std::move(purpose);
    return *this;
  }

  ScopeStory& read(const std::string& tenant, std::uint64_t version, const Sha256Digest& digest,
                   const std::optional<std::string>& code,
                   std::optional<std::uint64_t> registered = std::nullopt,
                   const std::string& conflict_id = "") {
    const auto check = check_request_scope(find(kCase), tenant, version, digest, purpose_);
    const bool conflict = !conflict_id.empty();
    expect(Expected{conflict ? "conflict" : "", code, registered, false},
           Expected{check.record_conflict ? "conflict" : "", code_of(check.refusal),
                    registered_of(check.refusal), false});
    if (check.record_conflict) {
      state_[kCase] = with_conflict(state_.at(kCase), conflict_id);
    }
    steps_.push_back(JsonValue::object(
        {{"step", "read"},
         {"tenant_id", tenant},
         {"case_id", kCase},
         {"scope_version", to_decimal(version)},
         {"scope_digest", digest.to_string()},
         {"purpose", purpose_},
         {"conflict_id_if_recorded", conflict ? JsonValue(conflict_id) : JsonValue(nullptr)},
         {"expected", JsonValue::object({{"code", nullable(code)},
                                         {"registered_scope_version", decimal(registered)},
                                         {"record_conflict", conflict}})}}));
    return *this;
  }

  void write(Files& files) {
    add(files, "scope-rules/" + name_ + ".json",
        JsonValue::object({{"vector_version", "1"},
                           {"description", description_},
                           {"steps", JsonValue(steps_)}}));
  }

 private:
  static JsonValue nullable(const std::optional<std::string>& value) {
    return value.has_value() ? JsonValue(*value) : JsonValue(nullptr);
  }
  static JsonValue decimal(const std::optional<std::uint64_t>& value) {
    return value.has_value() ? JsonValue(to_decimal(*value)) : JsonValue(nullptr);
  }
  static std::optional<std::string> code_of(const std::optional<AccessRefusal>& refusal) {
    return refusal.has_value() ? std::optional<std::string>(to_string(refusal->code))
                               : std::nullopt;
  }
  static std::optional<std::uint64_t> registered_of(const std::optional<AccessRefusal>& refusal) {
    return refusal.has_value() ? refusal->registered_scope_version : std::nullopt;
  }

  [[nodiscard]] const RegisteredCase* find(const std::string& case_id) const {
    const auto found = state_.find(case_id);
    return found == state_.end() ? nullptr : &found->second;
  }

  void expect(const Expected& expected, const Expected& actual) const {
    if (expected.action != actual.action || expected.code != actual.code ||
        expected.registered != actual.registered || expected.alert != actual.alert) {
      die("scope story " + name_ + ", step " + std::to_string(steps_.size() + 1) + ": got " +
          actual.action + " " + actual.code.value_or("no code"));
    }
  }

  std::string name_;
  std::string description_;
  std::string purpose_ = "incident_investigation";
  JsonArray steps_;
  std::map<std::string, RegisteredCase> state_;
};

CaseScope widened(std::uint64_t version) {
  CaseScope scope = golden_scope(version);
  scope.source_ids.emplace_back("sensor-golden-3");
  return scope;
}

void ordinary_stories(Files& files) {
  const auto v1 = golden_scope(1);
  const auto v2 = widened(2);
  auto closed = widened(3);
  closed.status = CaseStatus::closed;
  auto revoked = widened(4);
  revoked.status = CaseStatus::revoked;
  ScopeStory("lifecycle", "Register, widen, close and revoke; reads follow the registered version.")
      .read(kTenantA, 1, digest_of(v1), "case_not_registered")
      .register_scope(v1, {"append", std::nullopt, std::nullopt})
      .read(kTenantA, 1, digest_of(v1), std::nullopt)
      .register_scope(v2, {"append", std::nullopt, std::nullopt})
      .read(kTenantA, 1, digest_of(v1), "scope_stale", 2)
      .read(kTenantA, 2, digest_of(v2), std::nullopt)
      .register_scope(closed, {"append", std::nullopt, std::nullopt})
      .read(kTenantA, 3, digest_of(closed), std::nullopt)
      .register_scope(revoked, {"append", std::nullopt, std::nullopt})
      .read(kTenantA, 4, digest_of(revoked), "scope_revoked", 4)
      .register_scope(widened(5), {"refuse", "scope_revoked", 4})
      .register_scope(revoked, {"acknowledge", std::nullopt, std::nullopt})
      .write(files);
  ScopeStory("repeat", "A repeated registration is acknowledged and appends nothing.")
      .register_scope(v1, {"append", std::nullopt, std::nullopt})
      .register_scope(v1, {"acknowledge", std::nullopt, std::nullopt})
      .register_scope(v2, {"append", std::nullopt, std::nullopt})
      .register_scope(v1, {"acknowledge", std::nullopt, std::nullopt})
      .read(kTenantA, 2, digest_of(v2), std::nullopt)
      .write(files);
  auto audit = golden_scope(2);
  audit.purpose = "audit";
  ScopeStory("purpose", "A read is served only for the purpose of the registered scope.")
      .register_scope(v1, {"append", std::nullopt, std::nullopt})
      .stating("audit")
      .read(kTenantA, 1, digest_of(v1), "scope_outside_case", 1)
      .read(kTenantB, 1, digest_of(v1), "case_not_registered")
      .register_scope(audit, {"append", std::nullopt, std::nullopt})
      .read(kTenantA, 1, digest_of(v1), "scope_stale", 2)
      .read(kTenantA, 2, digest_of(audit), std::nullopt)
      .stating("incident_investigation")
      .read(kTenantA, 2, digest_of(audit), "scope_outside_case", 2)
      .write(files);
  ScopeStory("reordered", "Versions sent out of order are refused until the missing ones arrive.")
      .register_scope(v2, {"refuse", "scope_version_unregistered", std::nullopt})
      .register_scope(v1, {"append", std::nullopt, std::nullopt})
      .register_scope(widened(3), {"refuse", "scope_version_unregistered", 1})
      .read(kTenantA, 3, digest_of(widened(3)), "scope_version_unregistered", 1)
      .register_scope(v2, {"append", std::nullopt, std::nullopt})
      .register_scope(widened(3), {"append", std::nullopt, std::nullopt})
      .write(files);
  auto foreign = golden_scope(1);
  foreign.tenant_id = kTenantB;
  auto foreign_next = widened(2);
  foreign_next.tenant_id = kTenantB;
  ScopeStory("another-tenant",
             "A case identifier registered by tenant A and claimed by tenant B: not_found with an "
             "operator alert, a read by B answers as for an unknown case, and A is unaffected.")
      .register_scope(v1, {"append", std::nullopt, std::nullopt})
      .register_scope(foreign, {"refuse", "not_found", std::nullopt, true})
      .register_scope(foreign_next, {"refuse", "not_found", std::nullopt, true})
      .read(kTenantB, 1, digest_of(foreign), "case_not_registered")
      .read(kTenantB, 1, digest_of(v1), "case_not_registered")
      .read(kTenantA, 1, digest_of(v1), std::nullopt)
      .register_scope(v2, {"append", std::nullopt, std::nullopt})
      .write(files);
}

// The state most resolution stories start from: version 5 registered, then sent again with other
// content, which records conflict 1.
ScopeStory conflicted(const std::string& name, const std::string& description) {
  ScopeStory story(name, description);
  for (std::uint64_t version = 1; version <= 5; ++version) {
    story.register_scope(golden_scope(version), {"append", std::nullopt, std::nullopt});
  }
  story.register_scope(widened(5), {"record_conflict", "scope_conflict", 5}, std::nullopt,
                       id("cfl", 1));
  return story;
}

void conflict_stories(Files& files) {
  const ScopeStory::Expected frozen{"refuse", "scope_conflict", 5};
  const ScopeStory::Expected appended{"append", std::nullopt, std::nullopt};
  const auto resolves = [](std::uint8_t conflict, std::optional<VersionRange> superseded) {
    return ScopeResolution{id("cfl", conflict), superseded, id("pdc", 7)};
  };
  conflicted("conflict-freezes",
             "The same version with another digest: every read is refused, and no ordinary "
             "registration is accepted, until a resolution.")
      .read(kTenantA, 5, digest_of(golden_scope(5)), "scope_conflict", 5)
      .read(kTenantA, 5, digest_of(widened(5)), "scope_conflict", 5)
      .register_scope(golden_scope(5), frozen)
      .register_scope(widened(5), frozen)
      .register_scope(golden_scope(6), frozen)
      .write(files);
  ScopeStory("conflict-found-by-read",
             "A read that names the registered version with another digest.")
      .register_scope(golden_scope(1), appended)
      .read(kTenantA, 1, digest_of(widened(1)), "scope_conflict", 1, id("cfl", 1))
      .read(kTenantA, 1, digest_of(golden_scope(1)), "scope_conflict", 1)
      .register_scope(golden_scope(2), appended, resolves(1, std::nullopt))
      .read(kTenantA, 2, digest_of(golden_scope(2)), std::nullopt)
      .write(files);
  conflicted("resolution-skipping-versions",
             "Version 8 names the conflict and lists 6 to 7: accepted. The superseded numbers can "
             "never be registered, and the next version is 9.")
      .register_scope(widened(8), appended, resolves(1, VersionRange{6, 7}))
      .read(kTenantA, 8, digest_of(widened(8)), std::nullopt)
      .register_scope(golden_scope(6), {"refuse", "scope_stale", 8})
      .register_scope(golden_scope(7), {"refuse", "scope_stale", 8})
      .register_scope(golden_scope(9), appended)
      .write(files);
  conflicted("resolution-incorrect",
             "Resolutions that do not name the open conflict, or do not list exactly the versions "
             "they skip, change nothing.")
      .register_scope(widened(8), frozen)
      .register_scope(widened(8), frozen, resolves(2, VersionRange{6, 7}))
      .register_scope(widened(8), frozen, resolves(1, std::nullopt))
      .register_scope(widened(8), frozen, resolves(1, VersionRange{6, 6}))
      .register_scope(widened(8), frozen, resolves(1, VersionRange{7, 7}))
      .register_scope(widened(8), frozen, resolves(1, VersionRange{5, 7}))
      .register_scope(widened(8), frozen, resolves(1, VersionRange{6, 8}))
      .register_scope(widened(6), frozen, resolves(1, VersionRange{6, 6}))
      .register_scope(widened(5), frozen, resolves(1, std::nullopt))
      .register_scope(widened(4), frozen, resolves(1, std::nullopt))
      .read(kTenantA, 5, digest_of(golden_scope(5)), "scope_conflict", 5)
      .register_scope(widened(6), appended, resolves(1, std::nullopt))
      .write(files);
  conflicted("resolution-replayed-and-stale",
             "A resolution repeated after it was applied is acknowledged; the same version with "
             "another resolution is refused; a later version cannot reuse a closed conflict.")
      .register_scope(widened(8), appended, resolves(1, VersionRange{6, 7}))
      .register_scope(widened(8), {"acknowledge", std::nullopt, std::nullopt},
                      resolves(1, VersionRange{6, 7}))
      .register_scope(widened(8), {"acknowledge", std::nullopt, std::nullopt})
      .register_scope(widened(8), {"refuse", "request_invalid", 8}, resolves(2, VersionRange{6, 7}))
      .register_scope(widened(9), {"refuse", "request_invalid", 8}, resolves(1, std::nullopt))
      .register_scope(widened(12), {"refuse", "scope_version_unregistered", 8},
                      resolves(1, VersionRange{9, 11}))
      .read(kTenantA, 8, digest_of(widened(8)), std::nullopt)
      .write(files);
  conflicted("resolution-concurrent",
             "Two resolutions of one conflict, applied in either order under the vault's lock: the "
             "second sees the first. Here 6 is applied before 8.")
      .register_scope(widened(6), appended, resolves(1, std::nullopt))
      .register_scope(golden_scope(8), {"refuse", "scope_version_unregistered", 6},
                      resolves(1, VersionRange{6, 7}))
      .read(kTenantA, 6, digest_of(widened(6)), std::nullopt)
      .write(files);
  conflicted("second-conflict",
             "A second conflict after a resolution is a conflict of its own; the first one's "
             "identifier does not resolve it.")
      .register_scope(widened(6), appended, resolves(1, std::nullopt))
      .register_scope(golden_scope(6), {"record_conflict", "scope_conflict", 6}, std::nullopt,
                      id("cfl", 2))
      .register_scope(golden_scope(7), {"refuse", "scope_conflict", 6}, resolves(1, std::nullopt))
      .register_scope(golden_scope(7), appended, resolves(2, std::nullopt))
      .write(files);
  auto revoking = widened(6);
  revoking.status = CaseStatus::revoked;
  conflicted("resolution-by-revocation", "A conflict can be ended by revoking the scope.")
      .register_scope(revoking, appended, resolves(1, std::nullopt))
      .read(kTenantA, 6, digest_of(revoking), "scope_revoked", 6)
      .write(files);
  ScopeStory("resolution-without-conflict", "A resolution for a case that has no conflict.")
      .register_scope(golden_scope(1), {"refuse", "request_invalid", std::nullopt},
                      resolves(1, std::nullopt))
      .register_scope(golden_scope(1), appended)
      .register_scope(golden_scope(2), {"refuse", "request_invalid", 1}, resolves(1, std::nullopt))
      .register_scope(golden_scope(4), {"refuse", "scope_version_unregistered", 1},
                      resolves(1, VersionRange{2, 3}))
      .write(files);
}

// ---- Write and check
// ---- Responses ----------------------------------------------------------------------------------

// Responses are composed here by hand: no vault exists yet that could answer. The TypeScript
// reference checks them against the contract.
JsonValue served(const std::string& operation, const JsonValue& custody_id, JsonValue result) {
  return JsonValue::object({{"access_response_version", "1"},
                            {"access_id", id("acc", 1)},
                            {"attempt", 1},
                            {"operation", operation},
                            {"status", "served"},
                            {"custody_id", custody_id},
                            {"error", nullptr},
                            {"result", std::move(result)}});
}

JsonValue refused(const std::string& operation, const JsonValue& custody_id, AccessErrorCode code,
                  const JsonValue& registered_version) {
  JsonValue response = served(operation, custody_id, nullptr);
  response.set("status", "refused");
  response.set("error", JsonValue::object({{"code", to_string(code)},
                                           {"registered_scope_version", registered_version}}));
  return response;
}

void valid_response(Files& files, const std::string& name, const std::string& description,
                    const JsonValue& response) {
  add(files, "access-response/valid/" + name + ".json",
      JsonValue::object(
          {{"vector_version", "1"}, {"description", description}, {"response", response}}));
}

// schema_rejects false: the response contract alone accepts it, and the caller's further checks
// (protocol section 6) must refuse it.
void invalid_response(Files& files, const std::string& name, const std::string& violation,
                      bool schema_rejects, const JsonValue& response) {
  add(files, "access-response/invalid/" + name + ".json",
      JsonValue::object({{"vector_version", "1"},
                         {"violation", violation},
                         {"schema_rejects", schema_rejects},
                         {"response", response}}));
}

JsonValue evidence_item(const JsonValue& envelope, const std::string& state,
                        const JsonValue& holds) {
  return JsonValue::object({{"ledger_position", "42"},
                            {"envelope", envelope},
                            {"verification_policy_version", "1"},
                            {"retention", JsonValue::object({{"state", state},
                                                             {"policy_version", "1"},
                                                             {"hold_custody_ids", holds}})}});
}

JsonValue custody_entry(std::uint8_t number, const std::string& phase,
                        const std::string& recorded_at, const JsonValue& evidence_ids) {
  // Any well-formed digest: a projection cannot be checked against the ledger.
  const Sha256Digest entry_hash = digest_of(golden_scope(number));
  return JsonValue::object(
      {{"custody_id", id("cus", number)},
       {"ledger_position", std::to_string(number)},
       {"entry_hash", entry_hash.to_string()},
       {"recorded_at_utc", recorded_at},
       {"action", "access"},
       {"phase", phase},
       {"actor", JsonValue::object({{"type", "user"},
                                    {"id", id("usr", 1)},
                                    {"authentication", "control_plane_attested"}})},
       {"access_id", id("acc", 1)},
       {"attempt", 1},
       {"operation", "evidence.get"},
       {"decision_id", id("pdc", 1)},
       {"approval_id", nullptr},
       {"purpose", "incident_investigation"},
       {"reason", nullptr},
       {"outcome_code", nullptr},
       {"evidence_count", 1},
       {"evidence_ids", evidence_ids}});
}

JsonValue registered_scope(std::uint64_t version) {
  return JsonValue::object({{"scope_version", to_decimal(version)},
                            {"scope_digest", digest_of(golden_scope(version)).to_string()},
                            {"status", "open"},
                            {"registered_at_utc", "2026-03-01T11:00:00Z"}});
}

void response_vectors(Files& files, const JsonValue& envelope) {
  const std::string custody = id("cus", 1);
  const JsonValue item = evidence_item(envelope, "retained", JsonValue::array({}));
  const JsonValue get_result = JsonValue::object({{"item", item}});

  valid_response(
      files, "evidence-get", "One record, held by a custody-recorded hold.",
      served("evidence.get", custody,
             JsonValue::object(
                 {{"item", evidence_item(envelope, "held", JsonValue::array({id("cus", 9)}))}})));
  valid_response(files, "evidence-get-original-disposed",
                 "One record whose acquired original was removed by a recorded command.",
                 served("evidence.get", custody,
                        JsonValue::object({{"item", evidence_item(envelope, "original_disposed",
                                                                  JsonValue::array({}))}})));
  valid_response(files, "evidence-list", "A page that is not the last.",
                 served("evidence.list", custody,
                        JsonValue::object({{"items", JsonValue::array({item})},
                                           {"next_cursor", "b3BhcXVlLWN1cnNvcg"}})));
  valid_response(
      files, "evidence-list-empty", "An empty last page. It was still recorded in custody.",
      served("evidence.list", custody,
             JsonValue::object({{"items", JsonValue::array({})}, {"next_cursor", nullptr}})));
  valid_response(
      files, "custody-history", "An access that was attempted and completed.",
      served("custody.history", custody,
             JsonValue::object(
                 {{"entries",
                   JsonValue::array({custody_entry(2, "release_attempted", "2026-03-01T11:40:00Z",
                                                   JsonValue::array({id("evd", 3)})),
                                     custody_entry(3, "release_completed",
                                                   "2026-03-01T11:40:00.25Z", nullptr)})},
                  {"next_cursor", nullptr}})));
  valid_response(
      files, "case-scope-register", "A new version, appended.",
      served("case_scope.register", custody,
             JsonValue::object({{"appended", true}, {"registered", registered_scope(1)}})));
  valid_response(
      files, "case-scope-register-repeated",
      "A version registered before: nothing was appended and no custody record written.",
      served("case_scope.register", nullptr,
             JsonValue::object({{"appended", false}, {"registered", registered_scope(1)}})));
  valid_response(files, "case-scope-get", "The registered state. No custody record: no release.",
                 served("case_scope.get", nullptr,
                        JsonValue::object({{"registered", registered_scope(1)},
                                           {"superseded", JsonValue::array({})},
                                           {"open_conflict", nullptr}})));
  valid_response(
      files, "case-scope-get-open-conflict", "A case whose reads are stopped by a conflict.",
      served("case_scope.get", nullptr,
             JsonValue::object(
                 {{"registered", registered_scope(4)},
                  {"superseded",
                   JsonValue::array({JsonValue::object({{"first", "2"}, {"last", "3"}})})},
                  {"open_conflict",
                   JsonValue::object({{"conflict_id", id("cfl", 1)},
                                      {"scope_version", "4"},
                                      {"registered_digest", digest_of(golden_scope(4)).to_string()},
                                      {"offered_digest", digest_of(golden_scope(5)).to_string()},
                                      {"recorded_at_utc", "2026-03-01T11:50:00Z"}})}})));
  const auto confirmed = [](const JsonValue& sources) {
    return served("case_scope.confirm_sources", nullptr,
                  JsonValue::object({{"registered", registered_scope(1)}, {"sources", sources}}));
  };
  const auto source = [](const std::string& source_id, bool enrolled) {
    return JsonValue::object({{"source_id", source_id}, {"enrolled", enrolled}});
  };
  valid_response(files, "case-scope-confirm-sources",
                 "One source belongs to the tenant, one does not. No custody record: no release.",
                 confirmed(JsonValue::array(
                     {source("sensor-golden-1", true), source("sensor-golden-2", false)})));
  invalid_response(files, "confirm-sources-names-another-tenant",
                   "An answer that says who else has the source.", false, [&] {
                     JsonValue other = source("sensor-golden-1", false);
                     other.set("tenant_id", id("tnt", 2));
                     return confirmed(JsonValue::array({other}));
                   }());
  invalid_response(
      files, "confirm-sources-without-an-answer", "A source for which nothing is said.", false,
      confirmed(JsonValue::array({JsonValue::object({{"source_id", "sensor-golden-1"}})})));
  valid_response(files, "custody-record-access", "A fact recorded for the control plane.",
                 served("custody.record_access", custody,
                        JsonValue::object({{"recorded_custody_id", custody}, {"appended", true}})));
  valid_response(
      files, "custody-record-outcome-repeated", "An outcome that was recorded before.",
      served("custody.record_outcome", custody,
             JsonValue::object({{"recorded_custody_id", custody}, {"appended", false}})));

  valid_response(files, "refused-scope-stale", "Refused, recorded, with the registered version.",
                 refused("evidence.get", custody, AccessErrorCode::scope_stale, "2"));
  valid_response(files, "refused-custody-unavailable",
                 "Refused because custody could not be written: nothing was released.",
                 refused("evidence.get", nullptr, AccessErrorCode::custody_unavailable, nullptr));
  JsonValue anonymous =
      refused("evidence.get", nullptr, AccessErrorCode::caller_not_authenticated, nullptr);
  anonymous.set("access_id", nullptr);
  anonymous.set("attempt", nullptr);
  anonymous.set("operation", nullptr);
  valid_response(files, "refused-not-authenticated",
                 "The request did not authenticate: nothing from it is echoed.", anonymous);

  invalid_response(files, "refused-with-result", "A refusal that also carries data.", true, [&] {
    JsonValue response = refused("evidence.get", custody, AccessErrorCode::not_found, nullptr);
    response.set("result", get_result);
    return response;
  }());
  invalid_response(files, "refused-with-message", "A refusal with a message text.", true, [&] {
    JsonValue response = refused("evidence.get", nullptr, AccessErrorCode::not_found, nullptr);
    response.set("error", JsonValue::object({{"code", "not_found"},
                                             {"registered_scope_version", nullptr},
                                             {"message", "no such record"}}));
    return response;
  }());
  invalid_response(files, "served-with-error", "A served response that names an error.", true, [&] {
    JsonValue response = served("evidence.get", custody, get_result);
    response.set("error",
                 JsonValue::object({{"code", "not_found"}, {"registered_scope_version", nullptr}}));
    return response;
  }());
  invalid_response(files, "served-without-access-id", "A served response that names no request.",
                   true, [&] {
                     JsonValue response = served("evidence.get", custody, get_result);
                     response.set("access_id", nullptr);
                     return response;
                   }());
  invalid_response(files, "unknown-status", "A status that is neither served nor refused.", true,
                   [&] {
                     JsonValue response = served("evidence.get", custody, get_result);
                     response.set("status", "partial");
                     return response;
                   }());
  invalid_response(files, "read-without-custody", "A served read that names no custody record.",
                   false, served("evidence.get", nullptr, get_result));
  invalid_response(
      files, "result-of-another-operation", "A list result under evidence.get.", false,
      served("evidence.get", custody,
             JsonValue::object({{"items", JsonValue::array({item})}, {"next_cursor", nullptr}})));
  invalid_response(files, "served-unknown-operation", "An operation the registry does not have.",
                   false, served("evidence.erase", custody, get_result));
  JsonValue altered = envelope;
  altered.set("content_hash", "sha256:00");
  invalid_response(
      files, "envelope-breaks-its-contract", "An envelope that is not valid.", false,
      served(
          "evidence.get", custody,
          JsonValue::object({{"item", evidence_item(altered, "retained", JsonValue::array({}))}})));
}

// ----------------------------------------------------------------------------------

std::optional<std::string> read_file(const fs::path& path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) {
    return std::nullopt;
  }
  return std::string{std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
}

int write_or_check(bool write, const fs::path& root, const Files& files) {
  int drift = 0;
  for (const auto& [path, bytes] : files) {
    const fs::path target = root / path;
    if (write) {
      fs::create_directories(target.parent_path());
      std::ofstream out(target, std::ios::binary | std::ios::trunc);
      out << bytes;
      if (!out) {
        std::cerr << "evidence_access_vectors: cannot write " << target << '\n';
        return 2;
      }
    } else if (read_file(target) != bytes) {
      std::cerr << "missing or different: " << path << '\n';
      drift = 1;
    }
  }
  if (!fs::is_directory(root)) {
    return drift;
  }
  for (const auto& entry : fs::recursive_directory_iterator(root)) {
    const std::string relative = fs::relative(entry.path(), root).generic_string();
    if (!entry.is_regular_file() || relative == ".gitattributes" || files.contains(relative)) {
      continue;
    }
    if (write) {
      fs::remove(entry.path());
    } else {
      std::cerr << "unexpected: " << relative << '\n';
      drift = 1;
    }
  }
  return drift;
}

/// The distinct request documents of the verification vectors, by the vector's name.
Files request_corpus(const Files& files) {
  constexpr std::string_view kFolder = "access-request/verification/";
  Files corpus;
  std::set<std::string> seen;
  for (const auto& [path, bytes] : files) {
    if (!path.starts_with(kFolder)) {
      continue;
    }
    const auto vector = must(parse_json(bytes), "verification vector");
    const auto* document = vector.find("document_text");
    const auto* text = document == nullptr ? nullptr : document->if_string();
    if (text == nullptr) {
      die("no document_text in " + path);
    }
    if (seen.insert(*text).second) {
      corpus.emplace(fs::path(path).stem().string(), *text);
    }
  }
  return corpus;
}

int run(int argc, char** argv) {
  const std::vector<std::string> args(
      argv + 1, argv + argc);  // NOLINT(cppcoreguidelines-pro-bounds-pointer-arithmetic)
  if (args.size() != 3 || (args[0] != "--write" && args[0] != "--check")) {
    std::cerr << "usage: evidence_access_vectors --write|--check <contracts-dir> <corpus-dir>\n";
    return 2;
  }
  Files files;
  case_scope_vectors(files);
  add_keys_file(files);
  valid_requests(files);
  authentication_vectors(files);
  freshness_vectors(files);
  binding_vectors(files);
  structure_vectors(files);
  ordinary_stories(files);
  conflict_stories(files);
  const auto envelope_text =
      read_file(fs::path(args[1]) / "fixtures/evidence/envelope/valid/process.envelope.json");
  if (!envelope_text.has_value()) {
    std::cerr << "evidence_access_vectors: cannot read the Phase 2A envelope vector\n";
    return 2;
  }
  response_vectors(files, must(parse_json(*envelope_text), "envelope vector"));
  if (unexplained()) {
    die("an example is refused for another reason than its own");
  }
  const bool write = args[0] == "--write";
  const Files corpus = request_corpus(files);
  const int status =
      std::max(write_or_check(write, fs::path(args[1]) / "fixtures" / "evidence-access", files),
               write_or_check(write, args[2], corpus));
  if (status == 0) {
    std::cout << "evidence_access_vectors: " << files.size() << " files and " << corpus.size()
              << " corpus files " << (write ? "written" : "match") << '\n';
  } else if (status == 1) {
    std::cerr << "evidence_access_vectors: run --write and review the difference\n";
  }
  return status;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(argc, argv);
  } catch (const std::exception& error) {
    std::cerr << "evidence_access_vectors: " << error.what() << '\n';
  } catch (...) {
    std::cerr << "evidence_access_vectors: unknown exception\n";
  }
  return 2;
}
