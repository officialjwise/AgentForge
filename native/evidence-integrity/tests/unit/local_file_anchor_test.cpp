// LocalFileAnchorSink: directory checks, atomic idempotent writes and fail-closed reads.

#include "agentforge/evidence/local_file_anchor.hpp"

#include <filesystem>
#include <fstream>
#include <string>
#include <system_error>
#include <vector>

#include <gtest/gtest.h>
#include <sys/stat.h>
#include <unistd.h>

#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/testing.hpp"

namespace agentforge::evidence {
namespace {

namespace fs = std::filesystem;

class LocalFileAnchorTest : public ::testing::Test {
 protected:
  void SetUp() override {
    std::string pattern = (fs::temp_directory_path() / "agentforge-anchor-test-XXXXXX").string();
    ASSERT_NE(mkdtemp(pattern.data()), nullptr);
    root_ = fs::canonical(pattern);
  }
  void TearDown() override {
    std::error_code ignored;
    fs::remove_all(root_, ignored);
  }

  static SignedCheckpoint checkpoint(std::uint64_t position) {
    auto key = testing::test_key("anchor-test");
    Checkpoint c;
    c.ledger_id = "ledger-dev";
    c.position = position;
    c.head_hash = tagged_hash(HashTag::ledger_entry, std::to_string(position)).value();
    c.key_id = derive_key_id(kAlgEd25519, key.public_key().value()).value();
    c.alg = std::string(kAlgEd25519);
    return sign_checkpoint(std::move(c), key).value();
  }

  // Shared with the TEST_F bodies, which GoogleTest derives from this fixture.
  fs::path root_;  // NOLINT(cppcoreguidelines-non-private-member-variables-in-classes)
  // NOLINTNEXTLINE(cppcoreguidelines-non-private-member-variables-in-classes)
  testing::FixedClock clock_{testing::utc("2026-06-01T00:00:00Z")};
};

TEST_F(LocalFileAnchorTest, AnchorsAndReadsBack) {
  auto sink = LocalFileAnchorSink::open(root_ / "anchors", clock_, {root_ / "vault"});
  ASSERT_TRUE(sink.has_value()) << sink.error().detail;
  struct stat info {};
  ASSERT_EQ(::stat((root_ / "anchors").c_str(), &info), 0);
  EXPECT_EQ(info.st_mode & 0777U, 0700U);

  const auto c = checkpoint(5);
  const auto receipt = sink.value()->anchor(c).value();
  EXPECT_FALSE(receipt.independent);
  EXPECT_EQ(receipt.anchor_type, "local_file");
  EXPECT_EQ(receipt.anchored_utc, testing::utc("2026-06-01T00:00:00Z"));
  EXPECT_EQ(verify_anchor_receipt(receipt, c).value().reason, ReasonCode::anchor_not_independent);

  const auto [read_checkpoint, read_receipt] = sink.value()->read(receipt.checkpoint_hash).value();
  EXPECT_EQ(checkpoint_hash(read_checkpoint.checkpoint).value(), receipt.checkpoint_hash);
  EXPECT_EQ(read_receipt.location, receipt.location);
  for (const auto& entry : fs::directory_iterator(root_ / "anchors")) {
    ASSERT_EQ(::stat(entry.path().c_str(), &info), 0);
    EXPECT_EQ(info.st_mode & 0777U, 0600U) << entry.path();
  }
}

TEST_F(LocalFileAnchorTest, AnchoringAgainReturnsTheStoredReceipt) {
  auto sink = LocalFileAnchorSink::open(root_ / "anchors", clock_, {}).value();
  const auto c = checkpoint(6);
  const auto first = sink->anchor(c).value();
  clock_.set(testing::utc("2026-07-01T00:00:00Z"));
  const auto second = sink->anchor(c).value();
  EXPECT_EQ(second.anchored_utc, first.anchored_utc);
  std::size_t files = 0;
  for (const auto& entry : fs::directory_iterator(root_ / "anchors")) {
    (void)entry;
    ++files;
  }
  EXPECT_EQ(files, 2U);  // no leftover temporary files
}

TEST_F(LocalFileAnchorTest, RejectsUnsafeDirectories) {
  EXPECT_EQ(LocalFileAnchorSink::open("relative/anchors", clock_, {}).error().code,
            ErrorCode::anchor_rejected);
  EXPECT_EQ(LocalFileAnchorSink::open(root_ / "vault" / "anchors", clock_, {root_ / "vault"})
                .error()
                .code,
            ErrorCode::anchor_rejected);
  EXPECT_EQ(LocalFileAnchorSink::open(root_, clock_, {root_ / "vault"}).error().code,
            ErrorCode::anchor_rejected);  // the vault would lie inside the anchor directory

  fs::create_directory(root_ / "open");
  fs::permissions(root_ / "open", fs::perms::owner_all | fs::perms::group_read);
  EXPECT_EQ(LocalFileAnchorSink::open(root_ / "open", clock_, {}).error().code,
            ErrorCode::anchor_rejected);

  fs::create_directory(root_ / "target");
  fs::permissions(root_ / "target", fs::perms::owner_all);
  fs::create_directory_symlink(root_ / "target", root_ / "link");
  EXPECT_EQ(LocalFileAnchorSink::open(root_ / "link", clock_, {}).error().code,
            ErrorCode::anchor_rejected);
}

TEST_F(LocalFileAnchorTest, ReadsFailClosedOnTruncationAndAlteration) {
  auto sink = LocalFileAnchorSink::open(root_ / "anchors", clock_, {}).value();
  const auto receipt = sink->anchor(checkpoint(7)).value();
  const std::string hex = receipt.checkpoint_hash.to_string().substr(7);
  const auto checkpoint_file = root_ / "anchors" / (hex + ".checkpoint.json");
  const auto receipt_file = root_ / "anchors" / (hex + ".receipt.json");

  {
    std::ifstream in(checkpoint_file, std::ios::binary);
    std::string text((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    std::ofstream out(checkpoint_file, std::ios::binary | std::ios::trunc);
    out << text.substr(0, text.size() / 2);  // a torn write
  }
  EXPECT_EQ(sink->read(receipt.checkpoint_hash).error().code, ErrorCode::anchor_rejected);

  fs::remove(checkpoint_file);
  EXPECT_EQ(sink->read(receipt.checkpoint_hash).error().code, ErrorCode::io_error);

  // A receipt naming another checkpoint is rejected even when both files parse.
  const auto other = sink->anchor(checkpoint(8)).value();
  const std::string other_hex = other.checkpoint_hash.to_string().substr(7);
  fs::copy_file(root_ / "anchors" / (other_hex + ".checkpoint.json"), checkpoint_file);
  EXPECT_EQ(sink->read(receipt.checkpoint_hash).error().code, ErrorCode::anchor_rejected);
  (void)receipt_file;
}

}  // namespace
}  // namespace agentforge::evidence
