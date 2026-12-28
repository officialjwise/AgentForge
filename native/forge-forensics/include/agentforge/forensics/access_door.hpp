#pragma once

#include <cstddef>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/forensics/access.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/vault.hpp"

/// Where a signed request of a service enters the vault (evidence-access-v1 sections 3, 4 and 6).
namespace agentforge::forensics {

/// The largest request document.
inline constexpr std::size_t kMaxRequestBytes = std::size_t{256} << 10U;

/// The keys that count for access requests now: those that the active enrollment of their service
/// names. A suspended or revoked service has none.
[[nodiscard]] VaultResult<evidence::access::ServiceKeyRegistry> trusted_service_keys(
    const RegistryState& registry);

struct ReceivedRequest {
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// Set: nobody was authenticated, the document is no request, or its nonce was used before.
  std::optional<evidence::access::AccessRefusal> refusal{};
  /// With a refusal: it is in the log of refusals without a tenant. False when that log could not
  /// take it, for example because another program held its lock.
  bool recorded = false;
  /// Without a refusal: what EvidenceAccess serves, for this tenant. With one: the request was
  /// authentic and is refused because of its nonce, so the answer may name it. It is not served.
  std::optional<AccessCall> call{};
  std::string tenant_id{};
  // NOLINTEND(readability-redundant-member-init)
};
/// Checks a document as received, once, with the vault's clock at that moment. `received_at_utc`:
/// when the document arrived, for a program that read it earlier than it calls this. The request's
/// lifetime is checked against that moment, and the time limit of the call counts from it.
/// `used`: the requests that this process has received, for a program that serves more than one.
/// One that is in it is refused with request_replayed, whatever became of it the first time, and
/// one that it has no room for with limit_exceeded (evidence-access-v1 section 4, step 10). Null:
/// the attempt number on the custody ledger alone keeps a request from being used twice.
[[nodiscard]] ReceivedRequest receive_request(
    Vault& vault, std::string_view document,
    std::optional<evidence::UtcTime> received_at_utc = std::nullopt,
    evidence::access::NonceWindow* used = nullptr);

struct RefusalWithoutTenant {
  evidence::access::AccessRefusal refusal;
  /// As in ReceivedRequest.
  bool recorded = false;
};
/// The tenant of an authenticated request has no store. Answered like a case that is not
/// registered, and recorded in the same place as a request that nobody signed.
[[nodiscard]] RefusalWithoutTenant refuse_unknown_tenant(Vault& vault,
                                                         const AccessContext& context);

/// A caller that the channel itself turned away, before any document counted. Recorded in the
/// same place as a request that nobody signed. False when that log could not take it.
[[nodiscard]] bool record_turned_away(Vault& vault, const evidence::access::AccessRefusal& refusal);

/// The response to a request that did not authenticate: it repeats nothing the request said.
[[nodiscard]] VaultResult<std::string> encode_unauthenticated(
    const evidence::access::AccessRefusal& refusal);

}  // namespace agentforge::forensics
