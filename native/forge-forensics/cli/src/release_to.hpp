#pragma once

#include <istream>
#include <ostream>
#include <string_view>

#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/access.hpp"
#include "evidence_tool.hpp"

namespace agentforge::forensics::cli {

/// As error-codes.json registers it for the command-line boundary.
[[nodiscard]] ToolStatus status_of(evidence::access::AccessErrorCode code) noexcept;

/// Serves the call, writes the response document to `out` and records how that ended. Diagnostics
/// go to `err`: they never hold evidence.
[[nodiscard]] ToolStatus serve_to(EvidenceAccess& access, const AccessCall& call,
                                  evidence::Clock& clock, std::ostream& out, std::ostream& err);
/// AccessAnswer::operator_alert, for whoever runs the vault.
void warn_of_foreign_case(std::ostream& err);
/// Writes a refusal of which nothing else is known.
[[nodiscard]] ToolStatus refuse_to(const evidence::access::AccessRefusal& refusal,
                                   std::ostream& out, std::ostream& err);

}  // namespace agentforge::forensics::cli
