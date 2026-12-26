#pragma once

#include <vector>

#include "agentforge/evidence/chain.hpp"
#include "agentforge/evidence/verification.hpp"
#include "batches.hpp"
#include "examination.hpp"
#include "logs.hpp"

namespace agentforge::forensics::verifier {

struct RecordsChecked {
  /// One verdict per stream and per link between two epochs.
  std::vector<evidence::ScopeVerdict> scopes;
  /// The losses that signed records state.
  evidence::DeclaredLosses losses;
};

/// Checks every record of the export, and that none is missing that the ledger shows. Then the
/// streams they belong to.
[[nodiscard]] RecordsChecked check_records(const Examination& examination, const EvidenceLog& log,
                                           const BatchViews& batches);

}  // namespace agentforge::forensics::verifier
