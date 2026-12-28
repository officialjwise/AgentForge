#include "command.hpp"

#include <fstream>
#include <iterator>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/recovery.hpp"

namespace agentforge::forensics::cli {
namespace {

using evidence::JsonValue;

void say(const Invocation& run, const std::string& line) {
  *run.err << kEvidenceToolName << ": " << line << '\n';
}

[[nodiscard]] std::string summary(const std::string& tenant_id, const TenantRecovery& recovery) {
  return "recovery completed what an earlier run had not finished for " + tenant_id + ": " +
         std::to_string(recovery.moved.size()) + " damaged log ends moved aside, " +
         (recovery.aborted_batch.empty() ? "no" : "one") + " unfinished batch aborted, " +
         std::to_string(recovery.acquisitions_recorded + recovery.changes_recorded) +
         " custody records added, " + std::to_string(recovery.dispositions_completed) +
         " dispositions finished, " + std::to_string(recovery.releases_closed) +
         " releases recorded as not known, " + std::to_string(recovery.orphans_listed) +
         " unnamed objects listed";
}

}  // namespace

Outcome done(JsonValue document, ToolStatus status) {
  return Outcome::success({.status = status, .document = std::move(document)});
}

VaultResult<OpenedVault> open_root(const Invocation& run, const FileSystemWrapper& wrap) {
  auto root = run.arguments->required("--root");
  if (!root) {
    return VaultResult<OpenedVault>::failure(root.error());
  }
  auto opened = open_vault(root.value(), run.sources, this_tool(kEvidenceToolName), wrap);
  if (opened) {
    for (const auto& end : opened.value().moved) {
      say(run, "recovery moved a damaged log end aside: " + end.log_id + ", " +
                   std::to_string(end.bytes) + " bytes");
    }
  }
  return opened;
}

VaultResult<OpenedVault> open_root_as_it_is(const Invocation& run) {
  using Opened = VaultResult<OpenedVault>;
  const auto root = run.arguments->required("--root");
  if (!root) {
    return Opened::failure(root.error());
  }
  auto reader = make_posix_file_system(SyncMode::full);
  const auto config = read_vault_config(*reader, root.value());
  if (!config) {
    return Opened::failure(config.error());
  }
  OpenedVault opened;
  opened.files = make_posix_file_system(config.value().sync_mode);
  auto vault = Vault::open(*opened.files, root.value(), run.sources, this_tool(kEvidenceToolName));
  if (!vault) {
    return Opened::failure(vault.error());
  }
  opened.vault = std::move(vault).value();
  return Opened::success(std::move(opened));
}

VaultResult<std::unique_ptr<TenantStore>> recover_and_open(const Invocation& run, Vault& vault,
                                                           const std::string& tenant_id) {
  const auto recovery = recover_tenant(vault, tenant_id);
  if (!recovery) {
    return VaultResult<std::unique_ptr<TenantStore>>::failure(recovery.error());
  }
  if (recovery.value().changed_something()) {
    say(run, summary(tenant_id, recovery.value()));
  }
  return TenantStore::open(vault, tenant_id);
}

VaultResult<OpenedTenant> open_tenant(const Invocation& run) {
  using Opened = VaultResult<OpenedTenant>;
  const auto tenant_id = run.arguments->required("--tenant");
  if (!tenant_id) {
    return Opened::failure(tenant_id.error());
  }
  auto vault = open_root(run);
  if (!vault) {
    return Opened::failure(vault.error());
  }
  auto store = recover_and_open(run, *vault.value().vault, tenant_id.value());
  if (!store) {
    return Opened::failure(store.error());
  }
  return Opened::success({.vault = std::move(vault).value(), .store = std::move(store).value()});
}

Justification justification_of(const Arguments& arguments) {
  return {.reason = arguments.text("--reason"), .change_ref = arguments.text("--change-ref")};
}

VaultResult<std::optional<evidence::UtcTime>> time_option(const Arguments& arguments,
                                                          std::string_view name) {
  using Read = std::optional<evidence::UtcTime>;
  if (!arguments.has(name)) {
    return VaultResult<Read>::success(std::nullopt);
  }
  const auto time = evidence::parse_utc(arguments.text(name));
  if (!time) {
    return vault_fail<Read>(VaultErrorCode::invalid_argument,
                            std::string(name) + " must be a UTC time such as 2026-01-31T12:00:00Z");
  }
  return VaultResult<Read>::success(time.value());
}

VaultResult<evidence::Sha256Digest> digest_option(const Arguments& arguments,
                                                  std::string_view name) {
  const auto text = arguments.required(name);
  if (!text) {
    return VaultResult<evidence::Sha256Digest>::failure(text.error());
  }
  const auto digest = evidence::parse_hash_string(text.value());
  if (!digest) {
    return vault_fail<evidence::Sha256Digest>(
        VaultErrorCode::invalid_argument,
        std::string(name) + " must be sha256: and 64 hexadecimal digits");
  }
  return VaultResult<evidence::Sha256Digest>::success(digest.value());
}

VaultResult<std::string> read_input(const std::string& path, std::size_t max_bytes) {
  std::ifstream file(path, std::ios::binary);
  std::string content;
  if (file) {
    content.resize(max_bytes + 1);
    file.read(content.data(), static_cast<std::streamsize>(content.size()));
    content.resize(static_cast<std::size_t>(file.gcount()));
  }
  if (!file.eof()) {
    // Not opened, not read to its end, or longer than allowed.
    return vault_fail<std::string>(
        VaultErrorCode::invalid_argument,
        "cannot read " + path + ", or it has more than " + std::to_string(max_bytes) + " bytes");
  }
  return VaultResult<std::string>::success(std::move(content));
}

VaultResult<JsonValue> parse_input(std::string_view text, std::string_view what) {
  auto value = evidence::parse_json(text);
  if (!value) {
    return VaultResult<JsonValue>::failure(
        vault_error(VaultErrorCode::invalid_argument, what, value.error()));
  }
  return VaultResult<JsonValue>::success(std::move(value).value());
}

JsonValue strings(const std::vector<std::string>& values) {
  evidence::JsonArray items;
  items.reserve(values.size());
  for (const auto& value : values) {
    items.emplace_back(value);
  }
  return {std::move(items)};
}

JsonValue text_or_null(const std::string& text) {
  return text.empty() ? JsonValue(nullptr) : JsonValue(text);
}

JsonValue describe(const VaultError& error) {
  return JsonValue::object({{"code", to_string(error.code)}, {"detail", error.detail}});
}

ToolStatus status_of(VaultErrorCode code) noexcept {
  switch (code) {
    case VaultErrorCode::invalid_argument:
      return ToolStatus::usage;
    case VaultErrorCode::not_found:
    case VaultErrorCode::already_exists:
    case VaultErrorCode::already_registered:
    case VaultErrorCode::not_registered:
      return ToolStatus::refused;
    case VaultErrorCode::internal_error:
      return ToolStatus::internal;
    default:
      return ToolStatus::vault;
  }
}

}  // namespace agentforge::forensics::cli
