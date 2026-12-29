// DC-SEN-024: fault injection for the loss ledger's write path, tests L0 to L13 of the Phase 1
// baseline gate decision preparation (section 14.6), authorized by DEC-1D-116.
//
// Every expectation comes from the specification in FORMAT.md ("Loss ledger", P-1), not from the
// output of the code under test:
//   - the open episode's unmarked range is written to the ledger at most once a second while
//     batches are dropped; a crash loses only the drops since the last write;
//   - when a closing marker cannot be written, the episode's range becomes an entry;
//   - a failed write is counted in loss_ledger_write_failures and retried on the next append or
//     flush, and the entries stay in memory;
//   - C1 (DEC-1D-123): when the ledger is to become the only record of a range (a drop without an
//     opening marker, a closing marker that cannot be written), a failed write is retried once
//     at once, and each failed attempt is counted;
//   - the file is written atomically (FORMAT.md, "every small file ... is written atomically":
//     a temporary file, fsync, close, rename, fsync of the directory), and a temporary file left
//     by a crash is removed at open.
// The tests use only the public interface of Spool and the MemoryFileSystem test double.

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <ostream>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/spool/spool.hpp"
#include "memory_file_system.hpp"
#include "spool_test_support.hpp"

namespace agentforge::sensor::spool::testing {
namespace {

// The five mutating operations of one atomic ledger write, in order (FORMAT.md). close() is not a
// mutation of the test double.
constexpr std::array<const char*, 5> kAtomicWrite{"create_file", "append", "sync", "rename",
                                                  "sync_directory"};
constexpr std::size_t kCreate = 0;
constexpr std::size_t kAppend = 1;
constexpr std::size_t kSync = 2;
constexpr std::size_t kRename = 3;
constexpr std::size_t kSyncDirectory = 4;

// Header (magic 8, version 4, key ID 16, count 4) and trailer (SHA-256) around 72-byte entries.
constexpr std::size_t kLedgerFixedBytes = 32 + 32;
constexpr std::size_t kLedgerEntryBytes = 72;

std::string ledger_path() { return std::string(kDirectory) + "/loss-ledger"; }
std::string temporary_path() { return ledger_path() + ".tmp"; }

std::optional<std::size_t> ledger_entries_on_disk(const MemoryFileSystem& fs) {
  const auto bytes = fs.contents(ledger_path());
  if (!bytes || bytes->size() < kLedgerFixedBytes ||
      (bytes->size() - kLedgerFixedBytes) % kLedgerEntryBytes != 0) {
    return std::nullopt;
  }
  return (bytes->size() - kLedgerFixedBytes) / kLedgerEntryBytes;
}

// The operations logged since `from`.
std::vector<std::string> operations_since(const MemoryFileSystem& fs, std::size_t from) {
  const auto log = fs.operation_log();
  return {log.begin() + static_cast<std::ptrdiff_t>(std::min(from, log.size())), log.end()};
}

// Index of the first complete or started atomic-write sequence at or after `from`, or nullopt.
std::optional<std::size_t> find_ledger_write(const MemoryFileSystem& fs, std::size_t from) {
  const auto log = fs.operation_log();
  for (std::size_t index = from; index + kAtomicWrite.size() <= log.size(); ++index) {
    bool match = true;
    for (std::size_t step = 0; step < kAtomicWrite.size(); ++step) {
      match = match && log[index + step] == kAtomicWrite[step];
    }
    if (match) {
      return index;
    }
  }
  return std::nullopt;
}

std::size_t count_ledger_writes(const MemoryFileSystem& fs, std::size_t from) {
  std::size_t writes = 0;
  for (auto at = find_ledger_write(fs, from); at; at = find_ledger_write(fs, *at + 1)) {
    ++writes;
  }
  return writes;
}

// Fills the spool of a first run until it drops, closes it, and returns the bytes it then uses;
// a later run opened with that budget has no room for any marker (as in spool_test.cpp).
std::uint64_t fill_until_full(MemoryFileSystem& fs, std::uint32_t& number) {
  auto options = small_options();
  options.budget_bytes = 2048;
  auto spool = open_spool(fs, options);
  EXPECT_TRUE(spool);
  while (spool->append(make_batch(++number).input()).value().outcome == AppendOutcome::stored) {
    EXPECT_LT(number, 100U);
  }
  EXPECT_TRUE(spool->close());
  return spool->usage().used_bytes;
}

void acknowledge_all(Spool& spool) {
  for (const auto& record : read_all(spool)) {
    ASSERT_TRUE(spool.acknowledge(record.meta.id, true));
  }
}

struct Marker {
  std::uint64_t epoch{0};
  std::uint64_t first{0};
  std::uint64_t last{0};
  std::uint32_t batches{0};
  std::uint32_t events{0};
};

// Frees the spool, replays the ledger with a flush and returns the loss markers it wrote.
std::vector<Marker> replay_markers(Spool& spool) {
  acknowledge_all(spool);
  EXPECT_TRUE(spool.flush());
  std::vector<Marker> markers;
  for (const auto& record : read_all(spool)) {
    if (record.meta.kind == RecordKind::loss_marker) {
      markers.push_back({record.meta.stream_epoch, record.meta.first_sequence,
                         record.meta.last_sequence, record.meta.dropped_batches,
                         record.meta.event_count});
    }
  }
  return markers;
}

// A spool with no room for any marker: every drop goes to the ledger.
class LedgerFault : public ::testing::Test {
 protected:
  void SetUp() override {
    options_ = small_options();
    options_.budget_bytes = fill_until_full(fs_, number_);
  }

  std::unique_ptr<Spool> open() { return open_spool(fs_, options_); }

  // Appends a batch of `epoch` that the full spool drops; returns it.
  TestBatch drop(Spool& spool, std::uint64_t epoch) {
    TestBatch batch = make_batch(++number_, 32, epoch);
    auto appended = spool.append(batch.input());
    EXPECT_TRUE(appended) << "an append never fails because of the ledger";
    if (appended) {
      EXPECT_EQ(appended.value().outcome, AppendOutcome::dropped);
    }
    return batch;
  }

  // A first run that leaves a durable ledger with one closed entry (epoch 2); returns its batch.
  TestBatch make_durable_ledger() {
    auto spool = open();
    EXPECT_TRUE(spool);
    TestBatch batch = drop(*spool, 2);
    EXPECT_TRUE(spool->close());
    EXPECT_EQ(spool->usage().loss_ledger_write_failures, 0U);
    EXPECT_EQ(ledger_entries_on_disk(fs_), std::optional<std::size_t>{1});
    return batch;
  }

  MemoryFileSystem& fs() { return fs_; }

 private:
  MemoryFileSystem fs_;
  SpoolOptions options_;
  std::uint32_t number_{0};
};

// L0: the control. One drop writes the ledger with exactly the five operations; the counter stays
// 0; after a restart the ledger replays the exact range.
TEST_F(LedgerFault, L0_SuccessfulWriteIsAtomicAndReplaysTheExactRange) {
  TestBatch lost;
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    const std::size_t before = fs().mutating_operations();
    lost = drop(*spool, 2);
    const auto operations = operations_since(fs(), before);
    ASSERT_EQ(operations.size(), kAtomicWrite.size());
    for (std::size_t step = 0; step < kAtomicWrite.size(); ++step) {
      EXPECT_EQ(operations[step], kAtomicWrite[step]) << "operation " << step;
    }
    EXPECT_EQ(spool->usage().loss_ledger_write_failures, 0U);
    EXPECT_EQ(ledger_entries_on_disk(fs()), std::optional<std::size_t>{1})
        << "the open episode's range is in the file at once";
    ASSERT_TRUE(spool->close());
    EXPECT_EQ(spool->usage().loss_ledger_write_failures, 0U);
    EXPECT_EQ(spool->usage().loss_ledger_entries, 1U);
  }
  auto spool = open();
  ASSERT_TRUE(spool);
  EXPECT_EQ(spool->usage().loss_ledger_entries, 1U);
  EXPECT_EQ(spool->usage().loss_ledger_write_failures, 0U);
  const auto markers = replay_markers(*spool);
  ASSERT_EQ(markers.size(), 1U);
  EXPECT_EQ(markers[0].epoch, 2U);
  EXPECT_EQ(markers[0].first, lost.first);
  EXPECT_EQ(markers[0].last, lost.last);
  EXPECT_EQ(markers[0].batches, 1U);
  EXPECT_EQ(markers[0].events, lost.events);
}

// L1 with L6, L7, L8 and L9: a transient failure at each of the five operations of the write.
// It is counted once. Under C1 the same drop repeats all five operations at once, and that write
// succeeds, so the range is durable before the drop returns: a failed sync (L6), rename (L7) or
// directory sync (L8) never counts as persisted, and a restart replays every range exactly.
class LedgerTransientFailure : public LedgerFault,
                               public ::testing::WithParamInterface<std::size_t> {};

TEST_P(LedgerTransientFailure, IsCountedRetriedAndNeverLosesARange) {
  const std::size_t step = GetParam();
  const TestBatch earlier = make_durable_ledger();
  const auto durable_before = fs().contents(ledger_path());
  ASSERT_TRUE(durable_before);

  TestBatch first;
  TestBatch second;
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    ASSERT_EQ(spool->usage().loss_ledger_entries, 1U);
    const std::size_t before = fs().mutating_operations();
    fs().fail_once(before + step);
    first = drop(*spool, 3);
    EXPECT_EQ(spool->usage().loss_ledger_write_failures, 1U) << "the failed attempt is counted";
    EXPECT_EQ(spool->usage().dropped_batches, 1U);
    // C1: the retry is a complete new atomic write, starting with a new create_file of the
    // temporary file, inside the same drop.
    EXPECT_GE(count_ledger_writes(fs(), before + step + 1), 1U) << "retried at once";
    EXPECT_EQ(ledger_entries_on_disk(fs()), std::optional<std::size_t>{2})
        << "the earlier entry and the open episode's range are on disk before the drop returns";
    EXPECT_FALSE(fs().contents(temporary_path())) << "the retry left no temporary file";

    second = drop(*spool, 3);
    EXPECT_EQ(spool->usage().loss_ledger_write_failures, 1U) << "nothing failed again";
    ASSERT_TRUE(spool->close());
    EXPECT_EQ(spool->usage().loss_ledger_write_failures, 1U)
        << "the counter is cumulative within the run";
  }
  EXPECT_FALSE(fs().contents(temporary_path())) << "the final write left no temporary file";

  auto spool = open();
  ASSERT_TRUE(spool);
  EXPECT_EQ(spool->usage().loss_ledger_write_failures, 0U) << "counted per run";
  const auto markers = replay_markers(*spool);
  // The earlier entry, then the run's two contiguous drops as one entry: no range is lost and none
  // is invented (L13).
  ASSERT_EQ(markers.size(), 2U);
  EXPECT_EQ(markers[0].epoch, 2U);
  EXPECT_EQ(markers[0].first, earlier.first);
  EXPECT_EQ(markers[0].last, earlier.last);
  EXPECT_EQ(markers[1].epoch, 3U);
  EXPECT_EQ(markers[1].first, first.first);
  EXPECT_EQ(markers[1].last, second.last);
  EXPECT_EQ(markers[1].batches, 2U);
  EXPECT_EQ(markers[1].events, first.events + second.events);
}

INSTANTIATE_TEST_SUITE_P(EachOperation, LedgerTransientFailure,
                         ::testing::Values(kCreate, kAppend, kSync, kRename, kSyncDirectory));

// L2: a persistent failure from the create_file of the first write. Every retry counts; appends
// and flushes still succeed; the entries stay in memory up to the 256-entry bound, and beyond it
// overflow is counted.
TEST_F(LedgerFault, L2_PersistentFailureCountsEveryRetryAndKeepsTheEntriesUpToTheBound) {
  auto spool = open();
  ASSERT_TRUE(spool);
  fs().fail_from(fs().mutating_operations());
  constexpr std::uint64_t kEpisodes = 300;
  std::uint64_t failures = 0;
  for (std::uint64_t episode = 0; episode < kEpisodes; ++episode) {
    // Each batch of a new stream epoch closes the previous episode without a marker.
    drop(*spool, 10 + episode);
    const auto now = spool->usage().loss_ledger_write_failures;
    EXPECT_GT(now, failures) << "episode " << episode << ": every append retries and counts";
    failures = now;
  }
  const auto usage = spool->usage();
  EXPECT_EQ(usage.dropped_batches, kEpisodes);
  EXPECT_EQ(usage.loss_ledger_entries, 256U) << "the closed entries stay in memory";
  EXPECT_EQ(usage.loss_ledger_overflow, kEpisodes - 1 - 256U)
      << "the last episode is still open; the closed ones beyond the bound overflow";
  EXPECT_FALSE(fs().contents(ledger_path())) << "nothing was ever written";
  const std::uint64_t before_flush = usage.loss_ledger_write_failures;
  EXPECT_TRUE(spool->flush()) << "a flush succeeds although the ledger cannot be written";
  EXPECT_GT(spool->usage().loss_ledger_write_failures, before_flush) << "the flush retries";
}

// L3: recovery after L2. The next write persists every kept entry; the cumulative counter stays
// raised for the rest of the run (so health keeps spool_loss_unrecorded, the latching of 14.4) and
// starts again at 0 after a restart.
TEST_F(LedgerFault, L3_RecoveryPersistsEveryKeptEntry) {
  std::vector<TestBatch> lost;
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    fs().fail_from(fs().mutating_operations());
    for (std::uint64_t episode = 0; episode < 4; ++episode) {
      lost.push_back(drop(*spool, 10 + episode));
    }
    ASSERT_TRUE(spool->flush());
    const auto failed = spool->usage().loss_ledger_write_failures;
    ASSERT_GT(failed, 0U);
    EXPECT_EQ(spool->usage().loss_ledger_entries, 4U);
    fs().stop_failing();
    const std::size_t from = fs().mutating_operations();
    ASSERT_TRUE(spool->flush());
    EXPECT_GE(count_ledger_writes(fs(), from), 1U);
    EXPECT_EQ(ledger_entries_on_disk(fs()), std::optional<std::size_t>{4});
    EXPECT_EQ(spool->usage().loss_ledger_write_failures, failed)
        << "the counter does not fall after a successful retry";
    ASSERT_TRUE(spool->close());
  }
  auto spool = open();
  ASSERT_TRUE(spool);
  EXPECT_EQ(spool->usage().loss_ledger_write_failures, 0U);
  const auto markers = replay_markers(*spool);
  ASSERT_EQ(markers.size(), lost.size());
  for (std::size_t index = 0; index < lost.size(); ++index) {
    EXPECT_EQ(markers[index].epoch, lost[index].stream_epoch);
    EXPECT_EQ(markers[index].first, lost[index].first);
    EXPECT_EQ(markers[index].last, lost[index].last);
    EXPECT_EQ(markers[index].batches, 1U);
  }
}

// L4 with L9 and L13, after C1: a persistent failure from each operation, so that the write and
// its immediate retry both fail (each counted), then a crash before any later retry. The earlier
// durable ledger loads unchanged, byte for byte. After a failed sync_directory, keep_volatile may
// show the new ledger instead, which holds more and never less. The range whose write failed is
// absent, and the counter restarts at 0. This pins the silent window that C1 leaves (decision
// preparation 14.1; the L4 analysis) as known behaviour, not protection: the receiver has no
// trace of it (L12). C2 is to make it visible; the finding stays High and open (DEC-1D-123).
struct CrashCase {
  std::size_t step;
  CrashMode mode;
};

void PrintTo(const CrashCase& value, std::ostream* out) {
  *out << "step " << value.step
       << (value.mode == CrashMode::lose_volatile ? ", lose_volatile" : ", keep_volatile");
}

class LedgerCrashBeforeRetry : public LedgerFault,
                               public ::testing::WithParamInterface<CrashCase> {};

TEST_P(LedgerCrashBeforeRetry, LoadsTheEarlierDurableLedger) {
  const auto [step, mode] = GetParam();
  const TestBatch earlier = make_durable_ledger();
  const auto durable_before = fs().contents(ledger_path());
  ASSERT_TRUE(durable_before);
  TestBatch unwritten;
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    fs().fail_from(fs().mutating_operations() + step);
    unwritten = drop(*spool, 3);
    ASSERT_EQ(spool->usage().loss_ledger_write_failures, 2U) << "the write and its retry";
  }
  fs().crash(mode);
  fs().stop_failing();
  const bool new_file_may_survive = step == kSyncDirectory && mode == CrashMode::keep_volatile;
  if (!new_file_may_survive) {
    EXPECT_EQ(fs().contents(ledger_path()), durable_before) << "byte for byte";
  } else {
    const auto entries = ledger_entries_on_disk(fs());
    ASSERT_TRUE(entries);
    EXPECT_GE(*entries, 1U) << "the visible new ledger holds more, never less";
  }

  auto spool = open();
  ASSERT_TRUE(spool);
  EXPECT_FALSE(spool->usage().loss_ledger_reset) << "no torn or foreign content is accepted";
  EXPECT_EQ(spool->usage().loss_ledger_write_failures, 0U) << "the counter restarts at 0";
  EXPECT_FALSE(fs().contents(temporary_path())) << "a leftover temporary file is removed at open";
  const auto markers = replay_markers(*spool);
  ASSERT_GE(markers.size(), 1U);
  EXPECT_EQ(markers[0].first, earlier.first);
  EXPECT_EQ(markers[0].last, earlier.last);
  const bool unwritten_described =
      std::any_of(markers.begin(), markers.end(), [&](const Marker& marker) {
        return marker.first <= unwritten.first && unwritten.last <= marker.last;
      });
  if (!new_file_may_survive) {
    EXPECT_FALSE(unwritten_described)
        << "the silent window: the range whose write failed is described nowhere";
    EXPECT_EQ(markers.size(), 1U) << "nothing is invented";
  }
}

INSTANTIATE_TEST_SUITE_P(EachOperationAndCrashMode, LedgerCrashBeforeRetry,
                         ::testing::Values(CrashCase{kCreate, CrashMode::lose_volatile},
                                           CrashCase{kAppend, CrashMode::lose_volatile},
                                           CrashCase{kSync, CrashMode::lose_volatile},
                                           CrashCase{kRename, CrashMode::lose_volatile},
                                           CrashCase{kSyncDirectory, CrashMode::lose_volatile},
                                           CrashCase{kCreate, CrashMode::keep_volatile},
                                           CrashCase{kAppend, CrashMode::keep_volatile},
                                           CrashCase{kSync, CrashMode::keep_volatile},
                                           CrashCase{kRename, CrashMode::keep_volatile},
                                           CrashCase{kSyncDirectory, CrashMode::keep_volatile}));

// C1: a transient failure at each operation, then a crash before any later retry. The immediate
// retry made the range durable, so it loads after the crash.
class LedgerCrashAfterTransientFailure : public LedgerFault,
                                         public ::testing::WithParamInterface<CrashCase> {};

TEST_P(LedgerCrashAfterTransientFailure, TheRangeSurvives) {
  const auto [step, mode] = GetParam();
  const TestBatch earlier = make_durable_ledger();
  TestBatch lost;
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    fs().fail_once(fs().mutating_operations() + step);
    lost = drop(*spool, 3);
    ASSERT_EQ(spool->usage().loss_ledger_write_failures, 1U);
  }
  fs().crash(mode);
  auto spool = open();
  ASSERT_TRUE(spool);
  EXPECT_FALSE(spool->usage().loss_ledger_reset);
  const auto markers = replay_markers(*spool);
  ASSERT_EQ(markers.size(), 2U);
  EXPECT_EQ(markers[0].first, earlier.first);
  EXPECT_EQ(markers[0].last, earlier.last);
  EXPECT_EQ(markers[1].epoch, lost.stream_epoch);
  EXPECT_EQ(markers[1].first, lost.first);
  EXPECT_EQ(markers[1].last, lost.last);
}

INSTANTIATE_TEST_SUITE_P(EachOperationAndCrashMode, LedgerCrashAfterTransientFailure,
                         ::testing::Values(CrashCase{kCreate, CrashMode::lose_volatile},
                                           CrashCase{kAppend, CrashMode::lose_volatile},
                                           CrashCase{kSync, CrashMode::lose_volatile},
                                           CrashCase{kRename, CrashMode::lose_volatile},
                                           CrashCase{kSyncDirectory, CrashMode::lose_volatile},
                                           CrashCase{kCreate, CrashMode::keep_volatile},
                                           CrashCase{kAppend, CrashMode::keep_volatile},
                                           CrashCase{kSync, CrashMode::keep_volatile},
                                           CrashCase{kRename, CrashMode::keep_volatile},
                                           CrashCase{kSyncDirectory, CrashMode::keep_volatile}));

// L5: a torn append of the temporary file, then a crash. The failure persists, so C1's immediate
// retry fails too and leaves the torn file. Half the bytes are durable in the temporary file; the
// rename never happened; at open the temporary file is removed, the earlier ledger loads, and no
// torn content is accepted.
TEST_F(LedgerFault, L5_TornTemporaryAppendIsDiscardedAtOpen) {
  make_durable_ledger();
  const auto durable_before = fs().contents(ledger_path());
  ASSERT_TRUE(durable_before);
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    fs().fail_from(fs().mutating_operations() + kAppend, /*torn_append=*/true);
    drop(*spool, 3);
    ASSERT_EQ(spool->usage().loss_ledger_write_failures, 2U);
  }
  fs().crash(CrashMode::keep_volatile);
  fs().stop_failing();
  const auto torn = fs().contents(temporary_path());
  ASSERT_TRUE(torn) << "the torn temporary file survives the crash";
  EXPECT_GT(torn->size(), 0U);
  EXPECT_LT(torn->size(), durable_before->size() + kLedgerEntryBytes) << "only half was written";
  EXPECT_EQ(fs().contents(ledger_path()), durable_before);

  auto spool = open();
  ASSERT_TRUE(spool);
  EXPECT_FALSE(fs().contents(temporary_path()));
  EXPECT_FALSE(spool->usage().loss_ledger_reset);
  EXPECT_EQ(spool->usage().loss_ledger_entries, 1U);
}

// L10: the retry sites the specification names: the next append (L1) and flush. And the interval
// rule: without a failure, a second drop within one second of a ledger write does not write it.
TEST_F(LedgerFault, L10_FlushRetriesADirtyLedger) {
  auto spool = open();
  ASSERT_TRUE(spool);
  // A failure that outlasts C1's immediate retry, then clears: the ledger is dirty.
  fs().fail_from(fs().mutating_operations() + kCreate);
  drop(*spool, 3);
  ASSERT_EQ(spool->usage().loss_ledger_write_failures, 2U);
  fs().stop_failing();
  const std::size_t from = fs().mutating_operations();
  ASSERT_TRUE(spool->flush());
  EXPECT_GE(count_ledger_writes(fs(), from), 1U) << "flush retries";
  EXPECT_EQ(spool->usage().loss_ledger_write_failures, 2U);
  EXPECT_EQ(ledger_entries_on_disk(fs()), std::optional<std::size_t>{1});
}

TEST_F(LedgerFault, L10_TheOpenEpisodeIsWrittenAtMostOnceASecond) {
  auto spool = open();
  ASSERT_TRUE(spool);
  const auto started = std::chrono::steady_clock::now();
  drop(*spool, 3);  // the first drop writes the ledger (L0)
  const std::size_t from = fs().mutating_operations();
  drop(*spool, 3);
  drop(*spool, 3);
  const auto elapsed = std::chrono::steady_clock::now() - started;
  if (elapsed >= std::chrono::milliseconds(900)) {
    GTEST_SKIP() << "the drops took longer than the interval; the rule cannot be observed";
  }
  EXPECT_EQ(count_ledger_writes(fs(), from), 0U) << "within one second of the last write";
  EXPECT_EQ(spool->usage().loss_ledger_write_failures, 0U);
}

// L13: in no fault case does an observable state report the range as persisted: the counter is
// raised and the next append or flush writes again. A fully successful write after failures
// replays exactly the kept entries (L1 and L3 check the replay).
TEST_F(LedgerFault, L13_NoCleanStateWhileAWriteFailed) {
  for (std::size_t step = 0; step < kAtomicWrite.size(); ++step) {
    MemoryFileSystem fs;
    std::uint32_t number = 0;
    auto options = small_options();
    options.budget_bytes = fill_until_full(fs, number);
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    // A failure that outlasts C1's immediate retry, then clears.
    fs.fail_from(fs.mutating_operations() + step);
    ASSERT_TRUE(spool->append(make_batch(++number, 32, 3).input()));
    EXPECT_EQ(spool->usage().loss_ledger_write_failures, 2U) << "step " << step;
    fs.stop_failing();
    const std::size_t from = fs.mutating_operations();
    ASSERT_TRUE(spool->flush());
    EXPECT_GE(count_ledger_writes(fs, from), 1U) << "step " << step << ": no skipped retry";
  }
}

}  // namespace
}  // namespace agentforge::sensor::spool::testing
