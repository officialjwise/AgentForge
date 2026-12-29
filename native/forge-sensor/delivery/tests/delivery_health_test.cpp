#include "agentforge/sensor/delivery/delivery_health.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/delivery/transport_state.hpp"
#include "delivery_test_support.hpp"

namespace agentforge::sensor::delivery {
namespace {

using test::kMillisecond;
using test::kNow;
using test::SinkRig;
using test::test_boot;
using test::test_events;

bool has(const std::vector<std::string>& reasons, std::string_view name) {
  return std::find(reasons.begin(), reasons.end(), name) != reasons.end();
}

// The path of the spool's first segment file.
std::string first_segment() {
  return std::string(test::kStateDirectory) + "/segment-0000000001.afs";
}

TEST(DeliveryHealth, AHealthySpoolWithoutTransportReportsNoReasons) {
  SinkRig rig;
  ASSERT_NE(rig.sink, nullptr);
  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, nullptr);
  const auto usage = health.spool_usage();
  ASSERT_TRUE(usage.has_value());
  EXPECT_EQ(usage->records, 0U);
  EXPECT_EQ(usage->bytes_limit, test::test_spool_options().budget_bytes);
  EXPECT_FALSE(usage->oldest_record_age_ms.has_value());
  EXPECT_EQ(health.spool_loss(), 0U);
  EXPECT_FALSE(health.delivery_metrics().has_value());
  EXPECT_FALSE(health.transport_loss().has_value());
  EXPECT_TRUE(health.degraded_reasons().empty());
}

TEST(DeliveryHealth, ReportsSpoolUsageAndTheAgeOfTheOldestRecord) {
  SinkRig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 5)), 5U);
  rig.flush();  // the batch is created at kNow
  rig.clock.advance(1500 * kMillisecond);
  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, nullptr);
  const auto usage = health.spool_usage();
  ASSERT_TRUE(usage.has_value());
  const auto spool_usage = rig.spool->usage();
  EXPECT_EQ(usage->bytes_used, spool_usage.used_bytes);
  EXPECT_GT(usage->bytes_used, 0U);
  EXPECT_EQ(usage->bytes_limit, spool_usage.budget_bytes);
  EXPECT_EQ(usage->records, 1U);
  EXPECT_EQ(usage->oldest_record_age_ms, 1500U);
}

TEST(DeliveryHealth, AnAgeFromAnotherMonotonicDomainIsUnknown) {
  SinkRig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 2)), 2U);
  rig.flush();
  rig.clock.reboot(test_boot(2), 1'000);  // monotonic time restarts below the record's
  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, nullptr);
  const auto usage = health.spool_usage();
  ASSERT_TRUE(usage.has_value());
  EXPECT_EQ(usage->records, 1U);
  EXPECT_FALSE(usage->oldest_record_age_ms.has_value());
}

TEST(DeliveryHealth, ReportsTheTransportsMetricsLossAndReasons) {
  SinkRig rig;
  ASSERT_NE(rig.sink, nullptr);
  TransportStateBoard board;
  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, &board);
  EXPECT_EQ(health.delivery_metrics(), DeliveryMetrics{});
  EXPECT_EQ(health.transport_loss(), 0U);
  TransportState state;
  state.metrics.batches_sent = 7;
  state.metrics.batches_acked = 5;
  state.metrics.oldest_unacked_age_ms = 12;
  state.events_lost = 3;
  state.degraded_reasons = {"receiver_unreachable"};
  board.publish(state);
  EXPECT_EQ(health.delivery_metrics(), state.metrics);
  EXPECT_EQ(health.transport_loss(), 3U);
  EXPECT_EQ(health.degraded_reasons(), (std::vector<std::string>{"receiver_unreachable"}));
}

TEST(DeliveryHealth, SpoolReasonsComeBeforeTheTransports) {
  SinkRig rig(test::batching(1000, 4096));
  ASSERT_NE(rig.sink, nullptr);
  // An event too large for any batch: spool loss.
  EXPECT_EQ(rig.submit({test::test_event(1, 1, test_boot(1), 5000)}), 1U);
  TransportStateBoard board;
  TransportState state;
  state.degraded_reasons = {"receiver_unreachable"};
  board.publish(state);
  const DeliveryHealth health(*rig.spool, *rig.sink, rig.clock, &board);
  EXPECT_EQ(health.degraded_reasons(),
            (std::vector<std::string>{std::string(kSpoolLossReason), "receiver_unreachable"}));
}

TEST(DeliveryHealth, UnauthenticatedRecordsFoundAtRecoveryAreReported) {
  SinkRig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 3)), 3U);
  rig.flush();
  rig.spool.reset();  // as after a crash: no close
  // One changed byte in the record's checksum.
  auto bytes = rig.file_system.contents(first_segment());
  ASSERT_TRUE(bytes.has_value());
  bytes->back() ^= 0x01U;
  rig.file_system.overwrite(first_segment(), *bytes);
  auto spool = test::open_test_spool(rig.file_system, test::test_spool_options());
  ASSERT_NE(spool, nullptr);
  EXPECT_EQ(spool->usage().unauthenticated_records, 1U);
  test::CountingIds ids;
  auto sink = SpoolSink::create(SpoolSinkOptions{test::batching(), test::test_nonce()}, *spool,
                                rig.clock, ids, nullptr);
  ASSERT_TRUE(sink.has_value());
  const DeliveryHealth health(*spool, *sink.value(), rig.clock, nullptr);
  EXPECT_TRUE(has(health.degraded_reasons(), kSpoolUnauthenticatedReason));
  EXPECT_EQ(health.spool_usage()->records, 0U);  // never offered for sending
}

TEST(DeliveryHealth, ATornRecordFoundAtRecoveryIsReported) {
  SinkRig rig;
  ASSERT_NE(rig.sink, nullptr);
  EXPECT_EQ(rig.submit(test_events(1, 3)), 3U);
  rig.flush();
  rig.spool.reset();  // as after a crash: no close
  auto bytes = rig.file_system.contents(first_segment());
  ASSERT_TRUE(bytes.has_value());
  bytes->resize(bytes->size() - 10);
  rig.file_system.overwrite(first_segment(), *bytes);
  auto spool = test::open_test_spool(rig.file_system, test::test_spool_options());
  ASSERT_NE(spool, nullptr);
  EXPECT_EQ(spool->usage().torn_records, 1U);
  test::CountingIds ids;
  auto sink = SpoolSink::create(SpoolSinkOptions{test::batching(), test::test_nonce()}, *spool,
                                rig.clock, ids, nullptr);
  ASSERT_TRUE(sink.has_value());
  const DeliveryHealth health(*spool, *sink.value(), rig.clock, nullptr);
  EXPECT_TRUE(has(health.degraded_reasons(), kSpoolTornReason));
}

// P-1: a drop whose marker finds no room is held in the loss ledger. Health reports it as
// spool_loss_ledger, not as unrecorded loss.
TEST(DeliveryHealth, LossHeldInTheLedgerIsReportedAsSuch) {
  test::MemoryFileSystem file_system;
  auto options = test::test_spool_options(2048);
  options.segment_bytes = 1024;
  options.max_payload_bytes = 256;
  const std::array<std::uint8_t, 32> payload{};
  std::uint8_t number = 0;
  const auto batch = [&](std::uint64_t epoch) {
    spool::BatchInput input;
    input.batch_id.bytes.fill(++number);
    input.boot_id = test::test_boot(1);
    input.stream_epoch = epoch;
    input.first_sequence = std::uint64_t{number} * 10;
    input.last_sequence = input.first_sequence + 9;
    input.event_count = 10;
    input.payload = payload;
    return input;
  };
  std::uint64_t used = 0;
  {
    auto spool = test::open_test_spool(file_system, options);
    ASSERT_NE(spool, nullptr);
    while (spool->append(batch(1)).value().outcome == spool::AppendOutcome::stored) {
      ASSERT_LT(number, 100U);
    }
    ASSERT_TRUE(spool->close().has_value());
    used = spool->usage().used_bytes;
  }
  // Reopened with no room for anything more, not even a marker.
  options.budget_bytes = used;
  auto spool = test::open_test_spool(file_system, options);
  ASSERT_NE(spool, nullptr);
  auto appended = spool->append(batch(2));
  ASSERT_TRUE(appended.has_value());
  EXPECT_EQ(appended.value().outcome, spool::AppendOutcome::dropped);
  ASSERT_TRUE(spool->flush().has_value());
  EXPECT_EQ(spool->usage().loss_ledger_entries, 1U);
  const FakeClock clock{test_boot(1), kNow, std::nullopt};
  test::CountingIds ids;
  auto sink = SpoolSink::create(SpoolSinkOptions{test::batching(), test::test_nonce()}, *spool,
                                clock, ids, nullptr);
  ASSERT_TRUE(sink.has_value());
  const DeliveryHealth health(*spool, *sink.value(), clock, nullptr);
  EXPECT_TRUE(has(health.degraded_reasons(), kSpoolLossLedgerReason));
  EXPECT_TRUE(has(health.degraded_reasons(), kSpoolLossReason));
  EXPECT_FALSE(has(health.degraded_reasons(), kSpoolLossUnrecordedReason));
}

// DC-SEN-024, L11 (decision preparation 14.6): a failed write of the loss ledger raises
// spool_loss_unrecorded and no other reason for that cause; the reason stays raised after a
// successful retry within the run (the counter is cumulative) and is gone after a restart, when
// the ledger the retry wrote is reported as spool_loss_ledger.
// Health 1.4 (C2, DEC-1D-123): a spool whose previous run ended without close reports it for the
// whole new run, in the usage and as a reason; a clean close leaves neither.
TEST(DeliveryHealth, AnUncleanPreviousRunIsReportedForTheWholeRun) {
  test::MemoryFileSystem file_system;
  const auto options = test::test_spool_options();
  const FakeClock clock{test_boot(1), kNow, std::nullopt};
  const auto check = [&](spool::Spool& spool, bool unclean) {
    test::CountingIds ids;
    auto sink = SpoolSink::create(SpoolSinkOptions{test::batching(), test::test_nonce()}, spool,
                                  clock, ids, nullptr);
    ASSERT_TRUE(sink.has_value());
    const DeliveryHealth health(spool, *sink.value(), clock, nullptr);
    const auto usage = health.spool_usage();
    ASSERT_TRUE(usage.has_value());
    EXPECT_EQ(usage->previous_run_unclean, unclean);
    EXPECT_EQ(has(health.degraded_reasons(), kSpoolPreviousRunUncleanReason), unclean);
  };
  {
    auto spool = test::open_test_spool(file_system, options);
    ASSERT_NE(spool, nullptr);
    check(*spool, false);  // a new state directory: no previous run
  }
  file_system.crash();  // the first run ends without close
  {
    auto spool = test::open_test_spool(file_system, options);
    ASSERT_NE(spool, nullptr);
    check(*spool, true);
    ASSERT_TRUE(spool->flush().has_value());
    check(*spool, true);  // latched for the run
    ASSERT_TRUE(spool->close().has_value());
  }
  auto spool = test::open_test_spool(file_system, options);
  ASSERT_NE(spool, nullptr);
  check(*spool, false);
}

TEST(DeliveryHealth, ALedgerWriteFailureRaisesUnrecordedLossUntilRestart) {
  test::MemoryFileSystem file_system;
  auto options = test::test_spool_options(2048);
  options.segment_bytes = 1024;
  options.max_payload_bytes = 256;
  const std::array<std::uint8_t, 32> payload{};
  std::uint8_t number = 0;
  const auto batch = [&](std::uint64_t epoch) {
    spool::BatchInput input;
    input.batch_id.bytes.fill(++number);
    input.boot_id = test::test_boot(1);
    input.stream_epoch = epoch;
    input.first_sequence = std::uint64_t{number} * 10;
    input.last_sequence = input.first_sequence + 9;
    input.event_count = 10;
    input.payload = payload;
    return input;
  };
  std::uint64_t used = 0;
  {
    auto spool = test::open_test_spool(file_system, options);
    ASSERT_NE(spool, nullptr);
    while (spool->append(batch(1)).value().outcome == spool::AppendOutcome::stored) {
      ASSERT_LT(number, 100U);
    }
    ASSERT_TRUE(spool->close().has_value());
    used = spool->usage().used_bytes;
  }
  options.budget_bytes = used;
  const FakeClock clock{test_boot(1), kNow, std::nullopt};
  const auto reasons_of = [&](spool::Spool& spool) {
    test::CountingIds ids;
    auto sink = SpoolSink::create(SpoolSinkOptions{test::batching(), test::test_nonce()}, spool,
                                  clock, ids, nullptr);
    EXPECT_TRUE(sink.has_value());
    const DeliveryHealth health(spool, *sink.value(), clock, nullptr);
    return health.degraded_reasons();
  };
  {
    auto spool = test::open_test_spool(file_system, options);
    ASSERT_NE(spool, nullptr);
    // The drop's first mutation is the create_file of the ledger's temporary file.
    file_system.fail_once(file_system.mutating_operations());
    ASSERT_EQ(spool->append(batch(2)).value().outcome, spool::AppendOutcome::dropped);
    ASSERT_EQ(spool->usage().loss_ledger_write_failures, 1U);
    ASSERT_EQ(spool->usage().loss_ledger_overflow, 0U);
    EXPECT_TRUE(has(reasons_of(*spool), kSpoolLossUnrecordedReason));
    ASSERT_TRUE(spool->flush().has_value());  // the retry succeeds
    EXPECT_EQ(spool->usage().loss_ledger_write_failures, 1U);
    const auto after_retry = reasons_of(*spool);
    EXPECT_TRUE(has(after_retry, kSpoolLossUnrecordedReason)) << "latched within the run";
    EXPECT_TRUE(has(after_retry, kSpoolLossLedgerReason));
    ASSERT_TRUE(spool->close().has_value());
  }
  auto spool = test::open_test_spool(file_system, options);
  ASSERT_NE(spool, nullptr);
  const auto after_restart = reasons_of(*spool);
  EXPECT_FALSE(has(after_restart, kSpoolLossUnrecordedReason)) << "absent after a restart";
  EXPECT_TRUE(has(after_restart, kSpoolLossLedgerReason)) << "the retried write holds the range";
}

}  // namespace
}  // namespace agentforge::sensor::delivery
