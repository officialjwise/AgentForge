#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/error.hpp"

namespace agentforge::forensics {

inline constexpr std::string_view kVaultScope = "vault";

/// Development defaults of ADR-0040 section 9.2. None is a production value.
inline constexpr std::uint64_t kDefaultVaultBytes = 2ULL << 30U;
inline constexpr std::uint64_t kDefaultQuarantineBytes = 64ULL << 20U;
inline constexpr std::uint64_t kDefaultRejectionLogBytes = 16ULL << 20U;

/// retention-policy.v1: retention, quotas and capacity thresholds of the vault or of one tenant.
/// Nothing here removes evidence. An expired period makes a batch eligible, and only an explicit,
/// authorized and custody-recorded command disposes of an original.
struct RetentionPolicy {
  /// "vault", or the tenant.
  std::string scope;

  // Tenant documents only.
  /// Unset: keep. There is no default period.
  std::optional<std::uint64_t> retain_for_seconds;
  std::optional<std::uint64_t> tenant_bytes;
  std::optional<std::uint64_t> quarantine_bytes;

  // Vault documents only.
  std::optional<std::uint64_t> vault_bytes;

  /// Of the tenant's log, or in a vault document of the log for submissions without a tenant.
  std::optional<std::uint64_t> rejection_log_bytes;
  /// Hundredths, 1 to 99. Unset in a tenant document: the vault's value applies.
  std::optional<std::uint32_t> warning_percent;
  std::optional<std::uint32_t> critical_percent;

  [[nodiscard]] bool for_vault() const noexcept { return scope == kVaultScope; }
  friend bool operator==(const RetentionPolicy&, const RetentionPolicy&) = default;
};

/// 2 GiB for the vault, thresholds 0.70 and 0.90.
[[nodiscard]] RetentionPolicy default_vault_policy();
/// Keep everything; 64 MiB of quarantine; the vault's thresholds.
[[nodiscard]] RetentionPolicy default_tenant_policy(std::string_view tenant_id);

[[nodiscard]] evidence::JsonValue policy_to_json(const RetentionPolicy& policy);
/// Strict decoding with the rules inside one document. A document is accepted or refused whole.
[[nodiscard]] VaultResult<RetentionPolicy> decode_policy(const evidence::JsonValue& value);
/// The rules between the two documents: the tenant's quota within the vault's, and the warning
/// threshold below the critical one once the tenant's values are applied.
[[nodiscard]] VaultResult<void> check_policies(const RetentionPolicy& vault,
                                               const RetentionPolicy& tenant);
/// The canonical document and its hash, H(raw-object, canonical(policy)).
struct PolicyDocument {
  std::string canonical;
  evidence::Sha256Digest hash;
};
[[nodiscard]] VaultResult<PolicyDocument> encode_policy(const RetentionPolicy& policy);

}  // namespace agentforge::forensics
