#pragma once

#include <cstdint>
#include <ostream>
#include <span>
#include <string>
#include <string_view>

/// forge-evidence-verify: the command line of the offline verifier. Everything but main() is
/// library code, so tests run it without a process.
namespace agentforge::forensics::verifier {

inline constexpr std::string_view kVerifyToolName = "forge-evidence-verify";

/// The exit status is a contract for scripts (ADR-0053).
enum class VerifyStatus : std::uint8_t {
  pass = 0,
  fail = 1,
  incomplete = 2,
  /// Arguments, or a trust file that is not one.
  usage = 64,
  /// This program made a mistake. There is no verdict.
  internal = 70,
  /// A file could not be read or written. There is no verdict.
  io = 74,
};

/// Runs one command. The summary for people goes to `out`, problems to `err`.
[[nodiscard]] VerifyStatus verify_tool_main(std::span<const std::string_view> given,
                                            std::ostream& out, std::ostream& err);
[[nodiscard]] std::string verify_tool_usage();

}  // namespace agentforge::forensics::verifier
