#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/custody_state.hpp"
#include "agentforge/forensics/tenant_store.hpp"

/// What the read operations find. Internal to the library: nothing here is recorded, so nothing
/// it returns leaves the vault except through EvidenceAccess.
namespace agentforge::forensics {

/// Of one tenant, and of one case when `of_case` is set. The caller holds the tenant's lock.
struct ReadView {
  TenantStore* store = nullptr;
  const CaseRecord* of_case = nullptr;
  evidence::UtcTime now;
  std::size_t batches_per_page = 0;
};

struct Found {
  evidence::JsonValue result;
  /// For the custody record. Unset: the operation concerns no evidence by count.
  std::optional<std::vector<std::string>> evidence_ids;
};
using ReadResult = evidence::Result<Found, evidence::access::AccessRefusal>;

/// The largest response document, with its final line feed.
inline constexpr std::size_t kMaxResponseBytes = 1'048'576;

[[nodiscard]] ReadResult list_evidence(const ReadView& view,
                                       const evidence::access::EvidenceListQuery& query);
[[nodiscard]] ReadResult get_evidence(const ReadView& view,
                                      const evidence::access::EvidenceGetQuery& query);
[[nodiscard]] ReadResult custody_history(const ReadView& view,
                                         const evidence::access::CustodyHistoryQuery& query);

/// The batch that holds this record, when it is in scope. Null: not found, whatever the reason.
/// An error: the vault could not look.
[[nodiscard]] VaultResult<const HeldBatch*> batch_in_scope(const ReadView& view,
                                                           std::string_view evidence_id);
/// The answer to an error of the vault. Its detail is for the operator.
[[nodiscard]] evidence::access::AccessRefusal refusal_of(const VaultError& error);

}  // namespace agentforge::forensics
