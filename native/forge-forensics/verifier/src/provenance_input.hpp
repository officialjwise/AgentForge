#pragma once

#include "agentforge/evidence/verification.hpp"
#include "agentforge/provenance/record.hpp"
#include "batches.hpp"
#include "checkpoints.hpp"
#include "examination.hpp"
#include "logs.hpp"

namespace agentforge::forensics::verifier {

/// A bundle and what was read out of it for its report.
struct Checked {
  const Examination* examination = nullptr;
  const EvidenceLog* log = nullptr;
  const CustodyLog* custody = nullptr;
  const Checkpoints* checkpoints = nullptr;
  const BatchViews* batches = nullptr;
};

/// The records of the export, each with its standing (ADR-0055, section 1):
///  - verified: a trusted collector signed its batch, its place there is proven, everything derived
///    from it was derived again, and the ledger names it. Never a redacted record.
///  - excluded: a check of its own proof failed, or it contradicts another record or batch that a
///    trusted collector signed. For a record that no trusted collector signed: any check of it or
///    of its batch failed.
///  - unverifiable: every other one.
/// Only prove_records() makes a record verified or takes that away. The report says what is wrong
/// with the bundle, and something that anybody added can cause that.
[[nodiscard]] provenance::Input provenance_input(const Checked& checked,
                                                 const evidence::VerificationReport& report);

}  // namespace agentforge::forensics::verifier
