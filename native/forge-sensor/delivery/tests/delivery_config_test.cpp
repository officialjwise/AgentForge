// The delivery output from a configuration 1.3: option mapping and DeliveryOutput::open.
#include "agentforge/sensor/delivery/delivery_config.hpp"

#include <chrono>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/delivery/delivery_output.hpp"
#include "agentforge/sensor/delivery/stream_epoch_store.hpp"
#include "agentforge/sensor/delivery/transport_state.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "delivery_test_support.hpp"

namespace agentforge::sensor::delivery {
namespace {

using std::chrono::milliseconds;
using test::MemoryFileSystem;

// A configuration 1.3 with the delivery output; `pipeline` is the pipeline section's members.
std::string document(std::string_view sync = R"("sync_mode":"every_batch")",
                     std::string_view pipeline = "") {
  std::string text =
      R"({"schema":"agentforge.sensor.config","schema_version":"1.3","config_version":"cfg-d1",)"
      R"("collector_id":"collector-delivery-1","profile":"development","source":{"kind":"mock"},)";
  if (!pipeline.empty()) {
    text += R"("pipeline":{)" + std::string(pipeline) + "},";
  }
  text += R"("spool":{"directory":"/state","budget_bytes":1048576,"segment_bytes":65536,)"
          R"("max_payload_bytes":16384,"max_quarantine_bytes":4096,)" +
          std::string(sync) + "},";
  text +=
      R"("delivery":{"host":"receiver.synthetic.test","port":7443,)"
      R"("server_name":"receiver.synthetic.test","ca_file":"/etc/agentforge/ca.pem",)"
      R"("cert_file":"/etc/agentforge/collector.pem","key_file":"/etc/agentforge/collector.key",)"
      R"("batch_max_events":50,"batch_max_bytes":8192,"batch_max_delay_ms":100,)"
      R"("backoff_base_ms":250,"backoff_factor":3,"backoff_cap_ms":4000}})";
  return text;
}

SensorConfig parsed(const std::string& text) {
  auto result = parse_sensor_config(text);
  if (!result.has_value()) {
    ADD_FAILURE() << "configuration rejected: " << result.error().front().path << " "
                  << result.error().front().message;
    return {};
  }
  return std::move(result).value();
}

struct OutputRig {
  MemoryFileSystem file_system;
  FakeClock clock{test::test_boot(1), test::kNow, std::nullopt};
  test::CountingIds ids;

  [[nodiscard]] Result<std::unique_ptr<DeliveryOutput>> open(const SensorConfig& config) {
    return DeliveryOutput::open(config, file_system, clock, ids);
  }
};

TEST(DeliveryConfigMapping, TheSpoolSectionGivesTheSpoolOptions) {
  const SensorConfig config = parsed(document(R"("sync_mode":"interval","sync_interval_ms":250)"));
  ASSERT_TRUE(config.spool.has_value());
  const spool::SpoolOptions options = spool_options(*config.spool, "collector-x");
  EXPECT_EQ(options.directory, "/state");
  EXPECT_EQ(options.collector_id, "collector-x");
  EXPECT_EQ(options.budget_bytes, 1048576U);
  EXPECT_EQ(options.segment_bytes, 65536U);
  EXPECT_EQ(options.max_payload_bytes, 16384U);
  EXPECT_EQ(options.sync_mode, spool::SyncMode::interval);
  EXPECT_EQ(options.sync_interval, milliseconds{250});
  EXPECT_EQ(options.max_quarantine_bytes, 4096U);
  EXPECT_TRUE(options.encryption);  // there is no key to turn it off
  const SensorConfig every_batch = parsed(document());
  EXPECT_EQ(spool_options(*every_batch.spool, "c").sync_mode, spool::SyncMode::every_batch);
}

TEST(DeliveryConfigMapping, TheDeliverySectionGivesTheBatchAndBackoffOptions) {
  const SensorConfig config = parsed(document());
  ASSERT_TRUE(config.delivery.has_value());
  const transport::BatcherOptions batching = batcher_options(*config.delivery);
  EXPECT_EQ(batching.max_events, 50U);
  EXPECT_EQ(batching.max_bytes, 8192U);
  EXPECT_EQ(batching.max_delay, milliseconds{100});
  EXPECT_EQ(batching.first_uncovered_sequence, 1U);
  const transport::BackoffOptions backoff = backoff_options(*config.delivery);
  EXPECT_EQ(backoff.base, milliseconds{250});
  EXPECT_EQ(backoff.factor, 3U);
  EXPECT_EQ(backoff.cap, milliseconds{4000});
}

TEST(DeliveryOutput, NeedsTheDeliveryOutputSections) {
  OutputRig rig;
  SensorConfig config = parsed(document());
  config.delivery.reset();
  const auto opened = rig.open(config);
  ASSERT_FALSE(opened.has_value());
  EXPECT_EQ(opened.error().code, ErrorCode::invalid_argument);
  // Nothing was created.
  EXPECT_FALSE(
      rig.file_system
          .contents(std::string(test::kStateDirectory) + "/" + std::string(kStreamEpochFileName))
          .has_value());
}

TEST(DeliveryOutput, OpensItsPartsAndStartsWithoutTransport) {
  OutputRig rig;
  const SensorConfig config = parsed(document());
  auto opened = rig.open(config);
  ASSERT_TRUE(opened.has_value()) << opened.error().message;
  DeliveryOutput& output = *opened.value();
  // The sender has not reported yet.
  EXPECT_EQ(output.transport_board().transport_state().degraded_reasons,
            std::vector<std::string>{std::string(kTransportNotStartedReason)});
  const DeliveryHealth& health = output.health();
  EXPECT_EQ(health.degraded_reasons(),
            std::vector<std::string>{std::string(kTransportNotStartedReason)});
  ASSERT_TRUE(health.delivery_metrics().has_value());
  EXPECT_EQ(*health.delivery_metrics(), DeliveryMetrics{});
  EXPECT_EQ(health.transport_loss(), 0U);
  EXPECT_EQ(health.spool_loss(), 0U);
  ASSERT_TRUE(health.spool_usage().has_value());
  EXPECT_EQ(health.spool_usage()->bytes_limit, 1048576U);
  EXPECT_EQ(health.spool_usage()->records, 0U);
  // The state directory holds the epoch record and the spool's encrypted state.
  EXPECT_EQ(output.epochs().last_reserved(), 0U);
  EXPECT_TRUE(rig.file_system.contents("/state/spool.key").has_value());
  EXPECT_FALSE(output.signal().closed());
  ASSERT_TRUE(output.close().has_value());
  EXPECT_TRUE(output.signal().closed());
}

TEST(DeliveryOutput, PipelineOptionsReserveEveryEpochAboveTheLastRun) {
  OutputRig rig;
  const SensorConfig config = parsed(document());
  {
    auto opened = rig.open(config);
    ASSERT_TRUE(opened.has_value()) << opened.error().message;
    auto options = opened.value()->pipeline_options(PipelineOptions::from_config(config));
    ASSERT_TRUE(options.has_value());
    EXPECT_EQ(options.value().initial_stream_epoch, 1U);
    EXPECT_EQ(options.value().collector_id, "collector-delivery-1");
    ASSERT_TRUE(static_cast<bool>(options.value().reserve_stream_epoch));
    ASSERT_TRUE(options.value().reserve_stream_epoch(1).has_value());
    ASSERT_TRUE(options.value().reserve_stream_epoch(2).has_value());
    EXPECT_FALSE(options.value().reserve_stream_epoch(2).has_value());  // never twice
    EXPECT_EQ(opened.value()->epochs().last_reserved(), 2U);
    ASSERT_TRUE(opened.value()->close().has_value());
  }
  // The next process starts above every epoch reserved before, whatever the configuration says.
  {
    auto opened = rig.open(config);
    ASSERT_TRUE(opened.has_value()) << opened.error().message;
    const auto options = opened.value()->pipeline_options(PipelineOptions::from_config(config));
    ASSERT_TRUE(options.has_value());
    EXPECT_EQ(options.value().initial_stream_epoch, 3U);
    ASSERT_TRUE(opened.value()->close().has_value());
  }
  // A configured initial epoch above them is kept.
  const SensorConfig raised =
      parsed(document(R"("sync_mode":"every_batch")", R"("initial_stream_epoch":"40")"));
  auto opened = rig.open(raised);
  ASSERT_TRUE(opened.has_value()) << opened.error().message;
  const auto options = opened.value()->pipeline_options(PipelineOptions::from_config(raised));
  ASSERT_TRUE(options.has_value());
  EXPECT_EQ(options.value().initial_stream_epoch, 40U);
  ASSERT_TRUE(opened.value()->close().has_value());
}

TEST(DeliveryOutput, ACorruptEpochRecordKeepsTheOutputClosed) {
  OutputRig rig;
  const SensorConfig config = parsed(document());
  {
    auto opened = rig.open(config);
    ASSERT_TRUE(opened.has_value()) << opened.error().message;
    ASSERT_TRUE(opened.value()->close().has_value());
  }
  const std::string record = "/state/" + std::string(kStreamEpochFileName);
  auto bytes = rig.file_system.contents(record);
  ASSERT_TRUE(bytes.has_value());
  bytes->back() = static_cast<std::uint8_t>(bytes->back() ^ 0x01U);
  rig.file_system.overwrite(record, *bytes);
  const auto opened = rig.open(config);
  ASSERT_FALSE(opened.has_value());
  EXPECT_EQ(opened.error().code, ErrorCode::invalid_state);
}

}  // namespace
}  // namespace agentforge::sensor::delivery
