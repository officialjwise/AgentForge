#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <unordered_map>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

namespace agentforge::sensor::linux_adapter {

struct SysfsCgroupDirectoryOptions {
  /// cgroup v2 mount point.
  std::filesystem::path root{"/sys/fs/cgroup"};
  /// Directories deeper than this below the root are not visited.
  std::size_t max_depth{16};
  /// A walk stops after this many directories (the rest are not indexed).
  std::size_t max_entries{65'536};
  /// A miss starts a new walk at most this often; misses in between return nullopt.
  std::chrono::milliseconds min_rewalk_interval{1'000};
};

/// cgroup v2 ID to path, by walking the cgroup file system: on cgroup v2 the ID of a cgroup is
/// the inode number of its directory. The index of the last walk is kept; a miss re-walks (bounded
/// in depth, entries and frequency). Not thread-safe (one producer thread).
class SysfsCgroupDirectory final : public CgroupDirectory {
 public:
  explicit SysfsCgroupDirectory(SysfsCgroupDirectoryOptions options = {});

  [[nodiscard]] std::optional<std::string> path_of(CgroupId cgroup) override;

  /// Walks performed and walks that hit max_entries (the index is then incomplete).
  [[nodiscard]] std::uint64_t walks() const noexcept { return walks_; }
  [[nodiscard]] std::uint64_t truncated_walks() const noexcept { return truncated_walks_; }

 private:
  void walk();

  SysfsCgroupDirectoryOptions options_;
  std::unordered_map<std::uint64_t, std::string> index_;
  std::optional<std::chrono::steady_clock::time_point> last_walk_;
  std::uint64_t walks_{0};
  std::uint64_t truncated_walks_{0};
};

/// Reads /proc/<pid>/cgroup (the "0::<path>" line of the cgroup v2 hierarchy), bounded in size.
class ProcCgroupReader final : public ProcessCgroupReader {
 public:
  explicit ProcCgroupReader(std::filesystem::path proc_root = "/proc");

  [[nodiscard]] std::optional<std::string> cgroup_path_of(std::uint32_t pid) override;

 private:
  std::filesystem::path proc_root_;
};

}  // namespace agentforge::sensor::linux_adapter
