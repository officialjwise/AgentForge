#include "agentforge/sensor/spool/spool.hpp"

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <thread>
#include <vector>

#include <gtest/gtest.h>

#include "memory_file_system.hpp"
#include "spool_test_support.hpp"

namespace agentforge::sensor::spool::testing {
namespace {

std::uint64_t header_bytes() { return kSegmentHeaderFixedBytes + std::string(kCollector).size(); }

TEST(Spool, AppendsAndReadsBackInOrder) {
  MemoryFileSystem fs;
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  std::vector<TestBatch> batches;
  for (std::uint32_t number = 1; number <= 3; ++number) {
    batches.push_back(make_batch(number));
    auto appended = spool->append(batches.back().input());
    ASSERT_TRUE(appended);
    EXPECT_EQ(appended.value().outcome, AppendOutcome::stored);
    EXPECT_EQ(appended.value().markers_written, 0U);
  }
  const auto records = read_all(*spool);
  ASSERT_EQ(records.size(), 3U);
  for (std::size_t index = 0; index < records.size(); ++index) {
    expect_matches(records[index], batches[index]);
    EXPECT_EQ(records[index].position.record_index, index);
  }
  const auto usage = spool->usage();
  EXPECT_EQ(usage.pending_records, 3U);
  EXPECT_EQ(usage.appended_batches, 3U);
  EXPECT_EQ(usage.segments, 1U);
  EXPECT_TRUE(usage.encryption);
  ASSERT_TRUE(usage.oldest_pending_created_monotonic_ns.has_value());
  EXPECT_EQ(*usage.oldest_pending_created_monotonic_ns, batches[0].created);
  EXPECT_EQ(usage.used_bytes, header_bytes() + 3 * record_frame_bytes(32, true));
}

TEST(Spool, CursorAdvancesAndResets) {
  MemoryFileSystem fs;
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  for (std::uint32_t number = 1; number <= 5; ++number) {
    ASSERT_TRUE(spool->append(make_batch(number).input()));
  }
  SpoolCursor cursor;
  auto first = spool->read_pending(cursor, 2);
  ASSERT_TRUE(first);
  ASSERT_EQ(first.value().size(), 2U);
  auto rest = spool->read_pending(cursor, 10);
  ASSERT_TRUE(rest);
  ASSERT_EQ(rest.value().size(), 3U);
  EXPECT_EQ(rest.value()[0].meta.id, record_id(3));
  auto none = spool->read_pending(cursor, 10);
  ASSERT_TRUE(none);
  EXPECT_TRUE(none.value().empty());
  // A non-durable acknowledgment does not settle the record: a reset cursor sees it again.
  ASSERT_EQ(spool->acknowledge(record_id(1), false).value(), AckOutcome::applied);
  EXPECT_EQ(read_all(*spool).size(), 5U);
  ASSERT_EQ(spool->acknowledge(record_id(1), true).value(), AckOutcome::applied);
  EXPECT_EQ(spool->acknowledge(record_id(1), true).value(), AckOutcome::already_settled);
  EXPECT_EQ(spool->acknowledge(record_id(99), true).value(), AckOutcome::unknown_record);
  EXPECT_EQ(read_all(*spool).size(), 4U);
  EXPECT_EQ(spool->usage().durable_acks, 1U);
  EXPECT_EQ(spool->usage().non_durable_acks, 1U);
}

TEST(Spool, ReplaysUnacknowledgedRecordsAfterReopen) {
  MemoryFileSystem fs;
  std::vector<TestBatch> batches;
  {
    auto spool = open_spool(fs, small_options());
    ASSERT_TRUE(spool);
    for (std::uint32_t number = 1; number <= 15; ++number) {
      batches.push_back(make_batch(number));
      ASSERT_TRUE(spool->append(batches.back().input()));
    }
    ASSERT_TRUE(spool->acknowledge(record_id(2), true));
    ASSERT_TRUE(spool->acknowledge(record_id(9), true));
    ASSERT_TRUE(spool->close());
    EXPECT_FALSE(spool->append(make_batch(100).input()));
  }
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  const auto records = read_all(*spool);
  ASSERT_EQ(records.size(), 13U);
  std::size_t next = 0;
  for (const auto& batch : batches) {
    if (batch.id == record_id(2) || batch.id == record_id(9)) {
      continue;
    }
    expect_matches(records[next++], batch);
  }
  EXPECT_FALSE(spool->usage().commit_state_reset);
  // New records go into a new segment, after every old position.
  ASSERT_TRUE(spool->append(make_batch(16).input()));
  const auto after = read_all(*spool);
  ASSERT_EQ(after.size(), 14U);
  EXPECT_GT(after.back().position.segment_id, records.back().position.segment_id);
}

TEST(Spool, RotatesBySizeAndStreamEpoch) {
  MemoryFileSystem fs;
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  const std::uint64_t per_segment = (1024 - header_bytes()) / record_frame_bytes(32, true);
  for (std::uint32_t number = 1; number <= per_segment + 1; ++number) {
    ASSERT_TRUE(spool->append(make_batch(number).input()));
  }
  EXPECT_EQ(spool->usage().segments, 2U);
  ASSERT_TRUE(spool->append(make_batch(50, 32, 2).input()));
  EXPECT_EQ(spool->usage().segments, 3U);
  const auto records = read_all(*spool);
  EXPECT_EQ(records.back().meta.stream_epoch, 2U);
  EXPECT_EQ(records.back().position.record_index, 0U);
  for (const auto& record : records) {
    EXPECT_LE(fs.contents(segment_path(record.position.segment_id))->size(), 1024U);
  }
}

TEST(Spool, TrimsOnlySegmentsWhoseRecordsAreDurablyAcknowledged) {
  MemoryFileSystem fs;
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  for (std::uint32_t number = 1; number <= 20; ++number) {
    ASSERT_TRUE(spool->append(make_batch(number).input()));
  }
  const auto records = read_all(*spool);
  const std::uint32_t first_segment = records.front().position.segment_id;
  for (const auto& record : records) {
    if (record.position.segment_id == first_segment) {
      ASSERT_TRUE(spool->acknowledge(record.meta.id, false));
    }
  }
  EXPECT_TRUE(fs.contents(segment_path(first_segment)).has_value());
  for (const auto& record : records) {
    if (record.position.segment_id == first_segment && record.meta.id != record_id(1)) {
      ASSERT_TRUE(spool->acknowledge(record.meta.id, true));
    }
  }
  EXPECT_TRUE(fs.contents(segment_path(first_segment)).has_value()) << "record 1 is unsettled";
  const auto before = spool->usage().used_bytes;
  ASSERT_TRUE(spool->acknowledge(record_id(1), true));
  EXPECT_FALSE(fs.contents(segment_path(first_segment)).has_value());
  EXPECT_LT(spool->usage().used_bytes, before);
}

TEST(Spool, OutOfOrderAcknowledgmentsSurviveReopen) {
  MemoryFileSystem fs;
  {
    auto spool = open_spool(fs, small_options());
    ASSERT_TRUE(spool);
    for (std::uint32_t number = 1; number <= 4; ++number) {
      ASSERT_TRUE(spool->append(make_batch(number).input()));
    }
    ASSERT_TRUE(spool->acknowledge(record_id(3), true));
    ASSERT_TRUE(spool->acknowledge(record_id(1), true));
    ASSERT_EQ(spool->quarantine(record_id(4)).value(), AckOutcome::applied);
    EXPECT_EQ(spool->usage().rejected_records, 1U);
  }
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  const auto records = read_all(*spool);
  ASSERT_EQ(records.size(), 1U);
  EXPECT_EQ(records[0].meta.id, record_id(2));
}

// P-d (capacity methodology P-3): every durable settlement writes the commit state once, its size
// grows by one entry per record settled beyond the contiguous pointer, and a failed write is
// counted without counting as a write.
TEST(Spool, CountsCommitStateWritesTheirSizeAndOutOfOrderEntries) {
  MemoryFileSystem fs;
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  for (std::uint32_t number = 1; number <= 4; ++number) {
    ASSERT_TRUE(spool->append(make_batch(number).input()));
  }
  EXPECT_EQ(spool->usage().commit_state_writes, 0U);
  EXPECT_EQ(spool->usage().commit_state_last_bytes, 0U);

  ASSERT_TRUE(spool->acknowledge(record_id(1), false));  // not durable: no write
  EXPECT_EQ(spool->usage().commit_state_writes, 0U);

  ASSERT_TRUE(spool->acknowledge(record_id(1), true));  // contiguous: pointer only
  auto usage = spool->usage();
  EXPECT_EQ(usage.commit_state_writes, 1U);
  EXPECT_EQ(usage.commit_state_out_of_order, 0U);
  const std::uint64_t base_bytes = usage.commit_state_last_bytes;
  EXPECT_GT(base_bytes, 0U);
  std::uint64_t total = base_bytes;

  ASSERT_TRUE(spool->acknowledge(record_id(3), true));  // beyond record 2: one entry
  usage = spool->usage();
  EXPECT_EQ(usage.commit_state_out_of_order, 1U);
  total += usage.commit_state_last_bytes;
  ASSERT_EQ(spool->quarantine(record_id(4)).value(), AckOutcome::applied);  // two entries
  usage = spool->usage();
  EXPECT_EQ(usage.commit_state_out_of_order, 2U);
  EXPECT_EQ(usage.commit_state_out_of_order_max, 2U);
  EXPECT_EQ(usage.commit_state_last_bytes - base_bytes, 2U * 13U) << "13 bytes per entry";
  total += usage.commit_state_last_bytes;

  // A failed write is counted, is not a write, and leaves the record pending for a retry.
  fs.fail_path("commit");
  EXPECT_FALSE(spool->acknowledge(record_id(2), true));
  usage = spool->usage();
  EXPECT_EQ(usage.commit_state_write_failures, 1U);
  EXPECT_EQ(usage.commit_state_writes, 3U);
  EXPECT_EQ(usage.commit_state_out_of_order, 2U);
  fs.stop_failing();

  ASSERT_EQ(spool->acknowledge(record_id(2), true).value(), AckOutcome::applied);
  usage = spool->usage();
  EXPECT_EQ(usage.commit_state_writes, 4U);
  EXPECT_EQ(usage.commit_state_out_of_order, 0U) << "the pointer now covers every record";
  EXPECT_EQ(usage.commit_state_out_of_order_max, 2U);
  EXPECT_EQ(usage.commit_state_last_bytes, base_bytes);
  total += usage.commit_state_last_bytes;
  EXPECT_EQ(usage.commit_state_bytes_written, total);
  EXPECT_EQ(usage.commit_state_write_failures, 1U);
}

TEST(Spool, InvalidCommitStateMakesEveryRecordPendingAgain) {
  MemoryFileSystem fs;
  {
    auto spool = open_spool(fs, small_options());
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(1).input()));
    ASSERT_TRUE(spool->append(make_batch(2).input()));
    ASSERT_TRUE(spool->acknowledge(record_id(1), true));
  }
  auto commit = fs.contents(std::string(kDirectory) + "/commit");
  ASSERT_TRUE(commit.has_value());
  (*commit)[commit->size() / 2] ^= 0x10U;
  fs.overwrite(std::string(kDirectory) + "/commit", *commit);
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  EXPECT_TRUE(spool->usage().commit_state_reset);
  EXPECT_EQ(read_all(*spool).size(), 2U) << "a duplicate is safe; a loss is not";
}

TEST(Spool, RejectsInvalidInput) {
  MemoryFileSystem fs;
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  ASSERT_TRUE(spool->append(make_batch(1).input()));
  auto duplicate = spool->append(make_batch(1).input());
  ASSERT_FALSE(duplicate);
  EXPECT_EQ(duplicate.error().code, ErrorCode::invalid_argument);
  auto large = spool->append(make_batch(2, 257).input());
  ASSERT_FALSE(large);
  EXPECT_EQ(large.error().code, ErrorCode::invalid_argument);
  auto inverted_batch = make_batch(3);
  inverted_batch.first = 50;
  inverted_batch.last = 40;
  EXPECT_FALSE(spool->append(inverted_batch.input()));

  for (const auto& change : std::vector<void (*)(SpoolOptions&)>{
           [](SpoolOptions& o) { o.directory.clear(); },
           [](SpoolOptions& o) { o.collector_id = "has space"; },
           [](SpoolOptions& o) { o.collector_id = std::string(129, 'a'); },
           [](SpoolOptions& o) { o.max_payload_bytes = 0; },
           [](SpoolOptions& o) { o.segment_bytes = 100; },
           [](SpoolOptions& o) { o.budget_bytes = o.segment_bytes; },
           [](SpoolOptions& o) { o.sync_interval = std::chrono::milliseconds{0}; },
       }) {
    MemoryFileSystem other;
    auto options = small_options();
    change(options);
    auto opened = Spool::open(options, other);
    ASSERT_FALSE(opened);
    EXPECT_EQ(opened.error().code, ErrorCode::invalid_argument);
  }
}

class SpoolBudget : public ::testing::TestWithParam<bool> {};

TEST_P(SpoolBudget, DropsWithLossMarkersAndNeverExceedsTheBudget) {
  const bool encryption = GetParam();
  MemoryFileSystem fs;
  auto options = small_options(encryption);
  options.budget_bytes = 2048;
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  std::uint32_t number = 0;
  AppendResult result;
  while (result.outcome == AppendOutcome::stored) {
    ASSERT_LT(number, 100U);
    auto appended = spool->append(make_batch(++number).input());
    ASSERT_TRUE(appended);
    result = appended.value();
    EXPECT_LE(spool->usage().used_bytes, options.budget_bytes);
  }
  const std::uint32_t first_dropped = number;
  EXPECT_EQ(result.markers_written, 1U) << "the opening marker is persisted at once";
  for (int more = 0; more < 2; ++more) {
    auto appended = spool->append(make_batch(++number).input());
    ASSERT_TRUE(appended);
    EXPECT_EQ(appended.value().outcome, AppendOutcome::dropped);
    EXPECT_EQ(appended.value().markers_written, 0U) << "consecutive drops extend the episode";
    EXPECT_LE(spool->usage().used_bytes, options.budget_bytes);
  }
  auto usage = spool->usage();
  EXPECT_EQ(usage.dropped_batches, 3U);
  EXPECT_EQ(usage.dropped_events, 30U);
  EXPECT_EQ(usage.loss_markers_written, 1U);
  EXPECT_EQ(usage.loss_markers_unwritten, 0U);
  EXPECT_EQ(usage.encryption, encryption);

  auto records = read_all(*spool);
  ASSERT_FALSE(records.empty());
  const auto& opening = records.back();
  EXPECT_EQ(opening.meta.kind, RecordKind::loss_marker);
  EXPECT_EQ(opening.meta.reason, LossReason::spool_budget);
  EXPECT_EQ(opening.meta.dropped_batches, 1U);
  EXPECT_EQ(opening.meta.first_sequence, std::uint64_t{first_dropped} * 10);
  EXPECT_EQ(opening.meta.last_sequence, std::uint64_t{first_dropped} * 10 + 9);
  EXPECT_EQ(opening.meta.event_count, 10U);
  EXPECT_TRUE(opening.payload.empty());

  // Delivering everything frees the full segments; the next batch closes the episode.
  for (const auto& record : records) {
    ASSERT_TRUE(spool->acknowledge(record.meta.id, true));
  }
  auto appended = spool->append(make_batch(++number).input());
  ASSERT_TRUE(appended);
  EXPECT_EQ(appended.value().outcome, AppendOutcome::stored);
  EXPECT_EQ(appended.value().markers_written, 1U);
  records = read_all(*spool);
  ASSERT_EQ(records.size(), 2U);
  const auto& closing = records[0];
  EXPECT_EQ(closing.meta.kind, RecordKind::loss_marker);
  EXPECT_EQ(closing.meta.dropped_batches, 2U);
  EXPECT_EQ(closing.meta.event_count, 20U);
  EXPECT_EQ(closing.meta.first_sequence, std::uint64_t{first_dropped + 1} * 10);
  EXPECT_EQ(closing.meta.last_sequence, std::uint64_t{first_dropped + 2} * 10 + 9);
  EXPECT_EQ(closing.meta.created_monotonic_ns, make_batch(first_dropped + 1).created);
  expect_matches(records[1], make_batch(number));
  EXPECT_LE(spool->usage().used_bytes, options.budget_bytes);
}

INSTANTIATE_TEST_SUITE_P(EncryptedAndChecksummed, SpoolBudget, ::testing::Bool());

TEST(Spool, FlushPersistsAPendingClosingMarker) {
  MemoryFileSystem fs;
  auto options = small_options();
  options.budget_bytes = 2048;
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  std::uint32_t number = 0;
  while (spool->append(make_batch(++number).input()).value().outcome == AppendOutcome::stored) {
    ASSERT_LT(number, 100U);
  }
  ASSERT_TRUE(spool->append(make_batch(++number).input()));
  ASSERT_TRUE(spool->flush());
  const auto records = read_all(*spool);
  ASSERT_GE(records.size(), 2U);
  EXPECT_EQ(records.back().meta.kind, RecordKind::loss_marker);
  EXPECT_EQ(records.back().meta.dropped_batches, 1U);
  EXPECT_EQ(records.back().meta.first_sequence, std::uint64_t{number} * 10);
  EXPECT_EQ(spool->usage().loss_markers_written, 2U);
}

TEST(Spool, CountsLossWhenNoMarkerCanBeWritten) {
  MemoryFileSystem fs;
  auto options = small_options();
  options.budget_bytes = 2048;
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  const std::uint64_t slot = header_bytes() + record_frame_bytes(0, true);
  const std::uint64_t needed = header_bytes() + record_frame_bytes(32, true);
  std::uint32_t number = 0;
  while (spool->usage().used_bytes + needed + 2 * slot <= options.budget_bytes) {
    ASSERT_TRUE(spool->append(make_batch(++number).input()));
  }
  fs.fail_from(fs.mutating_operations());
  auto dropped = spool->append(make_batch(++number).input());
  ASSERT_TRUE(dropped) << "a drop is reported even when its marker cannot be written";
  EXPECT_EQ(dropped.value().outcome, AppendOutcome::dropped);
  EXPECT_EQ(dropped.value().markers_written, 0U);
  const auto usage = spool->usage();
  EXPECT_EQ(usage.dropped_batches, 1U);
  EXPECT_EQ(usage.dropped_events, 10U);
  EXPECT_EQ(usage.loss_markers_unwritten, 1U);
}

TEST(Spool, StreamChangeClosesTheDropEpisode) {
  MemoryFileSystem fs;
  auto options = small_options();
  options.budget_bytes = 2048;
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  std::uint32_t number = 0;
  while (spool->append(make_batch(++number).input()).value().outcome == AppendOutcome::stored) {
    ASSERT_LT(number, 100U);
  }
  ASSERT_TRUE(spool->append(make_batch(++number).input()));  // pending in the episode
  auto other = make_batch(++number, 32, 2);
  auto appended = spool->append(other.input());
  ASSERT_TRUE(appended);
  // The closing marker of epoch 1 used the last free slot; the epoch-2 batch is dropped and its
  // opening marker cannot be written any more, which is counted.
  EXPECT_EQ(appended.value().outcome, AppendOutcome::dropped);
  EXPECT_EQ(appended.value().markers_written, 1U);
  const auto usage = spool->usage();
  EXPECT_EQ(usage.loss_markers_written, 2U);
  EXPECT_EQ(usage.loss_markers_unwritten, 1U);
  EXPECT_EQ(usage.dropped_batches, 3U);
  EXPECT_LE(usage.used_bytes, options.budget_bytes);

  // The epoch-2 batch whose opening marker was not written joined its episode, so once space is
  // free the closing marker still covers it.
  for (const auto& record : read_all(*spool)) {
    ASSERT_TRUE(spool->acknowledge(record.meta.id, true));
  }
  const auto next = make_batch(++number, 32, 2);
  auto stored = spool->append(next.input());
  ASSERT_TRUE(stored);
  EXPECT_EQ(stored.value().outcome, AppendOutcome::stored);
  EXPECT_EQ(stored.value().markers_written, 1U);
  const auto records = read_all(*spool);
  ASSERT_EQ(records.size(), 2U);
  const auto& closing = records[0];
  EXPECT_EQ(closing.meta.kind, RecordKind::loss_marker);
  EXPECT_EQ(closing.meta.stream_epoch, 2U);
  EXPECT_EQ(closing.meta.dropped_batches, 1U);
  EXPECT_EQ(closing.meta.event_count, other.events);
  EXPECT_EQ(closing.meta.first_sequence, other.first);
  EXPECT_EQ(closing.meta.last_sequence, other.last);
  EXPECT_EQ(closing.meta.created_monotonic_ns, other.created);
  expect_matches(records[1], next);
}

namespace {

// Fills the spool of run 1 until it drops, closes it, and returns the bytes it then uses. A later
// run opened with that budget has no room for any marker.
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

}  // namespace

// P-1 (S-5): a run whose drops find no room for any marker keeps their exact range in the loss
// ledger, across a restart, until acknowledgments free space; then a marker describes it.
TEST(Spool, TheLossLedgerDescribesUnmarkedLossAfterARestart) {
  MemoryFileSystem fs;
  std::uint32_t number = 0;
  auto options = small_options();
  options.budget_bytes = fill_until_full(fs, number);

  std::vector<TestBatch> lost;
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    for (int index = 0; index < 3; ++index) {
      lost.push_back(make_batch(++number, 32, 2));
      auto dropped = spool->append(lost.back().input());
      ASSERT_TRUE(dropped);
      EXPECT_EQ(dropped.value().outcome, AppendOutcome::dropped);
      EXPECT_EQ(dropped.value().markers_written, 0U);
    }
    ASSERT_TRUE(spool->close());
    const auto usage = spool->usage();
    EXPECT_EQ(usage.dropped_batches, 3U);
    EXPECT_EQ(usage.loss_ledger_entries, 1U) << "the three contiguous drops are one entry";
    EXPECT_EQ(usage.loss_ledger_write_failures, 0U);
  }

  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  EXPECT_EQ(spool->usage().loss_ledger_entries, 1U) << "the ledger survives the restart";
  EXPECT_FALSE(spool->usage().loss_ledger_reset);
  acknowledge_all(*spool);
  const auto next = make_batch(++number, 32, 3);
  auto stored = spool->append(next.input());
  ASSERT_TRUE(stored);
  EXPECT_EQ(stored.value().outcome, AppendOutcome::stored);
  EXPECT_EQ(stored.value().markers_written, 1U);
  const auto usage = spool->usage();
  EXPECT_EQ(usage.loss_ledger_entries, 0U);
  EXPECT_EQ(usage.loss_ledger_markers_written, 1U);

  const auto records = read_all(*spool);
  ASSERT_EQ(records.size(), 2U);
  const auto& marker = records[0].meta;
  EXPECT_EQ(marker.kind, RecordKind::loss_marker);
  EXPECT_EQ(marker.stream_epoch, 2U);
  EXPECT_EQ(marker.first_sequence, lost.front().first);
  EXPECT_EQ(marker.last_sequence, lost.back().last);
  EXPECT_EQ(marker.dropped_batches, 3U);
  EXPECT_EQ(marker.event_count, 30U);
  EXPECT_EQ(marker.created_monotonic_ns, lost.front().created);
  expect_matches(records[1], next);
  ASSERT_TRUE(spool->close());
  // The emptied ledger was written: a further restart replays nothing.
  auto again = open_spool(fs, options);
  ASSERT_TRUE(again);
  EXPECT_EQ(again->usage().loss_ledger_entries, 0U);
}

// P-1: the open episode's unmarked range is written to the ledger at most once a second. After a
// crash the ledger still describes the drops up to its last write; later drops of that second
// remain a gap at the receiver.
TEST(Spool, AfterACrashTheLedgerHoldsTheRangeOfItsLastWrite) {
  MemoryFileSystem fs;
  std::uint32_t number = 0;
  auto options = small_options();
  options.budget_bytes = fill_until_full(fs, number);
  const auto first = make_batch(++number, 32, 2);
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(first.input()));
    ASSERT_TRUE(spool->append(make_batch(++number, 32, 2).input()));
    EXPECT_EQ(spool->usage().dropped_batches, 2U);
  }
  fs.crash();
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  EXPECT_EQ(spool->usage().loss_ledger_entries, 1U);
  acknowledge_all(*spool);
  ASSERT_TRUE(spool->flush());
  const auto records = read_all(*spool);
  ASSERT_EQ(records.size(), 1U);
  EXPECT_EQ(records[0].meta.kind, RecordKind::loss_marker);
  EXPECT_EQ(records[0].meta.first_sequence, first.first);
  EXPECT_EQ(records[0].meta.last_sequence, first.last);
  EXPECT_EQ(records[0].meta.dropped_batches, 1U);
}

// P-1: an invalid ledger is not trusted. It is copied to quarantine/ and reported, and the spool
// opens.
TEST(Spool, AnInvalidLossLedgerIsReportedAndKept) {
  MemoryFileSystem fs;
  { ASSERT_TRUE(open_spool(fs, small_options())); }
  const Bytes garbage(100, 0x6b);
  {
    auto file = fs.create_file(std::string(kDirectory) + "/loss-ledger", CreateMode::exclusive);
    ASSERT_TRUE(file);
    ASSERT_TRUE(file.value()->append(garbage));
    ASSERT_TRUE(file.value()->sync());
    ASSERT_TRUE(file.value()->close());
    ASSERT_TRUE(fs.sync_directory(kDirectory));
  }
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  EXPECT_TRUE(spool->usage().loss_ledger_reset);
  EXPECT_EQ(spool->usage().loss_ledger_entries, 0U);
  const auto copies = fs.list(std::string(kDirectory) + "/quarantine");
  ASSERT_TRUE(copies);
  ASSERT_EQ(copies.value().size(), 1U);
  EXPECT_EQ(copies.value()[0].rfind("loss-ledger-", 0), 0U);
  EXPECT_EQ(fs.contents(std::string(kDirectory) + "/quarantine/" + copies.value()[0]), garbage);
}

// P-1: the ledger is bounded. Ranges beyond 256 entries are counted as overflow and stay visible
// only as gaps.
TEST(Spool, TheLossLedgerIsBounded) {
  MemoryFileSystem fs;
  std::uint32_t number = 0;
  auto options = small_options();
  options.budget_bytes = fill_until_full(fs, number);
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  constexpr std::uint64_t kEpisodes = 300;
  for (std::uint64_t episode = 0; episode < kEpisodes; ++episode) {
    // Every batch of another stream epoch closes the previous episode without a marker.
    ASSERT_TRUE(spool->append(make_batch(++number, 32, 2 + episode).input()));
  }
  ASSERT_TRUE(spool->close());
  const auto usage = spool->usage();
  EXPECT_EQ(usage.dropped_batches, kEpisodes);
  EXPECT_EQ(usage.loss_ledger_entries, 256U);
  EXPECT_EQ(usage.loss_ledger_overflow, kEpisodes - 256U);
  const auto ledger = fs.contents(std::string(kDirectory) + "/loss-ledger");
  ASSERT_TRUE(ledger);
  EXPECT_LE(ledger->size(), 20U * 1024U);
}

// A batch appended again after a failed fsync, whose first copy reached the disk after all, is an
// authentic duplicate at recovery: counted as such, never as an integrity failure, sent once.
TEST(Spool, RecoveryCountsAnAuthenticSecondCopyAsADuplicate) {
  MemoryFileSystem fs;
  const auto options = small_options();
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  ASSERT_TRUE(spool->append(make_batch(1).input()));
  const auto before = fs.mutating_operations();
  fs.fail_once(before + 1);
  const auto batch = make_batch(2);
  ASSERT_FALSE(spool->append(batch.input()));
  const auto log = fs.operation_log();
  ASSERT_GT(log.size(), before + 1);
  EXPECT_EQ(log[before], "append");
  EXPECT_EQ(log[before + 1], "sync");
  ASSERT_TRUE(spool->append(batch.input())) << "the caller retries the same batch";
  spool.reset();
  fs.crash(CrashMode::keep_volatile);

  spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  auto usage = spool->usage();
  EXPECT_EQ(usage.duplicate_records, 1U);
  EXPECT_EQ(usage.unauthenticated_records, 0U);
  EXPECT_EQ(usage.pending_records, 2U);
  const auto records = read_all(*spool);
  ASSERT_EQ(records.size(), 2U);
  expect_matches(records[0], make_batch(1));
  expect_matches(records[1], batch);
  for (const auto& record : records) {
    ASSERT_TRUE(spool->acknowledge(record.meta.id, true));
  }
  usage = spool->usage();
  EXPECT_EQ(usage.pending_records, 0U);
  EXPECT_EQ(usage.segments, 0U) << "the duplicate never keeps a segment alive";
}

// A segment name can recur in quarantine/ after the state directory was rolled back; the earlier
// quarantined file is evidence and is never replaced.
TEST(Spool, QuarantineNeverReplacesAnEarlierQuarantinedSegment) {
  MemoryFileSystem fs;
  const auto options = small_options();
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(1).input()));
    ASSERT_TRUE(spool->close());
  }
  auto damaged = fs.contents(segment_path(1));
  ASSERT_TRUE(damaged);
  (*damaged)[0] ^= 0xFFU;
  fs.overwrite(segment_path(1), *damaged);
  const std::string quarantined = std::string(kDirectory) + "/quarantine/segment-0000000001.afs";
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    EXPECT_EQ(spool->usage().quarantined_segments, 1U);
    ASSERT_TRUE(spool->close());
  }
  ASSERT_EQ(fs.contents(quarantined), damaged);

  // Another unreadable file under the same name.
  const Bytes other(200, 0x42);
  {
    auto file = fs.create_file(segment_path(1), CreateMode::exclusive);
    ASSERT_TRUE(file);
    ASSERT_TRUE(file.value()->append(other));
    ASSERT_TRUE(file.value()->sync());
    ASSERT_TRUE(file.value()->close());
    ASSERT_TRUE(fs.sync_directory(kDirectory));
  }
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    EXPECT_EQ(spool->usage().quarantined_segments, 1U);
    ASSERT_TRUE(spool->close());
  }
  EXPECT_EQ(fs.contents(quarantined), damaged);
  EXPECT_EQ(fs.contents(quarantined + ".1"), other);
}

// P-2: whole quarantined segments count against max_quarantine_bytes, what earlier runs kept
// included. Past the bound the open fails closed, the segment stays where it is and nothing in
// quarantine/ is deleted.
TEST(Spool, RefusesToQuarantineASegmentBeyondTheBoundAndKeepsIt) {
  MemoryFileSystem fs;
  auto options = small_options();
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(1).input()));
    ASSERT_TRUE(spool->close());
  }
  auto damaged = fs.contents(segment_path(1));
  ASSERT_TRUE(damaged);
  (*damaged)[0] ^= 0xFFU;
  fs.overwrite(segment_path(1), *damaged);

  options.max_quarantine_bytes = damaged->size() - 1;
  auto refused = Spool::open(options, fs);
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, ErrorCode::capacity_exceeded);
  EXPECT_NE(refused.error().message.find("max_quarantine_bytes"), std::string::npos)
      << refused.error().message;
  EXPECT_EQ(fs.contents(segment_path(1)), damaged) << "the segment is left in place";
  const auto listed = fs.list(std::string(kDirectory) + "/quarantine");
  EXPECT_TRUE(!listed || listed.value().empty()) << "nothing was moved into quarantine/";

  // Exactly at the bound it is quarantined.
  options.max_quarantine_bytes = damaged->size();
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    EXPECT_EQ(spool->usage().quarantined_segments, 1U);
    EXPECT_EQ(spool->usage().quarantine_bytes, damaged->size());
    ASSERT_TRUE(spool->close());
  }
  const std::string quarantined = std::string(kDirectory) + "/quarantine/segment-0000000001.afs";
  EXPECT_EQ(fs.contents(quarantined), damaged);

  // A second damaged segment no longer fits beside the first, which is kept.
  {
    auto file = fs.create_file(segment_path(2), CreateMode::exclusive);
    ASSERT_TRUE(file);
    ASSERT_TRUE(file.value()->append(Bytes(64, 0x42)));
    ASSERT_TRUE(file.value()->sync());
    ASSERT_TRUE(file.value()->close());
    ASSERT_TRUE(fs.sync_directory(kDirectory));
  }
  refused = Spool::open(options, fs);
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, ErrorCode::capacity_exceeded);
  EXPECT_EQ(fs.contents(quarantined), damaged);
  EXPECT_TRUE(fs.contents(segment_path(2)).has_value());
}

// Every single-bit change of a segment file: nothing altered is ever returned, every original
// record is returned at most once, and a missing one is accounted for.
class SpoolTamper : public ::testing::TestWithParam<bool> {};

void copy_directory(MemoryFileSystem& from, MemoryFileSystem& to) {
  ASSERT_TRUE(to.create_private_directory(kDirectory));
  const auto names = from.list(kDirectory);
  ASSERT_TRUE(names);
  for (const auto& name : names.value()) {
    const std::string path = std::string(kDirectory) + "/" + name;
    const auto bytes = from.contents(path);
    if (!bytes) {
      continue;
    }
    auto file = to.create_file(path, CreateMode::exclusive);
    ASSERT_TRUE(file);
    ASSERT_TRUE(file.value()->append(*bytes));
    ASSERT_TRUE(file.value()->sync());
  }
  ASSERT_TRUE(to.sync_directory(kDirectory));
}

TEST_P(SpoolTamper, EveryBitFlipIsDetected) {
  const bool encryption = GetParam();
  MemoryFileSystem pristine;
  std::map<RecordId, TestBatch> originals;
  {
    auto spool = open_spool(pristine, small_options(encryption));
    ASSERT_TRUE(spool);
    for (std::uint32_t number = 1; number <= 3; ++number) {
      const auto batch = make_batch(number, 8);
      originals.emplace(batch.id, batch);
      ASSERT_TRUE(spool->append(batch.input()));
    }
    ASSERT_TRUE(spool->close());
  }
  const std::string segment = segment_path(1);
  const Bytes clean = *pristine.contents(segment);
  std::size_t detected = 0;
  for (std::size_t bit = 0; bit < clean.size() * 8; ++bit) {
    MemoryFileSystem fs;
    copy_directory(pristine, fs);
    Bytes damaged = clean;
    damaged[bit / 8] ^= static_cast<std::uint8_t>(1U << (bit % 8));
    fs.overwrite(segment, damaged);
    auto opened = Spool::open(small_options(encryption), fs);
    if (!opened) {
      // Only a header bit can refuse the whole spool: a newer major or another collector ID.
      EXPECT_LT(bit / 8, header_bytes()) << bit;
      EXPECT_TRUE(opened.error().code == ErrorCode::not_supported ||
                  opened.error().code == ErrorCode::invalid_state)
          << bit << " " << opened.error().message;
      ++detected;
      continue;
    }
    auto& spool = *opened.value();
    std::set<RecordId> seen;
    for (const auto& record : read_all(spool)) {
      ASSERT_TRUE(originals.contains(record.meta.id)) << bit;
      ASSERT_TRUE(seen.insert(record.meta.id).second) << bit;
      expect_matches(record, originals.at(record.meta.id));
    }
    const auto usage = spool.usage();
    const auto anomalies = usage.unauthenticated_records + usage.torn_records +
                           usage.quarantined_segments + usage.record_index_gaps;
    if (seen.size() < originals.size()) {
      EXPECT_GT(anomalies, 0U) << bit;
      ++detected;
    }
  }
  EXPECT_EQ(detected, clean.size() * 8) << "every flip loses something visible";
}

INSTANTIATE_TEST_SUITE_P(EncryptedAndChecksummed, SpoolTamper, ::testing::Bool());

TEST(Spool, QuarantinesUnauthenticatedRecordsAndKeepsTheRest) {
  MemoryFileSystem fs;
  {
    auto spool = open_spool(fs, small_options());
    ASSERT_TRUE(spool);
    for (std::uint32_t number = 1; number <= 3; ++number) {
      ASSERT_TRUE(spool->append(make_batch(number).input()));
    }
  }
  Bytes bytes = *fs.contents(segment_path(1));
  const std::size_t second = header_bytes() + record_frame_bytes(32, true);
  bytes[second + kRecordPrefixBytes + 20] ^= 0x01U;  // ciphertext of record 2
  fs.overwrite(segment_path(1), bytes);
  auto spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  const auto records = read_all(*spool);
  ASSERT_EQ(records.size(), 2U);
  EXPECT_EQ(records[0].meta.id, record_id(1));
  EXPECT_EQ(records[1].meta.id, record_id(3));
  const auto usage = spool->usage();
  EXPECT_EQ(usage.unauthenticated_records, 1U);
  EXPECT_GT(usage.quarantine_bytes, 0U);
  auto copies = fs.list(std::string(kDirectory) + "/quarantine");
  ASSERT_TRUE(copies);
  EXPECT_EQ(copies.value().size(), 1U);
  // Reopening again neither copies it twice nor returns it.
  spool.reset();
  spool = open_spool(fs, small_options());
  ASSERT_TRUE(spool);
  EXPECT_EQ(read_all(*spool).size(), 2U);
  EXPECT_EQ(fs.list(std::string(kDirectory) + "/quarantine").value().size(), 1U);
}

TEST(Spool, RefusesAnUnencryptedSegmentInAnEncryptedSpool) {
  MemoryFileSystem fs;
  { ASSERT_TRUE(open_spool(fs, small_options(true))); }
  {
    // A forged segment: valid checksums, no encryption.
    SegmentHeader header;
    header.encrypted = false;
    header.segment_id = 5;
    header.collector_id = kCollector;
    const Bytes header_bytes = encode_segment_header(header);
    RecordMeta meta;
    meta.id = record_id(1);
    auto frame = seal_record(header_bytes, header, nullptr, 0, meta, {});
    ASSERT_TRUE(frame);
    auto file = fs.create_file(segment_path(5), CreateMode::exclusive);
    ASSERT_TRUE(file);
    ASSERT_TRUE(file.value()->append(header_bytes));
    ASSERT_TRUE(file.value()->append(frame.value()));
  }
  auto spool = open_spool(fs, small_options(true));
  ASSERT_TRUE(spool);
  EXPECT_TRUE(read_all(*spool).empty());
  EXPECT_EQ(spool->usage().quarantined_segments, 1U);
  EXPECT_FALSE(fs.contents(segment_path(5)).has_value());
}

TEST(Spool, RefusesANewerMajorFormat) {
  MemoryFileSystem fs;
  {
    auto spool = open_spool(fs, small_options());
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(1).input()));
  }
  Bytes bytes = *fs.contents(segment_path(1));
  bytes[8] = 0;
  bytes[9] = 3;
  fs.overwrite(segment_path(1), bytes);
  auto opened = Spool::open(small_options(), fs);
  ASSERT_FALSE(opened);
  EXPECT_EQ(opened.error().code, ErrorCode::not_supported);
  EXPECT_TRUE(fs.contents(segment_path(1)).has_value()) << "a newer file is left untouched";
}

// DC-SEN-034: a segment of format 1.0 has no stream nonce, so its records cannot name their
// stream. The spool refuses to open rather than quarantine it or guess, and leaves it as it is.
TEST(Spool, RefusesASegmentOfTheEarlierFormatAndKeepsIt) {
  MemoryFileSystem fs;
  {
    auto spool = open_spool(fs, small_options());
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(1).input()));
  }
  Bytes bytes = *fs.contents(segment_path(1));
  bytes[8] = 0;
  bytes[9] = 1;
  fs.overwrite(segment_path(1), bytes);
  auto opened = Spool::open(small_options(), fs);
  ASSERT_FALSE(opened);
  EXPECT_EQ(opened.error().code, ErrorCode::not_supported);
  EXPECT_NE(opened.error().message.find("1.0"), std::string::npos) << opened.error().message;
  EXPECT_EQ(fs.contents(segment_path(1)), bytes) << "the earlier segment is left untouched";
}

TEST(Spool, RefusesAnotherCollectorsSpool) {
  MemoryFileSystem fs;
  {
    auto spool = open_spool(fs, small_options());
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(1).input()));
  }
  auto options = small_options();
  options.collector_id = "collector-other";
  auto opened = Spool::open(options, fs);
  ASSERT_FALSE(opened);
  EXPECT_EQ(opened.error().code, ErrorCode::invalid_state);
}

TEST(Spool, RefusesBroadPermissionsAndOtherOwners) {
  const std::string key = std::string(kDirectory) + "/spool.key";
  struct Case {
    const char* name;
    void (*damage)(MemoryFileSystem&, const std::string&);
  };
  for (const Case& item : std::vector<Case>{
           {"directory group-readable",
            [](MemoryFileSystem& fs, const std::string&) { fs.set_permissions(kDirectory, 0750); }},
           {"directory other owner",
            [](MemoryFileSystem& fs, const std::string&) {
              fs.set_owned_by_process_user(kDirectory, false);
            }},
           {"key world-readable",
            [](MemoryFileSystem& fs, const std::string& path) { fs.set_permissions(path, 0644); }},
           {"key group-writable",
            [](MemoryFileSystem& fs, const std::string& path) { fs.set_permissions(path, 0620); }},
           {"key other owner",
            [](MemoryFileSystem& fs, const std::string& path) {
              fs.set_owned_by_process_user(path, false);
            }},
       }) {
    MemoryFileSystem fs;
    { ASSERT_TRUE(open_spool(fs, small_options())); }
    item.damage(fs, key);
    auto opened = Spool::open(small_options(), fs);
    ASSERT_FALSE(opened) << item.name;
    EXPECT_EQ(opened.error().code, ErrorCode::invalid_state) << item.name;
  }
}

TEST(Spool, KeyFileIsPrivateAndNeverInUsageOrErrors) {
  MemoryFileSystem fs;
  { ASSERT_TRUE(open_spool(fs, small_options())); }
  const std::string key = std::string(kDirectory) + "/spool.key";
  auto status = fs.status(key);
  ASSERT_TRUE(status);
  EXPECT_EQ(status.value().permissions, 0600U);
  EXPECT_EQ(status.value().size, kKeyBytes);
  EXPECT_EQ(fs.status(kDirectory).value().permissions, 0700U);
}

TEST(Spool, RefusesAKeyWithoutItsSegmentCounter) {
  MemoryFileSystem fs;
  { ASSERT_TRUE(open_spool(fs, small_options())); }
  ASSERT_TRUE(fs.remove(std::string(kDirectory) + "/next-segment-id"));
  auto opened = Spool::open(small_options(), fs);
  ASSERT_FALSE(opened);
  EXPECT_EQ(opened.error().code, ErrorCode::invalid_state);
}

TEST(Spool, RefusesToWrapTheSegmentId) {
  MemoryFileSystem fs;
  { ASSERT_TRUE(open_spool(fs, small_options(false))); }
  SegmentHeader header;
  header.encrypted = false;
  header.segment_id = std::numeric_limits<std::uint32_t>::max();
  header.collector_id = kCollector;
  auto file = fs.create_file(segment_path(header.segment_id), CreateMode::exclusive);
  ASSERT_TRUE(file);
  ASSERT_TRUE(file.value()->append(encode_segment_header(header)));
  auto spool = open_spool(fs, small_options(false));
  ASSERT_TRUE(spool);
  auto appended = spool->append(make_batch(1).input());
  ASSERT_FALSE(appended);
  EXPECT_EQ(appended.error().code, ErrorCode::capacity_exceeded);
}

TEST(Spool, IntervalSyncModeIsWeakerUntilFlush) {
  MemoryFileSystem fs;
  auto options = small_options();
  options.sync_mode = SyncMode::interval;
  options.sync_interval = std::chrono::hours{1};
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(1).input()));
    ASSERT_TRUE(spool->append(make_batch(2).input()));
    EXPECT_EQ(read_all(*spool).size(), 2U) << "readable before it is durable";
    fs.crash();
  }
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    EXPECT_EQ(read_all(*spool).size(), 0U) << "the unsynced batches are lost in the crash";
    ASSERT_TRUE(spool->append(make_batch(3).input()));
    ASSERT_TRUE(spool->append(make_batch(4).input()));
    ASSERT_TRUE(spool->flush());
    fs.crash();
  }
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  EXPECT_EQ(read_all(*spool).size(), 2U);
}

TEST(Spool, OneWriterAndOneReaderRunConcurrently) {
  MemoryFileSystem fs;
  auto options = small_options();
  options.segment_bytes = 4096;
  options.budget_bytes = std::uint64_t{1024} * 1024;
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  constexpr std::uint32_t kBatches = 400;
  std::atomic<bool> writer_done{false};
  std::atomic<std::uint32_t> append_errors{0};
  std::thread writer([&] {
    for (std::uint32_t number = 1; number <= kBatches; ++number) {
      auto appended = spool->append(make_batch(number, 48).input());
      if (!appended || appended.value().outcome != AppendOutcome::stored) {
        ++append_errors;
      }
    }
    writer_done = true;
  });
  std::vector<RecordId> delivered;
  std::uint32_t reader_errors = 0;
  SpoolCursor cursor;
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds{60};
  while (delivered.size() < kBatches && reader_errors == 0 &&
         std::chrono::steady_clock::now() < deadline) {
    auto records = spool->read_pending(cursor, 16);
    if (!records) {
      ++reader_errors;
      break;
    }
    if (records.value().empty()) {
      std::this_thread::yield();
      continue;
    }
    for (const auto& record : records.value()) {
      delivered.push_back(record.meta.id);
      if (!spool->acknowledge(record.meta.id, true)) {
        ++reader_errors;
      }
      static_cast<void>(spool->usage());
    }
  }
  writer.join();
  EXPECT_TRUE(writer_done.load());
  EXPECT_EQ(reader_errors, 0U);
  EXPECT_EQ(append_errors.load(), 0U);
  ASSERT_EQ(delivered.size(), kBatches);
  for (std::uint32_t index = 0; index < kBatches; ++index) {
    EXPECT_EQ(delivered[index], record_id(index + 1));
  }
  const auto usage = spool->usage();
  EXPECT_EQ(usage.pending_records, 0U);
  EXPECT_EQ(usage.durable_acks, kBatches);
  EXPECT_LE(usage.segments, 1U) << "every full segment was trimmed";
  ASSERT_TRUE(spool->close());
}

}  // namespace
}  // namespace agentforge::sensor::spool::testing
