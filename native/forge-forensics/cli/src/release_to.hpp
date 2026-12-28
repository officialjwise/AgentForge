#pragma once

#include <functional>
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

/// The outcome code of a release that did not happen because the vault could not be shown to be
/// intact at the last look before it.
inline constexpr std::string_view kNotShownIntact = "vault_not_shown_intact";

/// What a program that keeps the vault open does around a release. Each may be unset.
struct ReleaseHooks {
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  /// Called when the response document of a read is ready and before a byte of it leaves. An
  /// error means that nothing is released. The caller gets the refusal that refusal_of() names
  /// and the attempt is recorded as failed (kNotShownIntact). A lock that was not free in time
  /// counts as a call that took too long.
  std::function<VaultResult<void>()> before_release{};
  /// Called with the code of the refusal when the vault refused the call itself, before there was
  /// a document to release. For a program that has to conclude something from it.
  std::function<void(evidence::access::AccessErrorCode)> refused{};
  /// Called when the next thing written to `out` is the document of a release, and not a refusal.
  /// For a program that sends the one until the end of the call and the other a little longer.
  std::function<void()> releasing{};
  /// Called with the name of each step when it is done. For whoever measures a call.
  std::function<void(std::string_view step)> done{};
  // NOLINTEND(readability-redundant-member-init)
};

/// Serves the call, writes the response document to `out` and records how that ended. Diagnostics
/// go to `err`: they never hold evidence.
[[nodiscard]] ToolStatus serve_to(EvidenceAccess& access, const AccessCall& call,
                                  evidence::Clock& clock, std::ostream& out, std::ostream& err,
                                  const ReleaseHooks& hooks = {});
/// AccessAnswer::operator_alert, for whoever runs the vault.
void warn_of_foreign_case(std::ostream& err);
/// Writes a refusal of which nothing else is known.
[[nodiscard]] ToolStatus refuse_to(const evidence::access::AccessRefusal& refusal,
                                   std::ostream& out, std::ostream& err);
/// Writes the refusal of a call whose request was authenticated, so that it names the request.
[[nodiscard]] ToolStatus refuse_to(const AccessContext& context, const AccessAnswer& answer,
                                   std::ostream& out, std::ostream& err);

}  // namespace agentforge::forensics::cli
