#pragma once

#include <optional>

#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/evidence/verification.hpp"
#include "agentforge/forensics/bundle/bundle.hpp"
#include "agentforge/forensics/verifier/trust_file.hpp"

/// Verifies an export bundle against a trust file (FR-FOR-009, ADR-0053). Pure: the same bundle,
/// trust file and options give the same report, on every machine and at any time.
namespace agentforge::forensics::verifier {

struct Options {
  evidence::VerificationPolicy policy;
  /// The time the reader vouches for. Without it, an end of a key's validity counts as reached.
  std::optional<evidence::UtcTime> verification_time_utc;
};

/// Every check runs, also after one that failed. The verdict is `fail` when anything contradicts
/// something else, `incomplete` when nothing does but something is missing or cannot be checked,
/// and `pass` otherwise. A pass says that the bundle agrees with itself and with the trusted keys.
/// It never says that a source told the truth, or that nothing is missing.
///
/// What a report also states, because a bundle alone cannot show it:
///  - A receipt in a bundle is the vault's own statement. It never makes an anchor independent.
///  - Whether an entry that was left out concerns the case is the vault's word.
///
/// An error only when this program itself fails (internal_error, crypto_error).
[[nodiscard]] evidence::Result<evidence::VerificationReport> verify_bundle(
    const bundle::Bundle& bundle, const TrustFile& trust, const Options& options);

}  // namespace agentforge::forensics::verifier
