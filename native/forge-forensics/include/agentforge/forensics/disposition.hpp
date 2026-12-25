#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/tenant_store.hpp"

/// The explicit removal of stored bytes (ADR-0040 section 10). There is no other: no timer, no
/// quota and no recovery step decides to remove evidence.
///
/// Disposing of an original is not erasure. The envelopes, the hashes, the ledger entries, the
/// custody records and every export already made stay, and removing a file is not secure deletion.
namespace agentforge::forensics {

struct DispositionRequest {
  std::string batch_id;
  std::string reason;
  /// The approval the removal rests on. The vault checks its form and records it.
  std::string approval_id;
};

struct DispositionOutcome {
  /// Empty: the original was disposed of. Otherwise why not, as the custody record says it:
  /// approval_missing, batch_not_found, already_disposed, evidence_held or within_retention.
  std::string refusal;
  std::string custody_id;

  // What follows is set only after a disposal.
  std::uint64_t tombstone_position = 0;
  evidence::Sha256Digest object;
  /// What still exists.
  std::uint64_t remaining_envelopes = 0;
  std::vector<std::string> remaining_exports;
};

/// Removes the acquired original of one batch, or records why it was refused. The custody record
/// comes first, then the tombstone in the evidence ledger, then the removal: after a crash between
/// two of them, recovery finishes what was decided and recorded.
[[nodiscard]] VaultResult<DispositionOutcome> dispose_original(TenantStore& store,
                                                               const DispositionRequest& request,
                                                               const Actor& actor);

/// Appends the tombstone of a disposition the custody ledger holds and the evidence ledger does
/// not name yet. Gives their number: 0 or 1, because each disposition finishes before the next
/// begins. The caller holds the tenant's lock.
[[nodiscard]] VaultResult<std::uint64_t> complete_disposition(TenantStore& store);
/// Removes originals whose tombstone is durable and whose file is still there. Gives their number.
[[nodiscard]] VaultResult<std::uint64_t> remove_disposed_originals(TenantStore& store);

/// Bytes the vault keeps beside the evidence.
enum class RetainedCopy : std::uint8_t {
  /// A copy of a refused submission.
  quarantine_copy,
  /// The damaged end of a log that recovery moved aside.
  recovered_bytes,
  /// A stored object that no committed batch names, and that recovery has listed.
  orphan_object,
};
[[nodiscard]] std::string_view to_string(RetainedCopy kind) noexcept;

/// Removes one such copy after recording it. Needs a reason. The result is the custody_id.
/// not_found: there is no copy of this kind with this hash.
[[nodiscard]] VaultResult<std::string> remove_retained_copy(TenantStore& store, RetainedCopy kind,
                                                            const evidence::Sha256Digest& hash,
                                                            const std::string& reason,
                                                            const Actor& actor);

}  // namespace agentforge::forensics
