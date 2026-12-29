// The collector delivery composition (Phase 1D): the mapping of the sender's status into health,
// the options taken from configuration 1.3, the live stream sink, the runtime's run order, and two
// end-to-end runs of the real pipeline over the mock source through the runtime and the real test
// receiver, joined by the in-memory network (the TLS path is in loopback/).
#include "agentforge/sensor/collector/delivery_runtime.hpp"

#include <algorithm>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <tuple>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/mock/mock_event_source.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/receiver/enrollment.hpp"
#include "agentforge/sensor/receiver/receiver.hpp"
#include "agentforge/sensor/sender/sender.hpp"
#include "agentforge/sensor/sequence.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "agentforge/sensor/transport/batcher.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "agentforge/sensor/transport/testing/memory_connection.hpp"
#include "agentforge/sensor/workload_resolver.hpp"
#include "memory_file_system.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor::collector {
namespace {

using namespace std::chrono_literals;
namespace harness = ::agentforge::sensor::test;
using spool::testing::MemoryFileSystem;
using transport::StreamIdentity;

constexpr std::string_view kStateDirectory = "/state";
constexpr std::string_view kReceiverDirectory = "/receiver";
constexpr std::chrono::milliseconds kWait = 10s;

SensorConfig collector_config() {
  SensorConfig config;
  config.config_version = "test-config-1";
  config.collector_id = std::string(harness::kCollector);
  config.source = SourceSelection::mock;
  SpoolConfig spool;
  spool.directory = std::string(kStateDirectory);
  spool.budget_bytes = std::uint64_t{1} << 20U;
  spool.segment_bytes = std::uint64_t{64} * 1024;
  spool.max_payload_bytes = std::uint64_t{16} * 1024;
  config.spool = spool;
  DeliveryConfig delivery;
  delivery.host = "127.0.0.1";
  delivery.port = 7443;
  delivery.server_name = "receiver.synthetic.test";
  delivery.ca_file = "/nonexistent/agentforge-test/ca.crt";
  delivery.cert_file = "/nonexistent/agentforge-test/collector.crt";
  delivery.key_file = "/nonexistent/agentforge-test/collector.key";
  delivery.batch_max_events = 4;
  delivery.batch_max_bytes = 16U * 1024U;
  delivery.batch_max_delay = 200ms;
  delivery.in_flight_window = 8;
  delivery.backoff_base = 20ms;
  delivery.backoff_factor = 3;
  delivery.backoff_cap = 900ms;
  delivery.connect_timeout = 1'500ms;
  delivery.handshake_timeout = 2'500ms;
  delivery.heartbeat_interval = 7s;
  config.delivery = delivery;
  return config;
}

bool eventually(const std::function<bool()>& condition) {
  const auto deadline = std::chrono::steady_clock::now() + kWait;
  while (std::chrono::steady_clock::now() < deadline) {
    if (condition()) {
      return true;
    }
    std::this_thread::sleep_for(5ms);
  }
  return condition();
}

bool exists(spool::SpoolFileSystem& file_system, std::string_view path) {
  const auto status = file_system.status(std::string(path));
  return !status.has_value() || status.value().exists;
}

bool has(const std::vector<std::string>& reasons, std::string_view reason) {
  return std::find(reasons.begin(), reasons.end(), reason) != reasons.end();
}

// --- transport_state_of ---

TEST(TransportStateOf, MapsTheSenderCountersIntoHealth) {
  sender::SenderStatus status;
  status.state = sender::SenderState::streaming;
  status.batches_sent = 40;
  status.durable_acks = 30;
  status.settled_by_coverage = 5;
  status.non_durable_acks = 2;
  status.retryable_rejections = 3;
  status.reconnects = 4;
  status.pending_records = 6;
  status.oldest_pending_age_ns = 2'500'000'000;
  status.quarantined = 1;
  status.quarantined_events = 9;

  const auto state = transport_state_of(status);
  EXPECT_EQ(state.metrics.batches_sent, 40U);
  EXPECT_EQ(state.metrics.batches_acked, 35U) << "durable ACKs and durable coverage only";
  EXPECT_EQ(state.metrics.retries, 3U);
  EXPECT_EQ(state.metrics.reconnects, 4U);
  EXPECT_EQ(state.metrics.oldest_unacked_age_ms, std::optional<std::uint64_t>(2'500));
  EXPECT_EQ(state.metrics.ack_latency.samples, 0U) << "not measured: no samples";
  EXPECT_FALSE(state.metrics.ack_latency.p50_ms.has_value());
  EXPECT_EQ(state.metrics.end_to_end_latency.samples, 0U);
  EXPECT_EQ(state.events_lost, 9U);

  status.pending_records = 0;
  EXPECT_FALSE(transport_state_of(status).metrics.oldest_unacked_age_ms.has_value());
  status.pending_records = 1;
  status.oldest_pending_age_ns.reset();
  EXPECT_FALSE(transport_state_of(status).metrics.oldest_unacked_age_ms.has_value());
}

TEST(TransportStateOf, NamesCurrentAndStickyConditions) {
  sender::SenderStatus status;
  EXPECT_TRUE(transport_state_of(status).degraded_reasons.empty());

  status.state = sender::SenderState::backoff;
  status.last_session_end = sender::SessionEnd::connect_failed;
  EXPECT_EQ(transport_state_of(status).degraded_reasons,
            std::vector<std::string>{std::string(kReceiverUnreachableReason)});

  for (const auto end :
       {sender::SessionEnd::connection_failed, sender::SessionEnd::receiver_error,
        sender::SessionEnd::protocol_violation, sender::SessionEnd::hello_ack_timeout,
        sender::SessionEnd::heartbeat_timeout, sender::SessionEnd::retryable_rejection}) {
    status.last_session_end = end;
    EXPECT_EQ(transport_state_of(status).degraded_reasons,
              std::vector<std::string>{std::string(kReceiverSessionFailedReason)})
        << sender::to_string(end);
  }
  // A session open again clears the failure of the last one.
  status.state = sender::SenderState::streaming;
  EXPECT_TRUE(transport_state_of(status).degraded_reasons.empty());

  status.last_session_end = sender::SessionEnd::version_mismatch;
  EXPECT_TRUE(has(transport_state_of(status).degraded_reasons, kReceiverVersionMismatchReason));
  status.last_session_end = sender::SessionEnd::limits_exceeded;
  EXPECT_TRUE(has(transport_state_of(status).degraded_reasons, kReceiverLimitsExceededReason));
  status.last_session_end = sender::SessionEnd::drained;
  status.settle_retries_pending = 1;
  EXPECT_TRUE(has(transport_state_of(status).degraded_reasons, kSpoolSettleFailedReason));
  status.settle_retries_pending = 0;
  status.quarantined = 1;
  status.unsendable_records = 1;
  const auto sticky = transport_state_of(status).degraded_reasons;
  EXPECT_EQ(sticky, (std::vector<std::string>{std::string(kBatchQuarantinedReason),
                                              std::string(kSpoolRecordUnsendableReason)}));
}

// --- options from configuration 1.3 ---

TEST(SenderOptionsFrom, TakesTheDeliverySection) {
  const SensorConfig config = collector_config();
  const auto options = sender_options_from(config, std::string(64, 'a'));
  ASSERT_TRUE(options.has_value()) << options.error().message;
  EXPECT_EQ(options.value().collector_id, config.collector_id);
  EXPECT_EQ(options.value().config_version, std::optional<std::string>(config.config_version));
  EXPECT_EQ(options.value().binary_sha256, std::optional<std::string>(std::string(64, 'a')));
  EXPECT_EQ(options.value().backoff.base, 20ms);
  EXPECT_EQ(options.value().backoff.factor, 3U);
  EXPECT_EQ(options.value().backoff.cap, 900ms);
  EXPECT_EQ(options.value().connect_timeout, 4'000ms) << "TCP connect plus TLS handshake";
  EXPECT_EQ(options.value().hello_ack_timeout, 2'500ms);
  EXPECT_EQ(options.value().heartbeat_interval, 7s);
  EXPECT_EQ(options.value().max_in_flight_batches, 8U);
}

TEST(SenderOptionsFrom, RefusesAConfigurationWithoutDelivery) {
  SensorConfig config = collector_config();
  config.delivery.reset();
  EXPECT_EQ(sender_options_from(config, std::nullopt).error().code, ErrorCode::invalid_argument);
}

TEST(TlsOptionsFrom, CopiesTheDeliverySection) {
  const DeliveryConfig delivery = *collector_config().delivery;
  const tls::ClientOptions options = tls_options_from(delivery);
  EXPECT_EQ(options.host, delivery.host);
  EXPECT_EQ(options.port, delivery.port);
  EXPECT_EQ(options.server_name, delivery.server_name);
  EXPECT_EQ(options.ca_file, delivery.ca_file);
  EXPECT_EQ(options.certificate_file, delivery.cert_file);
  EXPECT_EQ(options.key_file, delivery.key_file);
  EXPECT_EQ(options.connect_timeout, delivery.connect_timeout);
  EXPECT_EQ(options.handshake_timeout, delivery.handshake_timeout);
}

// --- LiveStreamSink ---

// Records every call in a shared log, accepting everything.
class LoggingSink final : public EventSink {
 public:
  explicit LoggingSink(std::vector<std::string>& log) : log_(log) {}
  Result<SinkAck> submit(std::span<const NormalizedEvent> events) override {
    log_.push_back("submit " + std::to_string(events.size()));
    return Result<SinkAck>::success(SinkAck{events.size()});
  }
  Result<void> poll(Deadline /*deadline*/) override {
    log_.emplace_back("poll");
    return Result<void>::success();
  }
  Result<void> end_stream(const StreamKey& stream, std::uint64_t last_sequence) override {
    log_.push_back("end " + std::to_string(stream.stream_epoch) + " " +
                   std::to_string(last_sequence));
    return Result<void>::success();
  }
  Result<void> flush(Deadline /*deadline*/) override {
    log_.emplace_back("flush");
    return Result<void>::success();
  }
  Result<void> seal(Deadline /*deadline*/) override {
    log_.emplace_back("seal");
    return Result<void>::success();
  }

 private:
  std::vector<std::string>& log_;
};

NormalizedEvent event_of(std::uint64_t epoch, std::uint64_t sequence, std::uint8_t boot = 1) {
  NormalizedEvent event;
  event.event.collector_id = std::string(harness::kCollector);
  event.event.boot_id = harness::boot(boot);
  event.event.stream_epoch = epoch;
  event.event.sequence = sequence;
  return event;
}

TEST(LiveStreamSink, ReportsEachStreamOnceBeforeItReachesTheInnerSink) {
  std::vector<std::string> log;
  LoggingSink inner(log);
  // The run's stream nonce (DC-SEN-034): every stream reported carries it.
  transport::RandomId nonce;
  nonce.bytes.fill(0x5a);
  LiveStreamSink sink(inner, nonce);
  sink.set_listener([&log, &nonce](const StreamIdentity& stream) {
    EXPECT_EQ(stream.stream_nonce, nonce);
    log.push_back("live " + std::to_string(stream.stream_epoch) + " boot " +
                  std::to_string(stream.boot_id == harness::boot(1) ? 1 : 2));
  });

  const std::vector<NormalizedEvent> first{event_of(1, 1), event_of(1, 2)};
  ASSERT_TRUE(sink.submit(first).has_value());
  const std::vector<NormalizedEvent> again{event_of(1, 3)};
  ASSERT_TRUE(sink.submit(again).has_value());
  // A reboot during the run: the next epoch under a new boot ID, in the same submission.
  const std::vector<NormalizedEvent> rebooted{event_of(1, 4), event_of(2, 1, 2)};
  ASSERT_TRUE(sink.submit(rebooted).has_value());
  ASSERT_TRUE(sink.poll(Deadline{}).has_value());
  // The pipeline's stop: a stream whose events never reached the sink, then the flush.
  ASSERT_TRUE(sink.end_stream(StreamKey{std::string(harness::kCollector), harness::boot(2), 3}, 5)
                  .has_value());
  ASSERT_TRUE(sink.end_stream(StreamKey{std::string(harness::kCollector), harness::boot(2), 3}, 6)
                  .has_value());
  ASSERT_TRUE(sink.flush(Deadline{}).has_value());

  EXPECT_EQ(log, (std::vector<std::string>{"live 1 boot 1", "submit 2", "submit 1", "live 2 boot 2",
                                           "submit 2", "poll", "live 3 boot 2", "end 3 5",
                                           "end 3 6", "flush"}));
}

TEST(LiveStreamSink, AnEndWithNothingIssuedReportsNothing) {
  std::vector<std::string> log;
  LoggingSink inner(log);
  LiveStreamSink sink(inner, transport::RandomId{});
  sink.set_listener([&log](const StreamIdentity& /*stream*/) { log.emplace_back("live"); });
  ASSERT_TRUE(sink.end_stream(StreamKey{std::string(harness::kCollector), harness::boot(1), 1}, 0)
                  .has_value());
  EXPECT_EQ(log, (std::vector<std::string>{"end 1 0"}));
}

// --- DeliveryRuntime ---

struct Randomness {
  transport::RandomBatchIdSource ids;
  transport::OpenSslRandomSource random;
};

TEST(DeliveryRuntimeOpen, RefusesMissingTlsFilesBeforeTouchingTheStateDirectory) {
  MemoryFileSystem file_system;
  SystemClock clock(harness::boot(1));
  Randomness randomness;
  const auto opened = DeliveryRuntime::open(
      collector_config(), {file_system, clock, randomness.ids, randomness.random, nullptr});
  ASSERT_FALSE(opened.has_value());
  EXPECT_EQ(opened.error().code, ErrorCode::invalid_argument);
  EXPECT_NE(opened.error().message.find("TLS"), std::string::npos) << opened.error().message;
  EXPECT_FALSE(exists(file_system, kStateDirectory)) << "fail closed before anything is written";
}

TEST(DeliveryRuntimeOpen, RefusesOptionsAndConfigurationsItCannotRun) {
  MemoryFileSystem file_system;
  SystemClock clock(harness::boot(1));
  Randomness randomness;
  transport::testing::MemoryNetwork network{std::string(harness::kCollector)};
  const auto connector = network.connector();
  const DeliveryRuntime::Dependencies dependencies{file_system, clock, randomness.ids,
                                                   randomness.random, connector.get()};

  DeliveryRuntimeOptions options;
  options.status_interval = 0ms;
  EXPECT_EQ(DeliveryRuntime::open(collector_config(), dependencies, options).error().code,
            ErrorCode::invalid_argument);
  options = {};
  options.status_interval = 11s;
  EXPECT_EQ(DeliveryRuntime::open(collector_config(), dependencies, options).error().code,
            ErrorCode::invalid_argument);
  options = {};
  options.stop_timeout = -1ms;
  EXPECT_EQ(DeliveryRuntime::open(collector_config(), dependencies, options).error().code,
            ErrorCode::invalid_argument);

  SensorConfig no_spool = collector_config();
  no_spool.spool.reset();
  EXPECT_EQ(DeliveryRuntime::open(no_spool, dependencies).error().code,
            ErrorCode::invalid_argument);
  EXPECT_FALSE(exists(file_system, kStateDirectory));
}

// The files of a state directory and their bytes, one level of subdirectories included (the
// spool's quarantine/): what a VM snapshot or a backup of the directory holds.
std::map<std::string, spool::Bytes> copy_of(MemoryFileSystem& file_system,
                                            const std::string& directory) {
  std::map<std::string, spool::Bytes> files;
  const auto names = file_system.list(directory);
  EXPECT_TRUE(names.has_value());
  if (!names.has_value()) {
    return files;
  }
  for (const std::string& name : names.value()) {
    std::string path = directory;
    path.append("/").append(name);
    if (const auto status = file_system.status(path); status && status.value().is_directory) {
      for (auto& [inner, bytes] : copy_of(file_system, path)) {
        files.emplace(inner, std::move(bytes));
      }
    } else if (auto bytes = file_system.contents(path)) {
      files.emplace(path, std::move(*bytes));
    }
  }
  return files;
}

// Rolls the state directory back to `copy`: what was created since is removed, the rest restored.
void restore(MemoryFileSystem& file_system, const std::string& directory,
             const std::map<std::string, spool::Bytes>& copy) {
  for (const auto& [path, bytes] : copy_of(file_system, directory)) {
    if (!copy.contains(path)) {
      ASSERT_TRUE(file_system.remove(path).has_value()) << path;
    }
  }
  for (const auto& [path, bytes] : copy) {
    if (file_system.contents(path).has_value()) {
      file_system.overwrite(path, bytes);
    } else {
      auto file = file_system.create_file(path, spool::CreateMode::exclusive);
      ASSERT_TRUE(file.has_value()) << path;
      ASSERT_TRUE(file.value()->append(bytes).has_value());
      ASSERT_TRUE(file.value()->sync().has_value());
      ASSERT_TRUE(file.value()->close().has_value());
      file_system.set_permissions(path, 0600);
    }
  }
}

// A collector process over the main fixture: the runtime in a state directory of a shared file
// system, a pipeline over a fresh mock source. Each CollectorRun is one process lifetime.
class CollectorRun {
 public:
  CollectorRun(MemoryFileSystem& file_system, transport::Connector& connector,
               std::optional<std::chrono::milliseconds> stop_drain = std::nullopt)
      : file_system_(file_system), connector_(connector), stop_drain_(stop_drain) {}

  // SenderOptions::delivery_samples of the run; before start().
  void sample_deliveries(std::size_t kept) { delivery_samples_ = kept; }
  // The roles of the threads the runtime announced, sorted.
  [[nodiscard]] std::vector<std::string> announced() const {
    const std::lock_guard lock(announced_mutex_);
    std::vector<std::string> sorted = announced_;
    std::sort(sorted.begin(), sorted.end());
    return sorted;
  }

  // False, with a test failure, when a part fails to open or start.
  bool start() {
    DeliveryRuntimeOptions options;
    options.on_thread_start = [this](std::string_view role) {
      const std::lock_guard lock(announced_mutex_);
      announced_.emplace_back(role);
    };
    options.stop_timeout = 2s;
    options.status_interval = 5ms;
    options.adjust_sender = [this](sender::SenderOptions& sender) {
      sender.delivery_samples = delivery_samples_;
      sender.poll_slice = 5ms;
      sender.write_timeout = 2s;
    };
    auto opened = DeliveryRuntime::open(
        collector_config(), {file_system_, *clock_, ids_, random_, &connector_}, options);
    if (!opened) {
      ADD_FAILURE() << "runtime: " << opened.error().message;
      return false;
    }
    runtime_ = std::move(opened).value();
    auto pipeline_options = runtime_->pipeline_options(harness::default_options());
    if (!pipeline_options) {
      ADD_FAILURE() << "pipeline options: " << pipeline_options.error().message;
      return false;
    }
    if (stop_drain_.has_value()) {
      // Health 1.4 (D4): the pipeline's stop() drains the delivery before the stopped record.
      pipeline_options.value().stop_drain = runtime_->stop_drain_option(*stop_drain_);
    }
    auto source = mock::MockEventSource::from_fixture(harness::main_fixture());
    if (!source) {
      ADD_FAILURE() << "the main fixture does not load";
      return false;
    }
    source_ = std::move(source).value();
    resolver_ =
        std::make_unique<StaticWorkloadResolver>(harness::fixture_workloads(), std::nullopt);
    normalizer_ = std::make_unique<ProcessNormalizer>(*clock_, *resolver_,
                                                      pipeline_options.value().config_version);
    auto pipeline =
        SensorPipeline::create(std::move(pipeline_options).value(),
                               SensorPipeline::Parts{*source_, *normalizer_, runtime_->sink(),
                                                     *clock_, reporter_, &runtime_->health()});
    if (!pipeline) {
      ADD_FAILURE() << "pipeline: " << pipeline.error().message;
      return false;
    }
    pipeline_ = std::move(pipeline).value();
    if (auto started = runtime_->start(); !started) {
      ADD_FAILURE() << "runtime start: " << started.error().message;
      return false;
    }
    if (auto started = pipeline_->start(); !started) {
      ADD_FAILURE() << "pipeline start: " << started.error().message;
      return false;
    }
    return true;
  }

  // Runs the source to its end and stops the pipeline (its final flush); returns the stream and
  // the last sequence number the pipeline issued.
  std::pair<StreamIdentity, std::uint64_t> finish_source() {
    EXPECT_TRUE(pipeline_->wait_until_idle(kWait));
    pipeline_->stop();
    const HealthSnapshot snapshot = pipeline_->snapshot();
    return {StreamIdentity{std::string(harness::kCollector), snapshot.boot_id,
                           snapshot.stream_epoch, runtime_->stream_nonce()},
            snapshot.last_sequence.value_or(0)};
  }

  // A collector's shutdown order: the pipeline already stopped, then the runtime.
  void close() {
    runtime_->stop();
    EXPECT_TRUE(runtime_->close().has_value());
  }

  [[nodiscard]] DeliveryRuntime& runtime() const { return *runtime_; }
  [[nodiscard]] SensorPipeline& pipeline() const { return *pipeline_; }
  [[nodiscard]] std::vector<HealthSnapshot> reports() const { return reporter_.snapshots(); }

 private:
  MemoryFileSystem& file_system_;
  transport::Connector& connector_;
  std::optional<std::chrono::milliseconds> stop_drain_;
  std::size_t delivery_samples_{0};
  mutable std::mutex announced_mutex_;
  std::vector<std::string> announced_;
  std::unique_ptr<FakeClock> clock_ = harness::fixture_clock();
  transport::RandomBatchIdSource ids_;
  transport::OpenSslRandomSource random_;
  RecordingHealthReporter reporter_;
  std::unique_ptr<DeliveryRuntime> runtime_;
  std::unique_ptr<mock::MockEventSource> source_;
  std::unique_ptr<StaticWorkloadResolver> resolver_;
  std::unique_ptr<ProcessNormalizer> normalizer_;
  std::unique_ptr<SensorPipeline> pipeline_;
};

class CollectorRuntimeTest : public ::testing::Test {
 protected:
  void TearDown() override { stop_receiver(); }

  void start_receiver() {
    receiver::ReceiverOptions options;
    options.store.directory = std::string(kReceiverDirectory);
    // The collector's fake clock never advances, so it sends no heartbeat: announce the longest
    // interval so that the receiver never times a session out during a test.
    options.session.limits.heartbeat_interval_ms = transport::kMaxHeartbeatIntervalMs;
    options.session.hello_timeout = 5s;
    options.session.poll_interval = 5ms;
    options.accept_wait = 5ms;
    auto enrollment = receiver::Enrollment::from_ids({std::string(harness::kCollector)});
    ASSERT_TRUE(enrollment) << enrollment.error().message;
    auto created = receiver::Receiver::create(std::move(options), std::move(enrollment).value(),
                                              receiver_files_, receiver_clock_);
    ASSERT_TRUE(created) << created.error().message;
    receiver_ = std::move(created).value();
    listener_ = network_.listener();
    receiver_thread_ = std::thread([this] { receiver_failed_ = !receiver_->run(*listener_); });
  }

  void stop_receiver() {
    if (receiver_ != nullptr) {
      receiver_->stop();
    }
    if (receiver_thread_.joinable()) {
      receiver_thread_.join();
    }
  }

  [[nodiscard]] std::optional<std::uint64_t> held(const StreamIdentity& stream) const {
    return receiver_->store().highest_contiguous(stream);
  }

  [[nodiscard]] MemoryFileSystem& collector_files() { return collector_files_; }
  [[nodiscard]] transport::testing::MemoryNetwork& network() { return network_; }
  [[nodiscard]] transport::Connector& connector() { return *connector_; }
  [[nodiscard]] bool receiver_failed() const { return receiver_failed_; }
  [[nodiscard]] const receiver::ReceiverCounters& receiver_counters() const {
    return receiver_->counters();
  }

 private:
  MemoryFileSystem collector_files_;
  transport::testing::MemoryNetwork network_{std::string(harness::kCollector)};
  std::unique_ptr<transport::Connector> connector_ = network_.connector();
  MemoryFileSystem receiver_files_;
  SystemClock receiver_clock_{harness::boot(9)};
  std::unique_ptr<receiver::Receiver> receiver_;
  std::unique_ptr<transport::Listener> listener_;
  std::thread receiver_thread_;
  bool receiver_failed_{false};
};

TEST_F(CollectorRuntimeTest, CallsMustFollowTheRunOrder) {
  SystemClock clock(harness::boot(1));
  Randomness randomness;
  auto opened = DeliveryRuntime::open(collector_config(), {collector_files(), clock, randomness.ids,
                                                           randomness.random, &connector()});
  ASSERT_TRUE(opened.has_value()) << opened.error().message;
  DeliveryRuntime& runtime = *opened.value();
  EXPECT_EQ(runtime.start().error().code, ErrorCode::invalid_state) << "no sender yet";
  EXPECT_EQ(runtime.sender_status().state, sender::SenderState::idle);

  auto other = harness::default_options();
  other.collector_id = "another-collector";
  EXPECT_EQ(runtime.pipeline_options(other).error().code, ErrorCode::invalid_argument);
  const auto options = runtime.pipeline_options(harness::default_options());
  ASSERT_TRUE(options.has_value()) << options.error().message;
  EXPECT_EQ(options.value().initial_stream_epoch, 1U);
  EXPECT_TRUE(static_cast<bool>(options.value().reserve_stream_epoch));
  EXPECT_EQ(runtime.pipeline_options(harness::default_options()).error().code,
            ErrorCode::invalid_state);
  EXPECT_EQ(runtime.sender_status().live_stream,
            (StreamIdentity{std::string(harness::kCollector), harness::boot(1), 1,
                            runtime.stream_nonce()}));

  // Before the sender reports, health says the transport has not started.
  EXPECT_TRUE(has(runtime.health().degraded_reasons(), delivery::kTransportNotStartedReason));
  ASSERT_TRUE(runtime.start().has_value());
  EXPECT_EQ(runtime.start().error().code, ErrorCode::invalid_state);
  EXPECT_TRUE(eventually([&] {
    return !has(runtime.health().degraded_reasons(), delivery::kTransportNotStartedReason);
  }));
  runtime.stop();
  runtime.stop();
  EXPECT_TRUE(runtime.close().has_value());
  EXPECT_EQ(runtime.close().error().code, ErrorCode::invalid_state);
}

TEST_F(CollectorRuntimeTest, DeliversEveryNumberOfARunToTheReceiver) {
  start_receiver();
  CollectorRun run(collector_files(), connector());
  ASSERT_TRUE(run.start());
  const auto [stream, last] = run.finish_source();
  ASSERT_GT(last, 0U);
  ASSERT_TRUE(run.runtime().drain(kWait)) << "the spool did not drain to the receiver";
  run.runtime().stop();

  const auto& health = run.runtime().health();
  const auto metrics = health.delivery_metrics();
  ASSERT_TRUE(metrics.has_value());
  EXPECT_GT(metrics->batches_acked, 0U);
  EXPECT_EQ(metrics->batches_acked, metrics->batches_sent) << "every batch sent once, acked once";
  EXPECT_EQ(health.transport_loss(), std::optional<std::uint64_t>(0));
  EXPECT_EQ(health.spool_loss(), std::optional<std::uint64_t>(0));
  EXPECT_TRUE(health.degraded_reasons().empty()) << health.degraded_reasons().front();
  EXPECT_EQ(run.runtime().sender_status().live_stream, stream) << "the sender followed the stream";
  run.close();

  stop_receiver();
  EXPECT_FALSE(receiver_failed());
  EXPECT_EQ(held(stream), std::optional<std::uint64_t>(last))
      << "every sequence number from 1 to the last is durable at the receiver";
}

// I-3 (P-d export, DC-SEN-026): the runtime exports the spool's usage, so a run's commit-state
// counters reach the smoke tool's summary. Every durable acknowledgment rewrites the commit state;
// a run delivered without loss wrote it at least once, never failed, and still reads after close().
TEST_F(CollectorRuntimeTest, ExportsTheSpoolsCommitStateCountersOfARun) {
  start_receiver();
  CollectorRun run(collector_files(), connector());
  ASSERT_TRUE(run.start());
  const auto [stream, last] = run.finish_source();
  ASSERT_GT(last, 0U);
  ASSERT_TRUE(run.runtime().drain(kWait)) << "the spool did not drain to the receiver";
  run.runtime().stop();

  const spool::SpoolUsage usage = run.runtime().spool_usage();
  const sender::SenderStatus status = run.runtime().sender_status();
  EXPECT_GT(status.durable_acks, 0U);
  EXPECT_GE(usage.commit_state_writes, 1U) << "a durable acknowledgment writes the commit state";
  EXPECT_EQ(usage.commit_state_write_failures, 0U);
  EXPECT_GT(usage.commit_state_last_bytes, 0U);
  EXPECT_GE(usage.commit_state_bytes_written, usage.commit_state_last_bytes);
  EXPECT_GE(usage.commit_state_out_of_order_max, usage.commit_state_out_of_order);
  EXPECT_EQ(usage.pending_records, 0U) << "drained";
  run.close();

  const spool::SpoolUsage closed = run.runtime().spool_usage();
  EXPECT_EQ(closed.commit_state_writes, usage.commit_state_writes)
      << "closing writes no commit state and keeps the counters";
  EXPECT_EQ(closed.commit_state_bytes_written, usage.commit_state_bytes_written);
  stop_receiver();
  EXPECT_FALSE(receiver_failed());
}

// 1D-P: with samples on, every durable ACK of a run has one, readable after close(); off, the
// default, there is none. The runtime announces the sender and the bridge once each.
TEST_F(CollectorRuntimeTest, HandsOutTheDeliverySamplesOfARunAndAnnouncesItsThreads) {
  start_receiver();
  for (const std::size_t kept : {std::size_t{0}, std::size_t{1024}}) {
    CollectorRun run(collector_files(), connector());
    run.sample_deliveries(kept);
    ASSERT_TRUE(run.start());
    const auto [stream, last] = run.finish_source();
    ASSERT_GT(last, 0U);
    ASSERT_TRUE(run.runtime().drain(kWait));
    run.close();
    const auto taken = run.runtime().delivery_samples();
    const auto acks = run.runtime().sender_status().durable_acks;
    ASSERT_GT(acks, 0U);
    EXPECT_EQ(taken.not_kept, 0U);
    EXPECT_EQ(taken.samples.size(), kept == 0 ? 0U : acks);
    std::uint64_t next = 1;
    for (const auto& sample : taken.samples) {
      EXPECT_EQ(sample.stream_epoch, stream.stream_epoch);
      EXPECT_EQ(sample.first_sequence, next) << "the batches follow each other without a gap";
      EXPECT_EQ(sample.event_count, sample.last_sequence - sample.first_sequence + 1);
      EXPECT_EQ(sample.spool_answer, std::optional<spool::AckOutcome>(spool::AckOutcome::applied));
      next = sample.last_sequence + 1;
    }
    if (kept > 0) {
      EXPECT_EQ(next, last + 1) << "up to the last number issued";
    }
    EXPECT_EQ(run.announced(), (std::vector<std::string>{"bridge", "sender"}));
  }
  stop_receiver();
  EXPECT_FALSE(receiver_failed());
}

// Health 1.4 (DEC-1D-122 D4, DC-SEN-050): the stopped record follows the drain, so the last health
// record shows what was delivered, and says how the drain ended; no other record carries it.
TEST_F(CollectorRuntimeTest, TheStoppedRecordFollowsTheDrainAndCarriesItsOutcome) {
  start_receiver();
  CollectorRun run(collector_files(), connector(), kWait);
  ASSERT_TRUE(run.start());
  const auto [stream, last] = run.finish_source();
  ASSERT_GT(last, 0U);
  const auto reports = run.reports();
  ASSERT_GE(reports.size(), 2U);
  const HealthSnapshot& stopped = reports.back();
  ASSERT_EQ(stopped.state, HealthState::stopped);
  ASSERT_TRUE(stopped.delivery.has_value());
  ASSERT_TRUE(stopped.delivery->drain_outcome.has_value());
  EXPECT_EQ(stopped.delivery->drain_outcome->result, DrainResult::drained);
  EXPECT_EQ(stopped.delivery->drain_outcome->records_pending, 0U);
  EXPECT_GT(stopped.delivery->drain_outcome->batches_acknowledged, 0U);
  ASSERT_TRUE(stopped.spool.has_value());
  EXPECT_EQ(stopped.spool->records, 0U) << "the stopped record describes the run after the drain";
  EXPECT_EQ(stopped.delivery->batches_acked, stopped.delivery->drain_outcome->batches_acknowledged)
      << "the drain published the sender's final counters before the stopped record";
  for (std::size_t index = 0; index + 1 < reports.size(); ++index) {
    if (reports[index].delivery.has_value()) {
      EXPECT_FALSE(reports[index].delivery->drain_outcome.has_value()) << index;
    }
  }
  EXPECT_NE(
      to_json_line(stopped).find(R"("drain_outcome":{"result":"drained","records_pending":"0")"),
      std::string::npos);
  EXPECT_TRUE(run.runtime().drain(0ms)) << "nothing left for the collector's own drain";
  run.close();
  stop_receiver();
  EXPECT_FALSE(receiver_failed());
  EXPECT_EQ(held(stream), std::optional<std::uint64_t>(last));
}

TEST_F(CollectorRuntimeTest, ADrainWithoutAReceiverEndsReceiverUnavailableAndLosesNothing) {
  network().refuse_connections(true);
  CollectorRun run(collector_files(), connector(), 50ms);
  ASSERT_TRUE(run.start());
  const auto [stream, last] = run.finish_source();
  ASSERT_GT(last, 0U);
  const HealthSnapshot stopped = run.reports().back();
  ASSERT_EQ(stopped.state, HealthState::stopped);
  ASSERT_TRUE(stopped.delivery.has_value() && stopped.delivery->drain_outcome.has_value());
  EXPECT_EQ(stopped.delivery->drain_outcome->result, DrainResult::receiver_unavailable);
  EXPECT_GT(stopped.delivery->drain_outcome->records_pending, 0U) << "pending, not lost";
  EXPECT_EQ(stopped.delivery->drain_outcome->batches_acknowledged, 0U);
  EXPECT_EQ(stopped.loss.spool, std::optional<std::uint64_t>(0));
  EXPECT_EQ(stopped.loss.transport, std::optional<std::uint64_t>(0));
  run.close();
}

TEST_F(CollectorRuntimeTest, DrainOutcomeBeforePipelineOptionsIsNotConfigured) {
  SystemClock clock(harness::boot(1));
  Randomness randomness;
  auto opened = DeliveryRuntime::open(collector_config(), {collector_files(), clock, randomness.ids,
                                                           randomness.random, &connector()});
  ASSERT_TRUE(opened.has_value()) << opened.error().message;
  const DrainOutcome outcome = opened.value()->drain_outcome(0ms);
  EXPECT_EQ(outcome, (DrainOutcome{DrainResult::not_configured, 0, 0}));
  EXPECT_TRUE(opened.value()->close().has_value());
}

TEST_F(CollectorRuntimeTest, ARunWhileTheReceiverIsDownIsDeliveredByTheNextRun) {
  network().refuse_connections(true);
  StreamIdentity first_stream;
  std::uint64_t first_last = 0;
  {
    CollectorRun run(collector_files(), connector());
    ASSERT_TRUE(run.start());
    std::tie(first_stream, first_last) = run.finish_source();
    ASSERT_GT(first_last, 0U);
    EXPECT_TRUE(eventually([&] {
      return has(run.runtime().health().degraded_reasons(), kReceiverUnreachableReason);
    }));
    EXPECT_FALSE(run.runtime().drain(50ms)) << "nothing can leave the spool";
    run.close();
  }

  network().refuse_connections(false);
  start_receiver();
  CollectorRun next(collector_files(), connector());
  ASSERT_TRUE(next.start());
  const auto [second_stream, second_last] = next.finish_source();
  EXPECT_EQ(second_stream.stream_epoch, first_stream.stream_epoch + 1) << "epochs never repeat";
  ASSERT_TRUE(next.runtime().drain(kWait));
  next.close();

  stop_receiver();
  EXPECT_FALSE(receiver_failed());
  EXPECT_EQ(held(first_stream), std::optional<std::uint64_t>(first_last))
      << "the first run's stream arrived, whole, after the restart";
  EXPECT_EQ(held(second_stream), std::optional<std::uint64_t>(second_last));
}

// DC-SEN-034: the collector's state directory is rolled back to a copy taken between two runs (a
// VM snapshot restored, a backup put back), so the next run reserves the stream epoch the second
// run already used. The same mock fixture produces the same sequence numbers each time. Without a
// stream nonce the receiver held that epoch's numbers already: the third run's batches were
// answered as duplicates and settled, and its events never reached the receiver (a silent loss).
// With the nonce, the third run is a stream of its own: delivered whole, nothing settled as a
// duplicate or by another stream's coverage, and the reuse is visible at the receiver.
TEST_F(CollectorRuntimeTest, ARestoredStateDirectoryCannotTurnANewRunIntoDuplicates) {
  start_receiver();
  const std::string directory(kStateDirectory);
  const auto deliver = [this](StreamIdentity& stream, std::uint64_t& last,
                              sender::SenderStatus& status) {
    CollectorRun run(collector_files(), connector());
    ASSERT_TRUE(run.start());
    std::tie(stream, last) = run.finish_source();
    ASSERT_GT(last, 0U);
    ASSERT_TRUE(run.runtime().drain(kWait)) << "the spool did not drain to the receiver";
    status = run.runtime().sender_status();
    run.close();
  };
  StreamIdentity first;
  StreamIdentity second;
  StreamIdentity restored;
  std::uint64_t first_last = 0;
  std::uint64_t second_last = 0;
  std::uint64_t restored_last = 0;
  sender::SenderStatus status;

  deliver(first, first_last, status);
  const auto copy = copy_of(collector_files(), directory);
  ASSERT_TRUE(copy.contains(directory + "/stream-epoch"));
  deliver(second, second_last, status);
  EXPECT_EQ(second.stream_epoch, first.stream_epoch + 1);
  EXPECT_EQ(receiver_counters().sessions_epoch_reused.load(), 0U);

  restore(collector_files(), directory, copy);
  deliver(restored, restored_last, status);

  EXPECT_EQ(restored.stream_epoch, second.stream_epoch) << "the restored record repeats the epoch";
  EXPECT_NE(restored.stream_nonce, second.stream_nonce) << "each run draws its own nonce";
  EXPECT_NE(restored, second);
  EXPECT_EQ(restored_last, second_last) << "the same fixture, the same sequence numbers";
  EXPECT_EQ(status.duplicates, 0U) << "nothing of the restored run was answered as a duplicate";
  EXPECT_EQ(status.settled_by_coverage, 0U) << "no other stream's coverage settled its records";
  EXPECT_EQ(status.durable_acks, status.batches_sent) << "every batch durably accepted";
  EXPECT_GE(receiver_counters().sessions_epoch_reused.load(), 1U) << "the reuse is visible";
  EXPECT_EQ(receiver_counters().batches_duplicate.load(), 0U);

  stop_receiver();
  EXPECT_FALSE(receiver_failed());
  EXPECT_EQ(held(first), std::optional<std::uint64_t>(first_last));
  EXPECT_EQ(held(second), std::optional<std::uint64_t>(second_last)) << "kept as it was";
  EXPECT_EQ(held(restored), std::optional<std::uint64_t>(restored_last))
      << "the restored run's stream is whole at the receiver, next to the second run's";
}

}  // namespace
}  // namespace agentforge::sensor::collector
