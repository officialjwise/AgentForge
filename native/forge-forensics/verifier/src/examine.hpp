#pragma once

#include <cstdint>
#include <optional>

#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/verification.hpp"
#include "agentforge/forensics/bundle/bundle.hpp"
#include "agentforge/forensics/verifier/trust_file.hpp"
#include "agentforge/forensics/verifier/verifier.hpp"
#include "agentforge/provenance/record.hpp"

namespace agentforge::forensics::verifier {

enum class Purpose : std::uint8_t { verdict, reconstruction };

struct Examined {
  evidence::VerificationReport report;
  /// For a reconstruction: what a graph or a timeline is made of. Unset when the bundle has no
  /// export manifest that can be read, because then nothing says what the rest of it is.
  std::optional<provenance::Input> input;
};

/// verify_bundle(), and for a reconstruction also the records with how far each can be relied on.
[[nodiscard]] evidence::Result<Examined> examine_bundle(const bundle::Bundle& bundle,
                                                        const TrustFile& trust,
                                                        const Options& options, Purpose purpose);

}  // namespace agentforge::forensics::verifier
