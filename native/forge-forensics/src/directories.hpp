#pragma once

#include <string>
#include <string_view>

#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"

/// Rules for directories an operator names: of a new vault, and of an export. Internal to the
/// library.
namespace agentforge::forensics {

/// "/a/b" of "/a/b/c", and "/" of "/a".
[[nodiscard]] std::string parent_of(std::string_view path);
[[nodiscard]] std::string join_path(std::string_view directory, std::string_view name);

/// The path with every symbolic link of its parent resolved, so that two spellings of one directory
/// compare as equal. not_found when the parent does not exist.
[[nodiscard]] VaultResult<std::string> settle_path(VaultFileSystem& files, const std::string& path);

/// unsafe_path when `directory` or one above it is a Git working tree.
[[nodiscard]] VaultResult<void> refuse_git_checkout(VaultFileSystem& files, std::string directory);

}  // namespace agentforge::forensics
