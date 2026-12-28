#pragma once

#include <vector>

#include "agentforge/evidence/verification.hpp"
#include "batches.hpp"
#include "examination.hpp"
#include "logs.hpp"

namespace agentforge::forensics::verifier {

/// Checks every record of the export, and that none is missing that the ledger shows. Then the
/// streams they belong to; the result is one verdict per stream and per link between two epochs.
[[nodiscard]] std::vector<evidence::ScopeVerdict> check_records(const Examination& examination,
                                                                const EvidenceLog& log,
                                                                const BatchViews& batches);

}  // namespace agentforge::forensics::verifier
