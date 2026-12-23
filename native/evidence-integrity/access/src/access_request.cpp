#include "agentforge/evidence/access/access_request.hpp"

#include <algorithm>
#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "access_decode.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "decode.hpp"

namespace agentforge::evidence::access {
namespace {

constexpr std::int64_t kMaxAttempt = 1000;
constexpr std::size_t kMaxReasonBytes = 2048;  // 512 characters of at most 4 bytes.
constexpr std::size_t kMaxReasonCharacters = 512;
constexpr std::size_t kNonceBytes = 16;
constexpr std::size_t kSessionRefBytes = 32;

Result<void> invalid(const char* what) {
  return Result<void>::failure(Error{ErrorCode::invalid_record, what});
}

bool decodes_to(std::string_view text, std::size_t bytes) {
  const auto decoded = from_base64url(text);
  return decoded.has_value() && decoded.value().size() == bytes;
}

// Dotted snake_case: two to four parts of at most 32 characters.
bool is_operation_name(std::string_view text) {
  std::size_t parts = 0;
  while (true) {
    const auto dot = text.find('.');
    const auto part = text.substr(0, dot);
    if (part.size() > 32 || !detail::is_snake_name(part)) {
      return false;
    }
    ++parts;
    if (dot == std::string_view::npos) {
      return parts >= 2 && parts <= 4;
    }
    text.remove_prefix(dot + 1);
  }
}

bool is_policy_version(std::string_view text) {
  return text.size() <= 64 && detail::is_simple_id(text);
}

// Counts Unicode characters of valid UTF-8 (the parser and the canonicalizer check validity).
bool is_reason(std::string_view text) {
  const auto characters = std::ranges::count_if(
      text, [](char c) { return (static_cast<unsigned char>(c) & 0xC0U) != 0x80U; });
  return !text.empty() && text.size() <= kMaxReasonBytes &&
         static_cast<std::size_t>(characters) <= kMaxReasonCharacters &&
         std::ranges::none_of(text, [](char c) {
           const auto byte = static_cast<unsigned char>(c);
           return byte < 0x20U || byte == 0x7FU;
         });
}

Result<void> check_principal(const AccessPrincipal& p) {
  const bool user = p.type == PrincipalType::user;
  if (!is_id(user ? kUserIdPrefix : kServiceIdPrefix, p.id)) {
    return invalid("access_request.principal.id: does not match the principal type");
  }
  if (user != p.session_ref.has_value()) {
    return invalid("access_request.principal.session_ref: set for a user, null for a service");
  }
  if (p.session_ref.has_value() && !decodes_to(*p.session_ref, kSessionRefBytes)) {
    return invalid("access_request.principal.session_ref: expected 32 bytes in base64url");
  }
  if (user && !p.auth_time_utc.has_value()) {
    return invalid("access_request.principal.auth_time_utc: required for a user");
  }
  if (!detail::is_simple_id(p.client_id)) {
    return invalid("access_request.principal.client_id: not a simple identifier");
  }
  if (p.mfa.has_value() && !detail::is_snake_name(p.mfa->method_class)) {
    return invalid("access_request.principal.mfa.method_class: not a snake_case name");
  }
  return Result<void>::success();
}

Result<void> check_decision(const AccessDecision& d) {
  if (!is_id(kDecisionIdPrefix, d.decision_id) || !is_policy_version(d.policy_version)) {
    return invalid("access_request.decision: invalid decision_id or policy_version");
  }
  if (d.approval_id.has_value() && !is_id(kApprovalIdPrefix, *d.approval_id)) {
    return invalid("access_request.decision.approval_id: expected an approval ID or null");
  }
  return Result<void>::success();
}

Result<void> check_identifiers(const AccessRequest& q) {
  if (!detail::is_simple_id(q.audience)) {
    return invalid("access_request.audience: not a simple identifier");
  }
  if (!is_id(kServiceIdPrefix, q.service_id) || !is_id(kTenantIdPrefix, q.tenant_id) ||
      !is_id(kCaseIdPrefix, q.case_id) || !is_id(kRequestIdPrefix, q.correlation_id) ||
      !is_id(kAccessIdPrefix, q.access_id)) {
    return invalid("access_request: an identifier has the wrong form");
  }
  if (!is_operation_name(q.operation)) {
    return invalid("access_request.operation: not a dotted snake_case name");
  }
  if (!detail::is_simple_id(q.idempotency_key)) {
    return invalid("access_request.idempotency_key: not a simple identifier");
  }
  return Result<void>::success();
}

Result<void> check_request(const AccessRequest& q) {
  if (auto ok = check_identifiers(q); !ok) {
    return ok;
  }
  if (auto ok = check_principal(q.principal); !ok) {
    return ok;
  }
  if (auto ok = check_decision(q.decision); !ok) {
    return ok;
  }
  if (q.scope_version == 0) {
    return invalid("access_request.scope_version: at least 1");
  }
  if (!detail::is_snake_name(q.purpose)) {
    return invalid("access_request.purpose: not a snake_case name");
  }
  if (q.reason.has_value() && !is_reason(*q.reason)) {
    return invalid("access_request.reason: empty, too long or with a control character");
  }
  if (q.attempt < 1 || q.attempt > kMaxAttempt) {
    return invalid("access_request.attempt: from 1 to 1000");
  }
  if (q.query.if_object() == nullptr) {
    return invalid("access_request.query: not an object");
  }
  if (q.expires_at_utc <= q.issued_at_utc) {
    return invalid("access_request.expires_at_utc: not after issued_at_utc");
  }
  if (!decodes_to(q.nonce, kNonceBytes)) {
    return invalid("access_request.nonce: expected 16 bytes in base64url");
  }
  if (q.alg != kAlgEd25519 || q.key_id.substr(0, 4) != "kid_" || q.key_id.size() != 68 ||
      !from_hex(std::string_view(q.key_id).substr(4))) {
    return invalid("access_request: invalid key_id or alg");
  }
  return Result<void>::success();
}

Result<std::optional<MfaStatement>> decode_mfa(const JsonValue& value) {
  using Mfa = std::optional<MfaStatement>;
  if (value.is_null()) {
    return Result<Mfa>::success(std::nullopt);
  }
  const detail::ObjectReader r(value, "access_request.principal.mfa");
  if (auto ok = r.expect_members({"fresh", "method_class"}); !ok) {
    return Result<Mfa>::failure(std::move(ok).error());
  }
  auto fresh = r.boolean("fresh");
  auto method = r.string("method_class");
  if (!fresh || !method) {
    return fail<Mfa>(ErrorCode::invalid_record,
                     "access_request.principal.mfa: a member has the wrong type");
  }
  return Result<Mfa>::success(MfaStatement{fresh.value(), std::move(method).value()});
}

Result<AccessPrincipal> decode_principal(const JsonValue& value) {
  const detail::ObjectReader r(value, "access_request.principal");
  if (auto ok =
          r.expect_members({"type", "id", "session_ref", "client_id", "auth_time_utc", "mfa"});
      !ok) {
    return Result<AccessPrincipal>::failure(std::move(ok).error());
  }
  auto type = r.string("type");
  auto id = r.string("id");
  auto session = r.nullable_string("session_ref");
  auto client = r.string("client_id");
  auto auth_time = r.nullable_time("auth_time_utc");
  if (!type || !id || !session || !client || !auth_time) {
    return fail<AccessPrincipal>(ErrorCode::invalid_record,
                                 "access_request.principal: a member has the wrong type");
  }
  if (type.value() != "user" && type.value() != "service") {
    return r.failure<AccessPrincipal>("type", "user or service");
  }
  auto mfa = decode_mfa(r.member("mfa"));
  if (!mfa) {
    return Result<AccessPrincipal>::failure(std::move(mfa).error());
  }
  return Result<AccessPrincipal>::success(
      AccessPrincipal{type.value() == "user" ? PrincipalType::user : PrincipalType::service,
                      std::move(id).value(), std::move(session).value(), std::move(client).value(),
                      auth_time.value(), std::move(mfa).value()});
}

Result<AccessDecision> decode_decision(const JsonValue& value) {
  const detail::ObjectReader r(value, "access_request.decision");
  if (auto ok = r.expect_members({"decision_id", "policy_version", "approval_id"}); !ok) {
    return Result<AccessDecision>::failure(std::move(ok).error());
  }
  auto decision = r.string("decision_id");
  auto policy = r.string("policy_version");
  auto approval = r.nullable_string("approval_id");
  if (!decision || !policy || !approval) {
    return fail<AccessDecision>(ErrorCode::invalid_record,
                                "access_request.decision: a member has the wrong type");
  }
  return Result<AccessDecision>::success(AccessDecision{
      std::move(decision).value(), std::move(policy).value(), std::move(approval).value()});
}

// Copies a string member into `target`; the first failure is kept in `error`.
void read_string(const detail::ObjectReader& r, std::string_view name, std::string& target,
                 std::optional<Error>& error) {
  auto value = r.string(name);
  if (value) {
    target = std::move(value).value();
  } else if (!error.has_value()) {
    error = std::move(value).error();
  }
}

template <typename T>
void read_value(Result<T> value, T& target, std::optional<Error>& error) {
  if (value) {
    target = std::move(value).value();
  } else if (!error.has_value()) {
    error = std::move(value).error();
  }
}

AccessRefusal refusal(AccessErrorCode code, std::string detail) {
  return AccessRefusal{code, std::move(detail), std::nullopt};
}

// Authentication: the enrolled key and the signature.
std::optional<AccessRefusal> authenticate(const SignedAccessRequest& signed_request,
                                          const ServiceKeyRegistry& keys,
                                          const AccessRequestPolicy& policy,
                                          const UtcTime& received_at) {
  constexpr auto kDenied = AccessErrorCode::caller_not_authenticated;
  const AccessRequest& q = signed_request.request;
  const ServiceKey* key = keys.find(q.key_id);
  if (key == nullptr) {
    return refusal(kDenied, "the signing key is not enrolled");
  }
  if (key->service_id != q.service_id) {
    return refusal(kDenied, "the signing key is enrolled for another service");
  }
  if (key->test_only && !policy.allow_test_keys) {
    return refusal(kDenied, "a test key, and test keys are not allowed");
  }
  if (key->revoked_at_utc.has_value()) {
    return refusal(kDenied, "the signing key is revoked");
  }
  if (received_at < key->valid_from_utc ||
      (key->valid_until_utc.has_value() && received_at >= *key->valid_until_utc)) {
    return refusal(kDenied, "the signing key is outside its validity");
  }
  const auto canonical = canonical_access_request(q);
  if (!canonical) {
    return refusal(AccessErrorCode::request_invalid, canonical.error().detail);
  }
  const auto signature = from_base64url(signed_request.signature.value);
  if (!signature) {
    return refusal(kDenied, "the signature is malformed");
  }
  const auto valid = verify_in_domain(key->public_key, SignatureTag::access_request,
                                      canonical.value(), signature.value());
  if (!valid) {
    return refusal(AccessErrorCode::internal_error, valid.error().detail);
  }
  if (!valid.value()) {
    return refusal(kDenied, "the signature does not verify");
  }
  return std::nullopt;
}

std::optional<AccessRefusal> check_freshness(const AccessRequest& q,
                                             const AccessRequestPolicy& policy,
                                             const UtcTime& received_at) {
  if (q.audience != policy.vault_id) {
    return refusal(AccessErrorCode::request_invalid, "the request names another vault");
  }
  if (q.expires_at_utc > add_seconds(q.issued_at_utc, policy.request_max_lifetime.count())) {
    return refusal(AccessErrorCode::request_invalid, "the lifetime exceeds the maximum");
  }
  if (q.issued_at_utc > add_seconds(received_at, policy.clock_skew_allowance.count())) {
    return refusal(AccessErrorCode::request_invalid, "the request was issued in the future");
  }
  if (received_at >= q.expires_at_utc) {
    return refusal(AccessErrorCode::request_expired, "received at or after the expiry");
  }
  return std::nullopt;
}

// case_scope.register: the signed header and the document name the same case, version and digest.
std::optional<AccessRefusal> check_registration_binding(const AccessRequest& q,
                                                        const CaseScopeRegisterQuery& query) {
  const CaseScope& scope = query.case_scope;
  if (scope.tenant_id != q.tenant_id || scope.case_id != q.case_id ||
      scope.scope_version != q.scope_version) {
    return refusal(AccessErrorCode::request_invalid,
                   "the case scope names another tenant, case or version than the request");
  }
  const auto digest = case_scope_digest(scope);
  if (!digest) {
    return refusal(AccessErrorCode::request_invalid, digest.error().detail);
  }
  if (digest.value() != q.scope_digest) {
    return refusal(AccessErrorCode::request_invalid, "scope_digest is not the document's digest");
  }
  return std::nullopt;
}

}  // namespace

std::string_view to_string(PrincipalType type) noexcept {
  return type == PrincipalType::user ? "user" : "service";
}

JsonValue access_request_to_json(const AccessRequest& request) {
  JsonValue mfa(nullptr);
  if (request.principal.mfa.has_value()) {
    mfa = JsonValue::object({{"fresh", request.principal.mfa->fresh},
                             {"method_class", request.principal.mfa->method_class}});
  }
  return JsonValue::object({
      {"access_request_version", "1"},
      {"audience", request.audience},
      {"service_id", request.service_id},
      {"operation", request.operation},
      {"tenant_id", request.tenant_id},
      {"case_id", request.case_id},
      {"scope_version", to_decimal(request.scope_version)},
      {"scope_digest", request.scope_digest.to_string()},
      {"principal",
       JsonValue::object({
           {"type", to_string(request.principal.type)},
           {"id", request.principal.id},
           {"session_ref", detail::nullable(request.principal.session_ref)},
           {"client_id", request.principal.client_id},
           {"auth_time_utc", detail::nullable_time_json(request.principal.auth_time_utc)},
           {"mfa", std::move(mfa)},
       })},
      {"decision", JsonValue::object({
                       {"decision_id", request.decision.decision_id},
                       {"policy_version", request.decision.policy_version},
                       {"approval_id", detail::nullable(request.decision.approval_id)},
                   })},
      {"purpose", request.purpose},
      {"reason", detail::nullable(request.reason)},
      {"correlation_id", request.correlation_id},
      {"access_id", request.access_id},
      {"idempotency_key", request.idempotency_key},
      {"attempt", request.attempt},
      {"query", request.query},
      {"query_hash", request.query_hash.to_string()},
      {"issued_at_utc", format_utc(request.issued_at_utc)},
      {"expires_at_utc", format_utc(request.expires_at_utc)},
      {"nonce", request.nonce},
      {"key_id", request.key_id},
      {"alg", request.alg},
  });
}

Result<AccessRequest> decode_access_request(const JsonValue& value) {
  const detail::ObjectReader r(value, "access_request");
  if (auto ok = r.expect_members({"access_request_version",
                                  "audience",
                                  "service_id",
                                  "operation",
                                  "tenant_id",
                                  "case_id",
                                  "scope_version",
                                  "scope_digest",
                                  "principal",
                                  "decision",
                                  "purpose",
                                  "reason",
                                  "correlation_id",
                                  "access_id",
                                  "idempotency_key",
                                  "attempt",
                                  "query",
                                  "query_hash",
                                  "issued_at_utc",
                                  "expires_at_utc",
                                  "nonce",
                                  "key_id",
                                  "alg"});
      !ok) {
    return Result<AccessRequest>::failure(std::move(ok).error());
  }
  auto format = r.string("access_request_version");
  if (!format || format.value() != "1") {
    return r.failure<AccessRequest>("access_request_version", "\"1\"");
  }
  AccessRequest q;
  std::optional<Error> error;
  read_string(r, "audience", q.audience, error);
  read_string(r, "service_id", q.service_id, error);
  read_string(r, "operation", q.operation, error);
  read_string(r, "tenant_id", q.tenant_id, error);
  read_string(r, "case_id", q.case_id, error);
  read_string(r, "purpose", q.purpose, error);
  read_string(r, "correlation_id", q.correlation_id, error);
  read_string(r, "access_id", q.access_id, error);
  read_string(r, "idempotency_key", q.idempotency_key, error);
  read_string(r, "nonce", q.nonce, error);
  read_string(r, "key_id", q.key_id, error);
  read_string(r, "alg", q.alg, error);
  read_value(r.decimal_u64("scope_version"), q.scope_version, error);
  read_value(r.hash("scope_digest"), q.scope_digest, error);
  read_value(decode_principal(r.member("principal")), q.principal, error);
  read_value(decode_decision(r.member("decision")), q.decision, error);
  read_value(r.nullable_string("reason"), q.reason, error);
  read_value(r.integer("attempt", 1, kMaxAttempt), q.attempt, error);
  read_value(r.hash("query_hash"), q.query_hash, error);
  read_value(r.time("issued_at_utc"), q.issued_at_utc, error);
  read_value(r.time("expires_at_utc"), q.expires_at_utc, error);
  if (error.has_value()) {
    return Result<AccessRequest>::failure(std::move(*error));
  }
  q.query = r.member("query");
  if (auto ok = check_request(q); !ok) {
    return Result<AccessRequest>::failure(std::move(ok).error());
  }
  return Result<AccessRequest>::success(std::move(q));
}

Result<std::string> canonical_access_request(const AccessRequest& request) {
  if (auto ok = check_request(request); !ok) {
    return Result<std::string>::failure(std::move(ok).error());
  }
  return canonicalize(access_request_to_json(request));
}

JsonValue signed_access_request_to_json(const SignedAccessRequest& signed_request) {
  return JsonValue::object({
      {"request", access_request_to_json(signed_request.request)},
      {"signature", signature_to_json(signed_request.signature)},
  });
}

Result<SignedAccessRequest> decode_signed_access_request(const JsonValue& value) {
  const detail::ObjectReader r(value, "signed_access_request");
  if (auto ok = r.expect_members({"request", "signature"}); !ok) {
    return Result<SignedAccessRequest>::failure(std::move(ok).error());
  }
  auto request = decode_access_request(r.member("request"));
  if (!request) {
    return Result<SignedAccessRequest>::failure(std::move(request).error());
  }
  auto signature = decode_signature(r.member("signature"));
  if (!signature) {
    return Result<SignedAccessRequest>::failure(std::move(signature).error());
  }
  if (signature.value().key_id != request.value().key_id ||
      signature.value().alg != request.value().alg) {
    return fail<SignedAccessRequest>(ErrorCode::invalid_record,
                                     "signed_access_request: the signature names another key");
  }
  return Result<SignedAccessRequest>::success(
      SignedAccessRequest{std::move(request).value(), std::move(signature).value()});
}

Result<Sha256Digest> access_query_hash(const JsonValue& query) {
  auto canonical = canonicalize(query);
  if (!canonical) {
    return Result<Sha256Digest>::failure(std::move(canonical).error());
  }
  return tagged_hash(HashTag::access_query, std::string_view{canonical.value()});
}

Result<SignedAccessRequest> sign_access_request(AccessRequest request,
                                                const Ed25519PrivateKey& key) {
  auto public_key = key.public_key();
  if (!public_key) {
    return Result<SignedAccessRequest>::failure(std::move(public_key).error());
  }
  auto key_id = derive_key_id(kAlgEd25519, public_key.value());
  if (!key_id) {
    return Result<SignedAccessRequest>::failure(std::move(key_id).error());
  }
  if (key_id.value() != request.key_id) {
    return fail<SignedAccessRequest>(ErrorCode::invalid_argument,
                                     "the request names a different key_id than the signing key");
  }
  auto canonical = canonical_access_request(request);
  if (!canonical) {
    return Result<SignedAccessRequest>::failure(std::move(canonical).error());
  }
  auto signature = sign_in_domain(key, SignatureTag::access_request, canonical.value());
  if (!signature) {
    return Result<SignedAccessRequest>::failure(std::move(signature).error());
  }
  SignatureValue value{request.key_id, request.alg,
                       to_base64url(ByteView{signature.value().data(), signature.value().size()})};
  return Result<SignedAccessRequest>::success(
      SignedAccessRequest{std::move(request), std::move(value)});
}

Result<void> ServiceKeyRegistry::add(ServiceKey key) {
  const auto bad = [](const char* what) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, what});
  };
  if (!is_id(kServiceIdPrefix, key.service_id)) {
    return bad("service key: invalid service_id");
  }
  if (key.valid_until_utc.has_value() && *key.valid_until_utc <= key.valid_from_utc) {
    return bad("service key: the validity ends before it starts");
  }
  auto key_id = derive_key_id(kAlgEd25519, key.public_key);
  if (!key_id) {
    return Result<void>::failure(std::move(key_id).error());
  }
  if (!keys_.emplace(std::move(key_id).value(), std::move(key)).second) {
    return bad("service key: already enrolled");
  }
  return Result<void>::success();
}

const ServiceKey* ServiceKeyRegistry::find(std::string_view key_id) const {
  const auto found = keys_.find(key_id);
  return found == keys_.end() ? nullptr : &found->second;
}

Result<void> validate_policy(const AccessRequestPolicy& policy) {
  const auto bad = [](const char* what) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, what});
  };
  if (!detail::is_simple_id(policy.vault_id)) {
    return bad("vault_id: not a simple identifier");
  }
  if (policy.request_max_lifetime < AccessRequestPolicy::kMinLifetime ||
      policy.request_max_lifetime > AccessRequestPolicy::kMaxLifetime) {
    return bad("access.request_max_lifetime: from 1 to 60 seconds");
  }
  if (policy.clock_skew_allowance < std::chrono::seconds{0} ||
      policy.clock_skew_allowance > AccessRequestPolicy::kMaxSkew) {
    return bad("access.clock_skew_allowance: from 0 to 5 seconds");
  }
  return Result<void>::success();
}

Result<VerifiedAccessRequest, AccessRefusal> verify_access_request(
    std::string_view document, const ServiceKeyRegistry& keys, const AccessRequestPolicy& policy,
    const UtcTime& received_at) {
  using Verified = Result<VerifiedAccessRequest, AccessRefusal>;
  if (auto ok = validate_policy(policy); !ok) {
    return Verified::failure(
        refusal(AccessErrorCode::internal_error, std::move(ok).error().detail));
  }
  const auto invalid_request = [](Error error) {
    return Verified::failure(
        refusal(AccessErrorCode::request_invalid,
                std::string(to_string(error.code)) + ": " + std::move(error.detail)));
  };
  auto parsed = parse_json(document);
  if (!parsed) {
    return invalid_request(std::move(parsed).error());
  }
  auto decoded = decode_signed_access_request(parsed.value());
  if (!decoded) {
    return invalid_request(std::move(decoded).error());
  }
  if (auto denied = authenticate(decoded.value(), keys, policy, received_at)) {
    return Verified::failure(std::move(*denied));
  }
  AccessRequest request = std::move(decoded.value().request);
  if (auto denied = check_freshness(request, policy, received_at)) {
    return Verified::failure(std::move(*denied));
  }
  const auto query_hash = access_query_hash(request.query);
  if (!query_hash || query_hash.value() != request.query_hash) {
    return Verified::failure(
        refusal(AccessErrorCode::request_invalid, "query_hash is not the query's hash"));
  }
  auto query = decode_access_query(request.operation, request.query);
  if (!query.has_value()) {
    return Verified::failure(
        refusal(AccessErrorCode::operation_unsupported, "the operation is not known"));
  }
  if (!*query) {
    return invalid_request(std::move(*query).error());
  }
  if (const auto* registration = std::get_if<CaseScopeRegisterQuery>(&query->value())) {
    if (auto denied = check_registration_binding(request, *registration)) {
      return Verified::failure(std::move(*denied));
    }
  }
  return Verified::success(VerifiedAccessRequest{std::move(request), std::move(*query).value()});
}

std::optional<AccessRefusal> NonceWindow::admit(const AccessRequest& request,
                                                const UtcTime& received_at) {
  const std::string key = request.key_id + ":" + request.nonce;
  if (expiry_by_nonce_.contains(key)) {
    return refusal(AccessErrorCode::request_replayed, "the nonce was already used");
  }
  if (expiry_by_nonce_.size() >= capacity_) {
    std::erase_if(expiry_by_nonce_, [&](const auto& entry) {
      return received_at >= add_seconds(entry.second, skew_.count());
    });
  }
  if (expiry_by_nonce_.size() >= capacity_) {
    return refusal(AccessErrorCode::limit_exceeded, "too many requests are still within expiry");
  }
  expiry_by_nonce_.emplace(key, request.expires_at_utc);
  return std::nullopt;
}

}  // namespace agentforge::evidence::access
