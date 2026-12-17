// Collector identity parsing and the key-file permission check (Phase 1D, ADR-0023 decision 3).

#include <filesystem>
#include <fstream>
#include <optional>
#include <string>
#include <string_view>

#include <gtest/gtest.h>

#include "tls_test_support.hpp"

namespace agentforge::sensor::tls::testing {
namespace {

namespace fs = std::filesystem;
using transport::ConnectionErrorCode;

TEST(CollectorIdTest, FollowsTheHelloCollectorIdPattern) {
  EXPECT_TRUE(is_collector_id("a"));
  EXPECT_TRUE(is_collector_id("Collector_01.lab-2"));
  EXPECT_TRUE(is_collector_id(std::string(128, 'x')));
  EXPECT_FALSE(is_collector_id(""));
  EXPECT_FALSE(is_collector_id(std::string(129, 'x')));
  EXPECT_FALSE(is_collector_id("with space"));
  EXPECT_FALSE(is_collector_id("slash/inside"));
  EXPECT_FALSE(is_collector_id("colon:inside"));
  EXPECT_FALSE(is_collector_id(std::string_view("nul\0inside", 10)));
  EXPECT_FALSE(is_collector_id("caf\xC3\xA9"));
}

TEST(CollectorUriTest, AcceptsOnlyTheExactCollectorUrn) {
  EXPECT_EQ(collector_id_from_uri("urn:agentforge:collector:test-collector"), "test-collector");
  EXPECT_EQ(collector_id_from_uri("urn:agentforge:collector:" + std::string(128, 'c')),
            std::string(128, 'c'));
  EXPECT_EQ(collector_id_from_uri("urn:agentforge:collector:"), std::nullopt);
  EXPECT_EQ(collector_id_from_uri("urn:agentforge:collector:" + std::string(129, 'c')),
            std::nullopt);
  EXPECT_EQ(collector_id_from_uri("URN:agentforge:collector:test"), std::nullopt);
  EXPECT_EQ(collector_id_from_uri("urn:agentforge:collectors:test"), std::nullopt);
  EXPECT_EQ(collector_id_from_uri("urn:agentforge:collector:a b"), std::nullopt);
  EXPECT_EQ(collector_id_from_uri("urn:agentforge:collector:a/b"), std::nullopt);
  EXPECT_EQ(collector_id_from_uri("urn:agentforge:collector:a:b"), std::nullopt);
  EXPECT_EQ(collector_id_from_uri("https://example.invalid/urn:agentforge:collector:a"),
            std::nullopt);
  EXPECT_EQ(collector_id_from_uri(" urn:agentforge:collector:a"), std::nullopt);
}

class KeyFileTest : public ::testing::Test {
 protected:
  [[nodiscard]] fs::path write_key(std::string_view name, unsigned mode) const {
    const fs::path path = scratch() / name;
    std::ofstream(path) << "not inspected\n";
    set_mode(path, mode);
    return path;
  }

  [[nodiscard]] const fs::path& scratch() const { return scratch_.path(); }

 private:
  TemporaryDirectory scratch_;
};

TEST_F(KeyFileTest, AcceptsOwnerOnlyModes) {
  EXPECT_TRUE(check_key_file(write_key("a.key", 0600U).string()));
  EXPECT_TRUE(check_key_file(write_key("b.key", 0400U).string()));
}

TEST_F(KeyFileTest, RefusesAnyGroupOrOtherPermission) {
  for (const unsigned mode : {0640U, 0604U, 0620U, 0602U, 0610U, 0601U, 0644U, 0666U}) {
    const auto checked = check_key_file(write_key("broad.key", mode).string());
    ASSERT_FALSE(checked) << mode;
    EXPECT_EQ(checked.error().code, ConnectionErrorCode::configuration);
  }
}

TEST_F(KeyFileTest, ReportsTheModeItRefused) {
  const auto checked = check_key_file(write_key("broad.key", 0644U).string());
  ASSERT_FALSE(checked);
  EXPECT_NE(checked.error().message.find("0644"), std::string::npos) << checked.error().message;
}

TEST_F(KeyFileTest, RefusesMissingFilesDirectoriesAndEmptyPaths) {
  EXPECT_FALSE(check_key_file((scratch() / "missing.key").string()));
  EXPECT_FALSE(check_key_file(scratch().string()));
  EXPECT_FALSE(check_key_file(""));
}

TEST_F(KeyFileTest, ChecksTheFileALinkNames) {
  const fs::path target = write_key("target.key", 0644U);
  const fs::path link = scratch() / "link.key";
  fs::create_symlink(target, link);
  EXPECT_FALSE(check_key_file(link.string()));
  set_mode(target, 0600U);
  EXPECT_TRUE(check_key_file(link.string()));
}

}  // namespace
}  // namespace agentforge::sensor::tls::testing
