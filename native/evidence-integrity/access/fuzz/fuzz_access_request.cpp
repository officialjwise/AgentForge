// Fuzz harness: the reader of evidence access requests, which sees input from a caller that has not
// been authenticated yet. Each input is one request document.
//
//   1. As received: whatever is accepted satisfies what the vault relies on afterwards.
//   2. Signed again with the service's test key, so that the checks behind the signature are
//   reached
//      by changed documents too. A valid signature must then never be refused as unauthenticated.
//   3. The query, read by the definition of every operation: a decoded query is within its bounds.
//
// Any violation aborts, which libFuzzer and the replay report.

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/testing.hpp"

namespace agentforge::evidence::access {
namespace {

// The same key, service, vault and receipt time as the golden vectors, which are the seeds.
constexpr std::string_view kKeyLabel = "control-plane-a";
constexpr std::string_view kVault = "vault-dev-golden";
constexpr std::string_view kReceived = "2026-03-01T12:00:01Z";
constexpr std::string_view kService = "svc_01j0000000e008000000000001";
constexpr std::array<std::string_view, 8> kOperations{
    "evidence.list",          "evidence.get",
    "custody.history",        "case_scope.register",
    "case_scope.get",         "custody.record_access",
    "custody.record_outcome", "case_scope.confirm_sources"};

void require(bool condition) {
  if (!condition) {
    std::abort();
  }
}

struct Vault {
  ServiceKeyRegistry keys;
  AccessRequestPolicy policy;
  UtcTime received = testing::utc(kReceived);
  Ed25519PrivateKey key = testing::test_key(kKeyLabel);
  std::string key_id;

  Vault() {
    const auto public_key = key.public_key().value();
    key_id = derive_key_id(kAlgEd25519, public_key).value();
    require(keys.add({std::string(kService), public_key, testing::utc("2026-01-01T00:00:00Z"),
                      std::nullopt, std::nullopt, true})
                .has_value());
    policy.vault_id = kVault;
    policy.allow_test_keys = true;
  }
};

const Vault& vault() {
  static const Vault instance;
  return instance;
}

bool strictly_ascending(const std::vector<std::string>& values) {
  return std::ranges::adjacent_find(values, std::greater_equal<>{}) == values.end();
}

struct WithinBounds {
  static bool page(std::int64_t limit) { return limit >= 1 && limit <= kMaxPageSize; }

  bool operator()(const EvidenceListQuery& query) const {
    const auto until = query.ingest_until_utc;
    const bool ordered =
        !until.has_value() || !query.ingest_from_utc.has_value() || query.ingest_from_utc < until;
    return page(query.limit) && ordered && strictly_ascending(query.source_ids) &&
           strictly_ascending(query.event_types);
  }
  bool operator()(const CustodyHistoryQuery& query) const { return page(query.limit); }
  bool operator()(const CustodyRecordAccessQuery& query) const {
    return !query.evidence_ids.empty() && query.evidence_ids.size() <= 100 &&
           strictly_ascending(query.evidence_ids);
  }
  bool operator()(const CustodyRecordOutcomeQuery& query) const {
    return query.target_attempt >= 1;
  }
  bool operator()(const EvidenceGetQuery& query) const { return !query.evidence_id.empty(); }
  bool operator()(const CaseScopeRegisterQuery& query) const {
    return case_scope_digest(query.case_scope).has_value();
  }
  bool operator()(const CaseScopeGetQuery& /*query*/) const { return true; }
  bool operator()(const CaseScopeConfirmSourcesQuery& /*query*/) const { return true; }
};

void check_accepted(const VerifiedAccessRequest& verified) {
  const auto& request = verified.request;
  const auto& v = vault();
  require(request.audience == kVault);
  require(request.issued_at_utc <= v.received);
  require(v.received < request.expires_at_utc);
  require(access_query_hash(request.query).value() == request.query_hash);
  require(std::visit(WithinBounds{}, verified.query));
}

void check_document(std::string_view document, bool signature_is_valid) {
  const auto& v = vault();
  const auto result = verify_access_request(document, v.keys, v.policy, v.received);
  if (result) {
    check_accepted(result.value());
    return;
  }
  require(!signature_is_valid || result.error().code != AccessErrorCode::caller_not_authenticated);
}

void check_queries(const JsonValue& query) {
  for (const auto operation : kOperations) {
    const auto decoded = decode_access_query(operation, query);
    require(decoded.has_value());  // Every operation of the registry is known.
    if (decoded.has_value() && decoded->has_value()) {
      require(std::visit(WithinBounds{}, decoded->value()));
    }
  }
}

void check_resigned(AccessRequest request) {
  const auto& v = vault();
  request.service_id = kService;
  request.key_id = v.key_id;
  request.alg = kAlgEd25519;
  const auto resigned = sign_access_request(std::move(request), v.key);
  if (!resigned) {
    return;  // Not a valid request under the contract.
  }
  const auto document = canonicalize(signed_access_request_to_json(resigned.value()));
  require(document.has_value());
  check_document(document.value(), true);
}

void fuzz_one(std::string_view text) {
  check_document(text, false);
  const auto parsed = parse_json(text);
  if (!parsed) {
    return;
  }
  const auto* request = parsed.value().find("request");
  const auto* query = request == nullptr ? nullptr : request->find("query");
  check_queries(query == nullptr ? parsed.value() : *query);

  auto decoded = decode_signed_access_request(parsed.value());
  if (!decoded) {
    return;
  }
  // What was decoded says the same as what was read: the signature covers this form.
  const auto canonical = canonical_access_request(decoded.value().request);
  require(canonical.has_value() && request != nullptr);
  require(canonicalize(*request).value() == canonical.value());
  check_resigned(std::move(decoded).value().request);
}

}  // namespace
}  // namespace agentforge::evidence::access

// NOLINTNEXTLINE(readability-identifier-naming): libFuzzer entry point.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as text.
  agentforge::evidence::access::fuzz_one({reinterpret_cast<const char*>(data), size});
  return 0;
}
