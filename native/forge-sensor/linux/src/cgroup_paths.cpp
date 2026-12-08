#include "agentforge/sensor/linux/cgroup_paths.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include <sys/stat.h>

namespace agentforge::sensor::linux_adapter {
namespace {

constexpr std::size_t kMaxProcCgroupBytes = 4096;
constexpr std::size_t kMaxIndexedPathBytes = 1024;

std::optional<std::uint64_t> inode_of(const std::filesystem::path& path) noexcept {
  struct stat info {};
  if (::lstat(path.c_str(), &info) != 0 || !S_ISDIR(info.st_mode)) {
    return std::nullopt;
  }
  return static_cast<std::uint64_t>(info.st_ino);
}

}  // namespace

SysfsCgroupDirectory::SysfsCgroupDirectory(SysfsCgroupDirectoryOptions options)
    : options_(std::move(options)) {}

std::optional<std::string> SysfsCgroupDirectory::path_of(CgroupId cgroup) {
  if (const auto found = index_.find(cgroup.value); found != index_.end()) {
    return found->second;
  }
  const auto now = std::chrono::steady_clock::now();
  if (last_walk_.has_value() && now - *last_walk_ < options_.min_rewalk_interval) {
    return std::nullopt;
  }
  last_walk_ = now;
  walk();
  if (const auto found = index_.find(cgroup.value); found != index_.end()) {
    return found->second;
  }
  return std::nullopt;
}

// Depth-first walk with an explicit stack: bounded in depth and in directories visited. Symbolic
// links are not followed; unreadable directories are skipped.
void SysfsCgroupDirectory::walk() {
  ++walks_;
  index_.clear();
  struct Pending {
    std::filesystem::path path;
    std::string relative;
    std::size_t depth;
  };
  std::vector<Pending> stack;
  stack.push_back(Pending{options_.root, "/", 0});
  std::size_t visited = 0;
  while (!stack.empty()) {
    Pending current = std::move(stack.back());
    stack.pop_back();
    if (visited >= options_.max_entries) {
      ++truncated_walks_;
      return;
    }
    ++visited;
    if (const auto inode = inode_of(current.path)) {
      index_.insert_or_assign(*inode, current.relative);
    }
    if (current.depth >= options_.max_depth) {
      continue;
    }
    std::error_code error;
    std::filesystem::directory_iterator entries(current.path, error);
    if (error) {
      continue;
    }
    for (const auto end = std::filesystem::directory_iterator{}; entries != end;
         entries.increment(error)) {
      if (error) {
        break;
      }
      const auto& entry = *entries;
      std::error_code status_error;
      if (entry.is_symlink(status_error) || !entry.is_directory(status_error)) {
        continue;
      }
      std::string relative = current.relative == "/" ? std::string{} : current.relative;
      relative += '/';
      relative += entry.path().filename().string();
      if (relative.size() > kMaxIndexedPathBytes) {
        continue;
      }
      stack.push_back(Pending{entry.path(), std::move(relative), current.depth + 1});
      if (stack.size() > options_.max_entries) {
        break;  // the visit bound ends the walk before these are reached
      }
    }
  }
}

ProcCgroupReader::ProcCgroupReader(std::filesystem::path proc_root)
    : proc_root_(std::move(proc_root)) {}

std::optional<std::string> ProcCgroupReader::cgroup_path_of(std::uint32_t pid) {
  std::ifstream file(proc_root_ / std::to_string(pid) / "cgroup", std::ios::binary);
  if (!file) {
    return std::nullopt;
  }
  std::array<char, kMaxProcCgroupBytes> buffer{};
  file.read(buffer.data(), static_cast<std::streamsize>(buffer.size()));
  const auto count = static_cast<std::size_t>(file.gcount());
  if (count == 0) {
    return std::nullopt;
  }
  return cgroup_v2_path_from_proc(std::string_view(buffer.data(), count));
}

}  // namespace agentforge::sensor::linux_adapter
