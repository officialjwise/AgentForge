#pragma once

#include <functional>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/local_file_anchor.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/recovery.hpp"
#include "agentforge/forensics/vault.hpp"

namespace agentforge::forensics {

/// The time, randomness and identifiers of a program that really runs. Outlives what uses it.
class SystemSources {
 public:
  [[nodiscard]] Sources get() noexcept {
    return {.clock = &clock_, .random = &random_, .ids = &ids_};
  }

 private:
  evidence::SystemClock clock_;
  evidence::OpenSslRandomSource random_;
  evidence::UuidV7Generator ids_{clock_, random_};
};

/// How a program of this version names itself in custody records.
[[nodiscard]] Tool this_tool(std::string_view name);

/// A vault on disk, opened as every program that writes opens it: after recovery, with the flush
/// its configuration asks for.
struct OpenedVault {
  std::unique_ptr<VaultFileSystem> files;
  std::unique_ptr<Vault> vault;
  /// See RecoveredVault.
  std::vector<MovedEnd> moved;
};
/// Puts something in front of the file system that a vault is opened on, before the vault reads
/// anything through it: a time limit, for one.
using FileSystemWrapper =
    std::function<std::unique_ptr<VaultFileSystem>(std::unique_ptr<VaultFileSystem>)>;
[[nodiscard]] VaultResult<OpenedVault> open_vault(const std::string& root, Sources sources,
                                                  Tool tool, const FileSystemWrapper& wrap = {});

}  // namespace agentforge::forensics
