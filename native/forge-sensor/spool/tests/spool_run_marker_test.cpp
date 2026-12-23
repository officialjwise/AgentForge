// C2 (DEC-1D-123): the spool's run marker, which turns an unclean end of a run (a crash, a kill, a
// close that left loss in memory alone) into a stated unknown at the next open.
//
// Every expectation comes from the specification in FORMAT.md ("Run marker"), not from the output
// of the code under test:
//   - at open, before anything is appended, the marker is written atomically with the state open;
//     a spool that cannot write it does not open (one immediate retry for a transient fault);
//   - at close, it is rewritten as closed only when the flush and the segment close succeeded and
//     no loss range is held in memory alone; otherwise, and after any failed write, it stays open;
//   - at the next open, only "no previous run" (none: a directory without any spool file) and a
//     valid closed marker leave previous_run_unclean false. A marker that says open, a missing
//     marker in a directory that holds spool files (a store from a build without the marker), an
//     invalid or unreadable marker, or a temporary file of a cut-short marker write make it true,
//     for the whole run, with the health reason spool_previous_run_unclean;
//   - a marker of a newer major version fails the open, as every state file does.
// The tests use only the public interface of Spool and the MemoryFileSystem test double.

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/digest.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "memory_file_system.hpp"
#include "spool_test_support.hpp"

namespace agentforge::sensor::spool::testing {
namespace {

constexpr std::array<const char*, 5> kAtomicWrite{"create_file", "append", "sync", "rename",
                                                  "sync_directory"};
constexpr std::size_t kRename = 3;
constexpr std::size_t kSyncDirectory = 4;

// FORMAT.md: magic 8, major 2, minor 2, key ID 16, state 1, SHA-256 32.
constexpr std::size_t kMarkerBytes = 8 + 2 + 2 + 16 + 1 + 32;
constexpr std::size_t kStateOffset = 8 + 2 + 2 + 16;
constexpr std::uint8_t kOpen = 1;
constexpr std::uint8_t kClosed = 2;

std::string marker_path() { return std::string(kDirectory) + "/run-marker"; }

std::optional<std::uint8_t> marker_state(const MemoryFileSystem& fs) {
  const auto bytes = fs.contents(marker_path());
  if (!bytes || bytes->size() != kMarkerBytes) {
    return std::nullopt;
  }
  return (*bytes)[kStateOffset];
}

std::vector<std::uint8_t> from_hex(std::string_view hex) {
  const auto nibble = [](char digit) {
    return static_cast<std::uint8_t>(digit <= '9' ? digit - '0' : digit - 'a' + 10);
  };
  std::vector<std::uint8_t> out;
  for (std::size_t index = 0; index + 1 < hex.size(); index += 2) {
    out.push_back(static_cast<std::uint8_t>((nibble(hex[index]) << 4U) | nibble(hex[index + 1])));
  }
  return out;
}

// The marker's content (without its trailer) with a fresh labelled checksum, as FORMAT.md
// defines it: SHA-256 of the label, a zero byte and the content.
Bytes with_trailer(Bytes content) {
  std::string input = "agentforge.sensor.spool.run-marker.v1";
  input.push_back('\0');
  input.append(content.begin(), content.end());
  const auto digest = sha256_bytes(input);
  EXPECT_TRUE(digest);
  const auto raw = from_hex(std::string_view(digest.value()).substr(7));
  content.insert(content.end(), raw.begin(), raw.end());
  return content;
}

// Rewrites the marker on disk with `change` applied to its content, and a valid checksum.
template <typename Change>
void rewrite_marker(MemoryFileSystem& fs, Change change) {
  auto bytes = fs.contents(marker_path());
  ASSERT_TRUE(bytes);
  ASSERT_EQ(bytes->size(), kMarkerBytes);
  Bytes content(bytes->begin(), bytes->end() - 32);
  change(content);
  fs.overwrite(marker_path(), with_trailer(std::move(content)));
}

// Index in the operation log of the first atomic write at or after `from`.
std::optional<std::size_t> find_atomic_write(const MemoryFileSystem& fs, std::size_t from) {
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

// The offset, counted from the start of close(), of the marker's atomic write in a run without
// faults that does the same as the test (one batch stored and flushed, or nothing).
std::size_t close_marker_offset(const SpoolOptions& options, bool store_one) {
  MemoryFileSystem probe;
  auto spool = open_spool(probe, options);
  EXPECT_TRUE(spool);
  if (store_one) {
    EXPECT_TRUE(spool->append(make_batch(1).input()));
  }
  EXPECT_TRUE(spool->flush());
  const std::size_t before = probe.mutating_operations();
  EXPECT_TRUE(spool->close());
  const auto write = find_atomic_write(probe, before);
  EXPECT_TRUE(write) << "close writes the marker atomically";
  return write.value_or(before) - before;
}

// The offset, counted from the start of the second open, of that open's marker write.
std::size_t open_marker_offset(const SpoolOptions& options) {
  MemoryFileSystem probe;
  {
    auto spool = open_spool(probe, options);
    EXPECT_TRUE(spool);
    EXPECT_TRUE(spool->close());
  }
  const std::size_t before = probe.mutating_operations();
  { EXPECT_TRUE(open_spool(probe, options)); }
  const auto write = find_atomic_write(probe, before);
  EXPECT_TRUE(write) << "the open writes the marker atomically";
  return write.value_or(before) - before;
}

class RunMarker : public ::testing::Test {
 protected:
  std::unique_ptr<Spool> open() { return open_spool(fs_, options_); }

  // A run that stores one batch and closes cleanly.
  void clean_run() {
    auto spool = open();
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(++number_).input()));
    ASSERT_TRUE(spool->close());
  }

  // A run that stores one batch durably (flush) and ends without close (a crash or a kill).
  void crashed_run() {
    {
      auto spool = open();
      ASSERT_TRUE(spool);
      ASSERT_TRUE(spool->append(make_batch(++number_).input()));
      ASSERT_TRUE(spool->flush());
    }
    fs_.crash();
  }

  static void expect_previous(const Spool& spool, PreviousRun finding, bool unclean) {
    EXPECT_EQ(spool.usage().previous_run, finding);
    EXPECT_EQ(spool.usage().previous_run_unclean, unclean);
  }

  MemoryFileSystem& fs() { return fs_; }
  SpoolOptions& options() { return options_; }
  std::uint32_t& number() { return number_; }

 private:
  MemoryFileSystem fs_;
  SpoolOptions options_ = small_options();
  std::uint32_t number_{0};
};

TEST_F(RunMarker, ANewStoreHasNoPreviousRunAndIsMarkedOpenAtOnce) {
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::none, false);
  EXPECT_EQ(marker_state(fs()), std::optional<std::uint8_t>(kOpen))
      << "written before anything can be appended";
  fs().crash();
  EXPECT_EQ(marker_state(fs()), std::optional<std::uint8_t>(kOpen)) << "durable at once";
}

TEST_F(RunMarker, ACleanCloseMarksClosedAndTheNextRunIsClean) {
  clean_run();
  EXPECT_EQ(marker_state(fs()), std::optional<std::uint8_t>(kClosed));
  fs().crash();
  EXPECT_EQ(marker_state(fs()), std::optional<std::uint8_t>(kClosed))
      << "the closed state is durable";
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::closed, false);
  EXPECT_EQ(marker_state(fs()), std::optional<std::uint8_t>(kOpen)) << "this run is open again";
}

TEST_F(RunMarker, ARunWithoutCloseIsUncleanForTheWholeNextRun) {
  crashed_run();
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::open, true);
  ASSERT_TRUE(spool->append(make_batch(++number()).input()));
  ASSERT_TRUE(spool->flush());
  expect_previous(*spool, PreviousRun::open, true);
}

TEST_F(RunMarker, ARunDestroyedWithoutCloseKeepsItsMarkerOpenEvenIfEverythingIsWritten) {
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(++number()).input()));
    ASSERT_TRUE(spool->flush());
  }
  fs().crash(CrashMode::keep_volatile);
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::open, true);
}

TEST_F(RunMarker, RepeatedCrashesStayUncleanAndACleanRunRecovers) {
  crashed_run();
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    expect_previous(*spool, PreviousRun::open, true);
    ASSERT_TRUE(spool->append(make_batch(++number()).input()));
    ASSERT_TRUE(spool->flush());
  }
  fs().crash();
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    {
      SCOPED_TRACE("the second crash is reported too, not hidden by the first");
      expect_previous(*spool, PreviousRun::open, true);
    }
    ASSERT_TRUE(spool->close());
  }
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::closed, false);
  EXPECT_EQ(read_all(*spool).size(), 2U) << "both batches stored before the crashes survived";
}

// Backward compatibility: a state directory written by a build without the marker has every
// other spool file but no run-marker. Its previous run's end is unknown, never clean.
TEST_F(RunMarker, AnExistingStoreWithoutAMarkerIsUnknownNeverClean) {
  clean_run();
  ASSERT_TRUE(fs().remove(marker_path()));
  ASSERT_TRUE(fs().sync_directory(kDirectory));
  ASSERT_FALSE(fs().contents(marker_path()));
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::absent, true);
  EXPECT_EQ(read_all(*spool).size(), 1U) << "the older store opens and its records are kept";
  ASSERT_TRUE(spool->close());
  auto next = open();
  ASSERT_TRUE(next);
  {
    SCOPED_TRACE("from then on the marker is kept");
    expect_previous(*next, PreviousRun::closed, false);
  }
}

TEST_F(RunMarker, OtherFilesInTheDirectoryDoNotMakeANewStoreExisting) {
  ASSERT_TRUE(fs().create_private_directory(kDirectory));
  auto other = fs().create_file(std::string(kDirectory) + "/stream-epoch", CreateMode::exclusive);
  ASSERT_TRUE(other);
  ASSERT_TRUE(other.value()->append(std::vector<std::uint8_t>{1, 2, 3}));
  ASSERT_TRUE(other.value()->sync());
  ASSERT_TRUE(other.value()->close());
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::none, false);
}

TEST_F(RunMarker, ASpoolFileWithoutAMarkerMakesTheStoreExisting) {
  // A first open that crashed after its counter and before its marker.
  auto spool = open();
  ASSERT_TRUE(spool);
  spool.reset();
  ASSERT_TRUE(fs().remove(marker_path()));
  ASSERT_TRUE(fs().sync_directory(kDirectory));
  auto next = open();
  ASSERT_TRUE(next);
  expect_previous(*next, PreviousRun::absent, true);
}

TEST_F(RunMarker, AnInvalidMarkerIsUnclean) {
  struct Case {
    const char* name;
    void (*damage)(MemoryFileSystem&);
  };
  const std::array<Case, 6> cases{{
      {"checksum",
       [](MemoryFileSystem& fs) {
         auto bytes = fs.contents(marker_path()).value();
         bytes.back() ^= 0x01U;
         fs.overwrite(marker_path(), bytes);
       }},
      {"truncated",
       [](MemoryFileSystem& fs) {
         auto bytes = fs.contents(marker_path()).value();
         bytes.resize(bytes.size() - 1);
         fs.overwrite(marker_path(), bytes);
       }},
      {"too long",
       [](MemoryFileSystem& fs) {
         auto bytes = fs.contents(marker_path()).value();
         bytes.push_back(0);
         fs.overwrite(marker_path(), bytes);
       }},
      {"unknown state",
       [](MemoryFileSystem& fs) { rewrite_marker(fs, [](Bytes& c) { c[kStateOffset] = 3; }); }},
      {"other key ID",
       [](MemoryFileSystem& fs) { rewrite_marker(fs, [](Bytes& c) { c[12] ^= 0xFFU; }); }},
      {"bad magic", [](MemoryFileSystem& fs) { rewrite_marker(fs, [](Bytes& c) { c[0] = 'X'; }); }},
  }};
  for (const auto& item : cases) {
    SCOPED_TRACE(item.name);
    MemoryFileSystem fs;
    {
      auto spool = open_spool(fs, small_options());
      ASSERT_TRUE(spool);
      ASSERT_TRUE(spool->close());
    }
    ASSERT_EQ(marker_state(fs), std::optional<std::uint8_t>(kClosed));
    item.damage(fs);
    auto spool = open_spool(fs, small_options());
    ASSERT_TRUE(spool);
    EXPECT_EQ(spool->usage().previous_run, PreviousRun::invalid);
    EXPECT_TRUE(spool->usage().previous_run_unclean) << "a closed state that cannot be trusted";
  }
}

TEST_F(RunMarker, AClosedMarkerWithAValidChecksumIsTrusted) {
  // The control for the case above: rewriting the content unchanged keeps it valid.
  clean_run();
  rewrite_marker(fs(), [](Bytes&) {});
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::closed, false);
}

TEST_F(RunMarker, ANewerMajorVersionFailsTheOpen) {
  clean_run();
  rewrite_marker(fs(), [](Bytes& c) {
    c[8] = 0;
    c[9] = 2;
  });
  auto opened = Spool::open(options(), fs());
  ASSERT_FALSE(opened);
  EXPECT_EQ(opened.error().code, ErrorCode::not_supported);
}

TEST_F(RunMarker, ALaterMinorVersionIsRead) {
  clean_run();
  rewrite_marker(fs(), [](Bytes& c) { c[11] = 5; });
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::closed, false);
}

TEST_F(RunMarker, ACutShortMarkerWriteIsUnclean) {
  clean_run();
  auto left = fs().create_file(marker_path() + ".tmp", CreateMode::truncate);
  ASSERT_TRUE(left);
  ASSERT_TRUE(left.value()->append(std::vector<std::uint8_t>{'A', 'F'}));
  ASSERT_TRUE(left.value()->sync());
  ASSERT_TRUE(left.value()->close());
  ASSERT_TRUE(fs().sync_directory(kDirectory));
  auto spool = open();
  ASSERT_TRUE(spool);
  {
    SCOPED_TRACE("a closed marker next to a cut-short write is not trusted");
    expect_previous(*spool, PreviousRun::interrupted, true);
  }
  EXPECT_FALSE(fs().contents(marker_path() + ".tmp")) << "removed like every temporary file";
}

TEST_F(RunMarker, ACutShortWriteOfTheFirstMarkerIsUnclean) {
  {
    auto spool = open();
    ASSERT_TRUE(spool);
  }
  ASSERT_TRUE(fs().remove(marker_path()));
  auto left = fs().create_file(marker_path() + ".tmp", CreateMode::truncate);
  ASSERT_TRUE(left);
  ASSERT_TRUE(left.value()->close());
  ASSERT_TRUE(fs().sync_directory(kDirectory));
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::interrupted, true);
}

// A spool that cannot record that it is open does not open; a single transient fault is retried.
TEST_F(RunMarker, AFailedMarkerWriteAtOpenFailsTheOpenAtEveryStep) {
  const std::size_t offset = open_marker_offset(options());
  for (std::size_t step = 0; step < kAtomicWrite.size(); ++step) {
    SCOPED_TRACE(kAtomicWrite[step]);
    MemoryFileSystem fs;
    {
      auto spool = open_spool(fs, options());
      ASSERT_TRUE(spool);
      ASSERT_TRUE(spool->append(make_batch(1).input()));
      ASSERT_TRUE(spool->close());
    }
    const std::size_t before = fs.mutating_operations();
    fs.fail_from(before + offset + step);
    auto opened = Spool::open(options(), fs);
    EXPECT_FALSE(opened) << "a persistent fault fails the open";
    const auto log = fs.operation_log();
    ASSERT_GT(log.size(), before + offset + step);
    EXPECT_EQ(log[before + offset + step], kAtomicWrite[step]) << "the failed step is the marker";
    fs.stop_failing();
    fs.crash();
    // The failed open appended nothing, so the previous run's clean end may still be read; the
    // stored batch is intact either way.
    auto next = open_spool(fs, options());
    ASSERT_TRUE(next);
    EXPECT_EQ(read_all(*next).size(), 1U);
  }
}

// A fault in the marker file alone: every other write succeeds, so the open fails because of the
// marker and nothing else.
TEST_F(RunMarker, AMarkerThatCannotBeWrittenFailsTheOpenWhileEverythingElseWorks) {
  clean_run();
  const std::size_t before = fs().mutating_operations();
  fs().fail_path("run-marker");
  auto opened = Spool::open(options(), fs());
  ASSERT_FALSE(opened);
  EXPECT_NE(opened.error().message.find("run marker"), std::string::npos) << opened.error().message;
  const auto paths = fs().operation_paths();
  EXPECT_EQ(std::count(paths.begin() + static_cast<std::ptrdiff_t>(before), paths.end(),
                       marker_path() + ".tmp"),
            2)
      << "the first attempt and its one retry, each failing at its create";
  fs().stop_failing();
  auto spool = open();
  ASSERT_TRUE(spool);
  EXPECT_EQ(read_all(*spool).size(), 1U);
}

TEST_F(RunMarker, ATransientFaultOnTheMarkerWriteAtOpenIsRetried) {
  const std::size_t offset = open_marker_offset(options());
  for (std::size_t step = 0; step < kAtomicWrite.size(); ++step) {
    SCOPED_TRACE(kAtomicWrite[step]);
    MemoryFileSystem fs;
    {
      auto spool = open_spool(fs, options());
      ASSERT_TRUE(spool);
      ASSERT_TRUE(spool->close());
    }
    fs.fail_once(fs.mutating_operations() + offset + step);
    auto spool = open_spool(fs, options());
    ASSERT_TRUE(spool) << "one transient fault is retried at once";
    EXPECT_EQ(marker_state(fs), std::optional<std::uint8_t>(kOpen));
    EXPECT_EQ(spool->usage().previous_run, PreviousRun::closed);
  }
}

// At close, any failed step of the closed write leaves the marker open: the next run is unclean.
TEST_F(RunMarker, AFailedMarkerWriteAtCloseLeavesTheRunUnclean) {
  const std::size_t offset = close_marker_offset(options(), true);
  for (const bool torn : {false, true}) {
    for (std::size_t step = 0; step < kAtomicWrite.size(); ++step) {
      SCOPED_TRACE(std::string(kAtomicWrite[step]) + (torn ? " torn" : ""));
      MemoryFileSystem fs;
      auto spool = open_spool(fs, options());
      ASSERT_TRUE(spool);
      ASSERT_TRUE(spool->append(make_batch(1).input()));
      ASSERT_TRUE(spool->flush());
      const std::size_t before = fs.mutating_operations();
      fs.fail_from(before + offset + step, torn);
      EXPECT_FALSE(spool->close()) << "the failure is reported";
      const auto log = fs.operation_log();
      ASSERT_GT(log.size(), before + offset + step);
      EXPECT_EQ(log[before + offset + step], kAtomicWrite[step]) << "the failed step is the marker";
      EXPECT_EQ(spool->usage().run_marker_write_failures, 1U);
      fs.stop_failing();
      fs.crash();
      auto next = open_spool(fs, options());
      ASSERT_TRUE(next);
      if (step < kRename) {
        EXPECT_EQ(next->usage().previous_run, PreviousRun::open);
      }
      EXPECT_TRUE(next->usage().previous_run_unclean) << "never a false clean end";
      EXPECT_EQ(read_all(*next).size(), 1U);
    }
  }
}

TEST_F(RunMarker, ARenameThatSurvivesWithoutItsDirectorySyncReadsClosed) {
  // The close completed everything but the directory sync of the marker, and the kernel kept the
  // rename (keep_volatile): the close reported the failure, and the run left nothing unrecorded.
  const std::size_t offset = close_marker_offset(options(), false);
  MemoryFileSystem fs;
  auto spool = open_spool(fs, options());
  ASSERT_TRUE(spool);
  ASSERT_TRUE(spool->flush());
  fs.fail_from(fs.mutating_operations() + offset + kSyncDirectory);
  EXPECT_FALSE(spool->close());
  fs.stop_failing();
  fs.crash(CrashMode::keep_volatile);
  auto next = open_spool(fs, options());
  ASSERT_TRUE(next);
  expect_previous(*next, PreviousRun::closed, false);
}

// The L4 window: a persistent ledger fault leaves a range in memory alone. A close that otherwise
// succeeds then keeps the marker open, so the next run reports what the ledger could not. Only the
// ledger fails: the marker could be written, and must not be.
TEST_F(RunMarker, ACloseWithLossHeldInMemoryAloneLeavesTheRunUnclean) {
  std::uint32_t number = 0;
  {
    auto first = small_options();
    first.budget_bytes = 2048;
    auto spool = open_spool(fs(), first);
    ASSERT_TRUE(spool);
    while (spool->append(make_batch(++number).input()).value().outcome == AppendOutcome::stored) {
      ASSERT_LT(number, 100U);
    }
    ASSERT_TRUE(spool->close());
    options().budget_bytes = spool->usage().used_bytes;
  }
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    expect_previous(*spool, PreviousRun::closed, false);
    fs().fail_path("loss-ledger");
    auto appended = spool->append(make_batch(++number).input());
    ASSERT_TRUE(appended);
    EXPECT_EQ(appended.value().outcome, AppendOutcome::dropped);
    EXPECT_GE(spool->usage().loss_ledger_write_failures, 2U) << "C1: the write and its retry";
    static_cast<void>(spool->close());
    EXPECT_EQ(marker_state(fs()), std::optional<std::uint8_t>(kOpen))
        << "the marker could be written, but the run left a range in memory alone";
    fs().stop_failing();
  }
  fs().crash();
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::open, true);
  EXPECT_EQ(spool->usage().loss_ledger_entries, 0U)
      << "the range itself is still lost (the L4 finding stays open); only its possibility shows";
}

TEST_F(RunMarker, ADirtyLedgerThatAFlushCannotWriteKeepsTheMarkerOpenAfterASuccessfulClose) {
  // Control: with the fault gone before close, the flush writes the ledger and the close is clean.
  std::uint32_t number = 0;
  {
    auto first = small_options();
    first.budget_bytes = 2048;
    auto spool = open_spool(fs(), first);
    ASSERT_TRUE(spool);
    while (spool->append(make_batch(++number).input()).value().outcome == AppendOutcome::stored) {
      ASSERT_LT(number, 100U);
    }
    ASSERT_TRUE(spool->close());
    options().budget_bytes = spool->usage().used_bytes;
  }
  {
    auto spool = open();
    ASSERT_TRUE(spool);
    fs().fail_from(fs().mutating_operations());
    ASSERT_TRUE(spool->append(make_batch(++number).input()));
    fs().stop_failing();
    ASSERT_TRUE(spool->close()) << "the flush in close writes the ledger";
    EXPECT_EQ(marker_state(fs()), std::optional<std::uint8_t>(kClosed));
  }
  fs().crash();
  auto spool = open();
  ASSERT_TRUE(spool);
  expect_previous(*spool, PreviousRun::closed, false);
  EXPECT_EQ(spool->usage().loss_ledger_entries, 1U)
      << "the range was recorded, so the end is clean";
}

TEST(RunMarkerNames, MatchTheEnum) {
  EXPECT_EQ(kPreviousRunNames.size(), 7U);
  EXPECT_EQ(kPreviousRunNames[static_cast<std::size_t>(PreviousRun::none)], "none");
  EXPECT_EQ(kPreviousRunNames[static_cast<std::size_t>(PreviousRun::unreadable)], "unreadable");
}

}  // namespace
}  // namespace agentforge::sensor::spool::testing
