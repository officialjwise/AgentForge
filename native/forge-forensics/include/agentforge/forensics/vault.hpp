#pragma once

#include <chrono>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/config.hpp"
#include "agentforge/forensics/custody.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/keystore.hpp"
#include "agentforge/forensics/layout.hpp"
#include "agentforge/forensics/registry.hpp"
#include "agentforge/forensics/retention_policy.hpp"
#include "agentforge/forensics/service_key.hpp"

/// The development evidence vault as a whole (ADR-0040): created once, opened by the ingestion
/// service and by the command-line tool, sometimes by both at the same time.
namespace agentforge::forensics {

struct InitRequest {
  /// An absolute path. Its parent exists; the directory itself is missing or empty.
  std::string root;
  /// The keystore and anchor directories follow the same rule. created_at_utc is set by init.
  VaultConfig config;
};

/// Creates a vault. The marker VAULT_FORMAT is written last, so a vault that has it is complete.
/// Nothing is ever removed or overwritten: after a failure the directories stay as they are, and
/// opening them says vault_incomplete. The three directories must not contain each other and must
/// not lie in a Git working tree, so that evidence and keys cannot be committed by accident.
[[nodiscard]] VaultResult<VaultConfig> init_vault(VaultFileSystem& files, InitRequest request,
                                                  Sources sources);

/// Reads the configuration of a vault: the marker, its version, and config/vault.json. The caller
/// needs it to choose the file system's flush mode before open().
[[nodiscard]] VaultResult<VaultConfig> read_vault_config(VaultFileSystem& files,
                                                         const std::string& root);

struct RecoveredVault;

/// The private keys of the vault's logs, its configuration and its registry. Tenants are opened
/// through it one at a time. Not thread-safe.
class Vault {
 public:
  /// Checks the marker, the configuration against the hash in the registry, the directories, the
  /// volume, the flush and the keys. log_tail_damaged when the registry log ends with a damaged
  /// line: recovery decides what that means (recovery.hpp).
  [[nodiscard]] static VaultResult<std::unique_ptr<Vault>> open(VaultFileSystem& files,
                                                                const std::string& root,
                                                                Sources sources, Tool tool);
  friend VaultResult<RecoveredVault> recover_vault(VaultFileSystem& files, const std::string& root,
                                                   Sources sources, Tool tool);

  [[nodiscard]] VaultFileSystem& files() const noexcept { return *files_; }
  [[nodiscard]] const VaultLayout& layout() const noexcept { return layout_; }
  [[nodiscard]] const VaultConfig& config() const noexcept { return config_; }
  [[nodiscard]] const Keystore& keys() const noexcept { return keys_; }
  [[nodiscard]] Registry& registry() const noexcept { return *registry_; }
  [[nodiscard]] const Sources& sources() const noexcept { return sources_; }
  [[nodiscard]] const Tool& tool() const noexcept { return tool_; }

  /// Whoever runs the development tool, as the configuration names them.
  [[nodiscard]] Actor tool_user() const { return development_actor(config_.development_actor_id); }

  /// The policy document of a registered version, checked against its hash.
  [[nodiscard]] VaultResult<RetentionPolicy> read_policy(const PolicyVersion& version) const;
  /// Stores the document and records the next version of its scope, effective now. The first
  /// version of a tenant is recorded with its enrollment.
  [[nodiscard]] VaultResult<PolicyVersion> set_policy(const RetentionPolicy& policy,
                                                      const Actor& actor,
                                                      const Justification& justification);

  /// Where a log is and how it is written. Without a tenant: the rejection log of the vault.
  [[nodiscard]] VaultResult<LogOptions> log_options(LogKind kind,
                                                    std::optional<std::string_view> tenant_id,
                                                    std::string directory) const;
  /// Opens the tenant's custody ledger. The caller holds the tenant's lock while it writes.
  /// `known_heads`: see LogOptions.
  [[nodiscard]] VaultResult<std::unique_ptr<CustodyLedger>> open_custody(
      std::string_view tenant_id, std::vector<LogHead> known_heads = {}) const;
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock_tenant(
      std::string_view tenant_id) const;
  /// The lock for new case identifiers (VaultLayout::cases_lock_file).
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock_cases() const;
  /// The lock of the log for submissions without a tenant.
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock_unattributed() const;
  /// For a call with a time limit: from now on these three locks are waited for until `until` at
  /// most, and never longer than the usual wait. After `until` a lock is tried once. The wait for
  /// a lock is part of the call, so it must not outlast it. The registry's own lock is held only
  /// while the registry is read or written, and keeps its usual wait. Without a value the usual
  /// wait applies again.
  void wait_for_locks_until(std::optional<std::chrono::steady_clock::time_point> until) noexcept {
    lock_wait_until_ = until;
  }
  /// What wait_for_locks_until() was last given, for whoever shortens the wait for a while and
  /// puts it back.
  [[nodiscard]] std::optional<std::chrono::steady_clock::time_point> locks_waited_for_until()
      const noexcept {
    return lock_wait_until_;
  }

  /// From now on every tenant's log that is opened keeps a hash of each verified line and holds
  /// what it reads again against it (LogOptions::remember_lines). For a program that stays open.
  void remember_verified_lines() noexcept { remember_lines_ = true; }

 private:
  Vault(VaultFileSystem& files, VaultLayout layout, VaultConfig config, Keystore keys,
        Sources sources, Tool tool)
      : files_(&files),
        layout_(std::move(layout)),
        config_(std::move(config)),
        keys_(std::move(keys)),
        sources_(sources),
        tool_(std::move(tool)) {}
  /// Everything but the registry. Recovery looks at its log before anything relies on it.
  [[nodiscard]] static VaultResult<std::unique_ptr<Vault>> open_without_registry(
      VaultFileSystem& files, const std::string& root, Sources sources, Tool tool);
  [[nodiscard]] Registry::Options registry_options() const;
  [[nodiscard]] VaultResult<void> open_registry();
  [[nodiscard]] std::chrono::milliseconds lock_wait() const;

  VaultFileSystem* files_;
  VaultLayout layout_;
  VaultConfig config_;
  Keystore keys_;
  Sources sources_;
  Tool tool_;
  std::unique_ptr<Registry> registry_;
  std::optional<std::chrono::steady_clock::time_point> lock_wait_until_;
  bool remember_lines_ = false;
};

/// A collector that may submit for one tenant. Each change is the next version of its enrollment.
struct CollectorEnrollment {
  std::string collector_id;
  std::string tenant_id;
  std::string certificate_spki_sha256;
  std::vector<std::string> source_ids;
  /// Public keys the collector signs batches with. New ones are registered with the enrollment.
  std::vector<evidence::Ed25519PublicKey> signing_keys;
  /// The keys are public test keys. Refused unless the vault's configuration allows them.
  bool test_keys = false;
};

/// Enrolls a collector, or replaces its sources, certificate and keys. The registry event comes
/// first and the tenant's custody records follow; recovery completes them after a crash between
/// the two. A reason is required.
[[nodiscard]] VaultResult<EnrollmentRecord> enroll_collector(Vault& vault,
                                                             const CollectorEnrollment& request,
                                                             const Actor& actor,
                                                             const Justification& justification);
/// A service that may ask for evidence with signed requests, for any tenant.
struct ServiceEnrollment {
  std::string service_id;
  /// Every key it signs with from now on. New ones are registered with the enrollment.
  std::vector<evidence::Ed25519PublicKey> signing_keys;
  /// For the new keys. Unset: until they are revoked.
  std::optional<evidence::UtcTime> valid_until_utc;
  /// The keys are public test keys. Refused unless the vault's configuration allows them.
  bool test_keys = false;
};

/// Enrolls a service, or replaces its keys. It has no tenant, so only the registry log records it.
/// A reason is required.
[[nodiscard]] VaultResult<EnrollmentRecord> enroll_service(Vault& vault,
                                                           const ServiceEnrollment& request,
                                                           const Actor& actor,
                                                           const Justification& justification);
/// Revokes one key of a service for good, from now on. `reason_code` is a snake_case code.
[[nodiscard]] VaultResult<ServiceKeyRecord> revoke_service_key(Vault& vault,
                                                               const std::string& key_id,
                                                               const std::string& reason_code,
                                                               const Actor& actor,
                                                               const Justification& justification);

/// Suspends, resumes or revokes. Revoked is final.
[[nodiscard]] VaultResult<EnrollmentRecord> set_enrollment_status(
    Vault& vault, SubmitterType type, std::string_view submitter_id, EnrollmentStatus status,
    const Actor& actor, const Justification& justification);

/// Retires or revokes a batch-signing key and records it in the custody ledger of the collector's
/// tenant. The change is what keys.hpp defines; nothing here removes a record.
struct KeyChange {
  std::string key_id;
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// Retirement: how long batches signed earlier are still accepted.
  std::optional<std::int64_t> retire_with_grace_seconds{};
  /// Revocation: a reason code. Exactly one of the two is set.
  std::string revoke_reason{};
  /// Revocation only: from when the key counts as compromised. Unset: now.
  std::optional<evidence::UtcTime> revoke_effective_from{};
  // NOLINTEND(readability-redundant-member-init)
};
[[nodiscard]] VaultResult<evidence::KeyRecord> change_key(Vault& vault, const KeyChange& change,
                                                          const Actor& actor,
                                                          const Justification& justification);

}  // namespace agentforge::forensics
