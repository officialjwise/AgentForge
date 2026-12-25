#include "agentforge/forensics/segmented_log.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::Fault;
using testing::MemoryFileSystem;
using testing::Operation;
using testing::OperationKind;
using testing::why;

constexpr std::string_view kDirectory = "/lab/log";

class SegmentedLogTest : public ::testing::Test {
 protected:
  void SetUp() override {
    ASSERT_TRUE(files_->create_directory(std::string(kDirectory)));
    ASSERT_TRUE(files_->sync_directory("/lab"));
    options_.kind = LogKind::rejections;
    options_.log_id = "rejections:test-vault:unattributed";
    options_.directory = kDirectory;
    options_.segment_bytes = 1'500;
  }

  [[nodiscard]] static JsonValue body(std::uint64_t number) {
    return JsonValue::object({{"number", evidence::to_decimal(number)}});
  }
  [[nodiscard]] static std::vector<JsonValue> bodies(std::uint64_t first, std::uint64_t count) {
    std::vector<JsonValue> result;
    for (std::uint64_t index = 0; index < count; ++index) {
      result.push_back(body(first + index));
    }
    return result;
  }

  [[nodiscard]] VaultResult<std::unique_ptr<SegmentedLog>> open(MemoryFileSystem& files) {
    seen_.clear();
    return SegmentedLog::open(files, options_, [this](const StoredEntry& stored) {
      seen_.push_back(stored);
      return VaultResult<void>::success();
    });
  }
  [[nodiscard]] std::unique_ptr<SegmentedLog> open_ok(MemoryFileSystem& files) {
    auto log = open(files);
    EXPECT_TRUE(log) << why(log);
    return log ? std::move(log).value() : nullptr;
  }
  void fill(std::uint64_t entries) {
    const auto log = open_ok(*files_);
    for (std::uint64_t number = 1; number <= entries; ++number) {
      ASSERT_TRUE(log->append(bodies(number, 1)));
    }
    ASSERT_TRUE(log->sync());
  }
  [[nodiscard]] static std::string segment(int number) {
    return std::string(kDirectory) + "/segment-00000" + std::to_string(number) + ".jsonl";
  }

  std::unique_ptr<MemoryFileSystem> files_ = testing::new_file_system();
  LogOptions options_;
  std::vector<StoredEntry> seen_;
};

TEST_F(SegmentedLogTest, EntriesComeBackInOrderAcrossSegments) {
  fill(12);
  EXPECT_GT(files_->files_under(std::string(kDirectory)).size(), 1U);
  const auto log = open_ok(*files_);
  ASSERT_EQ(seen_.size(), 12U);
  for (std::size_t index = 0; index < seen_.size(); ++index) {
    EXPECT_EQ(seen_[index].entry.position, index + 1);
    const auto again = log->read(seen_[index].location);
    ASSERT_TRUE(again) << why(again);
    EXPECT_EQ(again.value().entry_hash, seen_[index].entry.entry_hash);
  }
  EXPECT_EQ(log->head().position, 12U);
  EXPECT_FALSE(log->tail_damage().has_value());
}

TEST_F(SegmentedLogTest, FullSegmentsBecomeReadOnly) {
  fill(12);
  const auto paths = files_->files_under(std::string(kDirectory));
  for (std::size_t index = 0; index + 1 < paths.size(); ++index) {
    EXPECT_EQ(files_->status(paths[index]).value().permissions, 0400U) << paths[index];
  }
  EXPECT_EQ(files_->status(paths.back()).value().permissions, 0600U);
}

TEST_F(SegmentedLogTest, AnotherReaderSeesWhatWasAppendedSince) {
  const auto writer = open_ok(*files_);
  std::size_t count = 0;
  auto reader = SegmentedLog::open(*files_, options_, [&count](const StoredEntry&) {
    ++count;
    return VaultResult<void>::success();
  });
  ASSERT_TRUE(reader);
  ASSERT_TRUE(writer->append(bodies(1, 9)));
  ASSERT_TRUE(writer->sync());
  ASSERT_TRUE(reader.value()->refresh([&count](const StoredEntry&) {
    ++count;
    return VaultResult<void>::success();
  }));
  EXPECT_EQ(count, 9U);
  EXPECT_EQ(reader.value()->head(), writer->head());
}

TEST_F(SegmentedLogTest, EveryCutOfTheLastLineIsReportedAndNothingElse) {
  fill(3);
  const std::string whole = files_->content(segment(1));
  const auto last_line = whole.rfind('\n', whole.size() - 2) + 1;
  for (std::size_t size = last_line; size < whole.size(); ++size) {
    files_->overwrite(segment(1), std::string_view(whole).substr(0, size));
    const auto log = open_ok(*files_);
    EXPECT_EQ(seen_.size(), 2U);
    if (size == last_line) {
      EXPECT_FALSE(log->tail_damage().has_value());
      continue;
    }
    ASSERT_TRUE(log->tail_damage().has_value()) << size;
    EXPECT_EQ(log->tail_damage()->kind, TailDamage::Kind::partial_line);
    EXPECT_EQ(log->tail_damage()->offset, last_line);
    EXPECT_EQ(log->tail_damage()->bytes, size - last_line);
    const auto refused = log->append(bodies(9, 1));
    ASSERT_FALSE(refused);
    EXPECT_EQ(refused.error().code, VaultErrorCode::log_tail_damaged);
  }
}

TEST_F(SegmentedLogTest, AChangedByteIsFoundWhereverItIs) {
  fill(4);
  const std::string whole = files_->content(segment(1));
  const auto last_line = whole.rfind('\n', whole.size() - 2) + 1;
  std::size_t corrupt = 0;
  std::size_t damaged = 0;
  for (std::size_t index = 0; index < whole.size(); ++index) {
    std::string changed = whole;
    changed[index] = changed[index] == '7' ? '8' : '7';
    files_->overwrite(segment(1), changed);
    const auto log = open(*files_);
    if (!log) {
      EXPECT_EQ(log.error().code, VaultErrorCode::log_corrupt) << index;
      ++corrupt;
    } else {
      // Only the last line can be the work of an interrupted write.
      EXPECT_GE(index, last_line - 1) << index;
      EXPECT_TRUE(log.value()->tail_damage().has_value()) << index;
      ++damaged;
    }
  }
  EXPECT_GT(corrupt, 0U);
  EXPECT_GT(damaged, 0U);
}

TEST_F(SegmentedLogTest, ARemovedRepeatedOrMovedLineIsCorruption) {
  fill(4);
  const std::string whole = files_->content(segment(1));
  std::vector<std::string> lines;
  for (std::size_t from = 0; from < whole.size();) {
    const auto end = whole.find('\n', from) + 1;
    lines.push_back(whole.substr(from, end - from));
    from = end;
  }
  ASSERT_EQ(lines.size(), 4U);
  for (const auto& changed :
       {lines[0] + lines[2] + lines[3], lines[1] + lines[2], lines[0] + lines[0] + lines[1],
        lines[0] + lines[2] + lines[1] + lines[3], lines[0] + lines[1] + lines[3]}) {
    files_->overwrite(segment(1), changed);
    const auto log = open(*files_);
    ASSERT_FALSE(log);
    EXPECT_EQ(log.error().code, VaultErrorCode::log_corrupt);
  }
}

TEST_F(SegmentedLogTest, AMissingSegmentIsCorruption) {
  fill(12);
  const auto paths = files_->files_under(std::string(kDirectory));
  ASSERT_GT(paths.size(), 2U);
  ASSERT_TRUE(files_->remove(paths[1]));
  const auto log = open(*files_);
  ASSERT_FALSE(log);
  EXPECT_EQ(log.error().code, VaultErrorCode::log_corrupt);
}

TEST_F(SegmentedLogTest, AfterAFailedWriteOrFlushNothingIsAppended) {
  for (const auto kind : {OperationKind::append, OperationKind::sync_file}) {
    const auto files = files_->after_process_death();
    const auto log = open_ok(*files);
    ASSERT_TRUE(log->append(bodies(1, 1)));
    ASSERT_TRUE(log->sync());
    files->set_fault_plan([kind](std::size_t, const Operation& operation) {
      return operation.kind == kind ? Fault{.kind = Fault::Kind::fail,
                                            .error = VaultErrorCode::out_of_space,
                                            .partial_bytes = 10}
                                    : Fault{};
    });
    const auto appended = log->append(bodies(2, 1));
    if (appended) {
      const auto synced = log->sync();
      ASSERT_FALSE(synced);
      EXPECT_EQ(synced.error().code, VaultErrorCode::out_of_space);
    } else {
      EXPECT_EQ(appended.error().code, VaultErrorCode::out_of_space);
    }
    files->set_fault_plan({});
    const auto later = log->append(bodies(3, 1));
    ASSERT_FALSE(later);
    EXPECT_EQ(later.error().code, VaultErrorCode::writer_stopped);
    EXPECT_FALSE(log->sync());
    EXPECT_EQ(log->synced_head().position, 1U);
  }
}

/// A real descriptor goes on taking writes after a flush that failed, and a later flush can
/// succeed although the earlier data is gone. The log stops by itself; it does not rely on the
/// file refusing. In the test above the file of the test file system refuses after a failure, so
/// that test passes whether the log stops itself or not.
TEST_F(SegmentedLogTest, AfterAFailedFlushTheLogStopsThoughTheFileGoesOn) {
  const auto files = files_->after_process_death();
  const auto log = open_ok(*files);
  ASSERT_TRUE(log->append(bodies(1, 1)));
  ASSERT_TRUE(log->sync());
  files->set_fault_plan([](std::size_t, const Operation& operation) {
    return operation.kind == OperationKind::sync_file ? Fault{.kind = Fault::Kind::fail,
                                                              .error = VaultErrorCode::io_error,
                                                              .handle_survives = true}
                                                      : Fault{};
  });
  ASSERT_TRUE(log->append(bodies(2, 1)));
  const auto synced = log->sync();
  ASSERT_FALSE(synced);
  EXPECT_EQ(synced.error().code, VaultErrorCode::io_error);
  files->set_fault_plan({});
  files->clear_operations();
  const auto later = log->append(bodies(3, 1));
  ASSERT_FALSE(later);
  EXPECT_EQ(later.error().code, VaultErrorCode::writer_stopped);
  const auto again = log->sync();
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, VaultErrorCode::writer_stopped);
  // Nothing reached the file after the failure.
  for (const auto& operation : files->operations()) {
    EXPECT_NE(operation.kind, OperationKind::append) << operation.path;
    EXPECT_NE(operation.kind, OperationKind::sync_file) << operation.path;
  }
  EXPECT_EQ(log->synced_head().position, 1U);
}

/// The lock of a tenant keeps two writers apart. Should a writer append without having read
/// what another wrote, the log sees that the file is longer than it knows, writes nothing, and
/// stops until it is opened again.
TEST_F(SegmentedLogTest, AnAppendBehindAnotherWritersEntriesIsRefusedAndWritesNothing) {
  fill(1);
  const auto first = open_ok(*files_);
  const auto second = open_ok(*files_);
  ASSERT_TRUE(first->append(bodies(2, 1)));
  ASSERT_TRUE(first->sync());
  const auto before = files_->content(segment(1));
  const auto appended = second->append(bodies(2, 1));
  ASSERT_FALSE(appended);
  EXPECT_EQ(appended.error().code, VaultErrorCode::log_changed);
  EXPECT_EQ(files_->content(segment(1)), before);
  const auto later = second->append(bodies(3, 1));
  ASSERT_FALSE(later);
  EXPECT_EQ(later.error().code, VaultErrorCode::writer_stopped);
  const auto again = open_ok(*files_);
  ASSERT_EQ(seen_.size(), 2U);
  EXPECT_TRUE(again->append(bodies(3, 1)));
}

// Whatever the operation at which the process or the machine stops: every entry that a successful
// sync() covered is there afterwards, and what follows it is at most one damaged end.
TEST_F(SegmentedLogTest, SyncedEntriesSurviveAStopAtAnyOperation) {
  const auto run = [this](MemoryFileSystem& files, std::uint64_t& synced) {
    auto log = SegmentedLog::open(files, options_,
                                  [](const StoredEntry&) { return VaultResult<void>::success(); });
    ASSERT_TRUE(log);
    for (std::uint64_t number = 1; number <= 9; number += 3) {
      ASSERT_TRUE(log.value()->append(bodies(number, 3)));
      ASSERT_TRUE(log.value()->sync());
      synced = number + 2;
    }
  };
  const auto complete = files_->after_process_death();
  std::uint64_t all = 0;
  run(*complete, all);
  ASSERT_EQ(all, 9U);
  const auto operations = complete->operations().size();
  ASSERT_GT(operations, 6U);

  for (std::size_t stop = 0; stop < operations; ++stop) {
    for (const std::size_t partial : {0U, 1U, 700U}) {
      const auto files = files_->after_process_death();
      files->set_fault_plan([stop, partial](std::size_t number, const Operation&) {
        return number == stop ? Fault{.kind = Fault::Kind::crash, .partial_bytes = partial}
                              : Fault{};
      });
      std::uint64_t synced = 0;
      EXPECT_THROW(run(*files, synced), testing::SimulatedCrash);
      for (const auto& found : {files->after_process_death(), files->after_power_loss(),
                                files->after_power_loss(1), files->after_power_loss(400)}) {
        const auto log = open_ok(*found);
        ASSERT_NE(log, nullptr) << "stopped at " << stop;
        EXPECT_GE(log->head().position, synced) << "stopped at " << stop;
      }
    }
  }
}

// A process may die between its write and its flush. The next one can read the entries, but only
// its own flush, of the file and of the directory that names it, lets it answer for them.
TEST_F(SegmentedLogTest, WhatADeadProcessWroteCountsOnlyAfterAFlush) {
  const auto write = [this](MemoryFileSystem& files) {
    const auto log = SegmentedLog::open(files, options_, {});
    ASSERT_TRUE(log);
    for (std::uint64_t number = 1; number <= 12; number += 2) {
      ASSERT_TRUE(log.value()->append(bodies(number, 2)));
    }
  };
  const auto complete = files_->after_process_death();
  write(*complete);
  const auto operations = complete->operations().size();
  bool lost_without_flush = false;
  for (std::size_t stop = 0; stop <= operations; ++stop) {
    const auto first = files_->after_process_death();
    first->set_fault_plan([stop](std::size_t number, const Operation&) {
      return number == stop ? Fault{.kind = Fault::Kind::crash} : Fault{};
    });
    if (stop < operations) {
      EXPECT_THROW(write(*first), testing::SimulatedCrash);
    } else {
      write(*first);
    }
    const auto second = first->after_process_death();
    const auto log = open_ok(*second);
    ASSERT_NE(log, nullptr);
    const auto read = log->head();
    EXPECT_EQ(log->synced_head().position, 0U);
    lost_without_flush |= open_ok(*second->after_power_loss())->head() != read;

    ASSERT_TRUE(log->sync()) << "stopped at " << stop;
    EXPECT_EQ(log->synced_head(), read);
    const auto found = open_ok(*second->after_power_loss());
    ASSERT_NE(found, nullptr);
    EXPECT_EQ(found->head(), read) << "stopped at " << stop;
  }
  EXPECT_TRUE(lost_without_flush);
}

TEST_F(SegmentedLogTest, ARunOfEntriesReadsBackAsOne) {
  const auto log = open_ok(*files_);
  ASSERT_TRUE(log->append(bodies(1, 2)));
  const auto stored = log->append(bodies(3, 4));
  ASSERT_TRUE(stored);
  const auto run = log->read_run(stored.value()[1].location, stored.value()[3].location);
  ASSERT_TRUE(run) << why(run);
  ASSERT_EQ(run.value().size(), 3U);
  for (std::size_t index = 0; index < 3; ++index) {
    EXPECT_EQ(run.value()[index].entry_hash, stored.value()[index + 1].entry.entry_hash);
  }
  EXPECT_FALSE(log->read_run(stored.value()[3].location, stored.value()[1].location));

  auto text = files_->content(segment(1));
  text[static_cast<std::size_t>(stored.value()[2].location.offset) + 100] ^= 1;
  files_->overwrite(segment(1), text);
  const auto damaged = log->read_run(stored.value()[1].location, stored.value()[3].location);
  ASSERT_FALSE(damaged);
  EXPECT_EQ(damaged.error().code, VaultErrorCode::log_corrupt);
}

}  // namespace
}  // namespace agentforge::forensics
