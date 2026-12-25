#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/tenant_store.hpp"

/// Export bundles of a case (ADR-0040 section 10A): a directory with a signed manifest, the records
/// and what a reader needs to check them without the vault.
namespace agentforge::forensics {

struct ExportRequest {
  std::string case_id;
  /// Redacted unless someone asks for the original records.
  evidence::exports::ExportMode mode = evidence::exports::ExportMode::redacted;
  /// Empty: every record of the case.
  std::vector<std::string> evidence_ids;
  std::string reason;
  /// Empty: made without an approval, which only a development vault allows.
  std::string approval_id;
  /// An absolute path. Its parent exists and it does not. Not in the vault and not in a Git
  /// working tree.
  std::string directory;
};

/// A larger export is refused, not split. Development values: a bundle is built in memory, so
/// that nothing of it is on a disk before its custody record is durable.
struct ExportLimits {
  std::uint64_t bundle_bytes = std::uint64_t{256} << 20U;
};

struct ExportOutcome {
  /// Empty: the bundle is complete in its directory. Otherwise a code of
  /// evidence-access/error-codes.json, and nothing was written there.
  std::string refusal;
  /// The custody record of the release, or of its refusal. Empty: the tenant has no such case, and
  /// the refusal is in the rejection log.
  std::string custody_id;
  std::string export_id;
  /// With every symbolic link of its parent resolved.
  std::string directory;
  evidence::Sha256Digest manifest_hash;
  std::uint64_t evidence_count = 0;
  std::uint64_t batch_count = 0;
};

/// Builds the bundle, records the release, writes the directory and records how that ended. The
/// manifest is written last, so a directory with one is complete. An error after the release was
/// recorded can leave a part of the bundle in the directory: it is outside the vault, and the vault
/// removes nothing there. The tenant's lock is held throughout, so ingestion for the tenant waits.
[[nodiscard]] VaultResult<ExportOutcome> export_case(TenantStore& store,
                                                     const ExportRequest& request,
                                                     const Actor& actor,
                                                     const ExportLimits& limits = {});

}  // namespace agentforge::forensics
