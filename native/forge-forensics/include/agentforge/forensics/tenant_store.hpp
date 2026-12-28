#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/custody.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/evidence_ledger.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/layout.hpp"
#include "agentforge/forensics/ledger_anchor.hpp"
#include "agentforge/forensics/object_store.hpp"
#include "agentforge/forensics/rejection_log.hpp"
#include "agentforge/forensics/retention_policy.hpp"
#include "agentforge/forensics/vault.hpp"

namespace agentforge::forensics {

/// The two policy documents that apply to a tenant, with the versions they have in the registry.
struct TenantPolicies {
  RetentionPolicy vault;
  PolicyVersion vault_version;
  RetentionPolicy tenant;
  PolicyVersion tenant_version;

  [[nodiscard]] std::uint32_t warning_percent() const;
  [[nodiscard]] std::uint32_t critical_percent() const;
};

/// How far a quota is used, as capacity_crossed spells it.
[[nodiscard]] std::string_view capacity_level(std::uint64_t used, std::uint64_t quota,
                                              const TenantPolicies& policies);

/// Everything the vault keeps for one tenant: three logs and three object stores. Not thread-safe.
///
/// Another process may write to the same tenant. Whoever writes takes lock(), then calls
/// refresh(), and holds the lock until the last append is durable.
class TenantStore {
 public:
  /// Reads and verifies all three logs under the tenant's lock, against the newest anchored
  /// checkpoint and against each other. recovery_needed when an earlier writer stopped half-way:
  /// an unfinished batch, an accepted batch without its custody record, an anchored checkpoint
  /// without its entry. log_tail_damaged when a log ends with a damaged line. Nothing is repaired
  /// here.
  [[nodiscard]] static VaultResult<std::unique_ptr<TenantStore>> open(Vault& vault,
                                                                      const std::string& tenant_id,
                                                                      RejectionLimits limits = {});
  /// open() for a caller that holds the tenant's lock already and keeps it for what follows, so
  /// that no other writer comes between the verification and that.
  [[nodiscard]] static VaultResult<std::unique_ptr<TenantStore>> open_locked(
      Vault& vault, const std::string& tenant_id, RejectionLimits limits = {});
  /// The same without the two last checks, for recovery, which repairs what they find. The caller
  /// holds the tenant's lock.
  [[nodiscard]] static VaultResult<std::unique_ptr<TenantStore>> open_unfinished(
      Vault& vault, const std::string& tenant_id, RejectionLimits limits = {});

  [[nodiscard]] const std::string& tenant_id() const noexcept { return tenant_id_; }
  [[nodiscard]] Vault& vault() const noexcept { return *vault_; }
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock() const {
    return vault_->lock_tenant(tenant_id_);
  }
  /// Reads what other processes wrote since: the registry with its policies, and the three logs.
  [[nodiscard]] VaultResult<void> refresh();
  /// lock() and refresh() together: how every operation on a tenant begins.
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock_current();

  [[nodiscard]] EvidenceLedger& ledger() noexcept { return *ledger_; }
  [[nodiscard]] CustodyLedger& custody() noexcept { return *custody_; }
  [[nodiscard]] RejectionLog& rejections() noexcept { return *rejections_; }
  [[nodiscard]] ObjectStore& acquired() noexcept { return acquired_; }
  [[nodiscard]] ObjectStore& derived() noexcept { return derived_; }
  [[nodiscard]] ObjectStore& quarantine() noexcept { return quarantine_; }
  [[nodiscard]] const TenantPolicies& policies() const noexcept { return policies_; }
  /// The tenant's policy in force, as a custody record names it.
  [[nodiscard]] PolicyReference policy_reference() const {
    return {.version = policies_.tenant_version.version, .hash = policies_.tenant_version.hash};
  }

  /// Compares the object stores with the ledger, by name and size. log_corrupt when an object is
  /// missing that a batch needs and no disposition removed. What no entry counts is remembered as
  /// orphan bytes.
  [[nodiscard]] VaultResult<void> check_objects();
  /// What open() checks beside the entries themselves, again, for a store that stayed open: the
  /// newest checkpoint the anchor holds now, the entries that checkpoints name in each log, what
  /// the logs name of each other, and the objects by name and size. The caller holds the lock and
  /// has refreshed. Needs a vault that remembers verified lines (Vault::remember_verified_lines).
  ///
  /// It asks for more than open() in one point: the anchor must still hold the checkpoint that the
  /// ledger's last checkpoint entry names. anchor_invalid when it does not.
  [[nodiscard]] VaultResult<void> check_again();
  /// A disposition, with its batch, that the custody ledger holds and the evidence ledger does not
  /// name yet: a crash came between the two.
  [[nodiscard]] std::optional<std::pair<std::string, Disposition>> pending_disposition() const;
  /// What arrived and has no custody record yet.
  [[nodiscard]] std::vector<Acquisition> unrecorded_acquisitions();

  /// Bytes that count against the evidence quotas: both ledgers, every object the ledger names and
  /// every orphan found when the store was opened.
  [[nodiscard]] std::uint64_t evidence_bytes() const;
  [[nodiscard]] std::uint64_t quarantine_bytes() const noexcept { return quarantine_bytes_; }

  /// Keeps a copy of refused bytes when the quota has room for it. false when it has none.
  [[nodiscard]] VaultResult<bool> keep_refused(ByteView bytes);
  /// The custody records of everything that arrived and has none yet: of the entry just appended,
  /// or during recovery of whatever a crash left.
  [[nodiscard]] VaultResult<void> record_acquisitions(std::string_view basis);
  /// Is a checkpoint due: enough entries, or enough time since the first one that no checkpoint
  /// covers? With `any_entry`, a single such entry is enough.
  [[nodiscard]] bool checkpoint_due(const evidence::UtcTime& now, bool any_entry) const;
  /// Signs the end of the evidence ledger, gives the checkpoint to the anchor and records it with
  /// the ends of the other two logs. The caller holds the lock and has refreshed. anchor_failed
  /// when the anchor did not take it: then nothing was recorded, the same checkpoint is offered
  /// again next time, and ingestion goes on.
  [[nodiscard]] VaultResult<void> write_checkpoint(const evidence::UtcTime& now);
  /// Records a checkpoint the anchor holds and the ledger does not name yet, after a crash between
  /// the two.
  [[nodiscard]] VaultResult<void> adopt_checkpoint(const evidence::UtcTime& now);
  /// The checkpoint the anchor held when the store was opened.
  [[nodiscard]] const std::optional<AnchoredCheckpoint>& anchored() const noexcept {
    return anchored_;
  }
  [[nodiscard]] const std::optional<VaultError>& anchor_problem() const noexcept {
    return anchor_problem_;
  }

  /// Refusals can no longer be recorded, or their copies not kept, and why. Ingestion goes on.
  [[nodiscard]] const std::optional<VaultError>& rejections_problem() const noexcept {
    return rejections_problem_;
  }
  void note_rejections_problem(VaultError error) {
    if (!rejections_problem_.has_value()) {
      rejections_problem_ = std::move(error);
    }
  }
  /// A name in tmp/ that no other file has.
  [[nodiscard]] VaultResult<std::string> temporary_name() const;

 private:
  TenantStore(Vault& vault, std::string tenant_id, const TenantLayout& layout)
      : vault_(&vault),
        tenant_id_(std::move(tenant_id)),
        acquired_(vault.files(), layout.acquired),
        derived_(vault.files(), layout.derived),
        quarantine_(vault.files(), layout.quarantine) {}
  [[nodiscard]] VaultResult<void> read_policies();
  [[nodiscard]] VaultResult<void> read_logs(const TenantLayout& layout, RejectionLimits limits);
  [[nodiscard]] bool has_unrecorded_checkpoint() const;
  /// Each log contains what the others name of it.
  [[nodiscard]] VaultResult<void> check_references() const;
  [[nodiscard]] VaultResult<void> check_dispositions() const;
  [[nodiscard]] VaultResult<void> check_complete();
  [[nodiscard]] VaultResult<void> offer_and_record(const evidence::SignedCheckpoint& checkpoint,
                                                   const evidence::UtcTime& now);

  Vault* vault_;
  std::string tenant_id_;
  ObjectStore acquired_;
  ObjectStore derived_;
  ObjectStore quarantine_;
  TenantPolicies policies_;
  std::unique_ptr<EvidenceLedger> ledger_;
  std::unique_ptr<CustodyLedger> custody_;
  std::unique_ptr<RejectionLog> rejections_;
  std::unique_ptr<LedgerAnchor> anchor_;
  std::optional<AnchoredCheckpoint> anchored_;
  /// Signed and not taken by the anchor yet.
  std::optional<evidence::SignedCheckpoint> offered_;
  std::optional<VaultError> anchor_problem_;
  evidence::UtcTime anchor_failed_at_;
  std::uint64_t orphan_bytes_ = 0;
  /// Originals that a disposition removed and that check_objects() still found.
  std::uint64_t disposed_and_present_ = 0;
  std::uint64_t quarantine_bytes_ = 0;
  /// Every acquisition before this one is known to have its custody record.
  std::size_t acquisitions_checked_ = 0;
  std::optional<VaultError> rejections_problem_;
};

}  // namespace agentforge::forensics
