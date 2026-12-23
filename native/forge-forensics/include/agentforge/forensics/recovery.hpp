#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/tenant_store.hpp"
#include "agentforge/forensics/vault.hpp"

/// Start-up recovery (ADR-0040 section 6): what a stopped writer left is completed, aborted or
/// moved aside, before anything new is accepted. Nothing is discarded, and everything done is
/// recorded in a log.
///
/// Recovery repairs what a crash explains and nothing else. A log that does not verify, that lacks
/// an entry another record names, or two damaged ledgers at once are damage: the functions return
/// the error, and the caller leaves the tenant, or the vault, closed.
///
/// What they cannot see: after a failed flush, the operating system may still serve the lost bytes
/// from memory. The machine is restarted before a vault with a failed flush is opened again.
namespace agentforge::forensics {

/// The damaged end of a log, now a file in the recovery area.
struct MovedEnd {
  std::string log_id;
  /// partial_line_moved or invalid_line_moved.
  std::string kind;
  evidence::Sha256Digest hash;
  std::uint64_t bytes = 0;
};

struct RecoveredVault {
  std::unique_ptr<Vault> vault;
  /// Newly recorded in the registry log.
  std::vector<MovedEnd> moved;
};

/// Opens a vault as Vault::open does, after repairing the ends of the registry log and of the log
/// of refusals without a tenant. This is how a program that writes opens a vault.
[[nodiscard]] VaultResult<RecoveredVault> recover_vault(VaultFileSystem& files,
                                                        const std::string& root, Sources sources,
                                                        Tool tool);

/// What recovery did in one tenant, and what it found and left.
struct TenantRecovery {
  std::vector<MovedEnd> moved;
  /// The batch that had no commit. Empty: there was none.
  std::string aborted_batch;
  bool checkpoint_recorded = false;
  /// Custody records written now for batches that were committed before the stop.
  std::uint64_t acquisitions_recorded = 0;
  /// The same for enrollments and key changes in the registry log.
  std::uint64_t changes_recorded = 0;
  /// A disposition that was recorded and not finished: its tombstone, and its original.
  std::uint64_t dispositions_completed = 0;
  std::uint64_t disposed_originals_removed = 0;
  /// Releases that nobody finished. How they ended is not known, and the custody ledger says so.
  std::uint64_t releases_closed = 0;
  /// Stored objects no entry named. They are listed in the ledger and stay where they are.
  std::uint64_t orphans_listed = 0;
  /// Left in the directories for temporary files, including those of earlier stops. Only an
  /// explicit command removes them.
  std::uint64_t temporary_files = 0;
  std::uint64_t temporary_bytes = 0;

  /// False when the last writer had finished everything.
  [[nodiscard]] bool changed_something() const noexcept {
    return !moved.empty() || !aborted_batch.empty() || checkpoint_recorded ||
           acquisitions_recorded > 0 || changes_recorded > 0 || orphans_listed > 0 ||
           dispositions_completed > 0 || disposed_originals_removed > 0 || releases_closed > 0;
  }
};

/// Repairs one tenant under its lock. Afterwards TenantStore::open succeeds, unless the error
/// returned here says why the tenant stays closed. An interrupted recovery is continued by the
/// next.
[[nodiscard]] VaultResult<TenantRecovery> recover_tenant(Vault& vault,
                                                         const std::string& tenant_id);

}  // namespace agentforge::forensics
