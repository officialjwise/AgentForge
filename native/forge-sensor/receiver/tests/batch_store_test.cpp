#include "agentforge/sensor/receiver/batch_store.hpp"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/digest.hpp"
#include "agentforge/sensor/transport/stream_tracker.hpp"
#include "memory_file_system.hpp"
#include "receiver_test_support.hpp"

namespace agentforge::sensor::receiver {
namespace {

using spool::Bytes;
using spool::testing::CrashMode;
using spool::testing::MemoryFileSystem;
using testing::make_batch;
using testing::payload_of;
using testing::test_stream;
using transport::AckReason;
using transport::AckStatus;

const std::string kCollectorDirectory = "/state/collectors/c_collector-1";
const std::string kSegment1 = kCollectorDirectory + "/log-0000000001.afrl";
const std::string kSegment2 = kCollectorDirectory + "/log-0000000002.afrl";

StoreOptions store_options() {
  StoreOptions options;
  options.directory = "/state";
  return options;
}

std::unique_ptr<BatchStore> open_store(MemoryFileSystem& file_system,
                                       const StoreOptions& options = store_options()) {
  auto store = BatchStore::open(options, file_system);
  EXPECT_TRUE(store) << (store ? std::string() : store.error().message);
  return store ? std::move(store).value() : nullptr;
}

StoreDecision submit(BatchStore& store, const transport::BatchV1& batch) {
  return store.submit(batch, payload_of(batch));
}

void write_file(MemoryFileSystem& file_system, const std::string& path, const Bytes& bytes) {
  auto file = file_system.create_file(path, spool::CreateMode::truncate);
  ASSERT_TRUE(file);
  ASSERT_TRUE(file.value()->append(bytes));
  ASSERT_TRUE(file.value()->sync());
  ASSERT_TRUE(file.value()->close());
}

Bytes header_bytes() {
  Bytes header(kLogMagic.begin(), kLogMagic.end());
  header.insert(header.end(), {0x00, 0x01, 0x00, 0x00});
  return header;
}

std::uint64_t entry_size(const transport::BatchV1& batch) {
  return kLogEntryOverheadBytes + payload_of(batch).size();
}

TEST(BatchStore, StoresBatchesDurablyAndRecoversTheirRanges) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  const auto first = make_batch(stream, 1, 3);
  const auto second = make_batch(stream, 4, 6);

  const auto accepted = submit(*store, first);
  EXPECT_EQ(accepted.status, AckStatus::accepted);
  EXPECT_FALSE(accepted.reason.has_value());
  EXPECT_EQ(accepted.highest_contiguous, std::optional<std::uint64_t>(3));
  EXPECT_EQ(accepted.bytes_written, kLogHeaderBytes + entry_size(first));
  const auto next = submit(*store, second);
  EXPECT_EQ(next.status, AckStatus::accepted);
  EXPECT_EQ(next.highest_contiguous, std::optional<std::uint64_t>(6));
  EXPECT_EQ(next.bytes_written, entry_size(second));

  const auto duplicate = submit(*store, first);
  EXPECT_EQ(duplicate.status, AckStatus::duplicate);
  EXPECT_EQ(duplicate.bytes_written, 0U);
  // Partly held (5 and 6) and partly new (7 and 8). A range held in full is a duplicate instead.
  const auto overlap = submit(*store, make_batch(stream, 5, 8));
  EXPECT_EQ(overlap.status, AckStatus::rejected);
  EXPECT_EQ(overlap.reason, std::optional<AckReason>(AckReason::sequence_overlap));
  EXPECT_EQ(overlap.highest_contiguous, std::optional<std::uint64_t>(6));
  EXPECT_EQ(store->stats().batches_stored, 2U);
  EXPECT_EQ(store->stats().segments_created, 1U);

  store.reset();
  file_system.crash(CrashMode::lose_volatile);
  store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const StoreRecovery& recovery = store->recovery();
  EXPECT_EQ(recovery.collectors, 1U);
  EXPECT_EQ(recovery.segments, 1U);
  EXPECT_EQ(recovery.entries, 2U);
  EXPECT_EQ(recovery.bytes, kLogHeaderBytes + entry_size(first) + entry_size(second));
  EXPECT_EQ(recovery.torn_entries_truncated, 0U);
  EXPECT_EQ(store->highest_contiguous(stream), std::optional<std::uint64_t>(6));
  EXPECT_EQ(submit(*store, second).status, AckStatus::duplicate);
  EXPECT_EQ(store->stats().batches_stored, 0U);
}

TEST(BatchStore, AnEntryHoldsThePayloadExactlyAsReceived) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto batch = make_batch(test_stream(), 1, 2);
  const std::string payload = payload_of(batch);
  ASSERT_EQ(store->submit(batch, payload).status, AckStatus::accepted);

  const auto stored = file_system.contents(kSegment1);
  ASSERT_TRUE(stored.has_value());
  const Bytes& bytes = *stored;
  ASSERT_EQ(bytes.size(), kLogHeaderBytes + kLogEntryOverheadBytes + payload.size());
  EXPECT_EQ(Bytes(bytes.begin(), bytes.begin() + 12), header_bytes());
  const std::uint32_t length = (std::uint32_t{bytes[12]} << 24U) |
                               (std::uint32_t{bytes[13]} << 16U) |
                               (std::uint32_t{bytes[14]} << 8U) | std::uint32_t{bytes[15]};
  EXPECT_EQ(length, payload.size());
  EXPECT_EQ(std::string(bytes.begin() + 16, bytes.begin() + 16 + static_cast<long>(payload.size())),
            payload);
  std::string material = "agentforge.sensor.receiver.log-entry.v1";
  material.push_back('\0');
  material += payload;
  const auto expected = sha256_bytes(material);
  ASSERT_TRUE(expected);
  std::string stored_hex = "sha256:";
  for (auto it = bytes.end() - 32; it != bytes.end(); ++it) {
    constexpr std::string_view kHex = "0123456789abcdef";
    stored_hex.push_back(kHex[*it >> 4U]);
    stored_hex.push_back(kHex[*it & 0x0FU]);
  }
  EXPECT_EQ(stored_hex, expected.value());
  const auto directory = file_system.status(kCollectorDirectory);
  ASSERT_TRUE(directory);
  EXPECT_EQ(directory.value().permissions, 0700U);
  const auto segment = file_system.status(kSegment1);
  ASSERT_TRUE(segment);
  EXPECT_EQ(segment.value().permissions, 0600U);
}

TEST(BatchStore, RecoveryTruncatesATornFinalEntry) {
  for (const std::size_t torn_bytes : {std::size_t{2}, std::size_t{4}, std::size_t{40}}) {
    MemoryFileSystem file_system;
    auto store = open_store(file_system);
    ASSERT_NE(store, nullptr);
    const auto stream = test_stream();
    ASSERT_EQ(submit(*store, make_batch(stream, 1, 3)).status, AckStatus::accepted);
    ASSERT_EQ(submit(*store, make_batch(stream, 4, 6)).status, AckStatus::accepted);
    store.reset();
    Bytes bytes = file_system.contents(kSegment1).value();
    const std::size_t valid = bytes.size();
    // A crash in the middle of a third append: a length field (of a 200-byte payload) and part
    // of the payload, or only part of the length field.
    const Bytes partial{0x00, 0x00, 0x00, 0xC8};
    for (std::size_t index = 0; index < torn_bytes; ++index) {
      bytes.push_back(index < partial.size() ? partial[index] : std::uint8_t{'{'});
    }
    file_system.overwrite(kSegment1, bytes);

    store = open_store(file_system);
    ASSERT_NE(store, nullptr);
    EXPECT_EQ(store->recovery().torn_entries_truncated, 1U) << torn_bytes;
    EXPECT_EQ(store->recovery().entries, 2U);
    EXPECT_EQ(file_system.contents(kSegment1)->size(), valid);
    EXPECT_FALSE(file_system.contents(kSegment1 + ".tmp").has_value());
    EXPECT_EQ(store->highest_contiguous(stream), std::optional<std::uint64_t>(6));
    EXPECT_EQ(submit(*store, make_batch(stream, 7, 9)).status, AckStatus::accepted);
  }
}

TEST(BatchStore, RecoveryTruncatesAZeroFilledTail) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  ASSERT_EQ(submit(*store, make_batch(test_stream(), 1, 3)).status, AckStatus::accepted);
  store.reset();
  Bytes bytes = file_system.contents(kSegment1).value();
  const std::size_t valid = bytes.size();
  bytes.resize(valid + 4096, 0);
  file_system.overwrite(kSegment1, bytes);
  store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->recovery().torn_entries_truncated, 1U);
  EXPECT_EQ(file_system.contents(kSegment1)->size(), valid);
}

TEST(BatchStore, AFailedAppendAbandonsItsSegmentAndRecoveryTruncatesTheTornEntry) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  const auto second = make_batch(stream, 4, 6);
  ASSERT_EQ(submit(*store, make_batch(stream, 1, 3)).status, AckStatus::accepted);
  // The next append writes half its bytes durably, then fails (a device error mid-write).
  file_system.fail_once(file_system.mutating_operations(), /*torn_append=*/true);
  const auto failed = submit(*store, second);
  EXPECT_EQ(failed.status, AckStatus::rejected);
  EXPECT_EQ(failed.reason, std::optional<AckReason>(AckReason::storage_unavailable));
  EXPECT_EQ(failed.highest_contiguous, std::optional<std::uint64_t>(3));
  EXPECT_EQ(store->stats().storage_failures, 1U);
  // The resend goes to a new segment, never after the torn entry.
  EXPECT_EQ(submit(*store, second).status, AckStatus::accepted);
  EXPECT_EQ(store->stats().segments_created, 2U);

  store.reset();
  file_system.crash(CrashMode::lose_volatile);
  store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->recovery().torn_entries_truncated, 1U);
  EXPECT_EQ(store->recovery().segments, 2U);
  EXPECT_EQ(store->recovery().entries, 2U);
  EXPECT_EQ(store->highest_contiguous(stream), std::optional<std::uint64_t>(6));
}

// DC-SEN-027: HELLO_ACK reports the store's highest_contiguous_sequence, and the collector trims
// every spooled batch at or below it. So after a crash at any point, with any device failure from
// any operation on, the recovered coverage is never below what an accepted (durable) ACK reported
// before the crash, and never above what was submitted: coverage survives the receiver crashing,
// and never names a batch that was not made durable.
TEST(BatchStore, RecoveredCoverageIsNeverBelowAcknowledgedNorAboveSubmitted) {
  const auto stream = test_stream();
  constexpr std::uint64_t kBatches = 6;
  // Every crash point while six batches are submitted, each with both crash modes and a device
  // that fails (torn or not) from that operation on.
  MemoryFileSystem probe;
  std::size_t operations = 0;
  {
    auto store = open_store(probe);
    ASSERT_NE(store, nullptr);
    for (std::uint64_t index = 0; index < kBatches; ++index) {
      ASSERT_EQ(submit(*store, make_batch(stream, 3 * index + 1, 3 * index + 3)).status,
                AckStatus::accepted);
    }
    operations = probe.mutating_operations();
  }
  std::size_t checked = 0;
  for (std::size_t failing = 0; failing <= operations; ++failing) {
    for (const bool torn : {false, true}) {
      for (const CrashMode mode : {CrashMode::lose_volatile, CrashMode::keep_volatile}) {
        MemoryFileSystem file_system;
        std::optional<std::uint64_t> acknowledged;
        std::uint64_t submitted = 0;
        {
          auto store = open_store(file_system);
          ASSERT_NE(store, nullptr);
          file_system.fail_from(failing, torn);
          for (std::uint64_t index = 0; index < kBatches; ++index) {
            submitted = 3 * index + 3;
            const auto decision = submit(*store, make_batch(stream, 3 * index + 1, submitted));
            if (decision.status == AckStatus::accepted) {
              acknowledged = decision.highest_contiguous;
            }
          }
        }
        file_system.crash(mode);
        file_system.stop_failing();
        auto store = BatchStore::open(store_options(), file_system);
        ASSERT_TRUE(store) << "failing " << failing << ": " << store.error().message;
        const auto recovered = store.value()->highest_contiguous(stream);
        if (acknowledged.has_value()) {
          ASSERT_TRUE(recovered.has_value()) << "failing " << failing;
          EXPECT_GE(*recovered, *acknowledged) << "failing " << failing << " torn " << torn;
        }
        if (recovered.has_value()) {
          EXPECT_LE(*recovered, submitted) << "failing " << failing;
          EXPECT_EQ(*recovered % 3, 0U) << "coverage ends at a batch boundary";
        }
        ++checked;
      }
    }
  }
  EXPECT_EQ(checked, (operations + 1) * 4);
}

TEST(BatchStore, AnFsyncFailureWhoseDataReachedTheDiskGivesADuplicateEntry) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  const auto second = make_batch(stream, 4, 6);
  ASSERT_EQ(submit(*store, make_batch(stream, 1, 3)).status, AckStatus::accepted);
  // The append succeeds; its fsync reports failure.
  file_system.fail_once(file_system.mutating_operations() + 1);
  EXPECT_EQ(submit(*store, second).reason,
            std::optional<AckReason>(AckReason::storage_unavailable));
  EXPECT_EQ(submit(*store, second).status, AckStatus::accepted);

  store.reset();
  // The kernel wrote the data after all.
  file_system.crash(CrashMode::keep_volatile);
  store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->recovery().entries, 3U);
  EXPECT_EQ(store->recovery().duplicate_entries, 1U);
  EXPECT_EQ(store->recovery().torn_entries_truncated, 0U);
  EXPECT_EQ(store->highest_contiguous(stream), std::optional<std::uint64_t>(6));
}

TEST(BatchStore, AStorageFailureRecordsNothing) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  const auto batch = make_batch(stream, 1, 3);
  file_system.fail_from(file_system.mutating_operations());
  const auto failed = submit(*store, batch);
  EXPECT_EQ(failed.status, AckStatus::rejected);
  EXPECT_EQ(failed.reason, std::optional<AckReason>(AckReason::storage_unavailable));
  EXPECT_EQ(failed.highest_contiguous, std::nullopt);
  EXPECT_EQ(store->highest_contiguous(stream), std::nullopt);
  EXPECT_EQ(store->stats().storage_failures, 1U);
  file_system.stop_failing();
  EXPECT_EQ(submit(*store, batch).status, AckStatus::accepted);
  EXPECT_EQ(store->highest_contiguous(stream), std::optional<std::uint64_t>(3));
}

TEST(BatchStore, DamageOtherThanATornTailFailsClosed) {
  const auto damaged_open = [](const std::function<void(Bytes&)>& damage) {
    MemoryFileSystem file_system;
    auto store = open_store(file_system);
    EXPECT_NE(store, nullptr);
    EXPECT_EQ(submit(*store, make_batch(test_stream(), 1, 3)).status, AckStatus::accepted);
    EXPECT_EQ(submit(*store, make_batch(test_stream(), 4, 6)).status, AckStatus::accepted);
    store.reset();
    Bytes bytes = file_system.contents(kSegment1).value();
    damage(bytes);
    file_system.overwrite(kSegment1, bytes);
    auto reopened = BatchStore::open(store_options(), file_system);
    EXPECT_FALSE(reopened);
    const bool untouched = file_system.contents(kSegment1) == std::optional<Bytes>(bytes);
    EXPECT_TRUE(untouched) << "a damaged segment is left as it is";
    return reopened ? ErrorCode::internal_error : reopened.error().code;
  };
  // A changed payload byte of the first (not final) entry, and of the final entry.
  EXPECT_EQ(damaged_open([](Bytes& bytes) { bytes[20] ^= 0x01U; }), ErrorCode::invalid_state);
  EXPECT_EQ(damaged_open([](Bytes& bytes) { bytes[bytes.size() - 40] ^= 0x01U; }),
            ErrorCode::invalid_state);
  // A changed checksum byte.
  EXPECT_EQ(damaged_open([](Bytes& bytes) { bytes.back() ^= 0x80U; }), ErrorCode::invalid_state);
  // Another magic, another format version.
  EXPECT_EQ(damaged_open([](Bytes& bytes) { bytes[0] = 'X'; }), ErrorCode::invalid_state);
  EXPECT_EQ(damaged_open([](Bytes& bytes) { bytes[9] = 2; }), ErrorCode::invalid_state);
  // An impossible length in the middle of the file.
  EXPECT_EQ(damaged_open([](Bytes& bytes) { bytes[12] = 0xFF; }), ErrorCode::invalid_state);
  EXPECT_EQ(damaged_open([](Bytes& bytes) {
              bytes[12] = 0;
              bytes[13] = 0;
              bytes[14] = 0;
              bytes[15] = 0;
            }),
            ErrorCode::invalid_state);
}

TEST(BatchStore, AnEntryThatIsNotAValidBatchOfItsCollectorFailsClosed) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  // An entry of collector-2 placed in collector-1's log.
  ASSERT_EQ(submit(*store, make_batch(test_stream(1, "collector-2"), 1, 1)).status,
            AckStatus::accepted);
  store.reset();
  const auto foreign = file_system.contents("/state/collectors/c_collector-2/log-0000000001.afrl");
  ASSERT_TRUE(foreign.has_value());
  ASSERT_TRUE(file_system.create_private_directory(kCollectorDirectory));
  write_file(file_system, kSegment1, *foreign);
  auto reopened = BatchStore::open(store_options(), file_system);
  ASSERT_FALSE(reopened);
  EXPECT_EQ(reopened.error().code, ErrorCode::invalid_state);
}

TEST(BatchStore, AStateDirectoryThatIsNotPrivateFailsClosed) {
  const auto open_with = [](const std::function<void(MemoryFileSystem&)>& change) {
    MemoryFileSystem file_system;
    {
      auto store = open_store(file_system);
      EXPECT_NE(store, nullptr);
      EXPECT_EQ(submit(*store, make_batch(test_stream(), 1, 1)).status, AckStatus::accepted);
    }
    change(file_system);
    auto reopened = BatchStore::open(store_options(), file_system);
    EXPECT_FALSE(reopened);
    return reopened ? ErrorCode::internal_error : reopened.error().code;
  };
  EXPECT_EQ(open_with([](MemoryFileSystem& fs) { fs.set_permissions("/state", 0755); }),
            ErrorCode::invalid_state);
  EXPECT_EQ(open_with([](MemoryFileSystem& fs) { fs.set_owned_by_process_user("/state", false); }),
            ErrorCode::invalid_state);
  EXPECT_EQ(open_with([](MemoryFileSystem& fs) { fs.set_permissions("/state/collectors", 0750); }),
            ErrorCode::invalid_state);
  EXPECT_EQ(open_with([](MemoryFileSystem& fs) { fs.set_permissions(kCollectorDirectory, 0701); }),
            ErrorCode::invalid_state);
  EXPECT_EQ(open_with([](MemoryFileSystem& fs) { fs.set_permissions(kSegment1, 0644); }),
            ErrorCode::invalid_state);
  EXPECT_EQ(open_with([](MemoryFileSystem& fs) { fs.set_owned_by_process_user(kSegment1, false); }),
            ErrorCode::invalid_state);
}

TEST(BatchStore, UnexpectedEntriesInTheLogFailClosedButTheRootMayHoldOtherFiles) {
  const auto open_with = [](const std::function<void(MemoryFileSystem&)>& change) {
    MemoryFileSystem file_system;
    {
      auto store = open_store(file_system);
      EXPECT_NE(store, nullptr);
      EXPECT_EQ(submit(*store, make_batch(test_stream(), 1, 1)).status, AckStatus::accepted);
    }
    change(file_system);
    return BatchStore::open(store_options(), file_system).has_value();
  };
  EXPECT_FALSE(open_with([](MemoryFileSystem& fs) {
    write_file(fs, kCollectorDirectory + "/notes.txt", Bytes{'x'});
  }));
  EXPECT_FALSE(open_with([](MemoryFileSystem& fs) {
    write_file(fs, kCollectorDirectory + "/log-0000000000.afrl", header_bytes());
  }));
  EXPECT_FALSE(open_with([](MemoryFileSystem& fs) {
    EXPECT_TRUE(fs.create_private_directory("/state/collectors/other"));
  }));
  EXPECT_FALSE(open_with([](MemoryFileSystem& fs) {
    EXPECT_TRUE(fs.create_private_directory("/state/collectors/c_bad id"));
  }));
  EXPECT_FALSE(open_with(
      [](MemoryFileSystem& fs) { write_file(fs, "/state/collectors/c_file", Bytes{'x'}); }));
  EXPECT_TRUE(open_with(
      [](MemoryFileSystem& fs) { write_file(fs, "/state/summary.json", Bytes{'{', '}'}); }));
}

TEST(BatchStore, SegmentsWithoutEntriesAndTemporaryFilesAreRemoved) {
  MemoryFileSystem file_system;
  ASSERT_TRUE(file_system.create_private_directory("/state"));
  ASSERT_TRUE(file_system.create_private_directory("/state/collectors"));
  ASSERT_TRUE(file_system.create_private_directory(kCollectorDirectory));
  const Bytes header = header_bytes();
  write_file(file_system, kSegment1, Bytes(header.begin(), header.begin() + 5));
  write_file(file_system, kSegment2, header);
  write_file(file_system, kCollectorDirectory + "/log-0000000003.afrl.tmp", Bytes{1, 2, 3});
  write_file(file_system, "/state/stream-state.json.tmp", Bytes{'{'});

  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->recovery().empty_segments_removed, 2U);
  EXPECT_EQ(store->recovery().temporary_files_removed, 2U);
  EXPECT_EQ(store->recovery().segments, 0U);
  EXPECT_EQ(store->recovery().collectors, 1U);
  EXPECT_FALSE(file_system.contents(kSegment1).has_value());
  EXPECT_FALSE(file_system.contents(kSegment2).has_value());
  EXPECT_FALSE(file_system.contents("/state/stream-state.json.tmp").has_value());
  // Numbering continues after the highest number found.
  ASSERT_EQ(submit(*store, make_batch(test_stream(), 1, 1)).status, AckStatus::accepted);
  EXPECT_TRUE(file_system.contents(kCollectorDirectory + "/log-0000000003.afrl").has_value());

  // A cut-short header that is not a prefix of the header is damage, not a crash.
  MemoryFileSystem damaged;
  ASSERT_TRUE(damaged.create_private_directory("/state"));
  ASSERT_TRUE(damaged.create_private_directory("/state/collectors"));
  ASSERT_TRUE(damaged.create_private_directory(kCollectorDirectory));
  write_file(damaged, kSegment1, Bytes{'X', 'Y', 'Z'});
  EXPECT_FALSE(BatchStore::open(store_options(), damaged));
}

TEST(BatchStore, TheCollectorLimitRejectsWithARetryableReason) {
  MemoryFileSystem file_system;
  StoreOptions options = store_options();
  options.max_collector_bytes = kMinLogSegmentBytes;
  auto store = open_store(file_system, options);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  // About 300 KiB per batch: three fit in the limit, the fourth does not.
  for (std::uint64_t index = 0; index < 3; ++index) {
    EXPECT_EQ(submit(*store, make_batch(stream, index + 1, index + 1, 300'000)).status,
              AckStatus::accepted);
  }
  const auto full = submit(*store, make_batch(stream, 4, 4, 300'000));
  EXPECT_EQ(full.status, AckStatus::rejected);
  EXPECT_EQ(full.reason, std::optional<AckReason>(AckReason::storage_unavailable));
  EXPECT_TRUE(transport::is_retryable(AckReason::storage_unavailable));
  EXPECT_EQ(store->stats().capacity_rejections, 1U);
  EXPECT_EQ(store->stats().storage_failures, 0U);
  EXPECT_EQ(store->highest_contiguous(stream), std::optional<std::uint64_t>(3));

  // The limit counts what earlier runs stored.
  store.reset();
  store = open_store(file_system, options);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(submit(*store, make_batch(stream, 4, 4, 300'000)).reason,
            std::optional<AckReason>(AckReason::storage_unavailable));
  EXPECT_EQ(submit(*store, make_batch(stream, 4, 4)).status, AckStatus::accepted);
}

TEST(BatchStore, SegmentsRotateAtTheSegmentLimit) {
  MemoryFileSystem file_system;
  StoreOptions options = store_options();
  options.max_segment_bytes = kMinLogSegmentBytes;
  auto store = open_store(file_system, options);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  for (std::uint64_t index = 0; index < 4; ++index) {
    EXPECT_EQ(submit(*store, make_batch(stream, index + 1, index + 1, 300'000)).status,
              AckStatus::accepted);
  }
  EXPECT_EQ(store->stats().segments_created, 2U);
  EXPECT_LE(file_system.contents(kSegment1)->size(), kMinLogSegmentBytes);
  store.reset();
  store = open_store(file_system, options);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->recovery().segments, 2U);
  EXPECT_EQ(store->recovery().entries, 4U);
  EXPECT_EQ(store->highest_contiguous(stream), std::optional<std::uint64_t>(4));
}

TEST(BatchStore, WritesTheStreamStateForInspection) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  ASSERT_EQ(submit(*store, make_batch(stream, 1, 3)).status, AckStatus::accepted);
  ASSERT_EQ(submit(*store, make_batch(stream, 7, 9)).status, AckStatus::accepted);
  ASSERT_TRUE(store->write_stream_state());
  const auto written = file_system.contents("/state/stream-state.json");
  ASSERT_TRUE(written.has_value());
  EXPECT_FALSE(file_system.contents("/state/stream-state.json.tmp").has_value());
  auto tracker = transport::StreamTracker::from_json(std::string(written->begin(), written->end()),
                                                     transport::StreamTrackerOptions{});
  ASSERT_TRUE(tracker);
  EXPECT_EQ(tracker.value().highest_contiguous(stream), std::optional<std::uint64_t>(3));
  EXPECT_EQ(tracker.value().range_count(stream), 1U);
  // Never read back: a damaged file does not affect the next open.
  file_system.overwrite("/state/stream-state.json", Bytes{'x'});
  store.reset();
  store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->highest_contiguous(stream), std::optional<std::uint64_t>(3));
}

TEST(BatchStore, ConcurrentSubmitsStoreEachRangeOnce) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  std::vector<transport::BatchV1> batches;
  std::vector<std::string> payloads;
  for (std::uint64_t index = 0; index < 50; ++index) {
    batches.push_back(make_batch(stream, 2 * index + 1, 2 * index + 2));
    payloads.push_back(payload_of(batches.back()));
  }
  std::atomic<std::uint64_t> accepted{0};
  std::atomic<std::uint64_t> duplicates{0};
  constexpr int kThreads = 4;
  std::vector<std::thread> threads;
  threads.reserve(kThreads);
  for (int thread = 0; thread < kThreads; ++thread) {
    threads.emplace_back([&] {
      for (std::size_t index = 0; index < batches.size(); ++index) {
        const auto decision = store->submit(batches[index], payloads[index]);
        (decision.status == AckStatus::accepted ? accepted : duplicates).fetch_add(1);
      }
    });
  }
  for (auto& thread : threads) {
    thread.join();
  }
  EXPECT_EQ(accepted.load(), 50U);
  EXPECT_EQ(duplicates.load(), 150U);
  store.reset();
  store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->recovery().entries, 50U);
  EXPECT_EQ(store->recovery().duplicate_entries, 0U);
  EXPECT_EQ(store->highest_contiguous(stream), std::optional<std::uint64_t>(100));
}

TEST(BatchStore, KeepsCollectorsAndStreamsApart) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto first = test_stream(1);
  const auto second_epoch = test_stream(2);
  const auto other = test_stream(1, "collector-2");
  ASSERT_EQ(submit(*store, make_batch(first, 1, 5)).status, AckStatus::accepted);
  ASSERT_EQ(submit(*store, make_batch(second_epoch, 1, 2)).status, AckStatus::accepted);
  ASSERT_EQ(submit(*store, make_batch(other, 1, 9)).status, AckStatus::accepted);
  store.reset();
  store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->recovery().collectors, 2U);
  EXPECT_EQ(store->highest_contiguous(first), std::optional<std::uint64_t>(5));
  EXPECT_EQ(store->highest_contiguous(second_epoch), std::optional<std::uint64_t>(2));
  EXPECT_EQ(store->highest_contiguous(other), std::optional<std::uint64_t>(9));
}

TEST(BatchStore, ReplayCountsEntriesTheTrackerNoLongerAccepts) {
  MemoryFileSystem file_system;
  {
    auto store = open_store(file_system);
    ASSERT_NE(store, nullptr);
    ASSERT_EQ(submit(*store, make_batch(test_stream(1), 1, 1)).status, AckStatus::accepted);
    ASSERT_EQ(submit(*store, make_batch(test_stream(2), 1, 1)).status, AckStatus::accepted);
  }
  StoreOptions options = store_options();
  options.tracker.max_streams = 1;
  auto store = open_store(file_system, options);
  ASSERT_NE(store, nullptr);
  EXPECT_EQ(store->recovery().entries, 2U);
  EXPECT_EQ(store->recovery().replay_rejected_entries, 1U);
}

TEST(BatchStore, RejectsInvalidOptions) {
  MemoryFileSystem file_system;
  StoreOptions empty;
  EXPECT_EQ(BatchStore::open(empty, file_system).error().code, ErrorCode::invalid_argument);
  StoreOptions small = store_options();
  small.max_segment_bytes = kMinLogSegmentBytes - 1;
  EXPECT_EQ(BatchStore::open(small, file_system).error().code, ErrorCode::invalid_argument);
  StoreOptions tiny = store_options();
  tiny.max_collector_bytes = 1;
  EXPECT_EQ(BatchStore::open(tiny, file_system).error().code, ErrorCode::invalid_argument);
  StoreOptions tracker = store_options();
  tracker.tracker.max_streams = 0;
  EXPECT_EQ(BatchStore::open(tracker, file_system).error().code, ErrorCode::invalid_argument);
}

TEST(BatchStore, ATrailingSlashNamesTheSameDirectory) {
  MemoryFileSystem file_system;
  StoreOptions options = store_options();
  options.directory = "/state/";
  auto store = open_store(file_system, options);
  ASSERT_NE(store, nullptr);
  ASSERT_EQ(submit(*store, make_batch(test_stream(), 1, 1)).status, AckStatus::accepted);
  EXPECT_TRUE(file_system.contents(kSegment1).has_value());
}

}  // namespace
}  // namespace agentforge::sensor::receiver
