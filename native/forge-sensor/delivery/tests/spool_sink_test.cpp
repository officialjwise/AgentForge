#include "agentforge/sensor/delivery/spool_sink.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <limits>
#include <memory>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/delivery/delivery_config.hpp"
#include "agentforge/sensor/delivery/delivery_health.hpp"
#include "agentforge/sensor/delivery/spool_signal.hpp"
#include "delivery_test_support.hpp"

namespace agentforge::sensor::delivery {
namespace {

using std::chrono::milliseconds;
using test::covers_exactly_once;
using test::StreamId;
using test::test_boot;
using test::test_event;
using test::test_events;

using test::batching;
using test::kMillisecond;
using test::kNow;

StreamKey key_of(std::uint64_t epoch, BootId boot = test_boot(1)) {
  return StreamKey{std::string(test::kTestCollector), boot, epoch};
}

using Rig = test::SinkRig;

TEST(SpoolSink, CreateValidatesTheBatchOptions) {
  test::MemoryFileSystem file_system;
  auto spool = test::open_test_spool(file_system, test::test_spool_options());
  ASSERT_NE(spool, nullptr);
  const FakeClock clock(test_boot(1), kNow, std::nullopt);
  test::CountingIds ids;
  for (const auto& options : {batching(0), batching(100'001), batching(10, 4095),
                              batching(10, 1U << 20U), batching(10, 4096, milliseconds{0})}) {
    const auto created = SpoolSink::create(SpoolSinkOptions{options, test::test_nonce()}, *spool,
                                           clock, ids, nullptr);
    ASSERT_FALSE(created.has_value());
    EXPECT_EQ(created.error().code, ErrorCode::invalid_argument);
  }
  EXPECT_TRUE(
      SpoolSink::create(SpoolSinkOptions{batching(1, 4096, milliseconds{1}), test::test_nonce()},
                        *spool, clock, ids, nullptr)
          .has_value());
}

TEST(SpoolSink, StoresEventsAsBatchesOfTheirJsonLines) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  const auto events = test_events(1, 10);
  EXPECT_EQ(rig.submit(events), 10U);
  EXPECT_TRUE(test::read_records(*rig.spool).empty());  // the batch is still open
  rig.flush();
  const auto streams = rig.coverage();
  ASSERT_EQ(streams.size(), 1U);
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 10));
  EXPECT_EQ(stream.batches, 1U);
  ASSERT_EQ(stream.events.size(), 10U);
  for (std::size_t index = 0; index < events.size(); ++index) {
    EXPECT_EQ(stream.events[index].sequence, index + 1);
    EXPECT_EQ(stream.events[index].json, to_json_line(events[index]));
  }
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.events_accepted, 10U);
  EXPECT_EQ(counters.events_rejected, 0U);
  EXPECT_EQ(counters.batches_stored, 1U);
  EXPECT_EQ(counters.events_stored, 10U);
  EXPECT_EQ(counters.streams, 1U);
  EXPECT_EQ(counters.gap_markers, 0U);
  EXPECT_GE(rig.signal.generation(), 1U);
}

TEST(SpoolSink, ClosesABatchWhenItIsFull) {
  Rig rig(batching(3));
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 7)), 7U);
  // Two full batches are stored at once; the seventh event waits in the open batch.
  EXPECT_EQ(test::read_records(*rig.spool).size(), 2U);
  EXPECT_EQ(rig.signal.generation(), 2U);
  rig.flush();
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 7));
  EXPECT_EQ(stream.batches, 3U);
}

TEST(SpoolSink, MissingNumbersBecomePipelineLossMarkers) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  const std::vector<NormalizedEvent> events{test_event(1), test_event(2), test_event(5),
                                            test_event(6), test_event(9)};
  EXPECT_EQ(rig.submit(events), 5U);
  rig.flush();
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 9));
  EXPECT_EQ(stream.covered_by("pipeline:pipeline_loss"), 4U);
  EXPECT_EQ(stream.covered_by("event"), 5U);
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.gap_markers, 2U);
  EXPECT_EQ(counters.gap_sequences, 4U);
}

TEST(SpoolSink, AStreamChangeClosesTheBatchAndTheNewStreamStartsAtOne) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  auto events = test_events(1, 3, 1);
  for (auto& event : test_events(2, 4, 2)) {  // 1 was lost: a marker covers it
    events.push_back(std::move(event));
  }
  for (auto& event : test_events(1, 2, 3, test_boot(2))) {  // a reboot
    events.push_back(std::move(event));
  }
  EXPECT_EQ(rig.submit(events), events.size());
  // The first two streams' batches closed when the next stream began.
  EXPECT_EQ(test::read_records(*rig.spool).size(), 2U);
  rig.flush();
  const auto streams = rig.coverage();
  ASSERT_EQ(streams.size(), 3U);
  EXPECT_TRUE(covers_exactly_once(streams.at(StreamId{test_boot(1), 1}), 3));
  EXPECT_TRUE(covers_exactly_once(streams.at(StreamId{test_boot(1), 2}), 4));
  EXPECT_EQ(streams.at(StreamId{test_boot(1), 2}).covered_by("pipeline:"), 1U);
  EXPECT_TRUE(covers_exactly_once(streams.at(StreamId{test_boot(2), 3}), 2));
  EXPECT_EQ(rig.sink->counters().streams, 3U);
}

TEST(SpoolSink, RefusesANumberAlreadyCoveredWithTheRestOfTheSubmission) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 3)), 3U);
  // 2 is covered already: it and everything after it in the submission are refused.
  EXPECT_EQ(rig.submit({test_event(4), test_event(2), test_event(5), test_event(6)}), 1U);
  EXPECT_EQ(rig.submit({test_event(7)}), 1U);
  rig.flush();
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 7));
  // The refused 5 and 6 are pipeline loss: the pipeline counts them as sink.rejected.
  EXPECT_EQ(stream.covered_by("pipeline:pipeline_loss"), 2U);
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.events_accepted, 5U);
  EXPECT_EQ(counters.events_rejected, 3U);
}

TEST(SpoolSink, RefusedNumbersAtTheEndOfAStreamAreCoveredWhenItsBatchCloses) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 3)), 3U);
  EXPECT_EQ(rig.submit({test_event(3), test_event(4)}), 0U);
  rig.flush();
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 4));
  EXPECT_EQ(stream.covered_by("pipeline:"), 1U);
}

TEST(SpoolSink, EndStreamCoversTheNumbersAfterTheLastEvent) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 3)), 3U);
  ASSERT_TRUE(rig.sink->end_stream(key_of(1), 7).has_value());
  rig.flush();
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 7));
  EXPECT_EQ(stream.covered_by("pipeline:pipeline_loss"), 4U);
}

TEST(SpoolSink, EndStreamOfAStreamWithoutEventsCoversItFromOne) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 2, 1)), 2U);
  ASSERT_TRUE(rig.sink->end_stream(key_of(2), 5).has_value());
  ASSERT_TRUE(rig.sink->end_stream(key_of(3), 0).has_value());  // nothing issued: no stream
  rig.flush();
  const auto streams = rig.coverage();
  ASSERT_EQ(streams.size(), 2U);
  EXPECT_TRUE(covers_exactly_once(streams.at(StreamId{test_boot(1), 1}), 2));
  const auto& ended = streams.at(StreamId{test_boot(1), 2});
  EXPECT_TRUE(covers_exactly_once(ended, 5));
  EXPECT_EQ(ended.covered_by("pipeline:pipeline_loss"), 5U);
  EXPECT_EQ(ended.batches, 1U);
}

TEST(SpoolSink, EndStreamBelowTheCoveredRangeAddsNothing) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 5)), 5U);
  ASSERT_TRUE(rig.sink->end_stream(key_of(1), 3).has_value());
  rig.flush();
  const auto streams = rig.coverage();
  EXPECT_TRUE(covers_exactly_once(streams.at(StreamId{test_boot(1), 1}), 5));
  EXPECT_EQ(rig.sink->counters().gap_markers, 0U);
}

TEST(SpoolSink, PollClosesABatchOnceItReachesItsAge) {
  Rig rig(batching(1000, 64U * 1024U, milliseconds{200}));
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 4)), 4U);
  const auto deadline = std::chrono::steady_clock::now();
  ASSERT_TRUE(rig.sink->poll(deadline).has_value());
  EXPECT_TRUE(test::read_records(*rig.spool).empty());
  rig.clock.advance(199 * kMillisecond);
  ASSERT_TRUE(rig.sink->poll(deadline).has_value());
  EXPECT_TRUE(test::read_records(*rig.spool).empty());
  const auto seen = rig.signal.generation();
  rig.clock.advance(kMillisecond);
  ASSERT_TRUE(rig.sink->poll(deadline).has_value());
  EXPECT_EQ(test::read_records(*rig.spool).size(), 1U);
  EXPECT_GT(rig.signal.wait_for(seen, milliseconds{0}), seen);
  // Nothing open: polling again stores nothing.
  ASSERT_TRUE(rig.sink->poll(deadline).has_value());
  EXPECT_EQ(test::read_records(*rig.spool).size(), 1U);
}

TEST(SpoolSink, PollWithoutAnyStreamDoesNothing) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  ASSERT_TRUE(rig.sink->poll(std::chrono::steady_clock::now()).has_value());
  ASSERT_TRUE(rig.sink->flush(std::chrono::steady_clock::now()).has_value());
  EXPECT_TRUE(test::read_records(*rig.spool).empty());
}

TEST(SpoolSink, BatchesDroppedForTheBudgetAreSpoolLossWithTheSpoolsMarker) {
  // Room for a few one-event batches only.
  auto spool_options = test::test_spool_options(0);
  spool_options.segment_bytes = 8192;
  spool_options.max_payload_bytes = 4096;
  spool_options.budget_bytes = std::uint64_t{16} * 1024;
  Rig rig(batching(1, 4096), spool_options);
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 60)), 60U);
  const auto counters = rig.sink->counters();
  EXPECT_GT(counters.batches_dropped, 0U);
  EXPECT_EQ(counters.events_dropped, counters.batches_dropped);
  EXPECT_EQ(counters.batches_stored + counters.batches_dropped, 60U);
  EXPECT_TRUE(counters.last_append_dropped);
  const auto usage = rig.spool->usage();
  EXPECT_EQ(usage.dropped_events, counters.events_dropped);
  rig.flush();  // writes the closing loss marker of the drop episode
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 60));
  EXPECT_EQ(stream.covered_by("spool_record"), counters.events_dropped);
  EXPECT_GE(stream.spool_marker_records, 1U);

  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, nullptr);
  EXPECT_EQ(health.spool_loss(), counters.events_dropped);
  const auto reasons = health.degraded_reasons();
  EXPECT_NE(std::find(reasons.begin(), reasons.end(), kSpoolFullReason), reasons.end());
  EXPECT_NE(std::find(reasons.begin(), reasons.end(), kSpoolLossReason), reasons.end());
}

TEST(SpoolSink, AFailedAppendIsTriedOnceMore) {
  Rig rig(batching(2));
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 2)), 2U);
  // The next mutation of the file system (the third batch's write) fails once.
  rig.file_system.fail_once(rig.file_system.mutating_operations());
  EXPECT_EQ(rig.submit(test_events(3, 4)), 2U);
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.append_retries, 1U);
  EXPECT_EQ(counters.batches_stored, 2U);
  EXPECT_EQ(counters.batches_failed, 0U);
  EXPECT_FALSE(counters.last_append_failed);
  rig.flush();
  EXPECT_TRUE(covers_exactly_once(rig.coverage().at(StreamId{test_boot(1), 1}), 4));
}

TEST(SpoolSink, ABatchTheSpoolCannotWriteIsReplacedByLossMarkers) {
  // The spool takes payloads of 4096 bytes at most; the sink's batches may grow to 16 KiB (a
  // configuration the loader refuses, used here to make every append of a large batch fail).
  auto spool_options = test::test_spool_options();
  spool_options.max_payload_bytes = 4096;
  Rig rig(batching(1000, 16U * 1024U), spool_options);
  ASSERT_NE(rig.sink, nullptr);
  std::vector<NormalizedEvent> events{test_event(1), test_event(2)};
  for (auto& event : test_events(5, 20)) {  // 3 and 4 were lost before the sink
    events.push_back(std::move(event));
  }
  EXPECT_EQ(rig.submit(events), events.size());
  rig.flush();
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.batches_failed, 1U);
  EXPECT_EQ(counters.events_failed, events.size());
  EXPECT_EQ(counters.append_retries, 1U);
  EXPECT_EQ(counters.replacements_stored, 1U);
  EXPECT_EQ(counters.losses_unrecorded, 0U);
  EXPECT_FALSE(counters.last_append_failed);  // the replacement was written
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 20));
  EXPECT_TRUE(stream.events.empty());
  // The gap keeps its stage; the events are spool loss.
  EXPECT_EQ(stream.covered_by("pipeline:pipeline_loss"), 2U);
  EXPECT_EQ(stream.covered_by("spool:spool_write_failed"), events.size());

  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, nullptr);
  EXPECT_EQ(health.spool_loss(), events.size());
}

TEST(SpoolSink, ABatchWhoseSyncFailedCanReappearBesideItsReplacementAfterARestart) {
  // W4 (2B wire questions): a conforming sender can hold two different records for one range.
  // The batch's write succeeds but its sync fails, on the first try and on the retry, so the sink
  // replaces it with a loss batch under a new ID. The abandoned bytes were written; if the kernel
  // flushes them anyway, a restart indexes the batch again (spool/FORMAT.md: "it can reappear
  // after a restart. That gives a duplicate, never a loss"), beside its replacement.
  Rig rig(batching(2));
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 2)), 2U);
  rig.file_system.fail_kind("sync", 2);
  EXPECT_EQ(rig.submit(test_events(3, 4)), 2U);
  rig.file_system.stop_failing();
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.batches_failed, 1U);
  EXPECT_EQ(counters.replacements_stored, 1U);
  EXPECT_EQ(counters.losses_unrecorded, 0U);
  {
    const auto before = rig.coverage();
    const auto& stream = before.at(StreamId{test_boot(1), 1});
    EXPECT_TRUE(covers_exactly_once(stream, 4)) << "before the restart only the replacement counts";
    EXPECT_EQ(stream.covered_by("spool:spool_write_failed"), 2U);
  }

  rig.sink.reset();
  rig.spool.reset();
  rig.file_system.crash(spool::testing::CrashMode::keep_volatile);
  auto reopened = test::open_test_spool(rig.file_system, test::test_spool_options());
  ASSERT_NE(reopened, nullptr);
  const auto after = test::coverage_of(*reopened);
  const auto& stream = after.at(StreamId{test_boot(1), 1});
  // Both records of 3..4 are pending: the original events and the loss statement for them.
  EXPECT_EQ(stream.covered_by("spool:spool_write_failed"), 2U);
  std::vector<std::uint64_t> sequences;
  sequences.reserve(stream.events.size());
  for (const auto& event : stream.events) {
    sequences.push_back(event.sequence);
  }
  EXPECT_NE(std::find(sequences.begin(), sequences.end(), 3U), sequences.end());
  EXPECT_NE(std::find(sequences.begin(), sequences.end(), 4U), sequences.end());
  EXPECT_FALSE(covers_exactly_once(stream, 4)) << "3..4 is covered twice, by different records";
}

TEST(SpoolSink, ABatchWhoseSyncFailedStaysLostWhenItsBytesWereNotFlushed) {
  // The control of the test above: when the unsynced bytes are lost, only the replacement remains.
  Rig rig(batching(2));
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 2)), 2U);
  rig.file_system.fail_kind("sync", 2);
  EXPECT_EQ(rig.submit(test_events(3, 4)), 2U);
  rig.file_system.stop_failing();
  EXPECT_EQ(rig.sink->counters().replacements_stored, 1U);

  rig.sink.reset();
  rig.spool.reset();
  rig.file_system.crash(spool::testing::CrashMode::lose_volatile);
  auto reopened = test::open_test_spool(rig.file_system, test::test_spool_options());
  ASSERT_NE(reopened, nullptr);
  const auto after = test::coverage_of(*reopened);
  const auto& stream = after.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 4));
  EXPECT_EQ(stream.covered_by("spool:spool_write_failed"), 2U);
}

TEST(SpoolSink, AppendsToAClosedSpoolAreCountedAsUnrecordedLoss) {
  Rig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 3)), 3U);
  ASSERT_TRUE(rig.spool->close().has_value());
  const auto flushed = rig.sink->flush(std::chrono::steady_clock::now());
  EXPECT_FALSE(flushed.has_value());  // the spool's flush fails: it is closed
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.batches_failed, 1U);
  EXPECT_EQ(counters.events_failed, 3U);
  EXPECT_EQ(counters.losses_unrecorded, 1U);
  EXPECT_TRUE(counters.last_append_failed);
  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, nullptr);
  const auto reasons = health.degraded_reasons();
  EXPECT_NE(std::find(reasons.begin(), reasons.end(), kSpoolWriteFailedDegraded), reasons.end());
  EXPECT_NE(std::find(reasons.begin(), reasons.end(), kSpoolLossUnrecordedReason), reasons.end());
}

TEST(SpoolSink, AnEventTooLargeForAnyBatchIsCoveredBySpoolLoss) {
  Rig rig(batching(1000, 4096));
  ASSERT_NE(rig.sink, nullptr);
  const std::vector<NormalizedEvent> events{test_event(1), test_event(2, 1, test_boot(1), 5000),
                                            test_event(3)};
  EXPECT_EQ(rig.submit(events), 3U);
  rig.flush();
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 3));
  EXPECT_EQ(stream.covered_by("spool:event_too_large"), 1U);
  EXPECT_EQ(stream.covered_by("event"), 2U);
  EXPECT_EQ(rig.sink->counters().events_too_large, 1U);
  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, nullptr);
  EXPECT_EQ(health.spool_loss(), 1U);
}

TEST(SpoolSink, AnIdentifierFailureKeepsTheEventInTheOpenBatch) {
  Rig rig(batching(1));
  ASSERT_NE(rig.sink, nullptr);
  // The first close fails: event 1 stays in the open batch and is still taken.
  rig.ids.fail_from(0, true);
  EXPECT_EQ(rig.submit({test_event(1)}), 1U);
  EXPECT_TRUE(test::read_records(*rig.spool).empty());
  EXPECT_EQ(rig.submit({test_event(2)}), 1U);
  rig.flush();
  EXPECT_TRUE(covers_exactly_once(rig.coverage().at(StreamId{test_boot(1), 1}), 2));
  EXPECT_EQ(rig.sink->counters().losses_unrecorded, 0U);
}

TEST(SpoolSink, AnEventThatCannotJoinABatchIsRefusedAndCoveredLater) {
  Rig rig(batching(1));
  ASSERT_NE(rig.sink, nullptr);
  rig.ids.fail_from(0);
  EXPECT_EQ(rig.submit({test_event(1)}), 1U);  // in the open batch, which cannot close
  // The full batch cannot close, so event 2 cannot join a batch: it is refused.
  EXPECT_EQ(rig.submit({test_event(2), test_event(3)}), 0U);
  rig.ids.stop_failing();
  EXPECT_EQ(rig.submit({test_event(4)}), 1U);
  rig.flush();
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_TRUE(covers_exactly_once(stream, 4));
  EXPECT_EQ(stream.covered_by("pipeline:pipeline_loss"), 2U);
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.events_rejected, 2U);
  EXPECT_EQ(counters.losses_unrecorded, 0U);
}

TEST(SpoolSink, ABatchLostInsideTheBatcherIsCountedAsUnrecordedLoss) {
  // One-event batches of 4096 bytes. Event 5 arrives after a gap: the gap marker opens a batch,
  // the large event does not fit beside it, so adding it closes the marker's batch (identifier 0)
  // and then its own one-event batch, whose identifier fails. The batcher then drops the first
  // closed batch: no record covers 1 to 4.
  Rig rig(batching(1, 4096));
  ASSERT_NE(rig.sink, nullptr);
  // Event 5 alone fills a batch exactly: the batch overhead, its JSON and a separator.
  const transport::StreamIdentity identity{std::string(test::kTestCollector), test_boot(1), 1,
                                           test::test_nonce()};
  const std::size_t overhead = transport::batch_overhead_bytes(identity);
  const std::size_t plain = to_json_line(test_event(5)).size();
  ASSERT_LT(overhead + plain + 1, 4096U);
  const std::size_t padding = 4096 - overhead - 1 - plain;
  rig.ids.fail_from(1, true);
  EXPECT_EQ(rig.submit({test_event(5, 1, test_boot(1), padding)}), 1U);
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.losses_unrecorded, 1U);
  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, nullptr);
  const auto reasons = health.degraded_reasons();
  EXPECT_NE(std::find(reasons.begin(), reasons.end(), kSpoolLossUnrecordedReason), reasons.end());
  rig.flush();
  const auto streams = rig.coverage();
  const auto& stream = streams.at(StreamId{test_boot(1), 1});
  EXPECT_FALSE(covers_exactly_once(stream, 5));  // the hole is real, and reported above
  EXPECT_EQ(stream.covered_by("event"), 1U);
}

TEST(SpoolSink, CountersCanBeReadWhileTheSinkWorks) {
  Rig rig(batching(7));
  ASSERT_NE(rig.sink, nullptr);
  std::atomic<bool> done{false};
  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, nullptr);
  std::thread reader([&] {
    SpoolSinkCounters before;
    while (!done.load()) {
      // Every counter only grows (they agree with each other between calls, checked below).
      const auto now = rig.sink->counters();
      EXPECT_GE(now.events_accepted, before.events_accepted);
      EXPECT_GE(now.events_stored, before.events_stored);
      EXPECT_GE(now.batches_stored, before.batches_stored);
      EXPECT_GE(now.streams, before.streams);
      before = now;
      static_cast<void>(health.spool_usage());
      static_cast<void>(health.degraded_reasons());
    }
  });
  std::uint64_t next = 1;
  for (int round = 0; round < 50; ++round) {
    EXPECT_EQ(rig.submit(test_events(next, next + 9)), 10U);
    next += 10;
    ASSERT_TRUE(rig.sink->poll(std::chrono::steady_clock::now()).has_value());
  }
  done.store(true);
  reader.join();
  rig.flush();
  const auto counters = rig.sink->counters();
  EXPECT_EQ(counters.events_accepted, next - 1);
  EXPECT_EQ(counters.events_stored, counters.events_accepted);
  EXPECT_TRUE(covers_exactly_once(rig.coverage().at(StreamId{test_boot(1), 1}), next - 1));
}

// DC-SEN-036: the largest set of final records a run writes after its stop drain (every hook
// changed, every stage's loss grown, identifiers and names at their maximum lengths, the smallest
// batches) is stored from the terminal reserve into a spool that is otherwise full. The measured
// size is printed (12,272 bytes on 2026-12-17, 75% of kTerminalReserveBytes); a change of the
// formats that outgrows the reserve fails here.
TEST(SpoolSink, TheLargestFinalRecordsFitTheTerminalReserve) {
  constexpr std::uint64_t kMax = std::numeric_limits<std::uint64_t>::max();
  const std::string collector(128, 'c');
  spool::SpoolOptions options = test::test_spool_options(0, true);
  options.collector_id = collector;
  options.segment_bytes = std::uint64_t{16} * 1024;
  options.max_payload_bytes = 8192;
  options.terminal_reserve_bytes = kTerminalReserveBytes;
  options.budget_bytes = options.segment_bytes + 8192 + kTerminalReserveBytes;
  test::MemoryFileSystem file_system;
  auto spool = test::open_test_spool(file_system, options);
  ASSERT_NE(spool, nullptr);
  FakeClock clock{test_boot(1), kNow, std::nullopt};
  test::CountingIds ids;
  auto created = SpoolSink::create(SpoolSinkOptions{batching(1000, 4096), test::test_nonce()},
                                   *spool, clock, ids, nullptr);
  ASSERT_TRUE(created.has_value());
  SpoolSink& sink = *created.value();

  std::uint64_t sequence = 0;
  const auto stamped = [&](NormalizedEvent event) {
    event.event.collector_id = collector;
    event.event.boot_id = test_boot(1);
    event.event.stream_epoch = kMax;
    event.event.sequence = ++sequence;
    event.event.monotonic_ns = kMax;
    event.event.observed_time_utc = "2026-12-17T23:59:59.999999999Z";
    event.config_version = std::string(128, 'v');
    return event;
  };
  // Fill the spool with ordinary batches until it drops.
  while (sink.counters().batches_dropped == 0) {
    ASSERT_LT(sequence, 10'000U);
    std::vector<NormalizedEvent> events;
    events.reserve(8);
    for (int index = 0; index < 8; ++index) {
      events.push_back(stamped(test_event(1, 1, test_boot(1), 200)));
    }
    ASSERT_EQ(sink.submit(events).value().accepted, events.size());
  }
  ASSERT_TRUE(sink.seal(std::chrono::steady_clock::now()).has_value());
  const std::uint64_t before = spool->usage().used_bytes;

  std::vector<NormalizedEvent> last;
  for (int hook = 0; hook < 5; ++hook) {
    LifecycleDetail change;
    change.type = LifecycleType::hook_status_change;
    change.hook_change = HookStatusChange{std::string(64, static_cast<char>('a' + hook)),
                                          HookStatus::not_attempted, HookStatus::attached};
    NormalizedEvent event;
    event.detail = change;
    last.push_back(stamped(std::move(event)));
  }
  for (std::size_t stage = 0; stage < kLossStageNames.size(); ++stage) {
    LifecycleDetail marker;
    marker.type = LifecycleType::loss_marker;
    marker.loss_marker =
        LossMarker{static_cast<LossStage>(stage), kMax, kMax, kMax, std::string(64, 'r')};
    NormalizedEvent event;
    event.detail = marker;
    last.push_back(stamped(std::move(event)));
  }
  LifecycleDetail stop;
  stop.type = LifecycleType::sensor_stop;
  stop.loss = LossByStage{kMax, kMax, kMax, kMax, kMax};
  stop.uptime_ns = kMax;
  NormalizedEvent stop_event;
  stop_event.detail = stop;
  last.push_back(stamped(std::move(stop_event)));
  ASSERT_EQ(sink.submit(last).value().accepted, last.size());
  ASSERT_TRUE(sink.end_stream(StreamKey{collector, test_boot(1), kMax}, sequence).has_value());
  ASSERT_TRUE(sink.flush(std::chrono::steady_clock::now()).has_value());

  const auto usage = spool->usage();
  const std::uint64_t final_bytes = usage.used_bytes - before;
  std::cout << "final records: " << last.size() << " records, " << usage.terminal_batches_stored
            << " terminal batches, " << final_bytes << " spool bytes (reserve "
            << kTerminalReserveBytes << ")\n";
  EXPECT_GE(usage.terminal_batches_stored, 1U);
  EXPECT_EQ(usage.terminal_batches_dropped, 0U);
  EXPECT_LE(final_bytes, kTerminalReserveBytes);
  EXPECT_LE(usage.used_bytes, usage.budget_bytes);
}

// DC-SEN-036: until the sink is sealed, an ordinary batch never takes the terminal reserve.
TEST(SpoolSink, OrdinaryBatchesLeaveTheTerminalReserveFree) {
  spool::SpoolOptions options = test::test_spool_options(0, true);
  options.segment_bytes = std::uint64_t{16} * 1024;
  options.max_payload_bytes = 8192;
  options.terminal_reserve_bytes = kTerminalReserveBytes;
  options.budget_bytes = options.segment_bytes + 8192 + kTerminalReserveBytes;
  Rig rig(batching(4, 4096), options);
  ASSERT_NE(rig.sink, nullptr);
  std::uint64_t next = 1;
  while (rig.sink->counters().batches_dropped == 0) {
    ASSERT_LT(next, 10'000U);
    EXPECT_EQ(rig.submit(test_events(next, next + 3)), 4U);
    next += 4;
  }
  const auto usage = rig.spool->usage();
  EXPECT_EQ(usage.terminal_batches_stored, 0U);
  EXPECT_GE(usage.budget_bytes - usage.used_bytes, kTerminalReserveBytes);
}
}  // namespace
}  // namespace agentforge::sensor::delivery
