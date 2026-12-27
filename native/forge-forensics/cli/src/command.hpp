#pragma once

#include <istream>
#include <memory>
#include <optional>
#include <ostream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/deadline_file_system.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/tenant_store.hpp"
#include "arguments.hpp"
#include "evidence_tool.hpp"
#include "opened_vault.hpp"

namespace agentforge::forensics::cli {

/// One run of the program.
struct Invocation {
  const Arguments* arguments = nullptr;
  Sources sources;
  std::istream* in = nullptr;
  std::ostream* out = nullptr;
  std::ostream* err = nullptr;
  /// Empty: the steady clock (evidence_tool_main).
  DeadlineFileSystem::Now now;
};

struct CommandResult {
  ToolStatus status = ToolStatus::ok;
  /// What is printed. Unset: the command wrote its output itself.
  std::optional<evidence::JsonValue> document;
};
using Outcome = VaultResult<CommandResult>;
[[nodiscard]] Outcome done(evidence::JsonValue document, ToolStatus status = ToolStatus::ok);

struct Command {
  /// One or two words, such as "hold place".
  std::string_view name;
  /// Without --root, which every command takes.
  Arguments::Known known;
  Outcome (*run)(const Invocation&);
  /// The options as the usage shows them, and one sentence.
  std::string_view options;
  std::string_view purpose;
};
/// The commands of each file.
[[nodiscard]] std::vector<Command> setup_commands();
[[nodiscard]] std::vector<Command> evidence_commands();
[[nodiscard]] std::vector<Command> case_commands();
[[nodiscard]] Command access_command();

// ---- What several commands need --------------------------------------------------------------

/// The vault of --root as every writer opens it. What recovery did is said on `err`.
[[nodiscard]] VaultResult<OpenedVault> open_root(const Invocation& run,
                                                 const FileSystemWrapper& wrap = {});

/// The same without recovery, for what looks at a vault and repairs nothing.
[[nodiscard]] VaultResult<OpenedVault> open_root_as_it_is(const Invocation& run);

struct OpenedTenant {
  OpenedVault vault;
  std::unique_ptr<TenantStore> store;
};
/// The same with the tenant of --tenant, recovered.
[[nodiscard]] VaultResult<OpenedTenant> open_tenant(const Invocation& run);
/// `vault` outlives the result.
[[nodiscard]] VaultResult<std::unique_ptr<TenantStore>> recover_and_open(
    const Invocation& run, Vault& vault, const std::string& tenant_id);

/// --reason and --change-ref.
[[nodiscard]] Justification justification_of(const Arguments& arguments);
/// Unset when the option is missing.
[[nodiscard]] VaultResult<std::optional<evidence::UtcTime>> time_option(const Arguments& arguments,
                                                                        std::string_view name);
[[nodiscard]] VaultResult<evidence::Sha256Digest> digest_option(const Arguments& arguments,
                                                                std::string_view name);
/// A document the user names. invalid_argument when it cannot be read or is too large.
[[nodiscard]] VaultResult<std::string> read_input(const std::string& path, std::size_t max_bytes);
[[nodiscard]] VaultResult<evidence::JsonValue> parse_input(std::string_view text,
                                                           std::string_view what);

[[nodiscard]] evidence::JsonValue strings(const std::vector<std::string>& values);
[[nodiscard]] evidence::JsonValue text_or_null(const std::string& text);
[[nodiscard]] evidence::JsonValue describe(const VaultError& error);

[[nodiscard]] ToolStatus status_of(VaultErrorCode code) noexcept;

template <typename T>
[[nodiscard]] Outcome fail(const VaultResult<T>& result) {
  return Outcome::failure(result.error());
}
[[nodiscard]] inline Outcome refuse_usage(std::string message) {
  return vault_fail<CommandResult>(VaultErrorCode::invalid_argument, std::move(message));
}

}  // namespace agentforge::forensics::cli
