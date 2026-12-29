// Sender tests: the sender thread against a scripted receiver on the test thread, over the
// in-memory network, with a fake clock (protocol timers move only when a test advances it) and a
// fixed random source (backoff delays are known).

#include "agentforge/sensor/sender/sender.hpp"

#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/error.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/spool/format.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/transport/frame.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "agentforge/sensor/transport/testing/memory_connection.hpp"
#include "memory_file_system.hpp"

namespace agentforge::sensor::sender {
namespace {

using namespace std::chrono_literals;
using spool::testing::MemoryFileSystem;
using transport::AckReason;
using transport::AckStatus;
using transport::AckV1;
using transport::BatchEvent;
using transport::BatchV1;
using transport::ErrorV1;
using transport::HeartbeatV1;
using transport::HelloAckV1;
using transport::HelloV1;
using transport::MessageV1;
using transport::ProtocolErrorCode;
using transport::ProtocolVersion;
using transport::RandomId;
using transport::ServerLimits;
using transport::StreamIdentity;

constexpr const char* kCollector = "collector-01";
constexpr std::uint64_t kStartNs = 1'000'000'000'000;
constexpr std::chrono::milliseconds kWait = 5s;
constexpr std::chrono::milliseconds kQuiet = 60ms;

BootId boot_of(char first_digit) {
  std::string text = "0f1e2d3c-4b5a-4968-8776-655443322110";
  text[0] = first_digit;
  return BootId::parse(text).value();
}

/// The run's stream nonce in these tests (DC-SEN-034).
RandomId run_nonce() {
  RandomId nonce;
  nonce.bytes.fill(0x3c);
  return nonce;
}

StreamIdentity stream(std::uint64_t epoch, char boot_digit = '0') {
  return StreamIdentity{kCollector, boot_of(boot_digit), epoch, run_nonce()};
}

StreamIdentity live_stream() { return stream(3); }

RandomId random_id(std::uint8_t seed) {
  RandomId id;
  for (std::size_t index = 0; index < id.bytes.size(); ++index) {
    id.bytes[index] = static_cast<std::uint8_t>(seed + index);
  }
  return id;
}

/// A batch as the composition stores it: the encoded BATCH payload under its batch ID.
struct Stored {
  spool::RecordId id;
  StreamIdentity stream;
  std::uint64_t first{0};
  std::uint64_t last{0};
  std::uint32_t events{0};
  std::string payload;
};

Stored make_batch(std::uint8_t seed, const StreamIdentity& of, std::uint64_t first,
                  std::uint32_t events = 2) {
  BatchV1 batch;
  batch.batch_id = random_id(seed);
  batch.stream = of;
  batch.first_sequence = first;
  batch.last_sequence = first + events - 1;
  batch.created_monotonic_ns = 1000 + seed;
  for (std::uint32_t index = 0; index < events; ++index) {
    const std::uint64_t sequence = first + index;
    batch.events.push_back(
        BatchEvent{sequence, R"({"sequence":")" + std::to_string(sequence) + R"(","pad":""})"});
  }
  auto payload = transport::encode_payload(MessageV1{batch});
  EXPECT_TRUE(payload.has_value());
  Stored stored;
  stored.id.bytes = batch.batch_id.bytes;
  stored.stream = of;
  stored.first = batch.first_sequence;
  stored.last = batch.last_sequence;
  stored.events = events;
  stored.payload = payload.has_value() ? payload.value() : std::string();
  return stored;
}

spool::BatchInput input_of(const Stored& stored, const spool::Bytes& bytes) {
  spool::BatchInput input;
  input.batch_id = stored.id;
  input.boot_id = stored.stream.boot_id;
  input.stream_epoch = stored.stream.stream_epoch;
  input.stream_nonce = stored.stream.stream_nonce.bytes;
  input.first_sequence = stored.first;
  input.last_sequence = stored.last;
  input.event_count = stored.events;
  input.created_monotonic_ns = 1000;
  input.payload = bytes;
  return input;
}

spool::AppendOutcome append(spool::Spool& spool, const Stored& stored) {
  const spool::Bytes bytes(stored.payload.begin(), stored.payload.end());
  auto appended = spool.append(input_of(stored, bytes));
  EXPECT_TRUE(appended.has_value());
  return appended.has_value() ? appended.value().outcome : spool::AppendOutcome::dropped;
}

/// Returns the configured value for every draw; settable from the test thread.
class FixedRandom final : public transport::RandomSource {
 public:
  explicit FixedRandom(std::uint64_t value) : value_(value) {}
  [[nodiscard]] Result<std::uint64_t, transport::ProtocolError> next_u64() override {
    return Result<std::uint64_t, transport::ProtocolError>::success(value_.load());
  }
  void set(std::uint64_t value) { value_.store(value); }

 private:
  std::atomic<std::uint64_t> value_;
};

ServerLimits slow_heartbeats() {
  ServerLimits limits;
  limits.heartbeat_interval_ms = transport::kMaxHeartbeatIntervalMs;
  return limits;
}

struct Received {
  BatchV1 batch;
  std::string payload;
};

/// The receiver side of the protocol, scripted step by step on the test thread.
class Receiver {
 public:
  explicit Receiver(transport::testing::MemoryNetwork& network) : listener_(network.listener()) {}

  /// Accepts the sender's next connection.
  [[nodiscard]] bool accept(std::chrono::milliseconds timeout = kWait) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    while (std::chrono::steady_clock::now() < deadline) {
      auto accepted = listener_->accept(10ms);
      if (!accepted.has_value()) {
        return false;
      }
      if (accepted.value() != nullptr) {
        connection_ = std::move(accepted).value();
        reader_ = transport::FrameReader{};
        pending_.clear();
        closed_ = false;
        return true;
      }
    }
    return false;
  }

  /// The next frame, or nothing after `timeout` or once the sender closed the connection.
  [[nodiscard]] std::optional<transport::Frame> frame(std::chrono::milliseconds timeout) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    for (;;) {
      if (!pending_.empty()) {
        auto fed = reader_.feed(std::string_view(pending_));
        if (!fed.has_value()) {
          ADD_FAILURE() << "the sender wrote a bad frame: " << fed.error().message;
          return std::nullopt;
        }
        pending_.erase(0, fed.value());
      }
      if (reader_.has_frame()) {
        return reader_.take();
      }
      if (closed_ || std::chrono::steady_clock::now() >= deadline) {
        return std::nullopt;
      }
      std::array<std::uint8_t, 4096> buffer{};
      auto read = connection_->read_some(buffer, 5ms);
      if (!read.has_value()) {
        closed_ = true;
        continue;
      }
      for (std::size_t index = 0; index < read.value(); ++index) {
        pending_.push_back(static_cast<char>(buffer[index]));
      }
    }
  }

  /// The next message; HEARTBEATs are counted and skipped unless asked for.
  [[nodiscard]] std::optional<MessageV1> message(std::chrono::milliseconds timeout = kWait,
                                                 bool skip_heartbeats = true) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    for (;;) {
      const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(
          deadline - std::chrono::steady_clock::now());
      auto next = frame(std::max(left, 0ms));
      if (!next.has_value()) {
        return std::nullopt;
      }
      last_payload_ = next->payload;
      auto decoded = transport::decode_frame(*next);
      if (!decoded.has_value()) {
        ADD_FAILURE() << "the sender wrote a bad message: " << decoded.error().message;
        return std::nullopt;
      }
      if (skip_heartbeats && std::holds_alternative<HeartbeatV1>(decoded.value())) {
        ++heartbeats_;
        continue;
      }
      return std::move(decoded).value();
    }
  }

  [[nodiscard]] std::optional<HelloV1> hello() {
    auto next = message();
    if (!next.has_value() || !std::holds_alternative<HelloV1>(*next)) {
      return std::nullopt;
    }
    return std::get<HelloV1>(*next);
  }

  [[nodiscard]] std::optional<Received> batch(std::chrono::milliseconds timeout = kWait) {
    auto next = message(timeout);
    if (!next.has_value() || !std::holds_alternative<BatchV1>(*next)) {
      return std::nullopt;
    }
    return Received{std::get<BatchV1>(*next), last_payload_};
  }

  /// Reads `count` batches.
  [[nodiscard]] std::vector<Received> batches(std::size_t count) {
    std::vector<Received> out;
    for (std::size_t index = 0; index < count; ++index) {
      auto next = batch();
      if (!next.has_value()) {
        ADD_FAILURE() << "batch " << index << " of " << count << " did not arrive";
        break;
      }
      out.push_back(std::move(next).value());
    }
    return out;
  }

  [[nodiscard]] std::optional<ErrorV1> error() {
    auto next = message();
    if (!next.has_value() || !std::holds_alternative<ErrorV1>(*next)) {
      return std::nullopt;
    }
    return std::get<ErrorV1>(*next);
  }

  void hello_ack(std::optional<std::uint64_t> covered = std::nullopt,
                 ServerLimits limits = slow_heartbeats()) {
    send(HelloAckV1{ProtocolVersion{}, random_id(0xA0), limits, covered});
  }

  /// HELLO, then HELLO_ACK.
  [[nodiscard]] bool open(std::optional<std::uint64_t> covered = std::nullopt,
                          ServerLimits limits = slow_heartbeats()) {
    if (!accept() || !hello().has_value()) {
      return false;
    }
    hello_ack(covered, limits);
    return true;
  }

  void ack(const RandomId& id, AckStatus status = AckStatus::accepted, bool durable = true,
           std::optional<AckReason> reason = std::nullopt) {
    send(AckV1{id, status, durable, std::nullopt, reason});
  }

  void send(const MessageV1& message) {
    auto encoded = transport::encode_message(message);
    ASSERT_TRUE(encoded.has_value()) << encoded.error().message;
    send_raw(encoded.value());
  }

  /// Writes bytes as they are: plays a receiver that breaks the protocol.
  void send_raw(std::string_view bytes) {
    const std::vector<std::uint8_t> raw(bytes.begin(), bytes.end());
    EXPECT_TRUE(connection_->write_all(raw, 1s).has_value());
  }

  /// True once the sender has closed the connection; frames read meanwhile are counted.
  [[nodiscard]] bool closed(std::chrono::milliseconds timeout = kWait) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    while (!closed_ && std::chrono::steady_clock::now() < deadline) {
      if (frame(5ms).has_value()) {
        ++discarded_;
      }
    }
    return closed_;
  }

  /// No message other than HEARTBEAT arrives for `duration`.
  [[nodiscard]] bool quiet(std::chrono::milliseconds duration = kQuiet) {
    return !message(duration).has_value();
  }

  [[nodiscard]] bool is_closed() const { return closed_; }
  [[nodiscard]] int discarded() const { return discarded_; }

 private:
  std::unique_ptr<transport::Listener> listener_;
  std::unique_ptr<transport::Connection> connection_;
  transport::FrameReader reader_;
  std::string pending_;
  std::string last_payload_;
  bool closed_{false};
  int heartbeats_{0};
  int discarded_{0};
};

/// A connection whose writes take `cost_ns` of the fake clock, so that the time before a write and
/// the time after it differ by a known amount.
class CostlyWrites final : public transport::Connection {
 public:
  CostlyWrites(std::unique_ptr<transport::Connection> inner, FakeClock& clock,
               std::uint64_t cost_ns)
      : inner_(std::move(inner)), clock_(clock), cost_ns_(cost_ns) {}

  [[nodiscard]] Result<std::size_t, transport::ConnectionError> read_some(
      std::span<std::uint8_t> out, std::chrono::milliseconds timeout) override {
    return inner_->read_some(out, timeout);
  }
  [[nodiscard]] Result<void, transport::ConnectionError> write_all(
      std::span<const std::uint8_t> bytes, std::chrono::milliseconds timeout) override {
    clock_.advance(cost_ns_);
    return inner_->write_all(bytes, timeout);
  }
  void close() noexcept override { inner_->close(); }
  [[nodiscard]] const std::string& peer_identity() const noexcept override {
    return inner_->peer_identity();
  }

 private:
  std::unique_ptr<transport::Connection> inner_;
  FakeClock& clock_;
  std::uint64_t cost_ns_;
};

class CostlyConnector final : public transport::Connector {
 public:
  CostlyConnector(transport::Connector& inner, FakeClock& clock, std::uint64_t cost_ns)
      : inner_(inner), clock_(clock), cost_ns_(cost_ns) {}

  [[nodiscard]] Result<std::unique_ptr<transport::Connection>, transport::ConnectionError> connect(
      std::chrono::milliseconds timeout) override {
    auto opened = inner_.connect(timeout);
    if (!opened.has_value()) {
      return opened;
    }
    return Result<std::unique_ptr<transport::Connection>, transport::ConnectionError>::success(
        std::make_unique<CostlyWrites>(std::move(opened).value(), clock_, cost_ns_));
  }

 private:
  transport::Connector& inner_;
  FakeClock& clock_;
  std::uint64_t cost_ns_;
};

spool::SpoolOptions spool_options(std::string directory = "/spool") {
  spool::SpoolOptions options;
  options.directory = std::move(directory);
  options.collector_id = kCollector;
  options.segment_bytes = std::uint64_t{64} * 1024;
  options.budget_bytes = std::uint64_t{1024} * 1024;
  options.max_payload_bytes = std::size_t{16} * 1024;
  return options;
}

SenderOptions sender_options() {
  SenderOptions options;
  options.collector_id = kCollector;
  options.config_version = "config-1";
  options.binary_sha256 = std::string(64, 'a');
  options.poll_slice = 2ms;
  options.connect_timeout = 1s;
  options.write_timeout = 1s;
  return options;
}

class SenderTest : public ::testing::Test {
 protected:
  void SetUp() override { open_spool(spool_options()); }

  void TearDown() override {
    if (sender_) {
      sender_->stop(0ms);
    }
    sender_.reset();
  }

  void open_spool(const spool::SpoolOptions& options) {
    spool_.reset();
    auto opened = spool::Spool::open(options, fs_);
    ASSERT_TRUE(opened.has_value()) << opened.error().message;
    spool_ = std::move(opened).value();
  }

  void start(SenderOptions options = sender_options(), StreamIdentity live = live_stream()) {
    auto created =
        Sender::create(std::move(options), *spool_, *connector_, clock_, random_, std::move(live));
    ASSERT_TRUE(created.has_value()) << created.error().message;
    sender_ = std::move(created).value();
    ASSERT_TRUE(sender_->start().has_value());
  }

  /// As start(), with writes that take `cost_ns` of the clock.
  void start_with_write_cost(std::uint64_t cost_ns, SenderOptions options) {
    costly_ = std::make_unique<CostlyConnector>(*connector_, clock_, cost_ns);
    auto created =
        Sender::create(std::move(options), *spool_, *costly_, clock_, random_, live_stream());
    ASSERT_TRUE(created.has_value()) << created.error().message;
    sender_ = std::move(created).value();
    ASSERT_TRUE(sender_->start().has_value());
  }

  /// Appends `count` live batches of two events each, sequences from 1.
  std::vector<Stored> append_live(std::size_t count, std::uint8_t first_seed = 1) {
    std::vector<Stored> stored;
    for (std::size_t index = 0; index < count; ++index) {
      stored.push_back(make_batch(static_cast<std::uint8_t>(first_seed + index * 16), live_stream(),
                                  1 + index * 2));
      EXPECT_EQ(append(*spool_, stored.back()), spool::AppendOutcome::stored);
    }
    return stored;
  }

  template <typename Predicate>
  bool eventually(Predicate predicate, std::chrono::milliseconds timeout = kWait) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    while (std::chrono::steady_clock::now() < deadline) {
      if (predicate()) {
        return true;
      }
      std::this_thread::sleep_for(1ms);
    }
    return predicate();
  }

  [[nodiscard]] SenderStatus status() const { return sender_->status(); }
  [[nodiscard]] std::uint64_t pending() const { return spool_->usage().pending_records; }

  MemoryFileSystem& fs() { return fs_; }
  spool::Spool& spool() { return *spool_; }
  transport::testing::MemoryNetwork& network() { return network_; }
  Receiver& receiver() { return receiver_; }
  FakeClock& clock() { return clock_; }
  FixedRandom& random_source() { return random_; }
  Sender& sender() { return *sender_; }

 private:
  MemoryFileSystem fs_;
  std::unique_ptr<spool::Spool> spool_;
  transport::testing::MemoryNetwork network_{kCollector};
  std::unique_ptr<transport::Connector> connector_{network_.connector()};
  Receiver receiver_{network_};
  FakeClock clock_{boot_of('0'), kStartNs, std::nullopt};
  FixedRandom random_{0};
  std::unique_ptr<transport::Connector> costly_;
  std::unique_ptr<Sender> sender_;
};

TEST_F(SenderTest, HappyPathTrimsDurablyAcknowledgedBatchesAndPicksUpNewOnes) {
  const auto stored = append_live(3);
  start();
  ASSERT_TRUE(receiver().accept());
  const auto hello = receiver().hello();
  ASSERT_TRUE(hello.has_value());
  EXPECT_EQ(hello->protocol_version, ProtocolVersion{});
  EXPECT_EQ(hello->collector_id, kCollector);
  EXPECT_EQ(hello->boot_id, live_stream().boot_id);
  EXPECT_EQ(hello->stream_epoch, 3U);
  EXPECT_EQ(hello->config_version, std::optional<std::string>("config-1"));
  EXPECT_EQ(hello->binary_sha256, std::optional<std::string>(std::string(64, 'a')));
  receiver().hello_ack();

  for (const auto& expected : stored) {
    const auto received = receiver().batch();
    ASSERT_TRUE(received.has_value());
    EXPECT_EQ(received->payload, expected.payload) << "stored payload bytes are sent unchanged";
    receiver().ack(received->batch.batch_id);
  }
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));

  // A record stored later is picked up through notify().
  const auto later = make_batch(0x70, live_stream(), 7);
  ASSERT_EQ(append(spool(), later), spool::AppendOutcome::stored);
  sender().notify();
  const auto received = receiver().batch();
  ASSERT_TRUE(received.has_value());
  EXPECT_EQ(received->payload, later.payload);
  receiver().ack(received->batch.batch_id);
  // The sender settles the record before it publishes the ACK's counters: wait for both.
  ASSERT_TRUE(eventually([&] { return pending() == 0 && status().durable_acks == 4; }));

  const auto current = status();
  EXPECT_EQ(current.state, SenderState::streaming);
  EXPECT_TRUE(current.connected);
  EXPECT_EQ(current.sessions, 1U);
  EXPECT_EQ(current.batches_sent, 4U);
  EXPECT_EQ(current.durable_acks, 4U);
  EXPECT_EQ(current.non_durable_acks, 0U);
  EXPECT_EQ(current.in_flight, 0U);
  EXPECT_EQ(current.session_stream, std::optional<StreamIdentity>(live_stream()));
  EXPECT_TRUE(current.settle_on_coverage);
  EXPECT_FALSE(current.oldest_pending_created_monotonic_ns.has_value());
  EXPECT_TRUE(receiver().quiet()) << "the live session stays open and idle";
  EXPECT_FALSE(receiver().is_closed());
}

// 1D-P.2 I-4 (P-c): spool append to durable ACK, one sample per applied acknowledgment, on the
// Clock's monotonic time. The spool stores these records with created_monotonic_ns 1000.
TEST_F(SenderTest, SamplesSpoolAppendToDurableAckLatency) {
  append_live(3);
  start();
  ASSERT_TRUE(receiver().accept());
  ASSERT_TRUE(receiver().hello().has_value());
  receiver().hello_ack();
  const std::array<std::uint64_t, 3> advances{0, 2'000'000, 3'000'000};
  std::uint64_t taken = 0;
  for (const std::uint64_t advance : advances) {
    const auto received = receiver().batch();
    ASSERT_TRUE(received.has_value());
    // Advanced before the ACK is sent, and each ACK processed before the next advance, so each
    // sample's acknowledgment time is known exactly.
    clock().advance(advance);
    receiver().ack(received->batch.batch_id);
    ++taken;
    ASSERT_TRUE(eventually([&] { return status().spool_ack_latency_samples == taken; }));
  }
  const auto current = status();
  const std::uint64_t base = kStartNs - 1000;
  EXPECT_EQ(current.spool_ack_latency.samples, 3U);
  EXPECT_EQ(current.spool_ack_latency.window_ms, 60'000U);
  EXPECT_EQ(current.spool_ack_latency.p50_ns, std::optional<std::uint64_t>(base + 2'000'000));
  EXPECT_EQ(current.spool_ack_latency.p95_ns, std::optional<std::uint64_t>(base + 5'000'000));
  EXPECT_EQ(current.spool_ack_latency.max_ns, std::optional<std::uint64_t>(base + 5'000'000));
  EXPECT_EQ(current.spool_ack_latency_excluded, 0U);
  EXPECT_EQ(current.spool_ack_latency_bounded_out, 0U);

  // The window is measured from the Clock: after it has passed, no sample is in it, and the
  // cumulative count stays.
  clock().advance(61'000'000'000ULL);
  const auto later = status();
  EXPECT_EQ(later.spool_ack_latency.samples, 0U);
  EXPECT_FALSE(later.spool_ack_latency.p50_ns.has_value());
  EXPECT_EQ(later.spool_ack_latency_samples, 3U);
}

// A record written in another boot has a creation time in another monotonic domain: its durable
// ACK settles it but gives no sample, and is counted as excluded.
TEST_F(SenderTest, ExcludesRecordsOfAnotherBootFromSpoolAckLatency) {
  append_live(1);  // boot '0'
  start(sender_options(), stream(4, '1'));
  ASSERT_TRUE(receiver().accept());
  ASSERT_TRUE(receiver().hello().has_value());
  receiver().hello_ack();
  const auto received = receiver().batch();
  ASSERT_TRUE(received.has_value());
  receiver().ack(received->batch.batch_id);
  ASSERT_TRUE(eventually([&] { return status().spool_ack_latency_excluded == 1; }));
  const auto current = status();
  EXPECT_EQ(current.durable_acks, 1U);
  EXPECT_EQ(current.spool_ack_latency_samples, 0U);
  EXPECT_EQ(current.spool_ack_latency.samples, 0U);
}

SenderOptions sampling_options(std::size_t samples = 16) {
  auto options = sender_options();
  options.delivery_samples = samples;
  return options;
}

// 1D-P: one sample per durable ACK, with the time before the write, after it, and at the ACK. The
// HELLO is the first write, so batch n (from 0) is written from kStartNs + (n + 1) * cost.
TEST_F(SenderTest, DeliverySamplesHoldTheTimesAroundTheWriteAndAtTheAck) {
  constexpr std::uint64_t kCost = 1'000'000;
  const auto stored = append_live(3);
  start_with_write_cost(kCost, sampling_options());
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batches(3);
  ASSERT_EQ(received.size(), 3U);
  ASSERT_TRUE(eventually([&] { return status().batches_sent == 3; }));
  std::uint64_t acked = kStartNs + 4 * kCost;
  std::vector<std::uint64_t> acked_at;
  for (const auto& batch : received) {
    clock().advance(5'000'000);
    acked += 5'000'000;
    acked_at.push_back(acked);
    receiver().ack(batch.batch.batch_id);
    ASSERT_TRUE(eventually([&] { return status().durable_acks == acked_at.size(); }));
  }

  const DeliverySamples taken = sender().delivery_samples();
  EXPECT_EQ(taken.not_kept, 0U);
  ASSERT_EQ(taken.samples.size(), 3U);
  for (std::size_t index = 0; index < 3; ++index) {
    DeliverySample expected;
    expected.id = stored[index].id;
    expected.stream_epoch = 3;
    expected.first_sequence = stored[index].first;
    expected.last_sequence = stored[index].last;
    expected.event_count = 2;
    expected.current_boot = true;
    expected.created_ns = 1000;
    expected.send_start_ns = kStartNs + (index + 1) * kCost;
    expected.sent_ns = kStartNs + (index + 2) * kCost;
    expected.acked_ns = acked_at[index];
    expected.spool_answer = spool::AckOutcome::applied;
    EXPECT_EQ(taken.samples[index], expected) << "sample " << index;
  }
  // The meaning of spool_ack_latency does not change: spool creation to the ACK.
  EXPECT_EQ(status().spool_ack_latency.max_ns, std::optional<std::uint64_t>(acked - 1000));
}

// What the receiver gets, the counters, spool_ack_latency and the acknowledgment deadline (which
// counts from the time after the write) are the same with and without samples; without them, the
// default, none is kept.
TEST_F(SenderTest, DeliverySamplesChangeNothingElse) {
  constexpr std::uint64_t kCost = 700'000'000;
  struct Observed {
    std::vector<std::string> payloads;
    std::uint64_t ack_timeouts{0};
    std::uint64_t batches_sent{0};
    std::uint64_t bytes_sent{0};
    std::uint64_t durable_acks{0};
    std::uint64_t latency_samples{0};
    std::optional<std::uint64_t> latency_max;
    bool closed_early{false};
    bool operator==(const Observed&) const = default;
  };
  std::vector<Observed> runs;
  for (const std::size_t samples : {std::size_t{0}, std::size_t{16}}) {
    const std::uint64_t begin = clock().monotonic_ns();
    open_spool(spool_options("/spool-" + std::to_string(samples)));
    append_live(1);
    auto options = sampling_options(samples);
    options.ack_timeout = 1500ms;
    start_with_write_cost(kCost, options);
    Observed seen;
    ASSERT_TRUE(receiver().open());
    auto first = receiver().batch();
    ASSERT_TRUE(first.has_value());
    seen.payloads.push_back(first->payload);
    ASSERT_TRUE(eventually([&] { return status().batches_sent == 1; }));
    // 1.4 s after the write ended, 2.1 s after it began: a deadline from the start would pass.
    clock().advance(1'400'000'000);
    seen.closed_early = receiver().closed(kQuiet);
    clock().advance(100'000'000);
    EXPECT_TRUE(receiver().closed());
    ASSERT_TRUE(eventually([&] { return status().ack_timeouts == 1; }));
    ASSERT_TRUE(receiver().open());
    auto resent = receiver().batch();
    ASSERT_TRUE(resent.has_value());
    seen.payloads.push_back(resent->payload);
    receiver().ack(resent->batch.batch_id);
    ASSERT_TRUE(eventually([&] { return status().durable_acks == 1; }));
    const auto current = status();
    seen.ack_timeouts = current.ack_timeouts;
    seen.batches_sent = current.batches_sent;
    seen.bytes_sent = current.bytes_sent;
    seen.durable_acks = current.durable_acks;
    seen.latency_samples = current.spool_ack_latency_samples;
    ASSERT_TRUE(current.spool_ack_latency.max_ns.has_value());
    seen.latency_max = *current.spool_ack_latency.max_ns - begin;
    EXPECT_FALSE(seen.closed_early);
    runs.push_back(std::move(seen));
    // The resent batch gives one sample, of the send that was acknowledged.
    EXPECT_EQ(sender().delivery_samples().samples.size(), samples == 0 ? 0U : 1U);
    EXPECT_EQ(sender().delivery_samples().not_kept, 0U);
    sender().stop(0ms);
    EXPECT_TRUE(receiver().closed());
  }
  EXPECT_EQ(runs[0], runs[1]);
}

TEST_F(SenderTest, DeliverySamplesAreBoundedAndCountWhatIsNotKept) {
  append_live(3);
  start(sampling_options(2));
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batches(3);
  ASSERT_EQ(received.size(), 3U);
  for (const auto& batch : received) {
    receiver().ack(batch.batch.batch_id);
  }
  ASSERT_TRUE(eventually([&] { return status().durable_acks == 3; }));
  const DeliverySamples taken = sender().delivery_samples();
  ASSERT_EQ(taken.samples.size(), 2U);
  EXPECT_EQ(taken.samples[1].id.bytes, received[1].batch.batch_id.bytes);
  EXPECT_EQ(taken.not_kept, 1U);
}

// The sample is taken when the ACK arrives: a spool call that fails is visible in it and its
// retry adds nothing. A duplicate is marked; coverage is not an ACK and gives none.
TEST_F(SenderTest, DeliverySamplesShowTheSpoolsAnswerDuplicatesAndNoCoverage) {
  const auto stored = append_live(3);
  start(sampling_options());
  ASSERT_TRUE(receiver().open(stored[0].last));  // the first batch is covered
  const auto received = receiver().batches(2);
  ASSERT_EQ(received.size(), 2U);
  receiver().ack(received[0].batch.batch_id, AckStatus::duplicate, true);
  ASSERT_TRUE(eventually([&] { return status().durable_acks == 1; }));
  fs().fail_from(fs().mutating_operations());
  receiver().ack(received[1].batch.batch_id);
  ASSERT_TRUE(eventually([&] { return status().durable_acks == 2; }));
  fs().stop_failing();
  clock().advance(1'000'000'000);  // settle_retry_interval
  ASSERT_TRUE(eventually([&] { return pending() == 0; }));

  EXPECT_EQ(status().settled_by_coverage, 1U);
  const DeliverySamples taken = sender().delivery_samples();
  ASSERT_EQ(taken.samples.size(), 2U);
  EXPECT_TRUE(taken.samples[0].duplicate);
  EXPECT_EQ(taken.samples[0].spool_answer,
            std::optional<spool::AckOutcome>(spool::AckOutcome::applied));
  EXPECT_FALSE(taken.samples[1].duplicate);
  EXPECT_FALSE(taken.samples[1].spool_answer.has_value());
}

TEST_F(SenderTest, NonDurableAcksGiveNoDeliverySample) {
  append_live(1);
  start(sampling_options());
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batch();
  ASSERT_TRUE(received.has_value());
  receiver().ack(received->batch.batch_id, AckStatus::accepted, false);
  ASSERT_TRUE(eventually([&] { return status().non_durable_acks == 1; }));
  EXPECT_TRUE(sender().delivery_samples().samples.empty());
}

TEST_F(SenderTest, TheSenderThreadIsAnnouncedOnceWithItsRole) {
  std::mutex mutex;
  std::vector<std::pair<std::string, std::thread::id>> started;
  auto options = sender_options();
  options.on_thread_start = [&](std::string_view role) {
    const std::lock_guard lock(mutex);
    started.emplace_back(std::string(role), std::this_thread::get_id());
    throw std::runtime_error("ignored: diagnosis never stops the thread");
  };
  append_live(1);
  start(options);
  ASSERT_TRUE(receiver().open());
  EXPECT_TRUE(receiver().batch().has_value());
  const std::lock_guard lock(mutex);
  ASSERT_EQ(started.size(), 1U);
  EXPECT_EQ(started[0].first, "sender");
  EXPECT_NE(started[0].second, std::this_thread::get_id());
}

TEST_F(SenderTest, NonDurableAcksKeepRecordsUntilAResyncSettlesThem) {
  auto options = sender_options();
  options.resync_interval = 5s;
  const auto stored = append_live(2);
  start(options);
  ASSERT_TRUE(receiver().open());
  for (const auto& received : receiver().batches(2)) {
    receiver().ack(received.batch.batch_id, AckStatus::accepted, false);
  }
  ASSERT_TRUE(eventually([&] { return status().non_durable_acks == 2; }));
  EXPECT_TRUE(receiver().quiet());
  EXPECT_EQ(pending(), 2U) << "a non-durable ACK only frees the window";

  // After the resync interval the idle live session reopens; HELLO_ACK coverage settles both.
  clock().advance(5'000'000'000);
  EXPECT_TRUE(receiver().closed());
  ASSERT_TRUE(receiver().open(stored.back().last));
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_TRUE(receiver().quiet()) << "covered records are not sent again";
  const auto current = status();
  EXPECT_EQ(current.settled_by_coverage, 2U);
  EXPECT_EQ(current.batches_sent, 2U);
  EXPECT_EQ(current.sessions, 2U);
}

TEST_F(SenderTest, DuplicateAckWithDurableTrueSettles) {
  append_live(1);
  start();
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batch();
  ASSERT_TRUE(received.has_value());
  receiver().ack(received->batch.batch_id, AckStatus::duplicate, true);
  // The sender settles the record before it publishes the ACK's counters: wait for the counters.
  ASSERT_TRUE(eventually([&] { return status().durable_acks == 1; }));
  EXPECT_EQ(pending(), 0U);
  EXPECT_EQ(status().duplicates, 1U);
}

TEST_F(SenderTest, ResumeSettlesCoveredBatchesAndResendsTheRestWithIdenticalBytes) {
  const auto stored = append_live(4);
  start();
  ASSERT_TRUE(receiver().open());
  const auto first = receiver().batches(4);
  ASSERT_EQ(first.size(), 4U);
  network().last_link()->sever();

  // The receiver durably holds sequences 1 to 4: batches 1 and 2.
  ASSERT_TRUE(receiver().open(stored[1].last));
  const auto resent = receiver().batches(2);
  ASSERT_EQ(resent.size(), 2U);
  for (std::size_t index = 0; index < resent.size(); ++index) {
    EXPECT_EQ(resent[index].payload, first[index + 2].payload) << "identical bytes on resend";
    EXPECT_EQ(resent[index].batch.batch_id, first[index + 2].batch.batch_id);
    receiver().ack(resent[index].batch.batch_id, AckStatus::duplicate, true);
  }
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_TRUE(receiver().quiet());
  const auto current = status();
  EXPECT_EQ(current.settled_by_coverage, 2U);
  EXPECT_EQ(current.batches_sent, 6U);
  EXPECT_EQ(current.reconnects, 1U);
  EXPECT_EQ(current.last_connection_error,
            std::optional<transport::ConnectionErrorCode>(transport::ConnectionErrorCode::network));
}

// DC-SEN-027: the collector never discards evidence the receiver has not made durable. Coverage
// that ends inside a batch settles only the batches wholly at or below it; the batch it cuts is
// sent again, as is everything after it.
TEST_F(SenderTest, CoverageEndingInsideABatchSettlesOnlyTheBatchesBelowIt) {
  const auto stored = append_live(4);
  start();
  ASSERT_TRUE(receiver().open());
  ASSERT_EQ(receiver().batches(4).size(), 4U);
  network().last_link()->sever();

  // The receiver durably holds up to one number short of the end of the second batch.
  ASSERT_GT(stored[1].last, stored[1].first);
  ASSERT_TRUE(receiver().open(stored[1].last - 1));
  const auto resent = receiver().batches(3);
  ASSERT_EQ(resent.size(), 3U);
  EXPECT_EQ(resent[0].batch.first_sequence, stored[1].first) << "the cut batch is sent again";
  for (const auto& received : resent) {
    receiver().ack(received.batch.batch_id, AckStatus::accepted, true);
  }
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_EQ(status().settled_by_coverage, 1U);
}

TEST_F(SenderTest, CoverageSettlementCanBeTurnedOff) {
  auto options = sender_options();
  options.settle_on_coverage = false;
  const auto stored = append_live(2);
  start(options);
  ASSERT_TRUE(receiver().open());
  ASSERT_EQ(receiver().batches(2).size(), 2U);
  network().last_link()->sever();

  ASSERT_TRUE(receiver().open(stored.back().last));
  const auto resent = receiver().batches(2);
  ASSERT_EQ(resent.size(), 2U) << "without the option, covered batches are sent again";
  for (const auto& received : resent) {
    receiver().ack(received.batch.batch_id, AckStatus::duplicate, true);
  }
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_EQ(status().settled_by_coverage, 0U);
  EXPECT_FALSE(status().settle_on_coverage);
}

TEST_F(SenderTest, OlderStreamsAreDrainedFirstEachInASessionOfItsOwn) {
  const auto oldest = make_batch(0x10, stream(1, '1'), 1);
  const auto oldest_more = make_batch(0x20, stream(1, '1'), 3);
  const auto older = make_batch(0x30, stream(2, '2'), 1);
  const auto live = make_batch(0x40, live_stream(), 1);
  for (const auto* stored : {&oldest, &oldest_more, &older, &live}) {
    ASSERT_EQ(append(spool(), *stored), spool::AppendOutcome::stored);
  }
  start();

  const auto expect_session = [&](const StreamIdentity& of,
                                  const std::vector<const Stored*>& batches, bool closes) {
    ASSERT_TRUE(receiver().accept());
    const auto hello = receiver().hello();
    ASSERT_TRUE(hello.has_value());
    EXPECT_EQ(hello->boot_id, of.boot_id);
    EXPECT_EQ(hello->stream_epoch, of.stream_epoch);
    receiver().hello_ack();
    for (const auto* expected : batches) {
      const auto received = receiver().batch();
      ASSERT_TRUE(received.has_value());
      EXPECT_EQ(received->payload, expected->payload);
      receiver().ack(received->batch.batch_id);
    }
    if (closes) {
      EXPECT_TRUE(receiver().closed()) << "a drained older stream's session ends";
      EXPECT_EQ(receiver().discarded(), 0);
    }
  };
  expect_session(stream(1, '1'), {&oldest, &oldest_more}, true);
  expect_session(stream(2, '2'), {&older}, true);
  expect_session(live_stream(), {&live}, false);
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_TRUE(receiver().quiet());
  EXPECT_FALSE(receiver().is_closed()) << "the live stream's session stays open";
  EXPECT_EQ(status().sessions, 3U);
  EXPECT_EQ(status().reconnects, 0U) << "drained sessions are not failures";
}

TEST_F(SenderTest, SpoolLossMarkersAreSentAsZeroEventBatchesWithIdenticalBytesOnResend) {
  auto options = spool_options("/small");
  options.segment_bytes = 2048;
  options.budget_bytes = 4096;
  options.max_payload_bytes = 600;
  open_spool(options);
  std::size_t stored_count = 0;
  for (std::uint8_t seed = 1; seed < 60; ++seed) {
    const auto stored = make_batch(seed, live_stream(), 1 + std::uint64_t{seed} * 2);
    if (append(spool(), stored) == spool::AppendOutcome::dropped) {
      break;
    }
    ++stored_count;
  }
  // The spool's records, read before the sender (the spool's only reader) starts.
  spool::SpoolCursor cursor;
  auto records = spool().read_pending(cursor, 100);
  ASSERT_TRUE(records.has_value());
  ASSERT_EQ(records.value().size(), stored_count + 1);
  const spool::RecordMeta marker = records.value().back().meta;
  ASSERT_EQ(marker.kind, spool::RecordKind::loss_marker);
  ASSERT_EQ(marker.reason, spool::LossReason::spool_budget);

  start(sampling_options(64));
  ASSERT_TRUE(receiver().open());
  const auto first = receiver().batches(stored_count + 1);
  ASSERT_EQ(first.size(), stored_count + 1);
  const auto& loss = first.back();
  EXPECT_TRUE(loss.batch.events.empty());
  ASSERT_EQ(loss.batch.loss_markers.size(), 1U);
  EXPECT_EQ(loss.batch.loss_markers[0].from_sequence, marker.first_sequence);
  EXPECT_EQ(loss.batch.loss_markers[0].to_sequence, marker.last_sequence);
  EXPECT_EQ(loss.batch.loss_markers[0].stage, transport::LossStage::spool);
  EXPECT_EQ(loss.batch.loss_markers[0].reason, "spool_budget");
  EXPECT_EQ(loss.batch.first_sequence, marker.first_sequence);
  EXPECT_EQ(loss.batch.last_sequence, marker.last_sequence);
  EXPECT_EQ(loss.batch.batch_id.bytes, marker.id.bytes) << "the batch ID is the record ID";
  EXPECT_EQ(loss.batch.stream, live_stream());
  EXPECT_TRUE(eventually([&] { return status().loss_batches_sent == 1; }));
  network().last_link()->sever();

  ASSERT_TRUE(receiver().open());
  const auto again = receiver().batches(stored_count + 1);
  ASSERT_EQ(again.size(), stored_count + 1);
  EXPECT_EQ(again.back().payload, loss.payload) << "a resent loss batch has identical bytes";
  for (const auto& received : again) {
    receiver().ack(received.batch.batch_id);
  }
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_TRUE(eventually([&] { return status().loss_batches_sent == 2; }));

  // The marker's delivery sample says that it is one, with the range and the count it reports.
  ASSERT_TRUE(eventually([&] { return status().durable_acks == stored_count + 1; }));
  const DeliverySamples taken = sender().delivery_samples();
  ASSERT_EQ(taken.samples.size(), stored_count + 1);
  EXPECT_FALSE(taken.samples.front().loss_marker);
  EXPECT_TRUE(taken.samples.back().loss_marker);
  EXPECT_EQ(taken.samples.back().id, marker.id);
  EXPECT_EQ(taken.samples.back().first_sequence, marker.first_sequence);
  EXPECT_EQ(taken.samples.back().last_sequence, marker.last_sequence);
  EXPECT_EQ(taken.samples.back().event_count, marker.event_count);
}

TEST_F(SenderTest, NonRetryableRejectionQuarantinesTheRecordAndCountsIt) {
  append_live(2);
  start();
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batches(2);
  ASSERT_EQ(received.size(), 2U);
  receiver().ack(received[0].batch.batch_id, AckStatus::rejected, false,
                 AckReason::sequence_overlap);
  receiver().ack(received[1].batch.batch_id);
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_EQ(spool().usage().rejected_records, 1U);
  const auto current = status();
  EXPECT_EQ(current.quarantined, 1U);
  EXPECT_EQ(current.quarantined_events, 2U) << "the two events of the rejected batch";
  EXPECT_EQ(current.last_rejection_reason, std::optional<AckReason>(AckReason::sequence_overlap));
  EXPECT_TRUE(receiver().quiet()) << "a quarantined record is never sent again";
  EXPECT_FALSE(receiver().is_closed());
}

TEST_F(SenderTest, RetryableRejectionEndsTheSessionAndResendsAfterBackoff) {
  const auto stored = append_live(2);
  start();
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batches(2);
  ASSERT_EQ(received.size(), 2U);
  receiver().ack(received[0].batch.batch_id, AckStatus::rejected, false,
                 AckReason::storage_unavailable);
  receiver().ack(received[1].batch.batch_id);
  EXPECT_TRUE(receiver().closed());

  ASSERT_TRUE(receiver().open());
  const auto resent = receiver().batch();
  ASSERT_TRUE(resent.has_value());
  EXPECT_EQ(resent->payload, stored[0].payload);
  receiver().ack(resent->batch.batch_id);
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_TRUE(receiver().quiet()) << "the accepted batch is not sent again";
  const auto current = status();
  EXPECT_EQ(current.retryable_rejections, 1U);
  EXPECT_EQ(current.quarantined, 0U);
  EXPECT_EQ(current.reconnects, 1U);
}

TEST_F(SenderTest, SeveredLinkMidWindowResendsWithoutLoss) {
  const auto stored = append_live(5);
  start();
  ASSERT_TRUE(receiver().open());
  const auto first = receiver().batches(5);
  ASSERT_EQ(first.size(), 5U);
  receiver().ack(first[0].batch.batch_id);
  receiver().ack(first[1].batch.batch_id);
  ASSERT_TRUE(eventually([&] { return pending() == 3; }));
  network().last_link()->sever();

  ASSERT_TRUE(receiver().open());
  const auto resent = receiver().batches(3);
  ASSERT_EQ(resent.size(), 3U);
  for (std::size_t index = 0; index < resent.size(); ++index) {
    EXPECT_EQ(resent[index].payload, stored[index + 2].payload);
    receiver().ack(resent[index].batch.batch_id);
  }
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_TRUE(receiver().quiet());
}

TEST_F(SenderTest, RefusedConnectionsBackOffWithFullJitterThenConnect) {
  random_source().set(
      250);  // delay = 250 % (ceiling + 1): 250 ms while the ceiling is at least 250 ms
  network().refuse_connections(true);
  start();
  ASSERT_TRUE(eventually([&] {
    const auto current = status();
    return current.connect_attempts == 1 && current.reconnects == 1;
  }));
  EXPECT_EQ(status().state, SenderState::backoff);
  EXPECT_EQ(status().last_session_end, SessionEnd::connect_failed);
  EXPECT_EQ(status().last_connection_error,
            std::optional<transport::ConnectionErrorCode>(transport::ConnectionErrorCode::network));

  clock().advance(249'000'000);
  std::this_thread::sleep_for(kQuiet);
  EXPECT_EQ(status().connect_attempts, 1U) << "no attempt before the backoff delay";
  clock().advance(1'000'000);
  ASSERT_TRUE(eventually([&] {
    const auto current = status();
    return current.connect_attempts == 2 && current.reconnects == 2;
  }));

  network().refuse_connections(false);
  clock().advance(250'000'000);
  ASSERT_TRUE(receiver().open());
  ASSERT_TRUE(eventually([&] { return status().sessions == 1; }));
  EXPECT_EQ(status().connect_attempts, 3U);
  EXPECT_EQ(status().state, SenderState::streaming);
}

TEST_F(SenderTest, AckForNoInFlightBatchSendsUnexpectedMessageAndReconnects) {
  const auto stored = append_live(1);
  start();
  ASSERT_TRUE(receiver().open());
  ASSERT_TRUE(receiver().batch().has_value());
  receiver().ack(random_id(0x77));
  const auto error = receiver().error();
  ASSERT_TRUE(error.has_value());
  EXPECT_EQ(error->code, ProtocolErrorCode::unexpected_message);
  EXPECT_TRUE(receiver().closed());
  EXPECT_EQ(status().last_sent_error,
            std::optional<ProtocolErrorCode>(ProtocolErrorCode::unexpected_message));

  ASSERT_TRUE(receiver().open());
  const auto resent = receiver().batch();
  ASSERT_TRUE(resent.has_value());
  EXPECT_EQ(resent->payload, stored[0].payload);
  receiver().ack(resent->batch.batch_id);
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_EQ(status().last_session_end, SessionEnd::protocol_violation);
}

TEST_F(SenderTest, SendsHeartbeatsWhenIdleAndEndsAfterThreeSilentIntervals) {
  start();
  ServerLimits limits;
  limits.heartbeat_interval_ms = 1000;
  ASSERT_TRUE(receiver().open(std::nullopt, limits));
  ASSERT_TRUE(eventually([&] { return status().state == SenderState::streaming; }));
  EXPECT_FALSE(receiver().message(kQuiet, false).has_value()) << "nothing before an interval";

  clock().advance(1'000'000'000);
  const auto heartbeat = receiver().message(kWait, false);
  ASSERT_TRUE(heartbeat.has_value());
  ASSERT_TRUE(std::holds_alternative<HeartbeatV1>(*heartbeat));
  EXPECT_EQ(std::get<HeartbeatV1>(*heartbeat).monotonic_ns, kStartNs + 1'000'000'000);
  EXPECT_TRUE(eventually([&] { return status().heartbeats_sent == 1; }));

  // Nothing from the receiver since HELLO_ACK: three intervals end the session.
  clock().advance(2'000'000'000);
  const auto error = receiver().error();
  ASSERT_TRUE(error.has_value());
  EXPECT_EQ(error->code, ProtocolErrorCode::heartbeat_timeout);
  EXPECT_TRUE(receiver().closed());
  ASSERT_TRUE(eventually([&] { return status().heartbeat_timeouts == 1; }));
  EXPECT_TRUE(receiver().accept()) << "the sender reconnects";
}

TEST_F(SenderTest, UnacknowledgedBatchEndsTheSessionAtTheAckDeadlineAndIsResentUnchanged) {
  // DC-SEN-028: a receiver that stays live (it answers heartbeats) but never acknowledges a batch
  // must not hold the window open for ever.
  const auto stored = append_live(1);
  auto options = sender_options();
  options.ack_timeout = 1500ms;
  start(options);
  ServerLimits limits;
  limits.heartbeat_interval_ms = 1000;
  ASSERT_TRUE(receiver().open(std::nullopt, limits));
  const auto first = receiver().batch();
  ASSERT_TRUE(first.has_value());

  // Before the deadline the receiver's heartbeat keeps the session open.
  clock().advance(1'000'000'000);
  receiver().send(HeartbeatV1{kStartNs + 1'000'000'000});
  EXPECT_FALSE(receiver().closed(kQuiet)) << "no deadline before 1.5 s";
  EXPECT_EQ(status().ack_timeouts, 0U);

  clock().advance(500'000'000);
  EXPECT_TRUE(receiver().closed());
  ASSERT_TRUE(eventually([&] { return status().ack_timeouts == 1; }));
  EXPECT_EQ(status().heartbeat_timeouts, 0U) << "the receiver was live";
  EXPECT_EQ(status().quarantined, 0U);
  EXPECT_EQ(pending(), 1U) << "the batch stays in the spool";

  ASSERT_TRUE(receiver().open(std::nullopt, limits));
  const auto resent = receiver().batch();
  ASSERT_TRUE(resent.has_value());
  EXPECT_EQ(resent->payload, stored[0].payload);
  EXPECT_EQ(resent->batch.batch_id, first->batch.batch_id);
  receiver().ack(resent->batch.batch_id);
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_EQ(status().ack_timeouts, 1U);
}

TEST_F(SenderTest, AckDeadlineIsOffByDefault) {
  append_live(1);
  start();
  ServerLimits limits;
  limits.heartbeat_interval_ms = 1000;
  ASSERT_TRUE(receiver().open(std::nullopt, limits));
  ASSERT_TRUE(receiver().batch().has_value());
  clock().advance(1'000'000'000);
  receiver().send(HeartbeatV1{kStartNs + 1'000'000'000});
  clock().advance(1'000'000'000);
  receiver().send(HeartbeatV1{kStartNs + 2'000'000'000});
  EXPECT_FALSE(receiver().closed(kQuiet));
  EXPECT_EQ(status().ack_timeouts, 0U);
  EXPECT_EQ(pending(), 1U);
}

TEST_F(SenderTest, ConfiguredHeartbeatShorterThanTheAnnouncedOneApplies) {
  auto options = sender_options();
  options.heartbeat_interval = 400ms;
  start(options);
  ServerLimits limits;
  limits.heartbeat_interval_ms = 1000;
  ASSERT_TRUE(receiver().open(std::nullopt, limits));
  ASSERT_TRUE(eventually([&] { return status().state == SenderState::streaming; }));

  clock().advance(400'000'000);
  const auto heartbeat = receiver().message(kWait, false);
  ASSERT_TRUE(heartbeat.has_value());
  EXPECT_TRUE(std::holds_alternative<HeartbeatV1>(*heartbeat)) << "the configured interval";

  // The liveness timeout stays three announced intervals: 2.6 s of receiver silence is not one.
  clock().advance(2'200'000'000);
  EXPECT_TRUE(eventually([&] { return status().heartbeats_sent >= 2; }));
  EXPECT_EQ(status().heartbeat_timeouts, 0U);
  EXPECT_FALSE(receiver().is_closed());
}

TEST_F(SenderTest, ReceiverErrorClosesTheSessionAndBacksOff) {
  start();
  ASSERT_TRUE(receiver().accept());
  ASSERT_TRUE(receiver().hello().has_value());
  receiver().send(ErrorV1{ProtocolErrorCode::server_busy, "busy"});
  EXPECT_TRUE(receiver().closed());
  ASSERT_TRUE(eventually([&] { return status().reconnects == 1; }));
  EXPECT_EQ(status().last_receiver_error,
            std::optional<ProtocolErrorCode>(ProtocolErrorCode::server_busy));
  EXPECT_EQ(status().last_session_end, SessionEnd::receiver_error);

  // While streaming as well.
  ASSERT_TRUE(receiver().open());
  receiver().send(ErrorV1{ProtocolErrorCode::shutting_down, "restarting"});
  EXPECT_TRUE(receiver().closed());
  ASSERT_TRUE(eventually([&] { return status().reconnects == 2; }));
  EXPECT_EQ(status().last_receiver_error,
            std::optional<ProtocolErrorCode>(ProtocolErrorCode::shutting_down));
  EXPECT_TRUE(receiver().accept());
}

TEST_F(SenderTest, HelloAckNamingAnotherVersionClosesWithoutSendingAndRetries) {
  const auto stored = append_live(1);
  start();
  // Another major does not decode; a later minor of our major decodes but is not ours to speak.
  const std::array<ProtocolVersion, 2> versions{ProtocolVersion{2, 0}, ProtocolVersion{1, 1}};
  std::uint64_t reconnects = 0;
  for (const ProtocolVersion& version : versions) {
    ASSERT_TRUE(receiver().accept());
    ASSERT_TRUE(receiver().hello().has_value());
    receiver().send(HelloAckV1{version, random_id(0xA0), slow_heartbeats(), std::nullopt});
    EXPECT_TRUE(receiver().closed());
    ++reconnects;
    ASSERT_TRUE(eventually([&] { return status().reconnects == reconnects; }));
    EXPECT_EQ(status().last_session_end, SessionEnd::version_mismatch);
  }
  // Before an accepted HELLO_ACK the sender sends nothing, not even ERROR (spec section 7.1).
  EXPECT_EQ(receiver().discarded(), 0);
  EXPECT_FALSE(status().last_sent_error.has_value());
  EXPECT_EQ(status().sessions, 0U);

  // A receiver that speaks 1.0 gets the batch.
  ASSERT_TRUE(receiver().open());
  const auto sent = receiver().batch();
  ASSERT_TRUE(sent.has_value());
  EXPECT_EQ(sent->payload, stored[0].payload);
  receiver().ack(sent->batch.batch_id);
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
}

// W9 (Phase 2B wire questions): a receiver that requires a later minor refuses the session at HELLO
// with ERROR unsupported_version. Health shows a version mismatch, not a failed session; the record
// stays in the spool, nothing is quarantined, and a receiver that accepts 1.0 still gets it. The
// same code while streaming stays a receiver error.
TEST_F(SenderTest, VersionRefusedAtHelloIsAVersionMismatchAndKeepsTheSpool) {
  const auto stored = append_live(1);
  start();
  ASSERT_TRUE(receiver().accept());
  ASSERT_TRUE(receiver().hello().has_value());
  receiver().send(ErrorV1{ProtocolErrorCode::unsupported_version, "signed batches required"});
  EXPECT_TRUE(receiver().closed());
  ASSERT_TRUE(eventually([&] { return status().reconnects == 1; }));
  EXPECT_EQ(status().last_session_end, SessionEnd::version_mismatch);
  EXPECT_EQ(status().last_receiver_error,
            std::optional<ProtocolErrorCode>(ProtocolErrorCode::unsupported_version));
  EXPECT_EQ(status().quarantined, 0U);
  EXPECT_EQ(pending(), 1U) << "the record stays in the spool";

  ASSERT_TRUE(receiver().open());
  const auto sent = receiver().batch();
  ASSERT_TRUE(sent.has_value());
  EXPECT_EQ(sent->payload, stored[0].payload);
  receiver().send(ErrorV1{ProtocolErrorCode::unsupported_version, "while streaming"});
  EXPECT_TRUE(receiver().closed());
  ASSERT_TRUE(eventually([&] { return status().reconnects == 2; }));
  EXPECT_EQ(status().last_session_end, SessionEnd::receiver_error)
      << "after HELLO_ACK the code is an ordinary receiver error";
  EXPECT_EQ(status().quarantined, 0U);
  EXPECT_TRUE(receiver().accept());
}

TEST_F(SenderTest, UnreadableFrameWhileStreamingSendsAnErrorAndReconnects) {
  const auto stored = append_live(1);
  start();
  // A well-framed ACK whose payload is not JSON; then a frame of an unknown message type, after
  // which the byte stream is out of step (spec section 11).
  const auto not_json = transport::encode_frame(transport::MessageType::ack, "{not json");
  ASSERT_TRUE(not_json.has_value());
  const std::string unknown_type{'\x00', '\x00', '\x00', '\x02', '\x09', '{', '}'};
  const std::array<std::pair<std::string, ProtocolErrorCode>, 2> cases{{
      {not_json.value(), ProtocolErrorCode::malformed_message},
      {unknown_type, ProtocolErrorCode::unknown_message_type},
  }};
  std::uint64_t reconnects = 0;
  for (const auto& [bytes, code] : cases) {
    ASSERT_TRUE(receiver().open());
    const auto sent = receiver().batch();
    ASSERT_TRUE(sent.has_value());
    EXPECT_EQ(sent->payload, stored[0].payload) << "unacknowledged: sent again unchanged";
    receiver().send_raw(bytes);
    const auto error = receiver().error();
    ASSERT_TRUE(error.has_value());
    EXPECT_EQ(error->code, code);
    EXPECT_TRUE(receiver().closed());
    ++reconnects;
    ASSERT_TRUE(eventually([&] { return status().reconnects == reconnects; }));
    EXPECT_EQ(status().last_session_end, SessionEnd::protocol_violation);
    EXPECT_EQ(status().last_sent_error, std::optional<ProtocolErrorCode>(code));
  }

  ASSERT_TRUE(receiver().open());
  const auto resent = receiver().batch();
  ASSERT_TRUE(resent.has_value());
  EXPECT_EQ(resent->payload, stored[0].payload);
  receiver().ack(resent->batch.batch_id);
  // The sender settles the record before it publishes the ACK's counters: wait for the counters.
  ASSERT_TRUE(eventually([&] { return status().durable_acks == 1; }));
  EXPECT_EQ(pending(), 0U);
}

TEST_F(SenderTest, StopWaitsForOutstandingAcksUntilTheDeadlineAndKeepsTheRest) {
  append_live(2);
  start();
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batches(2);
  ASSERT_EQ(received.size(), 2U);
  receiver().ack(received[0].batch.batch_id);
  ASSERT_TRUE(eventually([&] { return pending() == 1; }));

  std::thread stopper([this] { sender().stop(150ms); });
  const auto error = receiver().error();
  ASSERT_TRUE(error.has_value());
  EXPECT_EQ(error->code, ProtocolErrorCode::shutting_down);
  EXPECT_TRUE(receiver().closed());
  stopper.join();
  EXPECT_EQ(pending(), 1U) << "the unacknowledged record stays for the next run";
  const auto current = status();
  EXPECT_EQ(current.state, SenderState::idle);
  EXPECT_FALSE(current.connected);
  EXPECT_EQ(current.last_session_end, SessionEnd::stopped);
}

TEST_F(SenderTest, StopSettlesAcksThatArriveBeforeTheDeadline) {
  append_live(2);
  start();
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batches(2);
  ASSERT_EQ(received.size(), 2U);

  const auto begun = std::chrono::steady_clock::now();
  std::thread stopper([this] { sender().stop(kWait); });
  ASSERT_TRUE(eventually([&] { return status().state == SenderState::stopping; }));
  EXPECT_TRUE(receiver().quiet()) << "no new batch after stop";
  receiver().ack(received[0].batch.batch_id);
  receiver().ack(received[1].batch.batch_id);
  const auto error = receiver().error();
  ASSERT_TRUE(error.has_value());
  EXPECT_EQ(error->code, ProtocolErrorCode::shutting_down);
  stopper.join();
  EXPECT_LT(std::chrono::steady_clock::now() - begun, kWait) << "the stop ended with the ACKs";
  EXPECT_EQ(pending(), 0U);
}

TEST_F(SenderTest, FailedAcknowledgeKeepsTheRecordPendingAndIsRetried) {
  append_live(1);
  start();
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batch();
  ASSERT_TRUE(received.has_value());

  fs().fail_from(fs().mutating_operations());
  receiver().ack(received->batch.batch_id);
  ASSERT_TRUE(eventually([&] { return status().settle_failures == 1; }));
  EXPECT_EQ(pending(), 1U) << "never treated as delivered";
  EXPECT_EQ(status().settle_retries_pending, 1U);

  clock().advance(1'000'000'000);  // settle_retry_interval: the retry fails too
  ASSERT_TRUE(eventually([&] { return status().settle_failures == 2; }));
  EXPECT_EQ(pending(), 1U);

  fs().stop_failing();
  clock().advance(1'000'000'000);
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_TRUE(eventually([&] { return status().settle_retries_pending == 0; }));
  EXPECT_TRUE(receiver().quiet()) << "settled by the retry, not by a resend";
}

TEST_F(SenderTest, InFlightWindowBoundsBatchesAndBytes) {
  auto options = sender_options();
  options.max_in_flight_batches = 3;
  const auto stored = append_live(6);
  start(options);
  ASSERT_TRUE(receiver().open());
  auto received = receiver().batches(3);
  ASSERT_EQ(received.size(), 3U);
  EXPECT_TRUE(receiver().quiet()) << "at most three batches in flight";
  EXPECT_EQ(status().in_flight, 3U);
  receiver().ack(received[0].batch.batch_id);
  const auto fourth = receiver().batch();
  ASSERT_TRUE(fourth.has_value());
  EXPECT_EQ(fourth->payload, stored[3].payload);
  EXPECT_TRUE(receiver().quiet()) << "one ACK frees one slot";
  EXPECT_EQ(status().in_flight, 3U);
}

TEST_F(SenderTest, InFlightByteBoundAllowsTwoBatches) {
  const auto stored = append_live(4);
  auto options = sender_options();
  const std::uint64_t frame = stored[0].payload.size() + transport::kFrameHeaderBytes;
  options.max_in_flight_bytes = frame * 5 / 2;
  start(options);
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batches(2);
  ASSERT_EQ(received.size(), 2U);
  EXPECT_TRUE(receiver().quiet()) << "a third frame would exceed the byte bound";
  EXPECT_EQ(status().in_flight, 2U);
  EXPECT_LE(status().in_flight_bytes, options.max_in_flight_bytes);
}

TEST_F(SenderTest, RecordAboveTheReceiverLimitsIsKeptUnsentAndRetriedLater) {
  auto options = sender_options();
  options.resync_interval = 5s;
  const auto big = make_batch(0x50, live_stream(), 1, 3);
  ASSERT_EQ(append(spool(), big), spool::AppendOutcome::stored);
  start(options);
  ServerLimits small = slow_heartbeats();
  small.max_batch_events = 2;
  ASSERT_TRUE(receiver().open(std::nullopt, small));
  EXPECT_TRUE(receiver().closed()) << "the session ends; the record is not sent";
  EXPECT_EQ(receiver().discarded(), 0);
  // `backoff` is published after the retry time is fixed, so advancing the clock now is safe.
  ASSERT_TRUE(eventually([&] {
    const auto current = status();
    return current.last_session_end == SessionEnd::limits_exceeded &&
           current.state == SenderState::backoff;
  }));
  EXPECT_EQ(status().limit_blocks, 1U);
  EXPECT_EQ(status().quarantined, 0U);
  EXPECT_EQ(pending(), 1U) << "no silent loss";

  clock().advance(5'000'000'000);
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batch();
  ASSERT_TRUE(received.has_value());
  EXPECT_EQ(received->payload, big.payload);
  receiver().ack(received->batch.batch_id);
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
}

TEST_F(SenderTest, RecordWhosePayloadNamesAnotherBatchIsQuarantinedLocally) {
  const auto valid = make_batch(0x10, live_stream(), 1);
  auto mislabeled = make_batch(0x20, live_stream(), 3);
  // The spool record ID no longer matches the payload's batch_id.
  mislabeled.id.bytes[0] = static_cast<std::uint8_t>(mislabeled.id.bytes[0] ^ 0xFFU);
  ASSERT_EQ(append(spool(), mislabeled), spool::AppendOutcome::stored);
  ASSERT_EQ(append(spool(), valid), spool::AppendOutcome::stored);
  start();
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batch();
  ASSERT_TRUE(received.has_value());
  EXPECT_EQ(received->payload, valid.payload) << "the inconsistent record is never sent";
  receiver().ack(received->batch.batch_id);
  EXPECT_TRUE(eventually([&] { return pending() == 0; }));
  EXPECT_EQ(status().unsendable_records, 1U);
  EXPECT_EQ(status().quarantined_events, mislabeled.events);
  EXPECT_EQ(spool().usage().rejected_records, 1U);
}

TEST_F(SenderTest, LiveStreamChangeStartsASessionOfTheNewStream) {
  append_live(1);
  start();
  ASSERT_TRUE(receiver().open());
  const auto received = receiver().batch();
  ASSERT_TRUE(received.has_value());
  receiver().ack(received->batch.batch_id);
  ASSERT_TRUE(eventually([&] { return pending() == 0; }));

  const StreamIdentity next = stream(4);
  const auto fresh = make_batch(0x60, next, 1);
  ASSERT_EQ(append(spool(), fresh), spool::AppendOutcome::stored);
  sender().set_live_stream(next);
  sender().notify();
  EXPECT_TRUE(receiver().closed());
  ASSERT_TRUE(receiver().accept());
  const auto hello = receiver().hello();
  ASSERT_TRUE(hello.has_value());
  EXPECT_EQ(hello->stream_epoch, 4U);
  receiver().hello_ack();
  const auto sent = receiver().batch();
  ASSERT_TRUE(sent.has_value());
  EXPECT_EQ(sent->payload, fresh.payload);
  EXPECT_EQ(status().live_stream, next);
  EXPECT_EQ(status().last_session_end, SessionEnd::stream_changed);
}

TEST_F(SenderTest, HelloAckTimeoutClosesAndRetries) {
  start();
  ASSERT_TRUE(receiver().accept());
  ASSERT_TRUE(receiver().hello().has_value());
  ASSERT_TRUE(eventually([&] { return status().state == SenderState::awaiting_hello_ack; }));
  clock().advance(10'000'000'000);
  EXPECT_TRUE(receiver().closed());
  EXPECT_EQ(receiver().discarded(), 0) << "nothing is sent before HELLO_ACK";
  ASSERT_TRUE(eventually([&] { return status().reconnects == 1; }));
  EXPECT_EQ(status().last_session_end, SessionEnd::hello_ack_timeout);
  EXPECT_TRUE(receiver().accept());
}

TEST_F(SenderTest, StartsOnlyOnce) {
  start();
  const auto again = sender().start();
  ASSERT_FALSE(again.has_value());
  EXPECT_EQ(again.error().code, ErrorCode::invalid_state);
  sender().stop(0ms);
  sender().stop(0ms);  // idempotent
  const auto restarted = sender().start();
  ASSERT_FALSE(restarted.has_value());
  EXPECT_EQ(restarted.error().code, ErrorCode::invalid_state);
  EXPECT_EQ(status().state, SenderState::idle);
}

TEST(SenderCreate, ValidatesOptions) {
  MemoryFileSystem fs;
  auto opened = spool::Spool::open(spool_options(), fs);
  ASSERT_TRUE(opened.has_value());
  transport::testing::MemoryNetwork network(kCollector);
  auto connector = network.connector();
  FakeClock clock(boot_of('0'), kStartNs, std::nullopt);
  FixedRandom random(0);
  const auto create = [&](SenderOptions options, StreamIdentity live) {
    return Sender::create(std::move(options), *opened.value(), *connector, clock, random,
                          std::move(live));
  };
  EXPECT_TRUE(create(sender_options(), live_stream()).has_value());

  auto other = live_stream();
  other.collector_id = "collector-02";
  EXPECT_EQ(create(sender_options(), other).error().code, ErrorCode::invalid_argument);

  auto options = sender_options();
  options.binary_sha256 = "not-a-digest";
  EXPECT_EQ(create(options, live_stream()).error().code, ErrorCode::invalid_argument);

  options = sender_options();
  options.poll_slice = 0ms;
  EXPECT_EQ(create(options, live_stream()).error().code, ErrorCode::invalid_argument);

  options = sender_options();
  options.max_in_flight_batches = 0;
  EXPECT_EQ(create(options, live_stream()).error().code, ErrorCode::invalid_argument);

  options = sender_options();
  options.heartbeat_interval = 0ms;
  EXPECT_EQ(create(options, live_stream()).error().code, ErrorCode::invalid_argument);

  options = sender_options();
  options.backoff.cap = 1ms;  // below the base
  EXPECT_EQ(create(options, live_stream()).error().code, ErrorCode::invalid_argument);

  options = sender_options();
  options.ack_timeout = -1ms;
  EXPECT_EQ(create(options, live_stream()).error().code, ErrorCode::invalid_argument);

  options = sender_options();
  options.delivery_samples = kMaxDeliverySamples + 1;
  EXPECT_EQ(create(options, live_stream()).error().code, ErrorCode::invalid_argument);
}

// The payload loss_batch_payload makes for the record of IsDeterministicAndDecodes.
constexpr std::string_view kGoldenLossBatch =
    R"({"message":"batch","batch_id":"333435363738393a3b3c3d3e3f404142",)"
    R"("collector_id":"collector-01","boot_id":"5f1e2d3c-4b5a-4968-8776-655443322110",)"
    R"("stream_epoch":"7","stream_nonce":"3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c",)"
    R"("first_sequence":"41","last_sequence":"60","count":0,"created_monotonic_ns":"123456",)"
    R"("events":[],"loss_markers":[{"from_sequence":"41","to_sequence":"60","stage":"spool",)"
    R"("reason":"spool_budget"}]})";

TEST(LossBatchPayload, IsDeterministicAndDecodes) {
  spool::RecordMeta meta;
  meta.kind = spool::RecordKind::loss_marker;
  meta.id.bytes = random_id(0x33).bytes;
  meta.boot_id = boot_of('5');
  meta.stream_epoch = 7;
  meta.stream_nonce = run_nonce().bytes;
  meta.first_sequence = 41;
  meta.last_sequence = 60;
  meta.event_count = 20;
  meta.dropped_batches = 2;
  meta.reason = spool::LossReason::spool_budget;
  meta.created_monotonic_ns = 123'456;

  const auto first = loss_batch_payload(kCollector, meta);
  const auto second = loss_batch_payload(kCollector, meta);
  ASSERT_TRUE(first.has_value());
  ASSERT_TRUE(second.has_value());
  EXPECT_EQ(first.value(), second.value());

  const auto decoded =
      transport::decode_frame(transport::Frame{transport::MessageType::batch, first.value()});
  ASSERT_TRUE(decoded.has_value());
  const auto& batch = std::get<BatchV1>(decoded.value());
  EXPECT_EQ(batch.batch_id, random_id(0x33));
  // The loss batch names the record's whole stream, its nonce included (DC-SEN-034).
  EXPECT_EQ(batch.stream, (StreamIdentity{kCollector, boot_of('5'), 7, run_nonce()}));
  EXPECT_EQ(batch.first_sequence, 41U);
  EXPECT_EQ(batch.last_sequence, 60U);
  EXPECT_EQ(batch.created_monotonic_ns, 123'456U);
  EXPECT_TRUE(batch.events.empty());
  ASSERT_EQ(batch.loss_markers.size(), 1U);
  EXPECT_EQ(batch.loss_markers[0],
            (transport::LossMarker{41, 60, transport::LossStage::spool, "spool_budget"}));

  // Golden bytes (W4): a loss batch is resent byte for byte, so its encoding is pinned, across
  // sender versions as well as within one run. A deliberate change of the encoding changes this
  // constant in the same commit, with a note; any other change here is a regression.
  EXPECT_EQ(first.value(), kGoldenLossBatch);
}

TEST(LossBatchPayload, RefusesWhatIsNotAValidLossMarker) {
  spool::RecordMeta meta;
  meta.kind = spool::RecordKind::loss_marker;
  meta.boot_id = boot_of('5');
  meta.stream_epoch = 1;
  meta.first_sequence = 1;
  meta.last_sequence = 5;
  meta.reason = spool::LossReason::spool_budget;
  ASSERT_TRUE(loss_batch_payload(kCollector, meta).has_value());

  auto batch_record = meta;
  batch_record.kind = spool::RecordKind::batch;
  EXPECT_FALSE(loss_batch_payload(kCollector, batch_record).has_value());

  auto no_reason = meta;
  no_reason.reason = spool::LossReason::none;
  EXPECT_FALSE(loss_batch_payload(kCollector, no_reason).has_value());

  auto zero = meta;
  zero.first_sequence = 0;
  EXPECT_FALSE(loss_batch_payload(kCollector, zero).has_value());

  auto reversed = meta;
  reversed.first_sequence = 9;
  EXPECT_FALSE(loss_batch_payload(kCollector, reversed).has_value());
}

TEST(SenderNames, AreStable) {
  EXPECT_EQ(to_string(SenderState::awaiting_hello_ack), "awaiting_hello_ack");
  EXPECT_EQ(to_string(SenderState::backoff), "backoff");
  EXPECT_EQ(to_string(SessionEnd::limits_exceeded), "limits_exceeded");
  EXPECT_EQ(to_string(SessionEnd::retryable_rejection), "retryable_rejection");
  EXPECT_EQ(to_string(SessionEnd::ack_timeout), "ack_timeout");
}

}  // namespace
}  // namespace agentforge::sensor::sender
