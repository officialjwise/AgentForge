#include "opened_vault.hpp"

#include <utility>

namespace agentforge::forensics {

Tool this_tool(std::string_view name) {
  return {.name = std::string(name), .version = AGENTFORGE_VERSION};
}

VaultResult<OpenedVault> open_vault(const std::string& root, Sources sources, Tool tool,
                                    const FileSystemWrapper& wrap) {
  // Reading needs no flush, so any mode does until the configuration has named one.
  auto reader = make_posix_file_system(SyncMode::full);
  const auto config = read_vault_config(*reader, root);
  if (!config) {
    return VaultResult<OpenedVault>::failure(config.error());
  }
  OpenedVault opened;
  opened.files = make_posix_file_system(config.value().sync_mode);
  if (wrap) {
    opened.files = wrap(std::move(opened.files));
  }
  auto recovered = recover_vault(*opened.files, root, sources, std::move(tool));
  if (!recovered) {
    return VaultResult<OpenedVault>::failure(recovered.error());
  }
  opened.vault = std::move(recovered.value().vault);
  opened.moved = std::move(recovered.value().moved);
  return VaultResult<OpenedVault>::success(std::move(opened));
}

}  // namespace agentforge::forensics
