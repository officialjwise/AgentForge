#include "agentforge/forensics/log_watch.hpp"

#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/segmented_log.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::MemoryFileSystem;
using testing::why;

constexpr std::string_view kDirectory = "/lab/log";

/// A log in several segments, and a program that has kept it open since it verified it.
class LogWatchTest : public ::testing::Test {
 protected:
  void SetUp() override {
    ASSERT_TRUE(files_->create_directory(std::string(kDirectory)));
    ASSERT_TRUE(files_->sync_directory("/lab"));
    options_.kind = LogKind::rejections;
    options_.log_id = "rejections:test-vault:unattributed";
    options_.directory = kDirectory;
    options_.segment_bytes = 1'500;
    writer_ = open();
    append(30);
    kept_open_ = open();
    ASSERT_GT(segments(), 3U);
  }
  [[nodiscard]] std::unique_ptr<SegmentedLog> open() {
    auto log = SegmentedLog::open(*files_, options_, nothing());
    EXPECT_TRUE(log) << why(log);
    return log ? std::move(log).value() : nullptr;
  }
  [[nodiscard]] static EntryVisitor nothing() {
    return [](const StoredEntry&) { return VaultResult<void>::success(); };
  }
  /// What another process appends.
  void append(std::uint64_t entries) {
    for (std::uint64_t index = 0; index < entries; ++index) {
      const std::vector<JsonValue> one{
          JsonValue::object({{"number", evidence::to_decimal(++appended_)}})};
      ASSERT_TRUE(writer_->append(one));
    }
    ASSERT_TRUE(writer_->sync());
  }
  [[nodiscard]] std::size_t segments() const {
    return files_->files_under(options_.directory).size();
  }
  [[nodiscard]] std::string segment(std::size_t number) const {
    return kept_open_->segment_path(number);
  }
  [[nodiscard]] VaultResult<void> check() { return watch_.check(*files_, *kept_open_); }
  void expect_changed() {
    const auto checked = check();
    ASSERT_FALSE(checked);
    EXPECT_EQ(checked.error().code, VaultErrorCode::log_changed) << checked.error().detail;
  }

  std::unique_ptr<MemoryFileSystem> files_ = testing::new_file_system();
  LogOptions options_;
  std::unique_ptr<SegmentedLog> writer_;
  std::unique_ptr<SegmentedLog> kept_open_;
  std::uint64_t appended_ = 0;
  LogWatch watch_;
};

TEST_F(LogWatchTest, ALogThatNobodyTouchedIsNotReadAgain) {
  ASSERT_TRUE(check());
  const auto all = kept_open_->stored_bytes();
  EXPECT_EQ(watch_.recorded_bytes(), all);
  EXPECT_EQ(watch_.bytes_read(), all);

  ASSERT_TRUE(check());
  ASSERT_TRUE(check());

  EXPECT_EQ(watch_.bytes_read(), all) << "not one byte more";
}

TEST_F(LogWatchTest, WhatWasAppendedIsRecordedAndOnlyTheChangedSegmentsAreRead) {
  ASSERT_TRUE(check());
  const auto before = watch_.bytes_read();

  append(6);
  ASSERT_TRUE(kept_open_->refresh(nothing()));
  ASSERT_TRUE(check());

  EXPECT_EQ(watch_.recorded_bytes(), kept_open_->stored_bytes());
  const auto read_now = watch_.bytes_read() - before;
  EXPECT_GT(read_now, 0U);
  EXPECT_LT(read_now, before) << "the segments that were full before were not read again";
  const auto after = watch_.bytes_read();
  ASSERT_TRUE(check());
  EXPECT_EQ(watch_.bytes_read(), after);
}

TEST_F(LogWatchTest, VerifiedContentThatWasReplacedIsFoundAndStaysFound) {
  ASSERT_TRUE(check());
  const auto intact = files_->content(segment(2));
  auto replaced = intact;
  replaced[replaced.size() / 2] = static_cast<char>(replaced[replaced.size() / 2] ^ 0x01);

  files_->overwrite(segment(2), replaced);  // The same size, and nothing else to see.

  expect_changed();
  expect_changed();  // The record is still the one of the verified content.
  // Reading the entries again would not have found it in every case: the log reads only what is
  // new. The watch does not depend on that.
  EXPECT_TRUE(kept_open_->refresh(nothing()));

  files_->overwrite(segment(2), intact);
  EXPECT_TRUE(check()) << "the verified content is back";
}

TEST_F(LogWatchTest, AFileThatWasTouchedAndNotChangedIsReadAndAccepted) {
  ASSERT_TRUE(check());
  const auto before = watch_.bytes_read();

  files_->overwrite(segment(1), files_->content(segment(1)));

  EXPECT_TRUE(check());
  EXPECT_GT(watch_.bytes_read(), before);
}

TEST_F(LogWatchTest, AShorterFileAndAMissingSegmentAreChanges) {
  ASSERT_TRUE(check());
  const auto last = segment(segments());
  const auto intact = files_->content(last);

  files_->overwrite(last, intact.substr(0, intact.size() - 1));
  expect_changed();
  files_->overwrite(last, intact);
  ASSERT_TRUE(check());

  ASSERT_TRUE(files_->remove(last));
  expect_changed();
}

TEST_F(LogWatchTest, AChangeOfTheAppendedPartOfAGrowingSegmentIsFoundToo) {
  ASSERT_TRUE(check());
  const auto last = segment(segments());
  const auto recorded = files_->content(last);
  auto replaced = recorded;
  replaced[1] = static_cast<char>(replaced[1] ^ 0x01);

  // The file grows and its beginning is replaced in the same moment.
  files_->overwrite(last, replaced + "more\n");

  expect_changed();
}

// What a full verification in slices does with the logs: every recorded byte is read again, one
// part at a time, whatever the files' times say.
TEST_F(LogWatchTest, EveryRecordedPartIsReadAgainAndAReplacedOneIsFound) {
  ASSERT_TRUE(check());
  const auto recorded = watch_.recorded_bytes();
  const auto pass = [&]() -> VaultResult<std::uint64_t> {
    LogWatch::Place place;
    for (std::uint64_t parts = 0;; ++parts) {
      const auto more = watch_.reread(*files_, *kept_open_, place);
      if (!more) {
        return VaultResult<std::uint64_t>::failure(more.error());
      }
      if (!more.value()) {
        return VaultResult<std::uint64_t>::success(parts);
      }
    }
  };
  const auto before = watch_.bytes_read();

  const auto whole = pass();

  ASSERT_TRUE(whole) << why(whole);
  EXPECT_EQ(whole.value(), segments()) << "each segment here is smaller than one part";
  EXPECT_EQ(watch_.bytes_read(), before + recorded);

  // Each segment in turn, without a look at the files in between.
  for (std::size_t number = 1; number <= segments(); ++number) {
    SCOPED_TRACE(number);
    const auto content = files_->content(segment(number));
    auto other = content;
    other[other.size() / 2] = static_cast<char>(other[other.size() / 2] ^ 0x01);
    files_->overwrite(segment(number), other);
    const auto found = pass();
    ASSERT_FALSE(found);
    EXPECT_EQ(found.error().code, VaultErrorCode::log_changed);
    files_->overwrite(segment(number), content.substr(0, content.size() - 1));
    const auto shorter = pass();
    ASSERT_FALSE(shorter);
    EXPECT_EQ(shorter.error().code, VaultErrorCode::log_changed);
    files_->overwrite(segment(number), content);
  }
  EXPECT_TRUE(pass());
}

// The segments of a real log are larger than one part. A change behind the first part is found as
// well, by reading the parts again and by a look at a file whose times changed.
TEST_F(LogWatchTest, EveryPartOfALargeSegmentIsReadAgain) {
  constexpr std::size_t kPart = std::size_t{1} << 20U;
  options_.directory = "/lab/large";
  options_.segment_bytes = 4 * kPart;
  ASSERT_TRUE(files_->create_directory(options_.directory));
  ASSERT_TRUE(files_->sync_directory("/lab"));
  const auto log = open();
  std::vector<JsonValue> entries;
  for (std::uint64_t number = 1; number <= 80; ++number) {
    entries.push_back(JsonValue::object(
        {{"number", evidence::to_decimal(number)}, {"text", std::string(kPart / 32, 'x')}}));
  }
  ASSERT_TRUE(log->append(entries));
  ASSERT_TRUE(log->sync());
  const auto path = log->segment_path(1);
  const auto content = files_->content(path);
  ASSERT_GT(content.size(), 2 * kPart);
  ASSERT_LT(content.size(), 3 * kPart);
  LogWatch watch;
  ASSERT_TRUE(watch.check(*files_, *log));
  const auto pass = [&]() -> VaultResult<std::uint64_t> {
    LogWatch::Place place;
    for (std::uint64_t parts = 0;; ++parts) {
      const auto more = watch.reread(*files_, *log, place);
      if (!more) {
        return VaultResult<std::uint64_t>::failure(more.error());
      }
      if (!more.value()) {
        return VaultResult<std::uint64_t>::success(parts);
      }
    }
  };
  const auto whole = pass();
  ASSERT_TRUE(whole) << why(whole);
  EXPECT_EQ(whole.value(), 3U);

  for (const auto offset :
       {std::size_t{0}, kPart - 1, kPart, 2 * kPart - 1, 2 * kPart, content.size() - 1}) {
    SCOPED_TRACE(offset);
    auto other = content;
    other[offset] = static_cast<char>(other[offset] ^ 0x01);
    files_->overwrite_unseen(path, other);
    const auto found = pass();
    ASSERT_FALSE(found);
    EXPECT_EQ(found.error().code, VaultErrorCode::log_changed);
    files_->overwrite(path, other);
    const auto seen = watch.check(*files_, *log);
    ASSERT_FALSE(seen);
    EXPECT_EQ(seen.error().code, VaultErrorCode::log_changed);
    files_->overwrite(path, content);
    EXPECT_TRUE(pass());
  }
  EXPECT_TRUE(watch.check(*files_, *log));
}

TEST_F(LogWatchTest, NothingIsReadAgainBeforeAnythingWasRecorded) {
  LogWatch::Place place;
  const auto more = watch_.reread(*files_, *kept_open_, place);
  ASSERT_TRUE(more) << why(more);
  EXPECT_FALSE(more.value());
}

TEST(SameFileStateTest, EveryPartOfTheIdentityCounts) {
  const FileStatus seen{.exists = true,
                        .is_regular = true,
                        .size = 10,
                        .permissions = 0600,
                        .owned_by_process_user = true,
                        .device = 1,
                        .file_number = 2,
                        .modified_ns = 3,
                        .changed_ns = 4};
  EXPECT_TRUE(same_file_state(seen, seen));
  for (int part = 0; part < 6; ++part) {
    auto other = seen;
    switch (part) {
      case 0:
        other.size = 11;
        break;
      case 1:
        other.permissions = 0400;
        break;
      case 2:
        other.device = 9;
        break;
      case 3:
        other.file_number = 9;  // Another file was put in its place.
        break;
      case 4:
        other.modified_ns = 9;
        break;
      default:
        other.changed_ns = 9;  // What a writer cannot set back without administrator rights.
        break;
    }
    EXPECT_FALSE(same_file_state(seen, other)) << part;
  }
}

}  // namespace
}  // namespace agentforge::forensics
