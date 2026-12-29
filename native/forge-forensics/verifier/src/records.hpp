#pragma once

#include <functional>
#include <map>
#include <string>
#include <vector>

#include "agentforge/evidence/chain.hpp"
#include "agentforge/evidence/json.hpp"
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

/// Ranges of numbers, by stream.
using NumberRanges = evidence::DeclaredLosses;

/// The records of a full export whose batch a trusted collector signed.
struct OwnProof {
  /// For each evidence_id the envelope that the ledger names. A bundle can hold others beside it.
  std::map<std::string, const evidence::JsonValue*, std::less<>> envelopes;
  /// The losses that they state, by the evidence_id of the statement.
  std::map<std::string, NumberRanges, std::less<>> losses;
  /// The numbers of their batches that do not belong to the export, by the ledger.
  NumberRanges outside;
};

/// Holds each of these records against its own proof, and all of them against each other. Nothing
/// else in the bundle takes part. So nobody can take the standing of a record away by adding
/// something, unless a trusted collector signed it or it changes the ledger. `batches` has the
/// manifests of authentic_manifests() and no other. The findings are not those of the report.
[[nodiscard]] OwnProof prove_records(const Examination& examination, const EvidenceLog& log,
                                     const BatchViews& batches);

}  // namespace agentforge::forensics::verifier
