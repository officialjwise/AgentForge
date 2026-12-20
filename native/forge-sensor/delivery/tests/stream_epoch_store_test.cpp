#include "agentforge/sensor/delivery/stream_epoch_store.hpp"

#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "delivery_test_support.hpp"

namespace agentforge::sensor::delivery {
namespace {

using test::CrashMode;
using test::MemoryFileSystem;

constexpr std::uint64_t kMax = std::numeric_limits<std::uint64_t>::max();

std::string directory() { return std::string(test::kStateDirectory); }
std::string record_path() { return directory() + "/" + std::string(kStreamEpochFileName); }
std::string temporary_path() { return directory() + "/" + std::string(kStreamEpochTemporaryName); }

spool::Bytes bytes_of(const std::string& text) { return {text.begin(), text.end()}; }

// Creates (or replaces) a file through the file system interface.
void write_file(MemoryFileSystem& file_system, const std::string& path, const std::string& text) {
  auto file = file_system.create_file(path, spool::CreateMode::truncate);
  ASSERT_TRUE(file.has_value());
  const spool::Bytes bytes = bytes_of(text);
  ASSERT_TRUE(file.value()->append(bytes).has_value());
  ASSERT_TRUE(file.value()->sync().has_value());
  ASSERT_TRUE(file.value()->close().has_value());
  ASSERT_TRUE(file_system.sync_directory(directory()).has_value());
}

std::unique_ptr<StreamEpochStore> open_store(MemoryFileSystem& file_system) {
  auto opened = StreamEpochStore::open(directory(), file_system);
  if (!opened) {
    ADD_FAILURE() << "open failed: " << opened.error().message;
    return nullptr;
  }
  return std::move(opened).value();
}

ErrorCode open_error(MemoryFileSystem& file_system) {
  const auto opened = StreamEpochStore::open(directory(), file_system);
  EXPECT_FALSE(opened.has_value());
  return opened.has_value() ? ErrorCode::internal_error : opened.error().code;
}

std::string encoded(std::uint64_t epoch) {
  auto text = encode_stream_epoch(epoch);
  EXPECT_TRUE(text.has_value());
  return text.has_value() ? text.value() : std::string{};
}

TEST(StreamEpochStore, EncodingRoundTripsAndRejectsEveryOtherText) {
  for (const std::uint64_t epoch : {std::uint64_t{0}, std::uint64_t{1}, std::uint64_t{42}, kMax}) {
    EXPECT_EQ(decode_stream_epoch(encoded(epoch)), epoch);
  }
  const std::string seven = encoded(7);
  EXPECT_EQ(seven.substr(0, seven.find('\n')), "agentforge.sensor.stream-epoch.v1");
  const std::string other = encoded(8);
  std::string wrong_checksum =
      seven.substr(0, seven.rfind("sha256:")) + other.substr(other.rfind("sha256:"));
  const std::vector<std::string> invalid{
      "",
      "agentforge.sensor.stream-epoch.v1\n",
      "agentforge.sensor.stream-epoch.v2\n7\n" + seven.substr(seven.rfind("sha256:")),
      seven.substr(0, seven.size() - 1),  // no final newline
      seven + "\n",                       // trailing bytes
      wrong_checksum,
      "agentforge.sensor.stream-epoch.v1\n07\n" + seven.substr(seven.rfind("sha256:")),
      "agentforge.sensor.stream-epoch.v1\n18446744073709551616\n",
      "agentforge.sensor.stream-epoch.v1\n-1\n",
  };
  for (const std::string& text : invalid) {
    EXPECT_FALSE(decode_stream_epoch(text).has_value()) << text;
  }
}

TEST(StreamEpochStore, AFirstOpenRecordsThatNoEpochWasReserved) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->last_reserved(), 0U);
  EXPECT_EQ(file_system.contents(record_path()), bytes_of(encoded(0)));
  EXPECT_EQ(store->next_epoch(1).value(), 1U);
  EXPECT_EQ(store->next_epoch(9).value(), 9U);
  const auto zero = store->next_epoch(0);
  ASSERT_FALSE(zero.has_value());
  EXPECT_EQ(zero.error().code, ErrorCode::invalid_argument);
  // The record survives a crash that loses everything not synced.
  file_system.crash(CrashMode::lose_volatile);
  auto reopened = open_store(file_system);
  ASSERT_NE(reopened, nullptr);
  EXPECT_EQ(reopened->last_reserved(), 0U);
}

TEST(StreamEpochStore, ReservationsAreDurableAndNeverRepeat) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  ASSERT_TRUE(store->reserve(1).has_value());
  EXPECT_EQ(store->last_reserved(), 1U);
  EXPECT_EQ(store->next_epoch(1).value(), 2U);
  for (const std::uint64_t used : {std::uint64_t{0}, std::uint64_t{1}}) {
    const auto again = store->reserve(used);
    ASSERT_FALSE(again.has_value());
    EXPECT_EQ(again.error().code, ErrorCode::invalid_argument);
  }
  ASSERT_TRUE(store->reserve(5).has_value());  // epochs may skip, never repeat
  store.reset();
  file_system.crash(CrashMode::lose_volatile);
  auto reopened = open_store(file_system);
  ASSERT_NE(reopened, nullptr);
  EXPECT_EQ(reopened->last_reserved(), 5U);
  EXPECT_EQ(reopened->next_epoch(1).value(), 6U);
  EXPECT_EQ(reopened->next_epoch(100).value(), 100U);
  EXPECT_FALSE(file_system.contents(temporary_path()).has_value());
}

TEST(StreamEpochStore, TheReservationHookReservesThroughTheStore) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto hook = store->reservation_hook();
  ASSERT_TRUE(hook(3).has_value());
  EXPECT_EQ(store->last_reserved(), 3U);
  EXPECT_FALSE(hook(3).has_value());
}

// Every mutation of a reservation (create the temporary file, write, sync, rename, sync the
// directory) fails in turn, with and without a torn write, and the process crashes in both
// modes: the record afterwards holds the old or the new epoch, and the new one whenever reserve()
// reported success.
TEST(StreamEpochStore, ACrashDuringAReservationLeavesTheOldOrTheNewEpoch) {
  std::size_t operations = 0;
  {
    MemoryFileSystem probe;
    auto store = open_store(probe);
    ASSERT_NE(store, nullptr);
    const std::size_t before = probe.mutating_operations();
    ASSERT_TRUE(store->reserve(4).has_value());
    operations = probe.mutating_operations() - before;
  }
  ASSERT_EQ(operations, 5U);
  for (std::size_t failing = 0; failing <= operations; ++failing) {
    for (const bool torn : {false, true}) {
      for (const CrashMode mode : {CrashMode::lose_volatile, CrashMode::keep_volatile}) {
        SCOPED_TRACE("operation " + std::to_string(failing) + (torn ? " torn" : "") +
                     (mode == CrashMode::lose_volatile ? " lose" : " keep"));
        MemoryFileSystem file_system;
        {
          auto store = open_store(file_system);
          ASSERT_NE(store, nullptr);
          ASSERT_TRUE(store->reserve(3).has_value());
          file_system.fail_from(file_system.mutating_operations() + failing, torn);
          const bool reserved = store->reserve(4).has_value();
          EXPECT_EQ(reserved, failing == operations);
          EXPECT_EQ(store->last_reserved(), reserved ? 4U : 3U);
        }
        file_system.crash(mode);
        auto reopened = open_store(file_system);
        ASSERT_NE(reopened, nullptr);
        const std::uint64_t epoch = reopened->last_reserved();
        EXPECT_TRUE(epoch == 3 || epoch == 4) << epoch;
        if (failing == operations) {
          EXPECT_EQ(epoch, 4U);
        }
        EXPECT_FALSE(file_system.contents(temporary_path()).has_value());
        EXPECT_GE(reopened->next_epoch(1).value(), epoch + 1);
      }
    }
  }
}

TEST(StreamEpochStore, ACrashDuringTheFirstOpenLeavesAnEmptyStateThatOpensAgain) {
  std::size_t operations = 0;
  {
    MemoryFileSystem probe;
    ASSERT_NE(open_store(probe), nullptr);
    operations = probe.mutating_operations();
  }
  for (std::size_t failing = 0; failing < operations; ++failing) {
    for (const CrashMode mode : {CrashMode::lose_volatile, CrashMode::keep_volatile}) {
      SCOPED_TRACE("operation " + std::to_string(failing));
      MemoryFileSystem file_system;
      file_system.fail_from(failing, true);
      EXPECT_FALSE(StreamEpochStore::open(directory(), file_system).has_value());
      file_system.crash(mode);
      auto reopened = open_store(file_system);
      ASSERT_NE(reopened, nullptr);
      EXPECT_EQ(reopened->last_reserved(), 0U);
    }
  }
}

TEST(StreamEpochStore, AWriteFailureKeepsTheEpochAvailableForARetry) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  file_system.fail_from(file_system.mutating_operations());
  const auto failed = store->reserve(1);
  ASSERT_FALSE(failed.has_value());
  EXPECT_EQ(failed.error().code, ErrorCode::io_error);
  EXPECT_EQ(store->last_reserved(), 0U);
  file_system.stop_failing();
  ASSERT_TRUE(store->reserve(1).has_value());
  EXPECT_EQ(store->last_reserved(), 1U);
}

TEST(StreamEpochStore, ACorruptRecordFailsClosed) {
  const std::string valid = encoded(9);
  const std::vector<std::string> corrupt{
      "",
      "garbage",
      valid.substr(0, valid.size() / 2),
      valid + "x",
      std::string(300, 'a'),  // larger than any record
  };
  for (const std::string& text : corrupt) {
    SCOPED_TRACE(text.size());
    MemoryFileSystem file_system;
    ASSERT_NE(open_store(file_system), nullptr);
    file_system.overwrite(record_path(), bytes_of(text));
    EXPECT_EQ(open_error(file_system), ErrorCode::invalid_state);
  }
  // One flipped digit: the checksum no longer matches.
  MemoryFileSystem file_system;
  ASSERT_NE(open_store(file_system), nullptr);
  std::string flipped = valid;
  flipped[flipped.find('\n') + 1] = '8';
  file_system.overwrite(record_path(), bytes_of(flipped));
  EXPECT_EQ(open_error(file_system), ErrorCode::invalid_state);
}

TEST(StreamEpochStore, ARecordOrDirectoryOthersCanReachFailsClosed) {
  {
    MemoryFileSystem file_system;
    ASSERT_NE(open_store(file_system), nullptr);
    file_system.set_permissions(record_path(), 0644);
    EXPECT_EQ(open_error(file_system), ErrorCode::invalid_state);
  }
  {
    MemoryFileSystem file_system;
    ASSERT_NE(open_store(file_system), nullptr);
    file_system.set_owned_by_process_user(record_path(), false);
    EXPECT_EQ(open_error(file_system), ErrorCode::invalid_state);
  }
  {
    MemoryFileSystem file_system;
    ASSERT_NE(open_store(file_system), nullptr);
    file_system.set_permissions(directory(), 0755);
    EXPECT_EQ(open_error(file_system), ErrorCode::invalid_state);
  }
  {
    MemoryFileSystem file_system;
    ASSERT_TRUE(file_system.create_private_directory(directory()).has_value());
    ASSERT_TRUE(file_system.create_private_directory(record_path()).has_value());
    EXPECT_EQ(open_error(file_system), ErrorCode::invalid_state);  // not a regular file
  }
}

TEST(StreamEpochStore, AMissingRecordNextToSpoolStateFailsClosed) {
  MemoryFileSystem file_system;
  ASSERT_NE(open_store(file_system), nullptr);
  // The spool creates its state after the store's first record.
  ASSERT_NE(test::open_test_spool(file_system, test::test_spool_options()), nullptr);
  ASSERT_TRUE(file_system.remove(record_path()).has_value());
  EXPECT_EQ(open_error(file_system), ErrorCode::invalid_state);
}

TEST(StreamEpochStore, UnrelatedEntriesDoNotCountAsSpoolState) {
  MemoryFileSystem file_system;
  ASSERT_TRUE(file_system.create_private_directory(directory()).has_value());
  ASSERT_TRUE(file_system.create_private_directory(directory() + "/lost+found").has_value());
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->last_reserved(), 0U);
}

TEST(StreamEpochStore, ALeftoverTemporaryFileIsRemoved) {
  MemoryFileSystem file_system;
  ASSERT_NE(open_store(file_system), nullptr);
  write_file(file_system, temporary_path(), "partial");
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->last_reserved(), 0U);
  EXPECT_FALSE(file_system.contents(temporary_path()).has_value());
}

TEST(StreamEpochStore, EpochsNeverWrap) {
  MemoryFileSystem file_system;
  ASSERT_NE(open_store(file_system), nullptr);
  file_system.overwrite(record_path(), bytes_of(encoded(kMax)));
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto next = store->next_epoch(1);
  ASSERT_FALSE(next.has_value());
  EXPECT_EQ(next.error().code, ErrorCode::sequence_exhausted);
  EXPECT_FALSE(store->reserve(kMax).has_value());
}

TEST(StreamEpochStore, AnEmptyDirectoryNameIsRejected) {
  MemoryFileSystem file_system;
  const auto opened = StreamEpochStore::open("", file_system);
  ASSERT_FALSE(opened.has_value());
  EXPECT_EQ(opened.error().code, ErrorCode::invalid_argument);
}

}  // namespace
}  // namespace agentforge::sensor::delivery
