#include "agentforge/forensics/bundle/bundle.hpp"

#include <cstdint>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "temporary_directory.hpp"

namespace agentforge::forensics::bundle {
namespace {

namespace fs = std::filesystem;

class BundleTest : public ::testing::Test {
 protected:
  void write(const std::string& path, std::string_view content) const {
    const fs::path file = directory_.at(path);
    fs::create_directories(file.parent_path());
    std::ofstream(file, std::ios::binary) << content;
  }
  [[nodiscard]] Bundle read() const {
    auto bundle = read_bundle(directory_.at("."));
    EXPECT_TRUE(bundle) << (bundle ? "" : bundle.error().detail);
    return bundle ? std::move(bundle).value() : Bundle();
  }

  forensics::testing::TemporaryDirectory directory_;
};

TEST_F(BundleTest, HoldsEveryFileByItsPath) {
  write("export-manifest.json", "one");
  write("acquired/0a", std::string("\0two\n", 5));
  const auto bundle = read();
  EXPECT_EQ(bundle.files.size(), 2U);
  EXPECT_EQ(*bundle.find("export-manifest.json"), "one");
  EXPECT_EQ(*bundle.find("acquired/0a"), std::string("\0two\n", 5));
  EXPECT_EQ(bundle.find("acquired"), nullptr);
  EXPECT_TRUE(bundle.strangers.empty());
}

TEST_F(BundleTest, NeverFollowsALink) {
  write("export-manifest.json", "one");
  fs::create_symlink(directory_.at("export-manifest.json"), directory_.at("envelopes.jsonl"));
  fs::create_directory_symlink("/", directory_.at("acquired"));
  const auto bundle = read();
  EXPECT_EQ(bundle.files.size(), 1U);
  EXPECT_EQ(bundle.strangers,
            (std::vector<Stranger>{{.path = "acquired", .what = "a symbolic link"},
                                   {.path = "envelopes.jsonl", .what = "a symbolic link"}}));
}

/// A name can hold anything, also what would command a terminal. It is never repeated.
TEST_F(BundleTest, ReportsStrangeNamesWithoutThem) {
  write("Notes \x1b[2J.txt", "x");
  write(".hidden", "x");
  write("a/b/c/d/e/deep", "x");
  const auto bundle = read();
  EXPECT_TRUE(bundle.files.empty());
  ASSERT_EQ(bundle.strangers.size(), 3U);
  for (const auto& stranger : bundle.strangers) {
    EXPECT_EQ(stranger.path, "");
  }
}

/// What a desktop leaves in a folder makes a bundle fail. The reader has to learn why.
TEST_F(BundleTest, SaysThatANameIsNotAllowed) {
  write(".DS_Store", "x");
  const auto bundle = read();
  ASSERT_EQ(bundle.strangers.size(), 1U);
  EXPECT_NE(bundle.strangers.front().what.find("the format does not allow"), std::string::npos);
}

TEST_F(BundleTest, HasLimits) {
  write("one", std::string(100, 'x'));
  write("two", std::string(100, 'x'));
  EXPECT_TRUE(read_bundle(directory_.at("."), {.bytes = 200, .entries = 2, .depth = 1}));
  for (const Limits limits : {Limits{.bytes = 199, .entries = 2, .depth = 1},
                              Limits{.bytes = 200, .entries = 1, .depth = 1}}) {
    const auto refused = read_bundle(directory_.at("."), limits);
    ASSERT_FALSE(refused);
    EXPECT_EQ(refused.error().code, evidence::ErrorCode::io_error);
  }
}

TEST_F(BundleTest, NeedsADirectory) {
  write("file", "x");
  EXPECT_FALSE(read_bundle(directory_.at("file")));
  EXPECT_FALSE(read_bundle(directory_.at("none")));
  EXPECT_FALSE(read_file(directory_.at("none"), 10));
  EXPECT_FALSE(read_file(directory_.at("."), 10));
  EXPECT_FALSE(read_file(directory_.at("file"), 0));
  EXPECT_EQ(read_file(directory_.at("file"), 1).value(), "x");
}

TEST(BundlePathTest, AllowsWhatTheContractAllows) {
  for (const auto* path : {"a", "export-manifest.json", "acquired/0a", "a/b/c/d", "x_1.y-2"}) {
    EXPECT_TRUE(is_bundle_path(path)) << path;
  }
  for (const auto* path : {"", "/a", "a/", "a//b", "..", "a/../b", ".a", "a.", "-a", "_a", "A",
                           "a b", "a\\b", "a/b/c/d/e", "a\n"}) {
    EXPECT_FALSE(is_bundle_path(path)) << path;
  }
  EXPECT_FALSE(is_bundle_path(std::string(201, 'a')));
}

TEST(BundleLinesTest, AreAllFinished) {
  EXPECT_EQ(lines_of("a\nbc\n"), (std::vector<std::string_view>{"a", "bc"}));
  EXPECT_EQ(lines_of(""), std::vector<std::string_view>());
  for (const auto* text : {"a", "a\nb", "\n", "a\n\n", "a\n\nb\n"}) {
    EXPECT_FALSE(lines_of(text).has_value()) << text;
  }
}

}  // namespace
}  // namespace agentforge::forensics::bundle
