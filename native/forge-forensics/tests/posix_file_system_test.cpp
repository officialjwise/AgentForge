#include <algorithm>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <random>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

namespace fs = std::filesystem;
using testing::why;

class PosixFileSystemTest : public ::testing::Test {
 public:
  void SetUp() override {
    std::random_device device;
    directory_ = fs::canonical(fs::temp_directory_path()) /
                 ("agentforge-forensics-" + std::to_string(device()));
    ASSERT_TRUE(files_->create_directory(directory_.string()));
  }
  void TearDown() override {
    std::error_code ignored;
    fs::permissions(directory_, fs::perms::owner_all, ignored);
    fs::remove_all(directory_, ignored);
  }
  [[nodiscard]] std::string path(std::string_view name) const {
    return (directory_ / name).string();
  }
  void write(std::string_view name, std::string_view content) const {
    auto file = files_->create_file(path(name));
    ASSERT_TRUE(file) << why(file);
    ASSERT_TRUE(file.value()->append(evidence::as_bytes(content)));
    ASSERT_TRUE(file.value()->sync());
  }
  [[nodiscard]] std::string read(std::string_view name) const {
    const auto content = read_file(*files_, path(name), 1'000);
    return content ? std::string(content.value().begin(), content.value().end()) : why(content);
  }

  // The temporary directory of a CI machine may be memory; the flush itself is probed separately.
  std::unique_ptr<VaultFileSystem> files_ = make_posix_file_system(SyncMode::process_crash_only);
  fs::path directory_;
};

TEST_F(PosixFileSystemTest, AppendsAndNeverReplaces) {
  write("a", "one");
  const auto again = files_->create_file(path("a"));
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, VaultErrorCode::already_exists);
  {
    auto file = files_->open_append(path("a"));
    ASSERT_TRUE(file) << why(file);
    ASSERT_TRUE(file.value()->append(evidence::as_bytes("-two")));
  }
  EXPECT_EQ(read("a"), "one-two");
  const auto status = files_->status(path("a")).value();
  EXPECT_TRUE(status.is_regular);
  EXPECT_TRUE(status.owned_by_process_user);
  EXPECT_EQ(status.permissions, 0600U);
  EXPECT_EQ(status.size, 7U);
}

TEST_F(PosixFileSystemTest, PublishNeverOverwrites) {
  write("new", "new");
  write("held", "held");
  const auto refused = files_->publish(path("new"), path("held"));
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, VaultErrorCode::already_exists);
  EXPECT_EQ(read("held"), "held");
  ASSERT_TRUE(files_->publish(path("new"), path("final")));
  EXPECT_EQ(read("final"), "new");
  EXPECT_FALSE(files_->status(path("new")).value().exists);
}

TEST_F(PosixFileSystemTest, ASealedFileCannotBeOpenedForWriting) {
  write("a", "one");
  ASSERT_TRUE(files_->seal(path("a")));
  EXPECT_EQ(files_->status(path("a")).value().permissions, 0400U);
  EXPECT_FALSE(files_->open_append(path("a")));
}

TEST_F(PosixFileSystemTest, TruncatingOnlyShortens) {
  write("a", "0123456789");
  EXPECT_FALSE(files_->truncate_tail(path("a"), 10));
  EXPECT_FALSE(files_->truncate_tail(path("a"), 11));
  ASSERT_TRUE(files_->truncate_tail(path("a"), 4));
  EXPECT_EQ(read("a"), "0123");
}

TEST_F(PosixFileSystemTest, SymbolicLinksAreNotFollowed) {
  write("target", "secret");
  fs::create_symlink(path("target"), path("link"));
  const auto status = files_->status(path("link")).value();
  EXPECT_TRUE(status.exists);
  EXPECT_FALSE(status.is_regular);
  EXPECT_FALSE(files_->open_append(path("link")));
  EXPECT_FALSE(files_->read_range(path("link"), 0, 10));
  EXPECT_FALSE(files_->create_file(path("link")));
}

TEST_F(PosixFileSystemTest, AFileWithASecondNameIsRefused) {
  write("a", "one");
  fs::create_hard_link(path("a"), path("b"));
  EXPECT_FALSE(files_->open_append(path("a")));
}

TEST_F(PosixFileSystemTest, ALockIsExclusiveAndEndsWithItsObject) {
  const auto other = make_posix_file_system(SyncMode::process_crash_only);
  {
    const auto held = files_->lock(path("lock"), std::chrono::milliseconds{50}, "first");
    ASSERT_TRUE(held) << why(held);
    const auto refused = other->lock(path("lock"), std::chrono::milliseconds{50}, "second");
    ASSERT_FALSE(refused);
    EXPECT_EQ(refused.error().code, VaultErrorCode::lock_timeout);
  }
  EXPECT_TRUE(other->lock(path("lock"), std::chrono::milliseconds{50}, "second"));
}

TEST_F(PosixFileSystemTest, ListsNamesInByteOrder) {
  write("b", "");
  write("a", "");
  write("C", "");
  EXPECT_EQ(files_->list(directory_.string()).value(), (std::vector<std::string>{"C", "a", "b"}));
}

TEST_F(PosixFileSystemTest, WriteNewFileSurvivesALeftoverOfAnInterruptedCall) {
  write(".a.new", "half");
  ASSERT_TRUE(write_new_file(*files_, directory_.string(), "a", evidence::as_bytes("whole")));
  EXPECT_EQ(read("a"), "whole");
  EXPECT_EQ(files_->list(directory_.string()).value(), std::vector<std::string>{"a"});
  const auto again = write_new_file(*files_, directory_.string(), "a", evidence::as_bytes("other"));
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, VaultErrorCode::already_exists);
  EXPECT_EQ(read("a"), "whole");
  EXPECT_EQ(files_->list(directory_.string()).value(), std::vector<std::string>{"a"});
}

TEST_F(PosixFileSystemTest, AnOpenDirectoryIsRefused) {
  EXPECT_TRUE(check_private_directory(*files_, directory_.string()));
  fs::permissions(directory_, fs::perms::owner_all | fs::perms::group_read);
  const auto refused = check_private_directory(*files_, directory_.string());
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, VaultErrorCode::unsafe_path);
}

TEST_F(PosixFileSystemTest, TheFullFlushWorksHereOrSaysThatItDoesNot) {
  const auto full = make_posix_file_system(SyncMode::full);
  const auto probed = probe_sync(*full, directory_.string());
  if (!probed) {
    EXPECT_EQ(probed.error().code, VaultErrorCode::sync_unavailable) << why(probed);
  }
  EXPECT_TRUE(full->list(directory_.string()).value().empty());
}

// The append-only rule rests on one place that opens files. Everything else goes through the
// interface.
TEST(ForensicsSourcesTest, OnlyThePosixDirectoryTouchesTheOperatingSystem) {
  const fs::path root =
      fs::path(AGENTFORGE_CONTRACTS_DIR).parent_path().parent_path() / "native" / "forge-forensics";
  std::size_t checked = 0;
  for (const auto& directory : {root / "src", root / "include"}) {
    for (const auto& item : fs::recursive_directory_iterator(directory)) {
      if (!item.is_regular_file()) {
        continue;
      }
      ++checked;
      std::ifstream file(item.path());
      const std::string text((std::istreambuf_iterator<char>(file)),
                             std::istreambuf_iterator<char>());
      for (const std::string_view forbidden :
           {"<fstream>", "<cstdio>", "<filesystem>", "<unistd.h>", "<fcntl.h>", "<sys/", "fopen",
            "std::ofstream", "std::rename", "std::remove("}) {
        EXPECT_EQ(text.find(forbidden), std::string::npos)
            << item.path().filename() << " contains " << forbidden;
      }
    }
  }
  EXPECT_GT(checked, 20U);
}

}  // namespace
}  // namespace agentforge::forensics
