#pragma once

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/forensics/access.hpp"
#include "contract_schemas.hpp"
#include "vault_fixture.hpp"

namespace agentforge::forensics::testing {

namespace access = evidence::access;

inline constexpr std::string_view kCaseA = "case_01j0000000e008000000000001";
inline constexpr std::string_view kCaseB = "case_01j0000000e008000000000002";
inline constexpr std::string_view kPurpose = "incident_investigation";
inline constexpr std::string_view kApproval = "apr_01j0000000e008000000000001";
inline constexpr std::string_view kDecision = "pdc_01j0000000e008000000000001";

[[nodiscard]] inline std::string numbered(std::string_view prefix, std::uint32_t number) {
  const auto digits = std::to_string(number);
  return std::string(prefix) + "_01j0000000e008" + std::string(12 - digits.size(), '0') + digits;
}
[[nodiscard]] inline JsonValue texts(const std::vector<std::string>& items) {
  evidence::JsonArray array;
  for (const auto& item : items) {
    array.emplace_back(item);
  }
  return array;
}
[[nodiscard]] inline JsonValue list_query(std::int64_t limit = 100, JsonValue cursor = nullptr) {
  return JsonValue::object({{"limit", limit},
                            {"cursor", std::move(cursor)},
                            {"source_ids", nullptr},
                            {"event_types", nullptr},
                            {"ingest_from_utc", nullptr},
                            {"ingest_until_utc", nullptr}});
}
[[nodiscard]] inline JsonValue get_query(std::string evidence_id) {
  return JsonValue::object({{"evidence_id", std::move(evidence_id)}});
}
[[nodiscard]] inline JsonValue history_query(JsonValue evidence_id = nullptr,
                                             std::int64_t limit = 100, JsonValue cursor = nullptr) {
  return JsonValue::object(
      {{"limit", limit}, {"cursor", std::move(cursor)}, {"evidence_id", std::move(evidence_id)}});
}

/// A vault that is asked for evidence as the control plane asks: with signed requests, checked as
/// they arrive. Every answer, and at the end every entry of every log, is held against the
/// contract.
class AccessFixture : public VaultFixture {
 protected:
  /// One question. What a test does not name has a value that is right.
  // NOLINTBEGIN(readability-redundant-member-init): compilers warn about a member without an
  // initializer that a test does not name.
  struct Ask {
    std::string operation;
    JsonValue query;
    std::string tenant{kTenantA};
    std::string case_id{kCaseA};
    std::string purpose{kPurpose};
    std::string reason{};
    /// Unset: the last scope of the case that the test registered.
    std::optional<access::CaseScope> scope{};
    /// 0: an access of its own.
    std::uint32_t access = 0;
    std::int64_t attempt = 1;
    /// Empty: a key of its own.
    std::string key{};
    bool other_service = false;
    bool as_service = false;
  };
  // NOLINTEND(readability-redundant-member-init)
  struct Served {
    AccessContext context;
    AccessAnswer answer;

    [[nodiscard]] std::string code() const {
      return answer.refusal.has_value() ? std::string(to_string(answer.refusal->code)) : "";
    }
  };

  void SetUp() override {
    VaultFixture::SetUp();
    for (const bool other : {false, true}) {
      ASSERT_TRUE(
          service_keys_.add({.service_id = service_id(other),
                             .public_key = service_key(other).public_key().value(),
                             .valid_from_utc = evidence::testing::utc("2026-01-01T00:00:00Z"),
                             .valid_until_utc = std::nullopt,
                             .revoked_at_utc = std::nullopt,
                             .test_only = true}));
    }
  }
  void TearDown() override {
    if (ingestor_ == nullptr) {
      return;
    }
    for (const auto& tenant : vault_->registry().state().tenants()) {
      expect_valid_log(layout(tenant).custody, "evidence/custody-record.v1.schema.json",
                       "evidence/custody-actions.json", "actions", "action", "details");
      expect_valid_log(layout(tenant).ledger, "evidence/ledger-entry.v1.schema.json",
                       "evidence/ledger-entry-types.json", "entry_types", "entry_type", "body");
    }
  }

  // ---- Cases ----------------------------------------------------------------------------------

  [[nodiscard]] static access::CaseScope scope_of(std::string_view case_id = kCaseA,
                                                  std::uint64_t version = 1,
                                                  std::vector<std::string> sources = {"src-a"},
                                                  std::string_view tenant = kTenantA) {
    access::CaseScope scope;
    scope.tenant_id = tenant;
    scope.case_id = case_id;
    scope.scope_version = version;
    scope.purpose = kPurpose;
    scope.source_ids = std::move(sources);
    return scope;
  }
  [[nodiscard]] static Ask registration(const access::CaseScope& scope,
                                        JsonValue resolution = nullptr) {
    return {.operation = "case_scope.register",
            .query = JsonValue::object({{"case_scope", access::case_scope_to_json(scope)},
                                        {"resolution", std::move(resolution)}}),
            .tenant = scope.tenant_id,
            .case_id = scope.case_id,
            .purpose = scope.purpose,
            .scope = scope};
  }
  void register_scope(const access::CaseScope& scope) {
    const auto served = ask(registration(scope));
    ASSERT_EQ(served.code(), "") << served.answer.refusal->detail;
    ASSERT_TRUE(*served.answer.result.find("appended")->if_bool());
    scopes_.insert_or_assign({scope.tenant_id, scope.case_id}, scope);
  }

  /// Which sources of the case belong to the tenant?
  [[nodiscard]] static Ask confirmation(std::string_view case_id = kCaseA,
                                        std::string_view tenant = kTenantA) {
    return {.operation = "case_scope.confirm_sources",
            .query = JsonValue::object({}),
            .tenant = std::string(tenant),
            .case_id = std::string(case_id),
            .as_service = true};
  }
  /// The sources of an answer in its order, each with "+" when it belongs to the tenant and "-"
  /// when it does not.
  [[nodiscard]] static std::vector<std::string> confirmed(const JsonValue& result) {
    std::vector<std::string> found;
    const auto* sources = result.find("sources");
    if (sources == nullptr) {
      return found;
    }
    for (const auto& source : *sources->if_array()) {
      found.push_back(text(source, "source_id") +
                      (*source.find("enrolled")->if_bool() ? "+" : "-"));
    }
    return found;
  }
  /// One more collector of a tenant, or a new version of its enrollment.
  void enroll_with(std::string_view tenant, std::string_view collector,
                   std::vector<std::string> sources) {
    auto request = enrollment_request(tenant, collector, "key-of-" + std::string(collector));
    request.source_ids = std::move(sources);
    const auto enrolled = enroll_collector(*vault_, request, actor(), because("a test"));
    ASSERT_TRUE(enrolled) << why(enrolled);
  }

  // ---- Questions ------------------------------------------------------------------------------

  /// The request as its bytes arrive.
  [[nodiscard]] std::string document(const Ask& ask) {
    const auto known = scopes_.find({ask.tenant, ask.case_id});
    const auto scope = ask.scope.value_or(
        known != scopes_.end() ? known->second : scope_of(ask.case_id, 1, {"src-a"}, ask.tenant));
    const auto number = ask.access != 0 ? ask.access : ++accesses_;
    access::AccessRequest request;
    request.audience = vault_->config().vault_id;
    request.service_id = service_id(ask.other_service);
    request.operation = ask.operation;
    request.tenant_id = ask.tenant;
    request.case_id = ask.case_id;
    request.scope_version = scope.scope_version;
    request.scope_digest = access::case_scope_digest(scope).value();
    if (ask.as_service) {
      request.principal = {.type = access::PrincipalType::service,
                           .id = request.service_id,
                           .session_ref = std::nullopt,
                           .client_id = "forge-control-plane",
                           .auth_time_utc = std::nullopt,
                           .mfa = std::nullopt};
    } else {
      request.principal = {
          .type = access::PrincipalType::user,
          .id = "usr_01j0000000e008000000000001",
          .session_ref = std::string(43, 'W'),
          .client_id = "forge-web",
          .auth_time_utc = evidence::testing::utc("2026-03-01T11:30:00Z"),
          .mfa = access::MfaStatement{.fresh = true, .method_class = "phishing_resistant"}};
      request.principal.session_ref->back() = 'o';  // 32 bytes end in a digit with two zero bits.
    }
    request.decision = {.decision_id = std::string(kDecision),
                        .policy_version = "policy-7",
                        .approval_id = std::nullopt};
    request.purpose = ask.purpose;
    request.reason = ask.reason.empty() ? std::nullopt : std::optional(ask.reason);
    request.correlation_id = numbered("req", number);
    request.access_id = numbered("acc", number);
    request.idempotency_key = ask.key.empty() ? "key-" + std::to_string(number) : ask.key;
    request.attempt = ask.attempt;
    request.query = ask.query;
    request.query_hash = access::access_query_hash(ask.query).value();
    request.issued_at_utc = sources_->clock.now_utc();
    request.expires_at_utc = evidence::add_seconds(request.issued_at_utc, 10);
    evidence::Bytes nonce(16);
    EXPECT_TRUE(nonces_.fill(nonce));
    request.nonce = evidence::to_base64url(nonce);
    const auto key = service_key(ask.other_service);
    request.key_id = evidence::derive_key_id("ed25519", key.public_key().value()).value();
    request.alg = "ed25519";
    const auto signed_request = access::sign_access_request(std::move(request), key);
    EXPECT_TRUE(signed_request);
    return evidence::canonicalize(access::signed_access_request_to_json(signed_request.value()))
        .value();
  }
  /// The call that a document becomes at the vault's door.
  [[nodiscard]] AccessCall call(const Ask& ask) {
    const auto text = document(ask);
    const access::AccessRequestPolicy policy{.vault_id = vault_->config().vault_id,
                                             .allow_test_keys = true};
    const auto verified =
        access::verify_access_request(text, service_keys_, policy, sources_->clock.now_utc());
    EXPECT_TRUE(verified) << to_string(verified.error().code) << ": " << verified.error().detail;
    return attested_call(verified.value(), text).value();
  }
  [[nodiscard]] Served serve(const AccessCall& call, std::string_view tenant = kTenantA) {
    Served served{.context = call.context,
                  .answer = EvidenceAccess(store(tenant), options_).serve(call)};
    expect_valid_response(served);
    return served;
  }
  [[nodiscard]] Served ask(const Ask& question) { return serve(call(question), question.tenant); }
  /// The same through the development tool.
  [[nodiscard]] Served ask_as_developer(const DevelopmentRequest& request,
                                        std::string_view tenant = kTenantA) {
    const auto call = development_call(*vault_, request);
    EXPECT_TRUE(call) << call.error().detail;
    return serve(call.value(), tenant);
  }
  [[nodiscard]] VaultResult<bool> finish(const Served& served, std::string_view failure = {},
                                         std::string_view tenant = kTenantA) {
    return EvidenceAccess(store(tenant), options_).finish(served.context, served.answer, failure);
  }
  void expect_refused_with(const Ask& question, std::string_view code) {
    const auto served = ask(question);
    EXPECT_EQ(served.code(), code) << question.operation;
    EXPECT_TRUE(served.answer.result.is_null());
    EXPECT_FALSE(served.answer.release_until.has_value());
  }

  // ---- What is found --------------------------------------------------------------------------

  [[nodiscard]] static std::vector<JsonValue> items(const Served& served,
                                                    std::string_view name = "items") {
    const auto* found = served.answer.result.find(name);
    return found == nullptr ? std::vector<JsonValue>() : *found->if_array();
  }
  [[nodiscard]] static JsonValue cursor(const Served& served) {
    const auto* found = served.answer.result.find("next_cursor");
    return found == nullptr ? JsonValue(nullptr) : *found;
  }
  [[nodiscard]] static std::vector<std::string> ids(const Served& served) {
    std::vector<std::string> found;
    for (const auto& item : items(served)) {
      found.push_back(text(*item.find("envelope"), "evidence_id"));
    }
    return found;
  }
  /// The evidence of one batch, in its order.
  [[nodiscard]] std::vector<std::string> ids_of(std::uint32_t batch_number,
                                                std::string_view tenant = kTenantA) {
    std::vector<std::string> found;
    const auto* batch = ledger(tenant).batch(SimulatedSource::batch_id(batch_number));
    EXPECT_NE(batch, nullptr);
    const auto held = read_held(store(tenant).derived(), *batch);
    EXPECT_TRUE(held);
    for (const auto& record : held.value().records) {
      found.push_back(text(record.envelope, "evidence_id"));
    }
    return found;
  }
  [[nodiscard]] std::vector<JsonValue> custody(std::string_view action = {},
                                               std::string_view tenant = kTenantA) const {
    auto all = bodies(layout(tenant).custody);
    if (!action.empty()) {
      std::erase_if(all,
                    [action](const JsonValue& body) { return text(body, "action") != action; });
    }
    return all;
  }
  [[nodiscard]] std::vector<JsonValue> rejected(std::string_view channel,
                                                std::string_view tenant = kTenantA) const {
    auto all = bodies(layout(tenant).rejections);
    std::erase_if(all,
                  [channel](const JsonValue& body) { return text(body, "channel") != channel; });
    return all;
  }

  // ---- The contract ---------------------------------------------------------------------------

  static void expect_valid_response(const Served& served) {
    const auto encoded = encode_access_response(served.context, served.answer);
    ASSERT_TRUE(encoded) << why(encoded);
    ASSERT_EQ(encoded.value().back(), '\n');
    const auto response = evidence::parse_json(
        std::string_view(encoded.value()).substr(0, encoded.value().size() - 1));
    ASSERT_TRUE(response);
    const std::string schema = "schemas/evidence-access/access-response.v1.schema.json";
    EXPECT_EQ(schema_problem(response.value(), schema), "");
    if (served.answer.refusal.has_value()) {
      return;
    }
    const auto operations = contract("schemas/evidence-access/operations.json");
    const auto* operation = operations.find("operations")->find(served.context.operation);
    ASSERT_NE(operation, nullptr);
    EXPECT_EQ(schema_problem(*response.value().find("result"), schema, text(*operation, "result")),
              "");
    if (text(*operation, "kind") == "read") {
      EXPECT_FALSE(served.answer.custody_id.empty());
      EXPECT_TRUE(served.answer.release_until.has_value());
    }
    std::vector<JsonValue> found = items(served);
    if (const auto* item = served.answer.result.find("item"); item != nullptr) {
      found.push_back(*item);
    }
    for (const auto& item : found) {
      EXPECT_EQ(schema_problem(*item.find("envelope"), "schemas/evidence/envelope.v1.schema.json"),
                "");
    }
  }
  /// Every line of a log against its schema, and the part that depends on its type against the
  /// definition that the registry names.
  void expect_valid_log(const std::string& directory, const std::string& schema,
                        const std::string& registry, std::string_view members,
                        std::string_view type_member, std::string_view part) const {
    const auto types = contract("schemas/" + registry);
    for (const auto& path : files_->files_under(directory)) {
      const auto content = files_->content(path);
      for (std::size_t start = 0; start < content.size();) {
        const auto end = content.find('\n', start);
        const auto entry = evidence::parse_json(content.substr(start, end - start));
        start = end == std::string::npos ? content.size() : end + 1;
        if (!entry) {
          continue;  // A test left a damaged end.
        }
        EXPECT_EQ(schema_problem(entry.value(), "schemas/" + schema), "");
        const auto* body = entry.value().find("body");
        const auto type = text(*body, type_member);
        const auto* rule = types.find(members)->find(type);
        ASSERT_NE(rule, nullptr) << type;
        EXPECT_EQ(schema_problem(part == "body" ? *body : *body->find(part), "schemas/" + schema,
                                 text(*rule, part)),
                  "")
            << type;
      }
    }
  }

  [[nodiscard]] static evidence::Ed25519PrivateKey service_key(bool other) {
    return evidence::testing::test_key(other ? "control-plane-other-service" : "control-plane-a");
  }
  [[nodiscard]] static std::string service_id(bool other = false) {
    return numbered("svc", other ? 2 : 1);
  }

  AccessOptions options_;
  access::ServiceKeyRegistry service_keys_;
  std::map<std::pair<std::string, std::string>, access::CaseScope> scopes_;
  std::uint32_t accesses_ = 0;
  evidence::testing::DeterministicRandom nonces_{"nonces"};
};

}  // namespace agentforge::forensics::testing
