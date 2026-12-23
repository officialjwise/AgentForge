#include "agentforge/sensor/receiver/session.hpp"

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/receiver/batch_store.hpp"
#include "agentforge/sensor/receiver/enrollment.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/sensor/transport/testing/memory_connection.hpp"
#include "memory_file_system.hpp"
#include "receiver_test_support.hpp"

namespace agentforge::sensor::receiver {
namespace {

using namespace std::chrono_literals;
using spool::testing::MemoryFileSystem;
using testing::as;
using testing::frame_of;
using testing::make_batch;
using testing::make_hello;
using testing::status_of;
using testing::test_boot_id;
using testing::test_stream;
using testing::TestClient;
using transport::AckReason;
using transport::AckStatus;
using transport::AckV1;
using transport::ErrorV1;
using transport::HelloAckV1;
using transport::MessageType;
using transport::ProtocolErrorCode;

constexpr std::uint64_t kNanosecondsPerMillisecond = 1'000'000;

SessionSettings fast_settings() {
  SessionSettings settings;
  settings.poll_interval = 5ms;
  settings.write_timeout = 2000ms;
  settings.error_linger = 0ms;
  return settings;
}

// Waits (real time) until `condition` holds; false after two seconds.
template <typename Condition>
bool eventually(const Condition& condition) {
  const auto deadline = std::chrono::steady_clock::now() + 2000ms;
  while (!condition()) {
    if (std::chrono::steady_clock::now() >= deadline) {
      return false;
    }
    std::this_thread::sleep_for(1ms);
  }
  return true;
}

// Forwards to another connection. After its first successful write it advances the fake clock,
// as a peer does that acts on a frame before the writing thread runs again.
class AdvanceAfterFirstWrite final : public transport::Connection {
 public:
  AdvanceAfterFirstWrite(std::unique_ptr<transport::Connection> inner, FakeClock& clock,
                         std::chrono::milliseconds advance)
      : inner_(std::move(inner)), clock_(clock), advance_(advance) {}

  Result<std::size_t, transport::ConnectionError> read_some(
      std::span<std::uint8_t> out, std::chrono::milliseconds timeout) override {
    return inner_->read_some(out, timeout);
  }
  Result<void, transport::ConnectionError> write_all(std::span<const std::uint8_t> bytes,
                                                     std::chrono::milliseconds timeout) override {
    auto written = inner_->write_all(bytes, timeout);
    if (written && !advanced_) {
      advanced_ = true;
      clock_.advance(static_cast<std::uint64_t>(advance_.count()) * kNanosecondsPerMillisecond);
    }
    return written;
  }
  void close() noexcept override { inner_->close(); }
  [[nodiscard]] const std::string& peer_identity() const noexcept override {
    return inner_->peer_identity();
  }

 private:
  std::unique_ptr<transport::Connection> inner_;
  FakeClock& clock_;
  std::chrono::milliseconds advance_;
  bool advanced_ = false;
};

// One session over an in-memory connection, with a fake clock and an in-memory store. With
// `advance_after_first_write` above zero, the clock moves by that much right after the session's
// first write (its HELLO_ACK).
class SessionHarness {
 public:
  explicit SessionHarness(SessionSettings settings = fast_settings(), TestHooks hooks = {},
                          const std::string& identity = "collector-1",
                          std::chrono::milliseconds advance_after_first_write = 0ms)
      : clock(test_boot_id(), 1'000'000'000, std::nullopt) {
    StoreOptions options;
    options.directory = "/state";
    auto opened = BatchStore::open(options, file_system);
    EXPECT_TRUE(opened);
    store = std::move(opened).value();
    context = std::make_unique<SessionContext>(enrollment, *store, clock, file_system, settings,
                                               std::move(hooks));
    auto pair = transport::testing::make_memory_connection_pair(identity);
    client = std::make_unique<TestClient>(std::move(pair.client));
    server = std::move(pair.server);
    if (advance_after_first_write > 0ms) {
      server = std::make_unique<AdvanceAfterFirstWrite>(std::move(server), clock,
                                                        advance_after_first_write);
    }
    thread = std::thread([this] {
      end = Session(*server, *context).run();
      finished.store(true);
    });
  }
  SessionHarness(const SessionHarness&) = delete;
  SessionHarness& operator=(const SessionHarness&) = delete;
  SessionHarness(SessionHarness&&) = delete;
  SessionHarness& operator=(SessionHarness&&) = delete;
  ~SessionHarness() {
    if (thread.joinable()) {
      context->request_abort();
      thread.join();
    }
  }

  // Waits for the session to end; after ten seconds it fails the test and aborts the session, so
  // that a session that does not end cannot hang the test.
  SessionEnd join() {
    const auto deadline = std::chrono::steady_clock::now() + 10s;
    while (!finished.load() && std::chrono::steady_clock::now() < deadline) {
      std::this_thread::sleep_for(1ms);
    }
    if (!finished.load()) {
      ADD_FAILURE() << "the session did not end";
      context->request_abort();
    }
    thread.join();
    return end;
  }

  // Waits until the session has taken its start time (sessions_started is counted after it).
  bool wait_started() {
    return eventually([this] { return context->counters().sessions_started.load() == 1; });
  }

  void advance(std::chrono::milliseconds duration) {
    clock.advance(static_cast<std::uint64_t>(duration.count()) * kNanosecondsPerMillisecond);
  }

  MemoryFileSystem file_system;
  FakeClock clock;
  Enrollment enrollment = Enrollment::from_ids({"collector-1", "collector-2"}).value();
  std::unique_ptr<BatchStore> store;
  std::unique_ptr<SessionContext> context;
  std::unique_ptr<TestClient> client;
  std::unique_ptr<transport::Connection> server;
  std::thread thread;
  SessionEnd end;
  std::atomic<bool> finished{false};
};

void expect_error_and_close(SessionHarness& harness, ProtocolErrorCode code) {
  const auto error = as<ErrorV1>(harness.client->receive_message());
  ASSERT_TRUE(error.has_value()) << "expected ERROR " << transport::to_string(code);
  EXPECT_EQ(error->code, code);
  EXPECT_FALSE(error->detail.empty());
  EXPECT_TRUE(harness.client->wait_closed());
  const SessionEnd end = harness.join();
  EXPECT_EQ(end.reason, SessionEndReason::error_sent);
  EXPECT_EQ(end.error, std::optional<ProtocolErrorCode>(code));
  EXPECT_EQ(harness.context->counters().sent(code), 1U);
}

TEST(Session, AnswersHelloAndEachBatchInOrder) {
  SessionHarness harness;
  const auto stream = test_stream();
  const auto ack = harness.client->hello(stream);
  ASSERT_TRUE(ack.has_value());
  EXPECT_EQ(ack->protocol_version, (transport::ProtocolVersion{1, 0}));
  EXPECT_EQ(ack->limits, fast_settings().limits);
  EXPECT_EQ(ack->highest_contiguous_sequence, std::nullopt);
  EXPECT_NE(ack->session_id, transport::RandomId{});

  const auto first = make_batch(stream, 1, 3);
  const auto reply = harness.client->send_batch(first);
  ASSERT_TRUE(reply.has_value());
  EXPECT_EQ(reply->batch_id, first.batch_id);
  EXPECT_EQ(reply->status, AckStatus::accepted);
  EXPECT_TRUE(reply->durable);
  EXPECT_EQ(reply->highest_contiguous_sequence, std::optional<std::uint64_t>(3));
  EXPECT_EQ(reply->reason, std::nullopt);
  // A HEARTBEAT is activity only; it gets no answer.
  ASSERT_TRUE(harness.client->send(transport::HeartbeatV1{42}));
  const auto second = harness.client->send_batch(make_batch(stream, 4, 6));
  ASSERT_TRUE(second.has_value());
  EXPECT_EQ(second->highest_contiguous_sequence, std::optional<std::uint64_t>(6));

  harness.client->close();
  const SessionEnd end = harness.join();
  EXPECT_EQ(end.reason, SessionEndReason::peer_closed);
  EXPECT_EQ(end.batches_answered, 2U);
  const ReceiverCounters& counters = harness.context->counters();
  EXPECT_EQ(counters.sessions_established.load(), 1U);
  EXPECT_EQ(counters.batches_accepted.load(), 2U);
  EXPECT_EQ(counters.heartbeats_received.load(), 1U);
  EXPECT_GT(counters.bytes_stored.load(), 0U);
  EXPECT_EQ(counters.ended(SessionEndReason::peer_closed), 1U);
  EXPECT_EQ(harness.store->highest_contiguous(stream), std::optional<std::uint64_t>(6));
}

TEST(Session, NegotiatesTheLowerMinorVersion) {
  SessionHarness harness;
  auto hello = make_hello(test_stream());
  hello.protocol_version = transport::ProtocolVersion{1, 7};
  ASSERT_TRUE(harness.client->send(hello));
  const auto ack = as<HelloAckV1>(harness.client->receive_message());
  ASSERT_TRUE(ack.has_value());
  EXPECT_EQ(ack->protocol_version, (transport::ProtocolVersion{1, 0}));
}

TEST(Session, ReportsTheDurableCoverageOfTheHellosStream) {
  SessionHarness harness;
  const auto stream = test_stream();
  using Range = std::pair<std::uint64_t, std::uint64_t>;
  for (const auto& [first, last] : std::vector<Range>{{1, 3}, {7, 9}}) {
    const auto batch = make_batch(stream, first, last);
    ASSERT_EQ(harness.store->submit(batch, testing::payload_of(batch)).status, AckStatus::accepted);
  }
  const auto ack = harness.client->hello(stream);
  ASSERT_TRUE(ack.has_value());
  EXPECT_EQ(ack->highest_contiguous_sequence, std::optional<std::uint64_t>(3));
}

TEST(Session, AnotherMajorVersionIsRefusedBeforeAnythingElseIsRead) {
  // The collector is not even enrolled: the version is checked first.
  SessionHarness harness(fast_settings(), {}, "intruder");
  ASSERT_TRUE(harness.client->send_raw(frame_of(
      MessageType::hello,
      R"({"message":"hello","protocol_version":"2.0","collector_id":"intruder","new_field":1})")));
  expect_error_and_close(harness, ProtocolErrorCode::unsupported_version);
}

TEST(Session, AnUnenrolledCertificateIsUnknown) {
  SessionHarness harness(fast_settings(), {}, "intruder");
  ASSERT_TRUE(harness.client->send(make_hello(test_stream(1, "intruder"))));
  expect_error_and_close(harness, ProtocolErrorCode::unknown_collector);
}

TEST(Session, EnrollmentIsCheckedBeforeTheHellosCollectorId) {
  SessionHarness harness(fast_settings(), {}, "intruder");
  ASSERT_TRUE(harness.client->send(make_hello(test_stream())));
  expect_error_and_close(harness, ProtocolErrorCode::unknown_collector);
}

TEST(Session, HelloMustNameTheCertificatesCollector) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->send(make_hello(test_stream(1, "collector-2"))));
  expect_error_and_close(harness, ProtocolErrorCode::collector_id_mismatch);
}

TEST(Session, AMalformedHelloIsRefused) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->send_raw(frame_of(
      MessageType::hello, R"({"message":"hello","protocol_version":"1.0","collector_id":"x"})")));
  expect_error_and_close(harness, ProtocolErrorCode::malformed_message);
}

TEST(Session, ABatchBeforeHelloIsUnexpected) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->send(make_batch(test_stream(), 1, 1)));
  expect_error_and_close(harness, ProtocolErrorCode::unexpected_message);
  EXPECT_EQ(harness.store->highest_contiguous(test_stream()), std::nullopt);
}

TEST(Session, ASecondHelloIsUnexpected) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  ASSERT_TRUE(harness.client->send(make_hello(test_stream())));
  expect_error_and_close(harness, ProtocolErrorCode::unexpected_message);
}

TEST(Session, AnAckFromTheCollectorIsUnexpected) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  AckV1 ack;
  ack.durable = true;
  ASSERT_TRUE(harness.client->send(ack));
  expect_error_and_close(harness, ProtocolErrorCode::unexpected_message);
}

TEST(Session, APartialOverlapIsRejectedAndADuplicateIsAnsweredDurably) {
  SessionHarness harness;
  const auto stream = test_stream();
  ASSERT_TRUE(harness.client->hello(stream).has_value());
  const auto first = make_batch(stream, 1, 3);
  ASSERT_EQ(status_of(harness.client->send_batch(first)), AckStatus::accepted);

  const auto overlap = harness.client->send_batch(make_batch(stream, 3, 5));
  ASSERT_TRUE(overlap.has_value());
  EXPECT_EQ(overlap->status, AckStatus::rejected);
  EXPECT_EQ(overlap->reason, std::optional<AckReason>(AckReason::sequence_overlap));
  EXPECT_FALSE(overlap->durable);
  EXPECT_EQ(overlap->highest_contiguous_sequence, std::optional<std::uint64_t>(3));

  const auto duplicate = harness.client->send_batch(first);
  ASSERT_TRUE(duplicate.has_value());
  EXPECT_EQ(duplicate->status, AckStatus::duplicate);
  EXPECT_TRUE(duplicate->durable);
  EXPECT_EQ(duplicate->highest_contiguous_sequence, std::optional<std::uint64_t>(3));

  EXPECT_EQ(status_of(harness.client->send_batch(make_batch(stream, 4, 6))), AckStatus::accepted);
  const ReceiverCounters& counters = harness.context->counters();
  EXPECT_EQ(counters.rejected(AckReason::sequence_overlap), 1U);
  EXPECT_EQ(counters.batches_duplicate.load(), 1U);
}

TEST(Session, ABatchOverTheLimitsIsRejectedAndTheSessionGoesOn) {
  SessionSettings settings = fast_settings();
  settings.limits.max_batch_bytes = transport::kMinBatchBytes;
  settings.limits.max_batch_events = 2;
  SessionHarness harness(settings);
  const auto stream = test_stream();
  ASSERT_TRUE(harness.client->hello(stream).has_value());
  const auto too_many_bytes = harness.client->send_batch(make_batch(stream, 1, 1, 5000));
  ASSERT_TRUE(too_many_bytes.has_value());
  EXPECT_EQ(too_many_bytes->reason, std::optional<AckReason>(AckReason::batch_too_large));
  const auto too_many_events = harness.client->send_batch(make_batch(stream, 1, 3));
  ASSERT_TRUE(too_many_events.has_value());
  EXPECT_EQ(too_many_events->reason, std::optional<AckReason>(AckReason::batch_too_large));
  EXPECT_EQ(status_of(harness.client->send_batch(make_batch(stream, 1, 2))), AckStatus::accepted);
  EXPECT_EQ(harness.context->counters().rejected(AckReason::batch_too_large), 2U);
}

TEST(Session, ABatchOfAnotherCollectorIsRejected) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  ASSERT_EQ(status_of(harness.client->send_batch(make_batch(test_stream(), 1, 2))),
            AckStatus::accepted);
  const auto reply = harness.client->send_batch(make_batch(test_stream(1, "collector-2"), 1, 1));
  ASSERT_TRUE(reply.has_value());
  EXPECT_EQ(reply->reason, std::optional<AckReason>(AckReason::collector_mismatch));
  // The session stream's coverage, never another collector's.
  EXPECT_EQ(reply->highest_contiguous_sequence, std::optional<std::uint64_t>(2));
  EXPECT_EQ(harness.store->highest_contiguous(test_stream(1, "collector-2")), std::nullopt);
}

TEST(Session, ABatchOfAnotherStreamEndsTheSession) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->hello(test_stream(1)).has_value());
  ASSERT_TRUE(harness.client->send(make_batch(test_stream(2), 1, 1)));
  expect_error_and_close(harness, ProtocolErrorCode::unexpected_message);
  EXPECT_EQ(harness.store->highest_contiguous(test_stream(2)), std::nullopt);
}

TEST(Session, FrameErrorsEndTheSession) {
  {
    SessionHarness harness;
    ASSERT_TRUE(harness.client->send_raw(std::string("\x00\x00\x00\x02\x09{}", 7)));
    expect_error_and_close(harness, ProtocolErrorCode::unknown_message_type);
  }
  {
    SessionHarness harness;
    ASSERT_TRUE(harness.client->send_raw(std::string("\x00\x00\x00\x00\x03", 5)));
    expect_error_and_close(harness, ProtocolErrorCode::frame_empty);
  }
  {
    // Before HELLO_ACK the limit is the protocol maximum, 1 MiB.
    SessionHarness harness;
    ASSERT_TRUE(harness.client->send_raw(std::string("\x00\x10\x00\x01\x01", 5)));
    expect_error_and_close(harness, ProtocolErrorCode::frame_too_large);
  }
  {
    // After HELLO_ACK it is max_frame_bytes.
    SessionSettings settings = fast_settings();
    settings.limits.max_frame_bytes = transport::kMinFrameLengthLimit;
    settings.limits.max_batch_bytes = transport::kMinBatchBytes;
    SessionHarness harness(settings);
    ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
    ASSERT_TRUE(harness.client->send_raw(std::string("\x00\x00\x50\x00\x03", 5)));
    expect_error_and_close(harness, ProtocolErrorCode::frame_too_large);
  }
}

TEST(Session, AnUnreadableBatchWithABatchIdIsRejectedAndTheSessionGoesOn) {
  SessionHarness harness;
  const auto stream = test_stream();
  ASSERT_TRUE(harness.client->hello(stream).has_value());
  ASSERT_EQ(status_of(harness.client->send_batch(make_batch(stream, 1, 2))), AckStatus::accepted);
  const std::string batch_id(32, 'a');
  ASSERT_TRUE(harness.client->send_raw(
      frame_of(MessageType::batch, R"({"message":"batch","batch_id":")" + batch_id + R"("})")));
  const auto reply = as<AckV1>(harness.client->receive_message());
  ASSERT_TRUE(reply.has_value());
  EXPECT_EQ(reply->batch_id, transport::RandomId::parse(batch_id));
  EXPECT_EQ(reply->status, AckStatus::rejected);
  EXPECT_EQ(reply->reason, std::optional<AckReason>(AckReason::invalid_batch));
  EXPECT_FALSE(reply->durable);
  EXPECT_EQ(reply->highest_contiguous_sequence, std::optional<std::uint64_t>(2));
  EXPECT_EQ(status_of(harness.client->send_batch(make_batch(stream, 3, 4))), AckStatus::accepted);
}

TEST(Session, AnUnreadableBatchWithoutABatchIdEndsTheSession) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  ASSERT_TRUE(harness.client->send_raw(frame_of(MessageType::batch, "not json")));
  expect_error_and_close(harness, ProtocolErrorCode::malformed_message);
}

TEST(Session, AMalformedHeartbeatEndsTheSession) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  ASSERT_TRUE(harness.client->send_raw(
      frame_of(MessageType::heartbeat, R"({"message":"heartbeat","monotonic_ns":5})")));
  expect_error_and_close(harness, ProtocolErrorCode::malformed_message);
}

TEST(Session, AcksFollowTheOrderOfArrival) {
  SessionHarness harness;
  const auto stream = test_stream();
  ASSERT_TRUE(harness.client->hello(stream).has_value());
  std::vector<transport::BatchV1> batches;
  for (std::uint64_t index = 0; index < 6; ++index) {
    // Out of sequence order on purpose; each still gets its own ACK, in arrival order.
    const std::uint64_t first = (index % 2 == 0 ? index + 1 : index - 1) * 10 + 1;
    batches.push_back(make_batch(stream, first, first + 4));
    ASSERT_TRUE(harness.client->send(batches.back()));
  }
  for (const auto& batch : batches) {
    const auto reply = as<AckV1>(harness.client->receive_message());
    ASSERT_TRUE(reply.has_value());
    EXPECT_EQ(reply->batch_id, batch.batch_id);
    EXPECT_EQ(reply->status, AckStatus::accepted);
  }
}

TEST(Session, SendsHeartbeatsWhileIdleAndTimesOutASilentCollector) {
  SessionSettings settings = fast_settings();
  settings.limits.heartbeat_interval_ms = 1000;
  SessionHarness harness(settings);
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());

  harness.advance(1000ms);
  EXPECT_TRUE(as<transport::HeartbeatV1>(harness.client->receive()).has_value());
  // The collector's own HEARTBEAT keeps the session alive.
  ASSERT_TRUE(harness.client->send(transport::HeartbeatV1{1}));
  ASSERT_TRUE(
      eventually([&] { return harness.context->counters().heartbeats_received.load() == 1; }));
  harness.advance(2500ms);
  EXPECT_TRUE(as<transport::HeartbeatV1>(harness.client->receive()).has_value());
  // Three intervals after the last frame received.
  harness.advance(500ms);
  expect_error_and_close(harness, ProtocolErrorCode::heartbeat_timeout);
  EXPECT_EQ(harness.context->counters().heartbeat_timeouts.load(), 1U);
  EXPECT_EQ(harness.context->counters().heartbeats_sent.load(), 2U);
}

// Regression for a race seen once under ASan in hosted CI: the session took its send time after
// the write, so a peer that advanced the clock as soon as it read HELLO_ACK pushed the first
// heartbeat back by one interval. Here the clock moves one interval inside the write, every time.
TEST(Session, TheSendTimeIsTakenBeforeTheFrameIsWritten) {
  SessionSettings settings = fast_settings();
  settings.limits.heartbeat_interval_ms = 1000;
  SessionHarness harness(settings, {}, "collector-1", 1000ms);
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  // One interval has passed since HELLO_ACK was sent, so the heartbeat is due without any
  // further advance of the clock.
  EXPECT_TRUE(as<transport::HeartbeatV1>(harness.client->receive(2000ms)).has_value());
  // The session counts a heartbeat after its write returns, so the peer can read the frame
  // before the counter moves: wait for it instead of reading it at once.
  EXPECT_TRUE(eventually([&] { return harness.context->counters().heartbeats_sent.load() == 1; }));
}

TEST(Session, AConnectionWithoutHelloIsClosedAfterTheHelloTimeout) {
  SessionSettings settings = fast_settings();
  settings.hello_timeout = 1000ms;
  SessionHarness harness(settings);
  ASSERT_TRUE(harness.wait_started());
  harness.advance(999ms);
  EXPECT_FALSE(harness.client->receive(30ms).has_value());
  EXPECT_FALSE(harness.client->closed());
  harness.advance(1ms);
  EXPECT_TRUE(harness.client->wait_closed());
  EXPECT_EQ(harness.client->frames_while_waiting(), 0U);
  EXPECT_EQ(harness.join().reason, SessionEndReason::hello_timeout);
  EXPECT_EQ(harness.context->counters().hello_timeouts.load(), 1U);
}

TEST(Session, AnErrorFromTheCollectorEndsTheSession) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  ASSERT_TRUE(harness.client->send(ErrorV1{ProtocolErrorCode::shutting_down, "collector stops"}));
  EXPECT_TRUE(harness.client->wait_closed());
  EXPECT_EQ(harness.client->frames_while_waiting(), 0U);
  const SessionEnd end = harness.join();
  EXPECT_EQ(end.reason, SessionEndReason::error_received);
  EXPECT_EQ(end.error, std::optional<ProtocolErrorCode>(ProtocolErrorCode::shutting_down));
  EXPECT_EQ(harness.context->counters().received(ProtocolErrorCode::shutting_down), 1U);
}

TEST(Session, AStopSendsShuttingDown) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  harness.context->request_stop();
  expect_error_and_close(harness, ProtocolErrorCode::shutting_down);
}

TEST(Session, AnAbortClosesWithoutAMessage) {
  SessionHarness harness;
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  harness.context->request_abort();
  EXPECT_TRUE(harness.client->wait_closed());
  EXPECT_EQ(harness.client->frames_while_waiting(), 0U);
  EXPECT_EQ(harness.join().reason, SessionEndReason::aborted);
}

TEST(Session, AStorageFailureIsAnsweredRetryableAndRecordsNothing) {
  SessionHarness harness;
  const auto stream = test_stream();
  ASSERT_TRUE(harness.client->hello(stream).has_value());
  const auto batch = make_batch(stream, 1, 3);
  harness.file_system.fail_from(harness.file_system.mutating_operations());
  const auto failed = harness.client->send_batch(batch);
  ASSERT_TRUE(failed.has_value());
  EXPECT_EQ(failed->status, AckStatus::rejected);
  EXPECT_EQ(failed->reason, std::optional<AckReason>(AckReason::storage_unavailable));
  EXPECT_FALSE(failed->durable);
  EXPECT_EQ(failed->highest_contiguous_sequence, std::nullopt);
  harness.file_system.stop_failing();
  const auto retried = harness.client->send_batch(batch);
  ASSERT_TRUE(retried.has_value());
  EXPECT_EQ(retried->status, AckStatus::accepted);
  EXPECT_EQ(retried->highest_contiguous_sequence, std::optional<std::uint64_t>(3));
}

TEST(Session, NonDurableAckHookStillStoresTheBatch) {
  TestHooks hooks;
  hooks.non_durable_acks = true;
  SessionHarness harness(fast_settings(), hooks);
  const auto stream = test_stream();
  ASSERT_TRUE(harness.client->hello(stream).has_value());
  const auto batch = make_batch(stream, 1, 3);
  const auto accepted = harness.client->send_batch(batch);
  ASSERT_TRUE(accepted.has_value());
  EXPECT_EQ(accepted->status, AckStatus::accepted);
  EXPECT_FALSE(accepted->durable);
  const auto duplicate = harness.client->send_batch(batch);
  ASSERT_TRUE(duplicate.has_value());
  EXPECT_EQ(duplicate->status, AckStatus::duplicate);
  EXPECT_FALSE(duplicate->durable);
  EXPECT_EQ(harness.store->highest_contiguous(stream), std::optional<std::uint64_t>(3));
}

TEST(Session, RejectHookRejectsTheNextBatchesWithoutStoringThem) {
  TestHooks hooks;
  hooks.reject_reason = AckReason::storage_unavailable;
  hooks.reject_count = 2;
  SessionHarness harness(fast_settings(), hooks);
  const auto stream = test_stream();
  ASSERT_TRUE(harness.client->hello(stream).has_value());
  const auto batch = make_batch(stream, 1, 3);
  for (int attempt = 0; attempt < 2; ++attempt) {
    const auto reply = harness.client->send_batch(batch);
    ASSERT_TRUE(reply.has_value());
    EXPECT_EQ(reply->reason, std::optional<AckReason>(AckReason::storage_unavailable));
    EXPECT_FALSE(reply->durable);
  }
  EXPECT_EQ(harness.store->stats().batches_stored, 0U);
  EXPECT_EQ(status_of(harness.client->send_batch(batch)), AckStatus::accepted);
  EXPECT_EQ(harness.store->stats().batches_stored, 1U);
}

TEST(Session, AckDelayHookSlowsEachAck) {
  TestHooks hooks;
  hooks.ack_delay = 60ms;
  SessionHarness harness(fast_settings(), hooks);
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  const auto started = std::chrono::steady_clock::now();
  const auto reply = harness.client->send_batch(make_batch(test_stream(), 1, 1));
  const auto waited = std::chrono::steady_clock::now() - started;
  ASSERT_TRUE(reply.has_value());
  EXPECT_EQ(reply->status, AckStatus::accepted);
  EXPECT_GE(waited, 60ms);
}

TEST(Session, TheReceiversOwnAckDelayDoesNotTimeTheCollectorOut) {
  SessionSettings settings = fast_settings();
  settings.limits.heartbeat_interval_ms = 1000;
  TestHooks hooks;
  hooks.ack_delay = 1000ms;
  SessionHarness harness(settings, hooks);
  const auto stream = test_stream();
  ASSERT_TRUE(harness.client->hello(stream).has_value());
  ASSERT_TRUE(harness.client->send(make_batch(stream, 1, 2)));
  // The session counts the batch after taking the delay's start time, then waits one real second.
  // Meanwhile five fake seconds pass: more than three heartbeat intervals.
  ASSERT_TRUE(eventually([&] { return harness.context->counters().batches_accepted.load() == 1; }));
  harness.advance(5000ms);
  const auto ack = as<AckV1>(harness.client->receive_message());
  ASSERT_TRUE(ack.has_value());
  EXPECT_EQ(ack->status, AckStatus::accepted);
  // The stall was the receiver's own: the session goes on.
  EXPECT_EQ(status_of(harness.client->send_batch(make_batch(stream, 3, 4))), AckStatus::accepted);
  EXPECT_EQ(harness.context->counters().heartbeat_timeouts.load(), 0U);
}

TEST(Session, CrashHookStopsAfterTheBatchIsDurableAndBeforeItsAck) {
  TestHooks hooks;
  hooks.crash_after_stored = 2;
  hooks.crash_mode = CrashMode::abrupt_stop;
  hooks.crash_marker_path = "/work/crash-point-reached";
  SessionHarness harness(fast_settings(), hooks);
  ASSERT_TRUE(harness.file_system.create_private_directory("/work"));
  const auto stream = test_stream();
  ASSERT_TRUE(harness.client->hello(stream).has_value());
  ASSERT_EQ(status_of(harness.client->send_batch(make_batch(stream, 1, 3))), AckStatus::accepted);
  ASSERT_TRUE(harness.client->send(make_batch(stream, 4, 6)));
  EXPECT_TRUE(harness.client->wait_closed());
  EXPECT_EQ(harness.client->frames_while_waiting(), 0U) << "no ACK and no ERROR";
  EXPECT_EQ(harness.join().reason, SessionEndReason::crash_point);
  EXPECT_TRUE(harness.context->crash_point_reached());
  EXPECT_TRUE(harness.context->abort_requested());
  EXPECT_EQ(harness.store->highest_contiguous(stream), std::optional<std::uint64_t>(6));
  const auto marker = harness.file_system.contents("/work/crash-point-reached");
  ASSERT_TRUE(marker.has_value());
  EXPECT_EQ(std::string(marker->begin(), marker->end()),
            "crash point reached after stored batch 2\n");
}

TEST(Session, PauseHookStallsTheSessionUntilTheReceiverStops) {
  TestHooks hooks;
  hooks.crash_after_stored = 1;
  hooks.crash_mode = CrashMode::pause;
  SessionHarness harness(fast_settings(), hooks);
  ASSERT_TRUE(harness.client->hello(test_stream()).has_value());
  ASSERT_TRUE(harness.client->send(make_batch(test_stream(), 1, 1)));
  ASSERT_TRUE(eventually([&] { return harness.context->crash_point_reached(); }));
  // Stalled: no ACK, no HEARTBEAT and no close, even long after the heartbeat interval.
  harness.advance(60s);
  EXPECT_FALSE(harness.client->receive(100ms).has_value());
  EXPECT_FALSE(harness.client->closed());
  harness.context->request_stop();
  EXPECT_TRUE(harness.client->wait_closed());
  EXPECT_EQ(harness.client->frames_while_waiting(), 0U);
  EXPECT_EQ(harness.join().reason, SessionEndReason::crash_point);
}

TEST(SessionSettings, ValidateChecksTheSpecRanges) {
  EXPECT_TRUE(validate(SessionSettings{}));
  const auto invalid = [](const std::function<void(SessionSettings&)>& change) {
    SessionSettings settings;
    change(settings);
    const auto checked = validate(settings);
    return !checked && checked.error().code == ErrorCode::invalid_argument;
  };
  EXPECT_TRUE(invalid([](SessionSettings& s) { s.limits.max_frame_bytes = 16383; }));
  EXPECT_TRUE(invalid([](SessionSettings& s) { s.limits.max_frame_bytes = (1U << 20U) + 1; }));
  EXPECT_TRUE(invalid([](SessionSettings& s) { s.limits.max_batch_bytes = 4095; }));
  EXPECT_TRUE(invalid([](SessionSettings& s) {
    s.limits.max_frame_bytes = 16384;
    s.limits.max_batch_bytes = 16384;
  }));
  EXPECT_TRUE(invalid([](SessionSettings& s) { s.limits.max_batch_events = 0; }));
  EXPECT_TRUE(invalid([](SessionSettings& s) { s.limits.max_batch_events = 100001; }));
  EXPECT_TRUE(invalid([](SessionSettings& s) { s.limits.heartbeat_interval_ms = 999; }));
  EXPECT_TRUE(invalid([](SessionSettings& s) { s.limits.heartbeat_interval_ms = 60001; }));
  EXPECT_TRUE(invalid([](SessionSettings& s) { s.poll_interval = 0ms; }));
  EXPECT_TRUE(invalid([](SessionSettings& s) { s.error_linger = 10001ms; }));
}

}  // namespace
}  // namespace agentforge::sensor::receiver
