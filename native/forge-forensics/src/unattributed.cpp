#include "agentforge/forensics/unattributed.hpp"

#include <optional>
#include <utility>

#include "agentforge/forensics/retention_policy.hpp"

namespace agentforge::forensics {

VaultResult<std::unique_ptr<RejectionLog>> open_unattributed(Vault& vault, RejectionLimits limits) {
  using Opened = std::unique_ptr<RejectionLog>;
  const auto& registry = vault.registry().state();
  auto options = vault.log_options(LogKind::rejections, std::nullopt,
                                   vault.layout().unattributed_rejections());
  if (!options) {
    return VaultResult<Opened>::failure(options.error());
  }
  const auto* policy = registry.policy_at(kVaultScope, vault.sources().clock->now_utc());
  if (policy == nullptr) {
    return vault_fail<Opened>(VaultErrorCode::not_registered, "no retention policy in force");
  }
  const auto document = vault.read_policy(*policy);
  if (!document) {
    return VaultResult<Opened>::failure(document.error());
  }
  limits.quota_bytes = document.value().rejection_log_bytes.value_or(kDefaultRejectionLogBytes);
  if (const auto& recorded = registry.unattributed_head(); recorded.has_value()) {
    options.value().known_heads.push_back(*recorded);
  }
  return RejectionLog::open(vault.files(), std::move(options).value(), limits);
}

}  // namespace agentforge::forensics
