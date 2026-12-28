// The POSIX file system on the real disk of the machine running the tests (macOS or Linux), in a
// fresh directory under the system temporary directory, removed afterwards.

#include <cstdint>
#include <filesystem>
#include <memory>
#include <random>
#include <string>
#include <system_error>

#include <gtest/gtest.h>

#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "spool_test_support.hpp"

namespace agentforge::sensor::spool::testing {
namespace {

namespace fs = std::filesystem;

class PosixFileSystemTest : public ::testing::Test {
 protected:
  void SetUp() override {
    std::random_device device;
    root_ = fs::temp_directory_path() /
            ("agentforge-spool-test-" + std::to_string(device()) + std::to_string(device()));
    ASSERT_TRUE(fs::create_directory(root_));
    fs::permissions(root_, fs::perms::owner_all);
    file_system_ = make_posix_file_system();
  }
  void TearDown() override {
    std::error_code ignored;
    fs::remove_all(root_, ignored);
  }

  [[nodiscard]] std::string path(const std::string& name) const { return (root_ / name).string(); }
  [[nodiscard]] SpoolFileSystem& posix() const { return *file_system_; }

 private:
  fs::path root_;
  std::unique_ptr<SpoolFileSystem> file_system_;
};

TEST_F(PosixFileSystemTest, AFileIsLockedOnlyOnce) {
  auto& files = posix();
  EXPECT_FALSE(files.try_lock(path("nowhere/lock")));
  auto first = files.try_lock(path("lock"));
  ASSERT_TRUE(first);
  EXPECT_EQ(files.status(path("lock")).value().permissions, 0600U);
  const auto second = files.try_lock(path("lock"));
  ASSERT_FALSE(second);
  EXPECT_EQ(second.error().code, ErrorCode::invalid_state);
  first.value().reset();
  EXPECT_TRUE(files.try_lock(path("lock")));
  fs::create_symlink(path("lock"), path("link"));
  EXPECT_FALSE(files.try_lock(path("link")));
}

TEST_F(PosixFileSystemTest, CreatesPrivateFilesAndDirectories) {
  auto& files = posix();
  ASSERT_TRUE(files.create_private_directory(path("state")));
  ASSERT_TRUE(files.create_private_directory(path("state"))) << "an existing directory is fine";
  auto directory = files.status(path("state"));
  ASSERT_TRUE(directory);
  EXPECT_TRUE(directory.value().is_directory);
  EXPECT_EQ(directory.value().permissions, 0700U);
  EXPECT_TRUE(directory.value().owned_by_process_user);

  auto file = files.create_file(path("state/a"), CreateMode::exclusive);
  ASSERT_TRUE(file);
  const Bytes data{1, 2, 3, 4, 5};
  ASSERT_TRUE(file.value()->append(data));
  ASSERT_TRUE(file.value()->sync());
  ASSERT_TRUE(file.value()->close());
  ASSERT_TRUE(files.sync_directory(path("state")));
  auto status = files.status(path("state/a"));
  ASSERT_TRUE(status);
  EXPECT_TRUE(status.value().is_regular);
  EXPECT_EQ(status.value().permissions, 0600U);
  EXPECT_EQ(status.value().size, data.size());
  EXPECT_EQ(files.read_file(path("state/a"), 100).value(), data);
  EXPECT_EQ(files.read_range(path("state/a"), 1, 3).value(), (Bytes{2, 3, 4}));
  EXPECT_FALSE(files.read_range(path("state/a"), 4, 3));
  auto too_large = files.read_file(path("state/a"), 4);
  ASSERT_FALSE(too_large);
  EXPECT_EQ(too_large.error().code, ErrorCode::capacity_exceeded);
  EXPECT_FALSE(files.create_file(path("state/a"), CreateMode::exclusive));

  ASSERT_TRUE(files.rename(path("state/a"), path("state/b")));
  auto names = files.list(path("state"));
  ASSERT_TRUE(names);
  EXPECT_EQ(names.value(), std::vector<std::string>{"b"});
  ASSERT_TRUE(files.remove(path("state/b")));
  EXPECT_FALSE(files.status(path("state/b")).value().exists);
}

TEST_F(PosixFileSystemTest, TruncatingMakesAnExistingFilePrivate) {
  auto& files = posix();
  {
    auto file = files.create_file(path("f"), CreateMode::exclusive);
    ASSERT_TRUE(file && file.value()->append(Bytes{1, 2, 3}) && file.value()->close());
  }
  fs::permissions(path("f"), fs::perms::owner_read | fs::perms::owner_write |
                                 fs::perms::group_read | fs::perms::others_read);
  auto file = files.create_file(path("f"), CreateMode::truncate);
  ASSERT_TRUE(file);
  ASSERT_TRUE(file.value()->close());
  EXPECT_EQ(files.status(path("f")).value().permissions, 0600U);
  EXPECT_EQ(files.status(path("f")).value().size, 0U);
}

TEST_F(PosixFileSystemTest, NeverFollowsSymbolicLinks) {
  auto& files = posix();
  {
    auto file = files.create_file(path("target"), CreateMode::exclusive);
    ASSERT_TRUE(file && file.value()->append(Bytes{7}) && file.value()->close());
  }
  fs::create_symlink(path("target"), path("link"));
  auto status = files.status(path("link"));
  ASSERT_TRUE(status);
  EXPECT_TRUE(status.value().exists);
  EXPECT_FALSE(status.value().is_regular);
  EXPECT_FALSE(files.read_file(path("link"), 100));
  EXPECT_FALSE(files.create_file(path("link"), CreateMode::truncate));
  EXPECT_EQ(files.read_file(path("target"), 100).value(), Bytes{7});
}

TEST_F(PosixFileSystemTest, SpoolRoundTripsAndRefusesBroadPermissions) {
  auto options = small_options();
  options.directory = path("spool");
  std::vector<TestBatch> batches;
  {
    auto spool = open_spool(posix(), options);
    ASSERT_TRUE(spool);
    for (std::uint32_t number = 1; number <= 10; ++number) {
      batches.push_back(make_batch(number));
      ASSERT_TRUE(spool->append(batches.back().input()));
    }
    ASSERT_TRUE(spool->acknowledge(record_id(1), true));
    ASSERT_TRUE(spool->close());
  }
  EXPECT_EQ(fs::status(path("spool/spool.key")).permissions() & fs::perms::mask,
            fs::perms::owner_read | fs::perms::owner_write);
  {
    auto spool = open_spool(posix(), options);
    ASSERT_TRUE(spool);
    const auto records = read_all(*spool);
    ASSERT_EQ(records.size(), 9U);
    for (std::size_t index = 0; index < records.size(); ++index) {
      expect_matches(records[index], batches[index + 1]);
    }
  }
  fs::permissions(path("spool/spool.key"), fs::perms::group_read, fs::perm_options::add);
  auto opened = Spool::open(options, posix());
  ASSERT_FALSE(opened);
  EXPECT_EQ(opened.error().code, ErrorCode::invalid_state);
  fs::permissions(path("spool/spool.key"), fs::perms::group_read, fs::perm_options::remove);
  fs::permissions(path("spool"), fs::perms::others_exec, fs::perm_options::add);
  EXPECT_FALSE(Spool::open(options, posix()));
}

}  // namespace
}  // namespace agentforge::sensor::spool::testing
