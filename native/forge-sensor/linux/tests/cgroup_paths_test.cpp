#include "agentforge/sensor/linux/cgroup_paths.hpp"

#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <optional>
#include <string>

#include <gtest/gtest.h>
#include <sys/stat.h>

namespace agentforge::sensor::linux_adapter {
namespace {

// A temporary directory tree standing in for /sys/fs/cgroup and /proc: no privilege, no cgroup
// file system needed. The tree's directory inode numbers play the role of cgroup IDs.
class TempTree {
 public:
  TempTree() {
    const auto* info = ::testing::UnitTest::GetInstance()->current_test_info();
    root_ = std::filesystem::temp_directory_path() /
            (std::string("af-cgroup-test-") + info->name() + "-" +
             std::to_string(static_cast<unsigned long long>(
                 std::chrono::steady_clock::now().time_since_epoch().count())));
    std::filesystem::create_directories(root_);
  }
  ~TempTree() {
    std::error_code ignored;
    std::filesystem::remove_all(root_, ignored);
  }
  TempTree(const TempTree&) = delete;
  TempTree& operator=(const TempTree&) = delete;
  TempTree(TempTree&&) = delete;
  TempTree& operator=(TempTree&&) = delete;

  [[nodiscard]] const std::filesystem::path& root() const noexcept { return root_; }

 private:
  std::filesystem::path root_;
};

std::uint64_t inode(const std::filesystem::path& path) {
  struct stat info {};
  EXPECT_EQ(::stat(path.c_str(), &info), 0) << path;
  return static_cast<std::uint64_t>(info.st_ino);
}

TEST(SysfsCgroupDirectory, MapsDirectoryInodesToPaths) {
  TempTree tree;
  std::filesystem::create_directories(tree.root() / "af.slice" / "build-7.scope");
  SysfsCgroupDirectory directory(
      SysfsCgroupDirectoryOptions{tree.root(), 16, 1000, std::chrono::milliseconds{0}});
  EXPECT_EQ(directory.path_of(CgroupId{inode(tree.root() / "af.slice" / "build-7.scope")}),
            "/af.slice/build-7.scope");
  EXPECT_EQ(directory.path_of(CgroupId{inode(tree.root())}), "/");
  EXPECT_EQ(directory.walks(), 1U);  // the second answer came from the index
}

TEST(SysfsCgroupDirectory, HonorsDepthEntryAndFrequencyBounds) {
  TempTree tree;
  std::filesystem::create_directories(tree.root() / "a" / "b" / "c");
  SysfsCgroupDirectory shallow(
      SysfsCgroupDirectoryOptions{tree.root(), 1, 1000, std::chrono::milliseconds{0}});
  EXPECT_EQ(shallow.path_of(CgroupId{inode(tree.root() / "a")}), "/a");
  EXPECT_FALSE(shallow.path_of(CgroupId{inode(tree.root() / "a" / "b")}).has_value());

  SysfsCgroupDirectory tiny(
      SysfsCgroupDirectoryOptions{tree.root(), 16, 2, std::chrono::milliseconds{0}});
  EXPECT_FALSE(tiny.path_of(CgroupId{inode(tree.root() / "a" / "b" / "c")}).has_value());
  EXPECT_GE(tiny.truncated_walks(), 1U);

  SysfsCgroupDirectory slow(
      SysfsCgroupDirectoryOptions{tree.root(), 16, 1000, std::chrono::hours{1}});
  EXPECT_FALSE(slow.path_of(CgroupId{1}).has_value());
  EXPECT_FALSE(slow.path_of(CgroupId{2}).has_value());
  EXPECT_EQ(slow.walks(), 1U);  // the second miss did not walk again
}

TEST(ProcCgroupReader, ReadsTheV2Line) {
  TempTree tree;
  std::filesystem::create_directories(tree.root() / "4242");
  {
    std::ofstream file(tree.root() / "4242" / "cgroup");
    file << "0::/af.slice/build-7.scope\n";
  }
  ProcCgroupReader reader(tree.root());
  EXPECT_EQ(reader.cgroup_path_of(4242), "/af.slice/build-7.scope");
  EXPECT_FALSE(reader.cgroup_path_of(4243).has_value());
}

}  // namespace
}  // namespace agentforge::sensor::linux_adapter
