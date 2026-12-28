#include "evidence_tool.hpp"

#include <algorithm>
#include <array>
#include <iterator>
#include <optional>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "command.hpp"

namespace agentforge::forensics {
namespace {

using cli::Command;

[[nodiscard]] const std::vector<Command>& commands() {
  static const std::vector<Command> all = [] {
    auto collected = cli::setup_commands();
    for (auto more : {cli::evidence_commands(), cli::case_commands()}) {
      std::ranges::move(more, std::back_inserter(collected));
    }
    collected.push_back(cli::access_command());
    return collected;
  }();
  return all;
}

struct Chosen {
  const Command* command = nullptr;
  std::span<const std::string_view> rest;
};
/// The command is what stands before the first option.
[[nodiscard]] std::optional<Chosen> choose(std::span<const std::string_view> given) {
  const auto words = std::ranges::find_if(
      given, [](std::string_view argument) { return argument.starts_with("--"); });
  std::string name;
  for (auto word = given.begin(); word != words; ++word) {
    name += name.empty() ? "" : " ";
    name += *word;
  }
  const auto found = std::ranges::find(commands(), name, &Command::name);
  if (found == commands().end()) {
    return std::nullopt;
  }
  return Chosen{.command = &*found,
                .rest = given.subspan(static_cast<std::size_t>(words - given.begin()))};
}

[[nodiscard]] ToolStatus print(const evidence::JsonValue& document, ToolStatus status,
                               std::ostream& out, std::ostream& err) {
  const auto text = evidence::canonicalize(document);
  if (!text) {
    err << kEvidenceToolName << ": internal_error: the result cannot be written as JSON\n";
    return ToolStatus::internal;
  }
  out << text.value() << '\n';
  if (!out.flush()) {
    err << kEvidenceToolName << ": the result could not be written; the command itself has ended\n";
    return ToolStatus::vault;
  }
  return status;
}

}  // namespace

std::string evidence_tool_usage() {
  std::string text =
      "forge-evidence - the development evidence vault's command line.\n\n"
      "Usage: forge-evidence COMMAND --root DIR [options]\n\n";
  for (const auto& command : commands()) {
    text += "  ";
    text += command.name;
    text += command.options.empty() ? "" : " ";
    text += command.options;
    text += "\n      ";
    text += command.purpose;
    text += "\n";
  }
  text +=
      "\nResults are one JSON object on standard output. Exit status: 0 done, 1 a release did not\n"
      "finish, 2 usage, 3 refused or not verified, 4 the vault cannot serve now, 5 internal "
      "error.\n"
      "Whoever runs this program is not authenticated, and every record it makes says so.\n";
  return text;
}

ToolStatus evidence_tool_main(std::span<const std::string_view> given, std::istream& in,
                              std::ostream& out, std::ostream& err) {
  SystemSources sources;
  return evidence_tool_main(given, in, out, err, sources.get());
}

ToolStatus evidence_tool_main(std::span<const std::string_view> given, std::istream& in,
                              std::ostream& out, std::ostream& err, const Sources& sources,
                              const DeadlineFileSystem::Now& now) {
  if (std::ranges::find(given, "--help") != given.end()) {
    out << evidence_tool_usage();
    return ToolStatus::ok;
  }
  const auto complain = [&err](const VaultError& error) {
    err << kEvidenceToolName << ": " << to_string(error.code) << ": " << error.detail << '\n';
    return cli::status_of(error.code);
  };
  const auto chosen = choose(given);
  if (!chosen.has_value()) {
    err << kEvidenceToolName << ": no such command\n\n" << evidence_tool_usage();
    return ToolStatus::usage;
  }
  const auto& command = *chosen->command;
  auto known = command.known;
  known.options.emplace_back("--root");
  auto arguments = Arguments::parse(chosen->rest, known);
  if (arguments && !arguments.value().words().empty()) {
    arguments =
        vault_fail<Arguments>(VaultErrorCode::invalid_argument, "a value stands without an option");
  }
  if (!arguments) {
    const auto status = complain(arguments.error());
    err << "\nUsage: forge-evidence " << command.name << " --root DIR " << command.options << '\n';
    return status;
  }
  const auto result = command.run({.arguments = &arguments.value(),
                                   .sources = sources,
                                   .in = &in,
                                   .out = &out,
                                   .err = &err,
                                   .now = now});
  if (!result) {
    return complain(result.error());
  }
  const auto& document = result.value().document;
  return document.has_value() ? print(*document, result.value().status, out, err)
                              : result.value().status;
}

}  // namespace agentforge::forensics
