#pragma once

#include <chrono>
#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/access/scope_registration.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::evidence::access {

enum class PrincipalType : std::uint8_t { user, service };

[[nodiscard]] std::string_view to_string(PrincipalType type) noexcept;

struct MfaStatement {
  bool fresh = false;
  std::string method_class;

  friend bool operator==(const MfaStatement&, const MfaStatement&) = default;
};

/// Who the control plane authenticated. The vault attests only that the service said so.
struct AccessPrincipal {
  PrincipalType type = PrincipalType::user;
  std::string id;
  std::optional<std::string> session_ref;
  std::string client_id;
  std::optional<UtcTime> auth_time_utc;
  std::optional<MfaStatement> mfa;

  friend bool operator==(const AccessPrincipal&, const AccessPrincipal&) = default;
};

struct AccessDecision {
  std::string decision_id;
  std::string policy_version;
  std::optional<std::string> approval_id;

  friend bool operator==(const AccessDecision&, const AccessDecision&) = default;
};

/// Access request v1 (packages/contracts/schemas/evidence-access/access-request.v1.schema.json).
struct AccessRequest {
  std::string audience;
  std::string service_id;
  std::string operation;
  std::string tenant_id;
  std::string case_id;
  std::uint64_t scope_version = 0;
  Sha256Digest scope_digest;
  AccessPrincipal principal;
  AccessDecision decision;
  std::string purpose;
  std::optional<std::string> reason;
  std::string correlation_id;
  std::string access_id;
  std::string idempotency_key;
  std::int64_t attempt = 1;
  JsonValue query;
  Sha256Digest query_hash;
  UtcTime issued_at_utc;
  UtcTime expires_at_utc;
  std::string nonce;
  std::string key_id;
  std::string alg;
};

struct SignedAccessRequest {
  AccessRequest request;
  SignatureValue signature;
};

[[nodiscard]] JsonValue access_request_to_json(const AccessRequest& request);
[[nodiscard]] Result<AccessRequest> decode_access_request(const JsonValue& value);
[[nodiscard]] Result<std::string> canonical_access_request(const AccessRequest& request);
[[nodiscard]] JsonValue signed_access_request_to_json(const SignedAccessRequest& signed_request);
[[nodiscard]] Result<SignedAccessRequest> decode_signed_access_request(const JsonValue& value);

/// H(agentforge/evidence/v1/access-query, canonical(query)).
[[nodiscard]] Result<Sha256Digest> access_query_hash(const JsonValue& query);

/// Signs a request (the control plane's side; used here by tests and the vector generator). The
/// request's key_id must be the key's own.
[[nodiscard]] Result<SignedAccessRequest> sign_access_request(AccessRequest request,
                                                              const Ed25519PrivateKey& key);

// ---- Queries ----------------------------------------------------------------------------------

inline constexpr std::int64_t kMaxPageSize = 100;

struct EvidenceListQuery {
  std::int64_t limit = 0;
  std::optional<std::string> cursor;
  std::vector<std::string> source_ids;   // Empty: null on the wire, every source in scope.
  std::vector<std::string> event_types;  // Empty: null on the wire, every type.
  // Intersected with the bounds of the case's scope; never a reason to refuse, never wider.
  std::optional<UtcTime> ingest_from_utc;   // Inclusive.
  std::optional<UtcTime> ingest_until_utc;  // Exclusive.
};
struct EvidenceGetQuery {
  std::string evidence_id;
};
struct CustodyHistoryQuery {
  std::int64_t limit = 0;
  std::optional<std::string> cursor;
  std::optional<std::string> evidence_id;  // nullopt: the case.
};
struct CaseScopeRegisterQuery {
  CaseScope case_scope;
  std::optional<ScopeResolution> resolution;
};
struct CaseScopeGetQuery {};
struct CaseScopeConfirmSourcesQuery {};
struct CustodyRecordAccessQuery {
  std::vector<std::string> evidence_ids;
  std::string access_kind;
  UtcTime occurred_at_utc;
};
enum class ReportedPhase : std::uint8_t { release_failed, outcome_indeterminate };
struct CustodyRecordOutcomeQuery {
  std::string target_access_id;
  std::int64_t target_attempt = 1;
  ReportedPhase phase = ReportedPhase::outcome_indeterminate;
  std::string outcome_code;
  UtcTime observed_at_utc;
};

using AccessQuery =
    std::variant<EvidenceListQuery, EvidenceGetQuery, CustodyHistoryQuery, CaseScopeRegisterQuery,
                 CaseScopeGetQuery, CaseScopeConfirmSourcesQuery, CustodyRecordAccessQuery,
                 CustodyRecordOutcomeQuery>;

/// Decodes a query by the definition operations.json names for the operation. nullopt: this
/// program does not know the operation (operation_unsupported, never a guess).
[[nodiscard]] std::optional<Result<AccessQuery>> decode_access_query(std::string_view operation,
                                                                     const JsonValue& query);

// ---- Verification -----------------------------------------------------------------------------

/// A service's public key as the vault trusts it: from a service key record in its registry
/// (service-key-record.v1), whose only purpose is signing access requests. A key of a key record
/// v1 (batch, checkpoint, custody or export signing) never becomes one.
struct ServiceKey {
  std::string service_id;
  Ed25519PublicKey public_key;
  UtcTime valid_from_utc;
  std::optional<UtcTime> valid_until_utc;  // Exclusive.
  std::optional<UtcTime> revoked_at_utc;
  bool test_only = false;
};

/// Trusted service keys by key_id. The key_id is derived from the key, never taken from input.
class ServiceKeyRegistry {
 public:
  /// Fails with invalid_argument for a key already present or an invalid service_id or validity.
  [[nodiscard]] Result<void> add(ServiceKey key);
  [[nodiscard]] const ServiceKey* find(std::string_view key_id) const;

 private:
  std::map<std::string, ServiceKey, std::less<>> keys_;
};

/// The vault's typed settings for requests (access.request_max_lifetime and
/// access.clock_skew_allowance). The lifetime default is provisional and for local development.
struct AccessRequestPolicy {
  static constexpr std::chrono::seconds kMinLifetime{1};
  static constexpr std::chrono::seconds kMaxLifetime{60};
  static constexpr std::chrono::seconds kMaxSkew{5};

  std::string vault_id;
  std::chrono::seconds request_max_lifetime{10};
  std::chrono::seconds clock_skew_allowance{0};
  /// Test keys are public. Allowed only in fixture and test configurations.
  bool allow_test_keys = false;
};

/// invalid_argument when a value is outside its range or vault_id is not a simple identifier.
[[nodiscard]] Result<void> validate_policy(const AccessRequestPolicy& policy);

/// A request that authenticated and whose bindings hold. The scope and the nonce are not checked
/// yet: both need the vault's state.
struct VerifiedAccessRequest {
  AccessRequest request;
  AccessQuery query;
};

/// Checks a request document as received, once, before the vault writes anything: strict parsing
/// and contract, the service key, the signature, the audience, the lifetime at `received_at`, the
/// query hash and the operation's own bindings. In that order; the first failure is the answer.
/// `received_at` is the vault's clock at receipt. Expiry is never checked again for the same call.
[[nodiscard]] Result<VerifiedAccessRequest, AccessRefusal> verify_access_request(
    std::string_view document, const ServiceKeyRegistry& keys, const AccessRequestPolicy& policy,
    const UtcTime& received_at);

/// Remembers used nonces until their request can no longer be accepted. Bounded: when full of
/// live entries it refuses (limit_exceeded) and never admits a request it cannot remember.
/// Not thread-safe; the vault calls it under a lock. It covers one process lifetime only: across a
/// restart, the attempt number in the custody ledger is what refuses a second use.
class NonceWindow {
 public:
  NonceWindow(std::size_t capacity, std::chrono::seconds clock_skew_allowance)
      : capacity_(capacity), skew_(clock_skew_allowance) {}

  /// nullopt when the nonce is new and now remembered; otherwise the refusal.
  [[nodiscard]] std::optional<AccessRefusal> admit(const AccessRequest& request,
                                                   const UtcTime& received_at);
  [[nodiscard]] std::size_t size() const noexcept { return expiry_by_nonce_.size(); }

 private:
  std::size_t capacity_;
  std::chrono::seconds skew_;
  std::map<std::string, UtcTime, std::less<>> expiry_by_nonce_;  // key_id + ":" + nonce
};

}  // namespace agentforge::evidence::access
