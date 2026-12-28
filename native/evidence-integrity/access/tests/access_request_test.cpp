// Access requests, queries, service keys, request policy and the nonce window. The golden vectors
// (fixtures/evidence-access, checked by evidence_access_vectors) cover the wire forms; these tests
// cover the properties around them.

#include "agentforge/evidence/access/access_request.hpp"

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/testing.hpp"

namespace agentforge::evidence::access {
namespace {

using std::chrono::seconds;
using testing::utc;

constexpr std::string_view kKey = "control-plane-a";
constexpr std::string_view kReceived = "2026-03-01T12:00:01Z";

std::string id(std::string_view prefix, std::uint8_t n) {
  Uuid uuid{0x01, 0x90, 0x00, 0x00, 0x00, 0x00, 0x70, 0x00, 0x80, 0x00};
  uuid[15] = n;
  return format_id(prefix, uuid);
}

// The refusal's code, or nothing: compared as a value, so no test reads an absent refusal.
std::optional<AccessErrorCode> code_of(const std::optional<AccessRefusal>& refusal) {
  return refusal.has_value() ? std::optional(refusal->code) : std::nullopt;
}

AccessRequest request() {
  AccessRequest q;
  q.audience = "vault-1";
  q.service_id = id("svc", 1);
  q.operation = "evidence.get";
  q.tenant_id = id("tnt", 1);
  q.case_id = id("case", 1);
  q.scope_version = 1;
  q.principal = {PrincipalType::user,         id("usr", 1), to_base64url(Bytes(32, 1)), "forge-web",
                 utc("2026-03-01T11:00:00Z"), std::nullopt};
  q.decision = {id("pdc", 1), "policy-1", std::nullopt};
  q.purpose = "incident_investigation";
  q.correlation_id = id("req", 1);
  q.access_id = id("acc", 1);
  q.idempotency_key = "k-1";
  q.query = JsonValue::object({{"evidence_id", id("evd", 1)}});
  q.query_hash = access_query_hash(q.query).value();
  q.issued_at_utc = utc("2026-03-01T12:00:00Z");
  q.expires_at_utc = utc("2026-03-01T12:00:10Z");
  q.nonce = to_base64url(Bytes(16, 1));
  q.key_id = derive_key_id(kAlgEd25519, testing::test_key(kKey).public_key().value()).value();
  q.alg = kAlgEd25519;
  return q;
}

ServiceKeyRegistry keys() {
  ServiceKeyRegistry registry;
  EXPECT_TRUE(registry
                  .add({id("svc", 1), testing::test_key(kKey).public_key().value(),
                        utc("2026-01-01T00:00:00Z"), std::nullopt, std::nullopt, true})
                  .has_value());
  return registry;
}

AccessRequestPolicy policy() {
  AccessRequestPolicy p;
  p.vault_id = "vault-1";
  p.allow_test_keys = true;
  return p;
}

std::string document(const AccessRequest& q) {
  const auto signed_request = sign_access_request(q, testing::test_key(kKey));
  EXPECT_TRUE(signed_request.has_value());
  return canonicalize(signed_access_request_to_json(signed_request.value())).value();
}

std::optional<AccessErrorCode> outcome(const AccessRequest& q, const AccessRequestPolicy& p,
                                       std::string_view received = kReceived) {
  const auto result = verify_access_request(document(q), keys(), p, utc(received));
  return result ? std::nullopt : std::optional(result.error().code);
}

TEST(AccessErrors, MatchTheRegistryFileInOrder) {
  std::ifstream in(std::filesystem::path(AGENTFORGE_CONTRACTS_DIR) /
                   "schemas/evidence-access/error-codes.json");
  ASSERT_TRUE(in);
  const std::string text{std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
  const auto registry = parse_json(text).value();
  const auto* codes = registry.find("error_codes")->if_object();
  ASSERT_NE(codes, nullptr);
  ASSERT_EQ(codes->size(), kAccessErrorCodeNames.size());
  for (std::size_t index = 0; index < codes->size(); ++index) {
    EXPECT_EQ((*codes)[index].name, kAccessErrorCodeNames.at(index));
  }
}

TEST(AccessOperations, MatchTheRegistryFile) {
  std::ifstream in(std::filesystem::path(AGENTFORGE_CONTRACTS_DIR) /
                   "schemas/evidence-access/operations.json");
  ASSERT_TRUE(in);
  const std::string text{std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
  const auto registry = parse_json(text).value();
  for (const auto& operation : *registry.find("operations")->if_object()) {
    EXPECT_TRUE(decode_access_query(operation.name, JsonValue(JsonObject{})).has_value())
        << operation.name;
  }
  EXPECT_FALSE(decode_access_query("evidence.delete", JsonValue(JsonObject{})).has_value());
}

TEST(AccessRequestDocument, RoundTripKeepsTheCanonicalForm) {
  auto q = request();
  q.reason = "stated reason";
  q.principal.mfa = MfaStatement{false, "otp"};
  const auto canonical = canonical_access_request(q).value();
  const auto decoded = decode_access_request(parse_json(canonical).value()).value();
  EXPECT_EQ(canonical_access_request(decoded).value(), canonical);
}

TEST(AccessRequestDocument, SigningRefusesAnotherKeyOrAnInvalidRequest) {
  EXPECT_EQ(sign_access_request(request(), testing::test_key("control-plane-b")).error().code,
            ErrorCode::invalid_argument);
  auto q = request();
  q.expires_at_utc = q.issued_at_utc;
  EXPECT_EQ(sign_access_request(q, testing::test_key(kKey)).error().code,
            ErrorCode::invalid_record);
}

TEST(AccessRequestDocument, ReasonIsBoundedInCharacters) {
  auto q = request();
  q.reason = std::string(512, 'a');
  EXPECT_TRUE(canonical_access_request(q).has_value());
  q.reason = std::string(513, 'a');
  EXPECT_FALSE(canonical_access_request(q).has_value());
  std::string wide;
  for (int index = 0; index < 512; ++index) {
    wide += "\xE2\x82\xAC";  // Three bytes each: 512 characters, 1536 bytes.
  }
  q.reason = wide;
  EXPECT_TRUE(canonical_access_request(q).has_value());
  q.reason = "";
  EXPECT_FALSE(canonical_access_request(q).has_value());
}

TEST(AccessVerification, AcceptsAndReturnsTheTypedQuery) {
  const auto result = verify_access_request(document(request()), keys(), policy(), utc(kReceived));
  ASSERT_TRUE(result.has_value()) << result.error().detail;
  const auto* query = std::get_if<EvidenceGetQuery>(&result.value().query);
  ASSERT_NE(query, nullptr);
  EXPECT_EQ(query->evidence_id, id("evd", 1));
}

// The query when the operation is known and its parameters are valid, otherwise nothing.
template <typename Query>
std::optional<Query> decoded(std::string_view operation, const JsonValue& value) {
  const auto result = decode_access_query(operation, value);
  if (!result.has_value() || !result->has_value()) {
    return std::nullopt;
  }
  const auto* query = std::get_if<Query>(&result->value());
  return query == nullptr ? std::nullopt : std::optional<Query>(*query);
}

std::optional<EvidenceListQuery> list_between(JsonValue from, JsonValue until) {
  return decoded<EvidenceListQuery>("evidence.list",
                                    JsonValue::object({{"limit", std::int64_t{10}},
                                                       {"cursor", JsonValue()},
                                                       {"source_ids", JsonValue()},
                                                       {"event_types", JsonValue()},
                                                       {"ingest_from_utc", std::move(from)},
                                                       {"ingest_until_utc", std::move(until)}}));
}

// A refused query compares as one without a limit, so a refusal never looks like an open bound.
TEST(AccessQueries, ListBoundsReachTheCaller) {
  const auto both = list_between("2026-03-01T12:00:00Z", "2026-03-01T12:00:00.000000001Z")
                        .value_or(EvidenceListQuery{});
  EXPECT_EQ(both.limit, 10);
  EXPECT_EQ(both.ingest_from_utc, utc("2026-03-01T12:00:00Z"));
  EXPECT_EQ(both.ingest_until_utc, utc("2026-03-01T12:00:00.000000001Z"));
  const auto open = list_between(JsonValue(), "2026-03-01T12:00:00Z").value_or(EvidenceListQuery{});
  EXPECT_EQ(open.limit, 10);
  EXPECT_EQ(open.ingest_from_utc, std::nullopt);
}

TEST(AccessQueries, ListBoundsOutOfOrderOrNotRealAreRefused) {
  EXPECT_FALSE(list_between("2026-03-01T12:00:00Z", "2026-03-01T12:00:00Z").has_value());
  EXPECT_FALSE(list_between("2026-02-30T12:00:00Z", JsonValue()).has_value());
}

TEST(AccessQueries, HistoryNamesTheCaseOrOneRecord) {
  const auto history = [](JsonValue evidence_id) {
    return decoded<CustodyHistoryQuery>(
        "custody.history", JsonValue::object({{"limit", std::int64_t{10}},
                                              {"cursor", JsonValue()},
                                              {"evidence_id", std::move(evidence_id)}}));
  };
  const auto one = history(id("evd", 1)).value_or(CustodyHistoryQuery{});
  EXPECT_EQ(one.limit, 10);
  EXPECT_EQ(one.evidence_id, id("evd", 1));
  const auto all = history(JsonValue()).value_or(CustodyHistoryQuery{});
  EXPECT_EQ(all.limit, 10);
  EXPECT_EQ(all.evidence_id, std::nullopt);
  EXPECT_FALSE(history(id("case", 1)).has_value());
}

TEST(AccessQueries, TheQuestionAboutTheSourcesOfACaseHasNoParameters) {
  const auto question = [](JsonValue query) {
    return decoded<CaseScopeConfirmSourcesQuery>("case_scope.confirm_sources", std::move(query));
  };
  EXPECT_TRUE(question(JsonValue::object({})).has_value());
  // The names come from the registered scope. A caller cannot ask about others.
  EXPECT_FALSE(
      question(JsonValue::object({{"source_ids", evidence::JsonArray{"src-a"}}})).has_value());
  EXPECT_FALSE(question(JsonValue()).has_value());
}

TEST(AccessVerification, AuthenticationComesBeforeEveryOtherAnswer) {
  // An unauthenticated caller learns nothing about audience, lifetime or operation.
  auto q = request();
  q.audience = "another-vault";
  q.operation = "evidence.delete";
  const auto result = verify_access_request(document(q), ServiceKeyRegistry{}, policy(),
                                            utc("2027-01-01T00:00:00Z"));
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, AccessErrorCode::caller_not_authenticated);
}

TEST(AccessVerification, EveryBitOfTheSignatureMatters) {
  const auto signed_request = sign_access_request(request(), testing::test_key(kKey)).value();
  auto bytes = from_base64url(signed_request.signature.value).value();
  for (const std::size_t position :
       {std::size_t{0}, std::size_t{31}, std::size_t{32}, bytes.size() - 1}) {
    auto altered = signed_request;
    auto changed = bytes;
    changed[position] ^= 0x01U;
    altered.signature.value = to_base64url(changed);
    const auto text = canonicalize(signed_access_request_to_json(altered)).value();
    const auto result = verify_access_request(text, keys(), policy(), utc(kReceived));
    ASSERT_FALSE(result.has_value()) << position;
    EXPECT_EQ(result.error().code, AccessErrorCode::caller_not_authenticated) << position;
  }
}

TEST(AccessVerification, FormattingOfTheDocumentDoesNotMatter) {
  const auto json = signed_access_request_to_json(
      sign_access_request(request(), testing::test_key(kKey)).value());
  const auto text = canonicalize(json).value();
  const auto result = verify_access_request("  " + text + "\n", keys(), policy(), utc(kReceived));
  EXPECT_TRUE(result.has_value());
}

TEST(AccessVerification, RefusalDetailsNeverEchoInput) {
  auto q = request();
  q.audience = "SECRET-LOOKING-AUDIENCE";
  const auto result = verify_access_request(document(q), keys(), policy(), utc(kReceived));
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().detail.find("SECRET"), std::string::npos);
}

TEST(AccessPolicy, RangesAreEnforced) {
  auto p = policy();
  EXPECT_TRUE(validate_policy(p).has_value());
  for (const auto lifetime : {seconds{0}, seconds{61}, seconds{-1}}) {
    p.request_max_lifetime = lifetime;
    EXPECT_FALSE(validate_policy(p).has_value()) << lifetime.count();
  }
  p = policy();
  for (const auto skew : {seconds{-1}, seconds{6}}) {
    p.clock_skew_allowance = skew;
    EXPECT_FALSE(validate_policy(p).has_value()) << skew.count();
  }
  p = policy();
  p.vault_id = "";
  EXPECT_FALSE(validate_policy(p).has_value());
  // An invalid policy refuses; it never falls back to a default.
  EXPECT_EQ(outcome(request(), p), AccessErrorCode::internal_error);
}

TEST(AccessPolicy, TestKeysAreRefusedByDefault) {
  AccessRequestPolicy p;
  p.vault_id = "vault-1";
  EXPECT_EQ(outcome(request(), p), AccessErrorCode::caller_not_authenticated);
}

TEST(ServiceKeys, RegistryRefusesDuplicatesAndInvalidEntries) {
  auto registry = keys();
  const auto key = testing::test_key(kKey).public_key().value();
  const auto other = testing::test_key("control-plane-b").public_key().value();
  const auto from = utc("2026-01-01T00:00:00Z");
  EXPECT_FALSE(registry.add({id("svc", 2), key, from, std::nullopt, std::nullopt, true}));
  EXPECT_FALSE(registry.add({"svc_1", other, from, std::nullopt, std::nullopt, true}));
  EXPECT_FALSE(registry.add({id("svc", 1), other, from, from, std::nullopt, true}));
  EXPECT_TRUE(registry.add({id("svc", 1), other, from, std::nullopt, std::nullopt, true}));
}

TEST(NonceWindowTest, RefusesASecondUseUntilExpiry) {
  NonceWindow window(8, seconds{0});
  const auto q = request();
  EXPECT_FALSE(window.admit(q, utc(kReceived)).has_value());
  EXPECT_EQ(code_of(window.admit(q, utc("2026-03-01T12:00:09Z"))),
            AccessErrorCode::request_replayed);
}

TEST(NonceWindowTest, TheSameNonceUnderAnotherKeyIsAnotherNonce) {
  NonceWindow window(8, seconds{0});
  auto q = request();
  EXPECT_FALSE(window.admit(q, utc(kReceived)).has_value());
  q.key_id = "kid_" + std::string(64, 'a');
  EXPECT_FALSE(window.admit(q, utc(kReceived)).has_value());
}

TEST(NonceWindowTest, WhenFullOfLiveEntriesItRefusesAndForgetsNothing) {
  NonceWindow window(2, seconds{2});
  struct Step {
    std::uint8_t nonce;
    std::string_view received_at;
    std::optional<AccessErrorCode> refused_with;
  };
  const std::vector<Step> steps{
      {1, kReceived, std::nullopt},
      {2, kReceived, std::nullopt},
      // Entries stay until the expiry plus the allowance, so there is no room and no forgetting.
      {3, "2026-03-01T12:00:11Z", AccessErrorCode::limit_exceeded},
      {1, "2026-03-01T12:00:11Z", AccessErrorCode::request_replayed},
      {3, "2026-03-01T12:00:12Z", std::nullopt},
  };
  for (std::size_t index = 0; index < steps.size(); ++index) {
    auto q = request();
    q.nonce = to_base64url(Bytes(16, steps[index].nonce));
    EXPECT_EQ(code_of(window.admit(q, utc(steps[index].received_at))), steps[index].refused_with)
        << "step " << index + 1;
  }
  EXPECT_EQ(window.size(), 1U);
}

}  // namespace
}  // namespace agentforge::evidence::access
