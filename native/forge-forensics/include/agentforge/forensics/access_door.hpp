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
  /// Set: nobody was authenticated, or the document is no request. It is in the log of refusals
  /// without a tenant, unless that log could not take it.
  std::optional<evidence::access::AccessRefusal> refusal{};
  /// Without a refusal: what EvidenceAccess serves, for this tenant.
  std::optional<AccessCall> call{};
  std::string tenant_id{};
  // NOLINTEND(readability-redundant-member-init)
};
/// Checks a document as received, once, with the vault's clock at that moment.
[[nodiscard]] ReceivedRequest receive_request(Vault& vault, std::string_view document);

/// The tenant of an authenticated request has no store. Answered like a case that is not
/// registered, and recorded in the same place as a request that nobody signed.
[[nodiscard]] evidence::access::AccessRefusal refuse_unknown_tenant(Vault& vault,
                                                                    const AccessContext& context);

/// The response to a request that did not authenticate: it repeats nothing the request said.
[[nodiscard]] VaultResult<std::string> encode_unauthenticated(
    const evidence::access::AccessRefusal& refusal);

}  // namespace agentforge::forensics
