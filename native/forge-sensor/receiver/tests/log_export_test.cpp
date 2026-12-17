#include "agentforge/sensor/receiver/log_export.hpp"

#include <cstdint>
#include <memory>
#include <optional>
#include <sstream>
#include <string>
#include <utility>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/receiver/batch_store.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "memory_file_system.hpp"
#include "receiver_test_support.hpp"

namespace agentforge::sensor::receiver {
namespace {

using spool::testing::CrashMode;
using spool::testing::MemoryFileSystem;
using testing::kCollector;
using testing::kOtherCollector;
using testing::make_batch;
using testing::payload_of;
using testing::test_stream;
using transport::AckStatus;

std::unique_ptr<BatchStore> open_store(MemoryFileSystem& file_system) {
  StoreOptions options;
  options.directory = "/state";
  auto store = BatchStore::open(options, file_system);
  EXPECT_TRUE(store) << (store ? std::string() : store.error().message);
  return store ? std::move(store).value() : nullptr;
}

AckStatus submit(BatchStore& store, const transport::BatchV1& batch) {
  return store.submit(batch, payload_of(batch)).status;
}

std::string lifecycle_json(std::uint64_t sequence, const std::string& type) {
  return R"({"schema":"agentforge.sensor.lifecycle_event","lifecycle_type":")" + type +
         R"(","sequence":")" + std::to_string(sequence) + R"("})";
}

std::string process_json(std::uint64_t sequence) {
  return R"({"schema":"agentforge.sensor.process_event","sequence":")" + std::to_string(sequence) +
         R"(","event_type":"process_exec"})";
}

ExportOptions export_options() {
  ExportOptions options;
  options.state_directory = "/state";
  options.collector_id = std::string(kCollector);
  return options;
}

struct Exported {
  ExportReport report;
  std::string events;
  std::string lifecycle;
};

Exported export_all(MemoryFileSystem& file_system,
                    const ExportOptions& options = export_options()) {
  std::ostringstream events;
  std::ostringstream lifecycle;
  auto report = export_log(options, file_system, events, lifecycle);
  EXPECT_TRUE(report) << (report ? std::string() : report.error().message);
  return Exported{report ? std::move(report).value() : ExportReport{}, events.str(),
                  lifecycle.str()};
}

TEST(LogExport, WritesTheCollectorsRecordsInLogOrderSplitByContract) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  transport::BatchV1 first = make_batch(stream, 1, 3);
  first.events[0].json = lifecycle_json(1, "sensor_start");
  first.events[1].json = process_json(2);
  first.events[2].json = process_json(3);
  // Sequence 5 is covered by a loss marker; the batch's last record is sensor_stop.
  transport::BatchV1 second = make_batch(stream, 4, 6);
  second.events = {transport::BatchEvent{4, process_json(4)},
                   transport::BatchEvent{6, lifecycle_json(6, "sensor_stop")}};
  second.loss_markers = {
      transport::LossMarker{5, 5, transport::LossStage::pipeline, "pipeline_loss"}};
  ASSERT_EQ(submit(*store, first), AckStatus::accepted);
  ASSERT_EQ(submit(*store, make_batch(test_stream(1, std::string(kOtherCollector)), 1, 2)),
            AckStatus::accepted);
  ASSERT_EQ(submit(*store, second), AckStatus::accepted);
  store.reset();

  const Exported exported = export_all(file_system);
  EXPECT_EQ(exported.events,
            process_json(2) + "\n" + process_json(3) + "\n" + process_json(4) + "\n");
  EXPECT_EQ(exported.lifecycle,
            lifecycle_json(1, "sensor_start") + "\n" + lifecycle_json(6, "sensor_stop") + "\n");
  const ExportReport& report = exported.report;
  EXPECT_EQ(report.new_batches, 2U);
  EXPECT_EQ(report.duplicate_batches, 0U);
  EXPECT_EQ(report.other_collector_batches, 1U);
  EXPECT_EQ(report.events, 3U);
  EXPECT_EQ(report.lifecycle_records, 2U);
  EXPECT_EQ(report.loss_markers, 1U);
  EXPECT_EQ(report.loss_marked_sequences, 1U);
  ASSERT_EQ(report.listed_loss_markers.size(), 1U);
  EXPECT_EQ(report.listed_loss_markers[0].stage, "pipeline");
  EXPECT_EQ(report.listed_loss_markers[0].reason, "pipeline_loss");
  ASSERT_EQ(report.streams.size(), 1U);
  EXPECT_EQ(report.streams[0].stream_epoch, 1U);
  EXPECT_EQ(report.streams[0].first_sequence, 1U);
  EXPECT_EQ(report.streams[0].last_sequence, 6U);
  EXPECT_EQ(report.streams[0].out_of_order_batches, 0U);
  EXPECT_EQ(report.store.entries, 3U);

  const auto json = nlohmann::json::parse(report.to_json());
  EXPECT_EQ(json.at("format"), "agentforge.sensor.receiver_export");
  EXPECT_EQ(json.at("version"), 2);
  // Version 2 names the stream's nonce (DC-SEN-034), as the batches carried it.
  EXPECT_EQ(json.at("streams").at(0).at("stream_nonce"), report.streams[0].stream_nonce);
  EXPECT_EQ(report.streams[0].stream_nonce.size(), 32U);
  EXPECT_EQ(json.at("records").at("by_schema").at("agentforge.sensor.process_event"), 3);
  EXPECT_EQ(json.at("streams").at(0).at("last_sequence"), "6");
  EXPECT_TRUE(json.at("stream_state").is_object());
}

TEST(LogExport, ABatchStoredTwiceIsExportedOnce) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  const auto stream = test_stream();
  const auto second = make_batch(stream, 4, 6);
  ASSERT_EQ(submit(*store, make_batch(stream, 1, 3)), AckStatus::accepted);
  // The append succeeds and its fsync reports failure, so the resend is stored again.
  file_system.fail_once(file_system.mutating_operations() + 1);
  ASSERT_EQ(submit(*store, second), AckStatus::rejected);
  ASSERT_EQ(submit(*store, second), AckStatus::accepted);
  store.reset();
  file_system.crash(CrashMode::keep_volatile);

  const Exported exported = export_all(file_system);
  EXPECT_EQ(exported.report.store.duplicate_entries, 1U);
  EXPECT_EQ(exported.report.new_batches, 2U);
  EXPECT_EQ(exported.report.duplicate_batches, 1U);
  EXPECT_EQ(exported.report.events, 6U);
  std::istringstream lines(exported.events);
  std::string line;
  std::uint64_t expected = 1;
  while (std::getline(lines, line)) {
    EXPECT_EQ(nlohmann::json::parse(line).at("sequence"), std::to_string(expected));
    ++expected;
  }
  EXPECT_EQ(expected, 7U);
}

TEST(LogExport, ReportsStreamsInOrderAndBatchesThatSkipAhead) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  ASSERT_EQ(submit(*store, make_batch(test_stream(1), 1, 2)), AckStatus::accepted);
  // Sequences 3 and 4 of epoch 1 never arrive.
  ASSERT_EQ(submit(*store, make_batch(test_stream(1), 5, 6)), AckStatus::accepted);
  ASSERT_EQ(submit(*store, make_batch(test_stream(2), 1, 4)), AckStatus::accepted);
  store.reset();

  const ExportReport report = export_all(file_system).report;
  ASSERT_EQ(report.streams.size(), 2U);
  EXPECT_EQ(report.streams[0].stream_epoch, 1U);
  EXPECT_EQ(report.streams[0].out_of_order_batches, 1U);
  EXPECT_EQ(report.streams[0].last_sequence, 6U);
  EXPECT_EQ(report.streams[1].stream_epoch, 2U);
  EXPECT_EQ(report.streams[1].out_of_order_batches, 0U);
  EXPECT_EQ(report.streams[1].events, 4U);
}

TEST(LogExport, ListsLossMarkersUpToTheLimitAndCountsTheRest) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  transport::BatchV1 batch = make_batch(test_stream(), 1, 1);
  batch.last_sequence = 5;
  batch.loss_markers = {transport::LossMarker{2, 3, transport::LossStage::spool, "spool_full"},
                        transport::LossMarker{4, 5, transport::LossStage::staging, "queue_full"}};
  ASSERT_EQ(submit(*store, batch), AckStatus::accepted);
  store.reset();

  ExportOptions options = export_options();
  options.max_listed_loss_markers = 1;
  const ExportReport report = export_all(file_system, options).report;
  EXPECT_EQ(report.loss_markers, 2U);
  EXPECT_EQ(report.loss_marked_sequences, 4U);
  EXPECT_EQ(report.listed_loss_markers.size(), 1U);
  EXPECT_TRUE(report.loss_markers_truncated);
  EXPECT_EQ(report.streams.at(0).loss_marked_sequences, 4U);
}

TEST(LogExport, RefusesAMissingDirectoryAndABadCollectorAndCreatesNothing) {
  MemoryFileSystem file_system;
  std::ostringstream events;
  std::ostringstream lifecycle;
  const auto missing = export_log(export_options(), file_system, events, lifecycle);
  ASSERT_FALSE(missing);
  EXPECT_EQ(missing.error().code, ErrorCode::invalid_argument);
  auto status = file_system.status("/state");
  ASSERT_TRUE(status);
  EXPECT_FALSE(status.value().exists);

  ExportOptions bad = export_options();
  bad.collector_id = "../collector";
  const auto refused = export_log(bad, file_system, events, lifecycle);
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, ErrorCode::invalid_argument);
}

TEST(LogExport, AnEmptyStoreExportsNothing) {
  MemoryFileSystem file_system;
  ASSERT_NE(open_store(file_system), nullptr);
  const Exported exported = export_all(file_system);
  EXPECT_TRUE(exported.events.empty());
  EXPECT_TRUE(exported.lifecycle.empty());
  EXPECT_EQ(exported.report.new_batches, 0U);
  EXPECT_TRUE(exported.report.streams.empty());
}

TEST(LogExport, AFailedOutputIsAnIoError) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  ASSERT_EQ(submit(*store, make_batch(test_stream(), 1, 3)), AckStatus::accepted);
  store.reset();
  std::ostringstream events;
  events.setstate(std::ios::badbit);
  std::ostringstream lifecycle;
  const auto failed = export_log(export_options(), file_system, events, lifecycle);
  ASSERT_FALSE(failed);
  EXPECT_EQ(failed.error().code, ErrorCode::io_error);
}

TEST(LogExport, DamageFailsClosed) {
  MemoryFileSystem file_system;
  auto store = open_store(file_system);
  ASSERT_NE(store, nullptr);
  ASSERT_EQ(submit(*store, make_batch(test_stream(), 1, 3)), AckStatus::accepted);
  ASSERT_EQ(submit(*store, make_batch(test_stream(), 4, 6)), AckStatus::accepted);
  store.reset();
  // Flip one payload byte of the first entry: its checksum no longer matches.
  const std::string segment = "/state/collectors/c_collector-1/log-0000000001.afrl";
  auto all = file_system.status(segment);
  ASSERT_TRUE(all);
  auto content = file_system.read_range(segment, 0, all.value().size);
  ASSERT_TRUE(content);
  spool::Bytes damaged = content.value();
  damaged[kLogHeaderBytes + 6] ^= 0x01U;
  auto file = file_system.create_file(segment, spool::CreateMode::truncate);
  ASSERT_TRUE(file);
  ASSERT_TRUE(file.value()->append(damaged));
  ASSERT_TRUE(file.value()->sync());
  ASSERT_TRUE(file.value()->close());

  std::ostringstream events;
  std::ostringstream lifecycle;
  const auto refused = export_log(export_options(), file_system, events, lifecycle);
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, ErrorCode::invalid_state);
}

}  // namespace
}  // namespace agentforge::sensor::receiver
