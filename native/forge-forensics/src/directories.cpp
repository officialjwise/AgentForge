#include "directories.hpp"

#include <string>
#include <string_view>
#include <utility>

namespace agentforge::forensics {

std::string parent_of(std::string_view path) {
  const auto slash = path.rfind('/');
  return slash == 0 ? "/" : std::string(path.substr(0, slash));
}

std::string join_path(std::string_view directory, std::string_view name) {
  std::string path(directory);
  if (!path.ends_with('/')) {
    path += '/';
  }
  path += name;
  return path;
}

VaultResult<std::string> settle_path(VaultFileSystem& files, const std::string& path) {
  if (path.size() < 2 || path.front() != '/' || path.back() == '/') {
    return vault_fail<std::string>(VaultErrorCode::invalid_argument, "a path is not absolute");
  }
  auto parent = files.resolve(parent_of(path));
  if (!parent) {
    return vault_fail<std::string>(VaultErrorCode::not_found,
                                   "the parent directory does not exist: " + parent_of(path));
  }
  return VaultResult<std::string>::success(
      join_path(parent.value(), std::string_view(path).substr(path.rfind('/') + 1)));
}

VaultResult<void> refuse_git_checkout(VaultFileSystem& files, std::string directory) {
  while (true) {
    const auto status = files.status(join_path(directory, ".git"));
    if (!status) {
      return VaultResult<void>::failure(status.error());
    }
    if (status.value().exists) {
      return vault_fail<void>(VaultErrorCode::unsafe_path,
                              "inside a Git working tree: " + directory);
    }
    if (directory == "/") {
      return VaultResult<void>::success();
    }
    directory = parent_of(directory);
  }
}

}  // namespace agentforge::forensics
