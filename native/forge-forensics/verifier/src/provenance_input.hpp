#pragma once

#include "agentforge/evidence/chain.hpp"
#include "agentforge/evidence/verification.hpp"
#include "agentforge/provenance/record.hpp"
#include "batches.hpp"
#include "examination.hpp"

namespace agentforge::forensics::verifier {

/// The records of the export, each with its standing (ADR-0055, section 1):
///  - excluded: one of its own checks failed, or one that shows who made its batch and what is in
///    it. That another record of the batch or its original bytes are missing says nothing about
///    this record.
///  - verified: a trusted collector signed its batch, its place there is proven and everything
///    derived from it was derived again. Never a redacted record and never one that nobody signed.
///  - unverifiable: every other one.
/// `losses` are the ones that signed records state.
[[nodiscard]] provenance::Input provenance_input(const Examination& examination,
                                                 const BatchViews& batches,
                                                 const evidence::DeclaredLosses& losses,
                                                 const evidence::VerificationReport& report);

}  // namespace agentforge::forensics::verifier
