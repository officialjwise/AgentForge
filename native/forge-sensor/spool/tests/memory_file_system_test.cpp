#include "memory_file_system.hpp"

#include <cstdint>
#include <string>
#include <vector>

#include <gtest/gtest.h>

namespace agentforge::sensor::spool::testing {
namespace {

const Bytes kData{1, 2, 3, 4};

TEST(MemoryFileSystem, UnsyncedDataAndEntriesAreLostInACrash) {
  MemoryFileSystem fs;
  ASSERT_TRUE(fs.create_private_directory("/d"));
  auto file = fs.create_file("/d/a", CreateMode::exclusive);
  ASSERT_TRUE(file);
  ASSERT_TRUE(file.value()->append(kData));
  fs.crash();
  EXPECT_FALSE(fs.contents("/d/a").has_value());
  EXPECT_FALSE(file.value()->append(kData)) << "files opened before a crash are gone";

  auto second = fs.create_file("/d/b", CreateMode::exclusive);
  ASSERT_TRUE(second);
  ASSERT_TRUE(second.value()->append(kData));
  ASSERT_TRUE(second.value()->sync());
  ASSERT_TRUE(fs.sync_directory("/d"));
  ASSERT_TRUE(second.value()->append(kData));
  fs.crash();
  EXPECT_EQ(fs.contents("/d/b"), kData);
}

TEST(MemoryFileSystem, RenameIsDurableAfterDirectorySync) {
  MemoryFileSystem fs;
  ASSERT_TRUE(fs.create_private_directory("/d"));
  auto file = fs.create_file("/d/tmp", CreateMode::truncate);
  ASSERT_TRUE(file && file.value()->append(kData) && file.value()->sync());
  ASSERT_TRUE(fs.sync_directory("/d"));
  ASSERT_TRUE(fs.rename("/d/tmp", "/d/final"));
  fs.crash();
  EXPECT_TRUE(fs.contents("/d/tmp").has_value());
  EXPECT_FALSE(fs.contents("/d/final").has_value());
  ASSERT_TRUE(fs.rename("/d/tmp", "/d/final"));
  ASSERT_TRUE(fs.sync_directory("/d"));
  fs.crash();
  EXPECT_FALSE(fs.contents("/d/tmp").has_value());
  EXPECT_EQ(fs.contents("/d/final"), kData);
}

TEST(MemoryFileSystem, InjectedFailuresAndTornAppends) {
  MemoryFileSystem fs;
  ASSERT_TRUE(fs.create_private_directory("/d"));
  auto file = fs.create_file("/d/a", CreateMode::exclusive);
  ASSERT_TRUE(file);
  const auto next = fs.mutating_operations();
  fs.fail_from(next, true);
  EXPECT_FALSE(file.value()->append(kData));
  EXPECT_FALSE(file.value()->sync());
  EXPECT_FALSE(fs.remove("/d/a"));
  EXPECT_EQ(fs.operation_log().back(), "remove");
  EXPECT_FALSE(fs.sync_directory("/d"));
  fs.crash(CrashMode::keep_volatile);
  EXPECT_EQ(fs.contents("/d/a"), (Bytes{1, 2})) << "half of the failed append is durable";
}

TEST(MemoryFileSystem, ExclusiveCreateAndListing) {
  MemoryFileSystem fs;
  ASSERT_TRUE(fs.create_private_directory("/d"));
  ASSERT_TRUE(fs.create_file("/d/a", CreateMode::exclusive));
  EXPECT_FALSE(fs.create_file("/d/a", CreateMode::exclusive));
  EXPECT_TRUE(fs.create_file("/d/a", CreateMode::truncate));
  EXPECT_FALSE(fs.create_file("/missing/a", CreateMode::exclusive));
  auto names = fs.list("/d");
  ASSERT_TRUE(names);
  EXPECT_EQ(names.value(), std::vector<std::string>{"a"});
  auto status = fs.status("/d/a");
  ASSERT_TRUE(status);
  EXPECT_EQ(status.value().permissions, 0600U);
  EXPECT_EQ(fs.status("/d").value().permissions, 0700U);
}

}  // namespace
}  // namespace agentforge::sensor::spool::testing
