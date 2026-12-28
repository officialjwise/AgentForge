#pragma once

#include <cstdint>
#include <istream>
#include <ostream>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/forensics/deadline_file_system.hpp"
#include "agentforge/forensics/ids.hpp"

/// forge-evidence: the development vault's command line. Everything but main() is library code, so
/// it runs in tests without a process.
namespace agentforge::forensics {

inline constexpr std::string_view kEvidenceToolName = "forge-evidence";

/// The exit status is a contract for scripts. For "access" it is the one of
/// evidence-access-v1 section 7 and error-codes.json.
enum class ToolStatus : std::uint8_t {
  ok = 0,
  /// Data may have left the vault, and no record says that all of it arrived.
  release_unfinished = 1,
  /// Arguments, settings, or a file that was named.
  usage = 2,
  /// The vault works and says no. For a verification: something does not verify.
  refused = 3,
  /// The vault cannot be opened, read or written now.
  vault = 4,
  internal = 5,
};

/// Runs one command. Results go to `out` as one JSON object and a line feed, everything else to
/// `err`.
[[nodiscard]] ToolStatus evidence_tool_main(std::span<const std::string_view> given,
                                            std::istream& in, std::ostream& out, std::ostream& err);
/// The same with a given clock, random source and identifiers in place of the system's. A test
/// uses it to let time pass inside one call. `now` is the time that the limit of `access` is held
/// against, the steady clock when it is empty; a test can end the limit at an exact look at a file.
[[nodiscard]] ToolStatus evidence_tool_main(std::span<const std::string_view> given,
                                            std::istream& in, std::ostream& out, std::ostream& err,
                                            const Sources& sources,
                                            const DeadlineFileSystem::Now& now = {});
[[nodiscard]] std::string evidence_tool_usage();

}  // namespace agentforge::forensics
