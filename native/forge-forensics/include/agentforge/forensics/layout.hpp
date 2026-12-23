#pragma once

#include <string>
#include <string_view>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/forensics/error.hpp"

/// Where everything in a vault is (ADR-0040 section 2). Names only: nothing here opens a file.
namespace agentforge::forensics {

inline constexpr std::string_view kVaultFormat = "agentforge-dev-vault/1";
inline constexpr std::string_view kVaultFormatFile = "VAULT_FORMAT";
inline constexpr std::string_view kDataClass = "synthetic_development";

/// The directories and files of one tenant.
struct TenantLayout {
  std::string directory;
  std::string lock_file;
  std::string ledger;
  std::string custody;
  std::string rejections;
  /// Batches exactly as received, addressed by the hash of their bytes.
  std::string acquired;
  /// Envelopes and other records the vault derived.
  std::string derived;
  std::string quarantine;
  std::string recovery;
};

class VaultLayout {
 public:
  explicit VaultLayout(std::string root) : root_(std::move(root)) {}

  [[nodiscard]] const std::string& root() const noexcept { return root_; }
  [[nodiscard]] std::string format_file() const { return root_ + "/VAULT_FORMAT"; }
  [[nodiscard]] std::string config_directory() const { return root_ + "/config"; }
  [[nodiscard]] std::string config_file() const { return root_ + "/config/vault.json"; }
  [[nodiscard]] std::string registry() const { return root_ + "/registry"; }
  [[nodiscard]] std::string registry_lock_file() const { return root_ + "/registry.lock"; }
  /// Policy documents, each under the hash the registry names. Kept for the life of the vault.
  [[nodiscard]] std::string policies() const { return root_ + "/policies"; }
  [[nodiscard]] std::string tenants() const { return root_ + "/tenants"; }
  /// Held while a case identifier is registered for the first time: it belongs to one tenant of
  /// the vault. Whoever takes it holds the lock of the tenant already.
  [[nodiscard]] std::string cases_lock_file() const { return root_ + "/cases.lock"; }
  /// Submissions refused before a tenant was known.
  [[nodiscard]] std::string unattributed() const { return root_ + "/_unattributed"; }
  [[nodiscard]] std::string unattributed_rejections() const {
    return root_ + "/_unattributed/rejections";
  }
  [[nodiscard]] std::string unattributed_lock_file() const { return root_ + "/_unattributed/lock"; }
  /// What recovery moved from the ends of the two logs that belong to no tenant.
  [[nodiscard]] std::string recovery() const { return root_ + "/recovery"; }

  /// invalid_argument unless `tenant_id` is a tenant identifier in its one canonical spelling, so
  /// no other text ever becomes part of a path.
  [[nodiscard]] VaultResult<TenantLayout> tenant(std::string_view tenant_id) const;

 private:
  std::string root_;
};

/// "<aa>/<bb>/<64 hex characters>" of a digest: two directory levels keep directories small.
struct ObjectName {
  std::string first_level;   // "<aa>"
  std::string second_level;  // "<aa>/<bb>"
  std::string file;          // "<aa>/<bb>/<hex>"
};
[[nodiscard]] ObjectName object_name(const evidence::Sha256Digest& digest);

/// True when one directory is the other or lies inside it. Both are resolved absolute paths.
[[nodiscard]] bool directories_overlap(std::string_view left, std::string_view right);

}  // namespace agentforge::forensics
