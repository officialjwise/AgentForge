#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/release.hpp"
#include "agentforge/forensics/tenant_store.hpp"

/// The one way evidence leaves the vault for a reader (ADR-0040 section 12,
/// packages/contracts/evidence-access/evidence-access-v1.md). Every read is recorded in the
/// custody ledger before its first byte is released, and how it ended is recorded after it.
namespace agentforge::forensics {

/// What the calling service states about a request it signed.
struct AttestedCaller {
  std::string service_id;
  /// The tenant the request was signed for. No other tenant's store serves it.
  std::string tenant_id;
  std::optional<std::string> session_ref;
  std::string client_id;
  std::optional<evidence::UtcTime> auth_time_utc;
  std::optional<evidence::access::MfaStatement> mfa;
  evidence::access::AccessDecision decision;
  std::string correlation_id;
  /// The scope the access was authorized against.
  std::uint64_t scope_version = 0;
  evidence::Sha256Digest scope_digest;
};

/// Who asks, for what and why, as the custody records state it.
struct AccessContext {
  std::string operation;
  std::string access_id;
  std::string idempotency_key;
  std::int64_t attempt = 1;
  Actor actor;
  /// Empty: evidence of the tenant without a case. Only the development tool, and with a reason.
  std::string case_id;
  /// Empty: whatever the registered scope of the case names. Only the development tool.
  std::string purpose;
  std::string reason;  // Empty: none stated.
  evidence::Sha256Digest query_hash;
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// Unset: the development tool. Its actor is not authenticated, and every record says so.
  std::optional<AttestedCaller> caller{};
  /// The document that asked, for the rejection log.
  std::optional<evidence::Sha256Digest> received_hash{};
  /// When it arrived. The deadline of the call counts from here, so that the time it takes to open
  /// the vault's logs is part of it. Unset: it counts from serve().
  std::optional<evidence::UtcTime> received_at_utc{};
  // NOLINTEND(readability-redundant-member-init)
  std::uint64_t received_bytes = 0;
};

struct AccessCall {
  AccessContext context;
  evidence::access::AccessQuery query;
};

/// A signed request that passed verify_access_request. `document` is what was received.
[[nodiscard]] VaultResult<AccessCall> attested_call(
    const evidence::access::VerifiedAccessRequest& verified, std::string_view document);

/// What the development tool asks for.
struct DevelopmentRequest {
  std::string operation;
  std::string case_id;  // Empty: no case.
  std::string reason;
  /// As operations.json defines it for the operation.
  evidence::JsonValue query;
};
/// The same call for the development tool, under a new access_id. The refusals are those that the
/// request itself shows: request_invalid and operation_unsupported.
[[nodiscard]] evidence::Result<AccessCall, evidence::access::AccessRefusal> development_call(
    const Vault& vault, const DevelopmentRequest& request);

struct AccessOptions {
  /// How long a call may take until its data has left the vault. Whoever finds an older release
  /// without an outcome records that it is not known.
  std::int64_t deadline_seconds = kReleaseDeadlineSeconds;
  /// Batches read for one page of a list. A page that ends here says how to go on.
  std::size_t batches_per_page = 64;
  /// Serve only the operations that read: kind read or state in operations.json. One that changes
  /// a registered scope or states a custody fact is refused with operation_unsupported, and the
  /// refusal is recorded like every other.
  bool reads_only = false;
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// Called under the tenant's lock, after what other processes appended was read and before
  /// anything is looked up or recorded. For an operation that reads it is called a second time,
  /// under the same lock, when the answer is built and before the attempt goes on record, so
  /// that everything read lies between two looks at the files. An error refuses the call as
  /// refusal_of() says, and nothing is recorded. For a program that keeps the store open and
  /// must know that the files are still the ones it verified. Unset: nothing is asked.
  std::function<VaultResult<void>(TenantStore&)> still_intact{};
  // NOLINTEND(readability-redundant-member-init)
};

struct AccessAnswer {
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// Set: nothing is released, and the caller learns the code and the registered version alone.
  std::optional<evidence::access::AccessRefusal> refusal{};
  /// The custody record of this attempt. Empty: none was written.
  std::string custody_id{};
  /// As operations.json names it. Null when refused.
  evidence::JsonValue result{};
  /// Set: this is a release. Whoever writes the result to the caller calls finish(), by this time.
  std::optional<evidence::UtcTime> release_until{};
  // NOLINTEND(readability-redundant-member-init)
  std::uint64_t release_position = 0;
  /// Someone used a case identifier that another tenant holds. The operator is told, the caller
  /// is not.
  bool operator_alert = false;
};

/// The answer to an error of the vault. Its detail is for the operator.
[[nodiscard]] evidence::access::AccessRefusal refusal_of(const VaultError& error);

/// The response document: access-response.v1.
[[nodiscard]] evidence::JsonValue access_response(const AccessContext& context,
                                                  const AccessAnswer& answer);
/// Its bytes with the final line feed. internal_error when it is larger than the contract allows,
/// which serve() prevents.
[[nodiscard]] VaultResult<std::string> encode_access_response(const AccessContext& context,
                                                              const AccessAnswer& answer);

/// Outcome codes of a release_failed that came too late, and what each says about the data. The
/// first: the time limit was reached before a byte of the answer was written, so nothing left.
inline constexpr std::string_view kDeadlineExceeded = "call_deadline_exceeded";
/// The second: all of the answer was written to the caller's channel, and the limit was reached
/// before that could be recorded as completed. The caller must discard it, but the data did leave.
inline constexpr std::string_view kSentAfterDeadline = "response_sent_after_deadline";

/// Serves the operations of operations.json for one tenant. Not thread-safe.
class EvidenceAccess {
 public:
  explicit EvidenceAccess(TenantStore& store, AccessOptions options = {})
      : store_(&store), options_(std::move(options)) {}

  /// Checks the call against the vault's own state and records it. When the answer has data, its
  /// custody record is durable. The registered scope decides what is in scope: what the caller
  /// states about its rights never widens it. internal_error, and nothing is recorded: the request
  /// was signed for another tenant than the store's, which is a mistake of the program around this.
  [[nodiscard]] AccessAnswer serve(const AccessCall& call);

  /// Records how a release ended: completed, when all of the response was written and flushed to
  /// the caller's channel, or failed with a snake_case code. true: it is recorded as completed.
  /// false: as failed, also when all of it was written but too late (kSentAfterDeadline). An
  /// error: nothing was recorded, and the caller must not be told of a success. invalid_argument:
  /// the store is another tenant's.
  [[nodiscard]] VaultResult<bool> finish(const AccessContext& context, const AccessAnswer& answer,
                                         std::string_view failure = {});

 private:
  TenantStore* store_;
  AccessOptions options_;
};

}  // namespace agentforge::forensics
