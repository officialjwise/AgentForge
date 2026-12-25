#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/custody_state.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/ledger_state.hpp"
#include "agentforge/forensics/tenant_store.hpp"

/// Preservation holds and the computed retention state of a batch (ADR-0040 sections 9.4 and 9.5).
/// Nothing here removes anything.
namespace agentforge::forensics {

enum class RetentionState : std::uint8_t {
  retained,
  held,
  /// Its period has ended. It stays until someone disposes of it by command.
  eligible,
  original_disposed,
};
[[nodiscard]] std::string_view to_string(RetentionState state) noexcept;

struct RetentionView {
  RetentionState state = RetentionState::retained;
  /// The tenant's policy the state was computed under.
  std::uint64_t policy_version = 0;
  /// Set with eligible.
  std::optional<evidence::UtcTime> eligible_since;
  /// The records that placed the holds in force, ascending by their place in the ledger.
  std::vector<std::string> hold_custody_ids;
};

/// The state of a batch now. With a case, only the holds of that case count: the answer must not
/// show that another case exists.
[[nodiscard]] RetentionView retention_of(TenantStore& store, const HeldBatch& batch,
                                         const evidence::UtcTime& now,
                                         std::string_view case_id = {});

/// Can the scope cover a record of this batch? By source, ingestion time and evidence ID range, so
/// a range that falls between two records counts as well.
[[nodiscard]] bool scope_touches(const evidence::access::CaseScope& scope, const HeldBatch& batch);
/// Is the hold in force and the batch, or a part of it, under it? The scope version in force when
/// the hold was placed counts, and every later one.
[[nodiscard]] bool hold_covers(const CustodyState& custody, const Hold& hold,
                               const HeldBatch& batch);

/// Active holds of one case. evidence-access-v1 names at most this many.
inline constexpr std::size_t kMaxHoldsPerCase = 64;

/// Places a hold on everything in the scope of a registered case, also of a revoked one or one in
/// conflict: a hold only preserves. The result is the custody_id that names the hold.
/// not_registered: the tenant has no such case. invalid_argument: no reason, or too many holds.
[[nodiscard]] VaultResult<std::string> place_hold(TenantStore& store, const std::string& case_id,
                                                  const std::string& reason, const Actor& actor);
/// Ends one hold. Needs a reason and the approval it rests on. The result is the custody_id of
/// this record. not_found: no such hold is in force.
[[nodiscard]] VaultResult<std::string> release_hold(TenantStore& store,
                                                    const std::string& hold_custody_id,
                                                    const std::string& reason,
                                                    const std::string& approval_id,
                                                    const Actor& actor);

}  // namespace agentforge::forensics
