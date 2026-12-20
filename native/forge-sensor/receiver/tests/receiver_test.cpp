#include "agentforge/sensor/receiver/receiver.hpp"

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/transport/testing/memory_connection.hpp"
#include "memory_file_system.hpp"
#include "receiver_test_support.hpp"

namespace agentforge::sensor::receiver {
namespace {

using namespace std::chrono_literals;
using Json = nlohmann::json;
using spool::Bytes;
using spool::testing::MemoryFileSystem;
using testing::as;
using testing::make_batch;
using testing::status_of;
using testing::test_boot_id;
using testing::test_stream;
using testing::TestClient;
using transport::AckStatus;
using transport::AckV1;
using transport::ConnectionErrorCode;
using transport::ErrorV1;
using transport::ProtocolErrorCode;

const std::string kStreamStateFile = "/state/stream-state.json";
const std::string kSegment1 = "/state/collectors/c_collector-1/log-0000000001.afrl";

ReceiverOptions fast_options() {
  ReceiverOptions options;
  options.store.directory = "/state";
  options.session.poll_interval = 5ms;
  options.session.write_timeout = 2000ms;
  options.session.error_linger = 0ms;
  options.accept_wait = 5ms;
  return options;
}

// Waits (real time) until `condition` holds; false after five seconds.
template <typename Condition>
bool eventually(const Condition& condition) {
  const auto deadline = std::chrono::steady_clock::now() + 5s;
  while (!condition()) {
    if (std::chrono::steady_clock::now() >= deadline) {
      return false;
    }
    std::this_thread::sleep_for(1ms);
  }
  return true;
}

std::string text_of(const Bytes& bytes) { return {bytes.begin(), bytes.end()}; }

// A listener that fails its first accept() calls with the given codes, then delegates.
class FaultyListener final : public transport::Listener {
 public:
  FaultyListener(std::unique_ptr<transport::Listener> inner,
                 const std::vector<ConnectionErrorCode>& failures)
      : inner_(std::move(inner)), failures_(failures.begin(), failures.end()) {}

  [[nodiscard]] Result<std::unique_ptr<transport::Connection>, transport::ConnectionError> accept(
      std::chrono::milliseconds timeout) override {
    {
      const std::lock_guard lock(mutex_);
      if (!failures_.empty()) {
        const ConnectionErrorCode code = failures_.front();
        failures_.pop_front();
        return Result<std::unique_ptr<transport::Connection>, transport::ConnectionError>::failure(
            transport::ConnectionError{code, "injected failure"});
      }
    }
    return inner_->accept(timeout);
  }
  [[nodiscard]] std::uint16_t port() const noexcept override { return inner_->port(); }
  void close() noexcept override { inner_->close(); }

 private:
  std::unique_ptr<transport::Listener> inner_;
  std::mutex mutex_;
  std::deque<ConnectionErrorCode> failures_;
};

// Receiver runs over a MemoryNetwork, each in its own thread. The file system and the network
// outlive restarts: each start makes a new Receiver and listener, as a restarted process would.
class ReceiverHarness {
 public:
  ReceiverHarness() = default;
  ReceiverHarness(const ReceiverHarness&) = delete;
  ReceiverHarness& operator=(const ReceiverHarness&) = delete;
  ReceiverHarness(ReceiverHarness&&) = delete;
  ReceiverHarness& operator=(ReceiverHarness&&) = delete;
  ~ReceiverHarness() {
    if (receiver != nullptr) {
      receiver->stop();
    }
    if (thread.joinable()) {
      thread.join();
    }
  }

  bool start(ReceiverOptions options = fast_options()) {
    return start_on(network.listener(), std::move(options));
  }

  bool start_on(std::unique_ptr<transport::Listener> new_listener, ReceiverOptions options) {
    receiver.reset();
    auto enrollment = Enrollment::from_ids({"collector-1", "collector-2", "collector-3"});
    if (!enrollment) {
      ADD_FAILURE() << enrollment.error().message;
      return false;
    }
    auto created =
        Receiver::create(std::move(options), std::move(enrollment).value(), file_system, clock);
    if (!created) {
      ADD_FAILURE() << created.error().message;
      return false;
    }
    receiver = std::move(created).value();
    listener = std::move(new_listener);
    outcome = Result<void>::success();
    finished.store(false);
    thread = std::thread([this] {
      outcome = receiver->run(*listener);
      finished.store(true);
    });
    return true;
  }

  // Requests an orderly stop and waits for run() to return; the run's outcome.
  Result<void> stop() {
    if (receiver != nullptr) {
      receiver->stop();
    }
    return join();
  }

  // Waits for run() to return (after a stop, a closed listener or the crash hook). The listener
  // is destroyed here: a closing listener refuses later connections, so it must go before the
  // next one is made.
  Result<void> join() {
    if (thread.joinable()) {
      if (!eventually([this] { return finished.load(); }) && receiver != nullptr) {
        ADD_FAILURE() << "the run did not end; stopping it";
        receiver->stop();
      }
      thread.join();
    }
    listener.reset();
    return outcome;
  }

  std::unique_ptr<TestClient> connect(const std::string& identity = "collector-1") {
    network.set_collector_identity(identity);
    auto connection = network.connector()->connect(1000ms);
    if (!connection) {
      ADD_FAILURE() << "connect failed: " << connection.error().message;
      return nullptr;
    }
    return std::make_unique<TestClient>(std::move(connection).value());
  }

  [[nodiscard]] Json summary() const { return Json::parse(receiver->summary_json()); }

  MemoryFileSystem file_system;
  FakeClock clock{test_boot_id(), 1'000'000'000, std::nullopt};
  transport::testing::MemoryNetwork network{"collector-1"};
  std::unique_ptr<Receiver> receiver;
  std::unique_ptr<transport::Listener> listener;

  std::thread thread;
  Result<void> outcome = Result<void>::success();
  std::atomic<bool> finished{false};
};

TEST(Receiver, ServesACollectorAndSummarizesTheRun) {
  ReceiverHarness harness;
  ASSERT_TRUE(harness.start());
  auto client = harness.connect();
  ASSERT_NE(client, nullptr);
  const auto stream = test_stream();
  ASSERT_TRUE(client->hello(stream).has_value());
  const auto first = make_batch(stream, 1, 3);
  EXPECT_EQ(status_of(client->send_batch(first)), AckStatus::accepted);
  EXPECT_EQ(status_of(client->send_batch(make_batch(stream, 4, 6))), AckStatus::accepted);
  EXPECT_EQ(status_of(client->send_batch(first)), AckStatus::duplicate);
  client->close();
  ASSERT_TRUE(eventually(
      [&] { return harness.receiver->counters().ended(SessionEndReason::peer_closed) == 1; }));
  EXPECT_EQ(harness.receiver->active_sessions(), 0U);
  ASSERT_TRUE(harness.stop());

  const Json summary = harness.summary();
  EXPECT_EQ(summary.at("format"), "agentforge.sensor.receiver_summary");
  EXPECT_EQ(summary.at("version"), 2);
  EXPECT_EQ(summary.at("crash_point_reached"), false);
  const Json& sessions = summary.at("sessions");
  EXPECT_EQ(sessions.at("connections_accepted"), 1);
  EXPECT_EQ(sessions.at("refused_busy"), 0);
  EXPECT_EQ(sessions.at("started"), 1);
  EXPECT_EQ(sessions.at("established"), 1);
  EXPECT_EQ(sessions.at("active"), 0);
  EXPECT_EQ(sessions.at("ended").at("peer_closed"), 1);
  EXPECT_EQ(sessions.at("ended").size(), kSessionEndReasonNames.size());
  const Json& batches = summary.at("batches");
  EXPECT_EQ(batches.at("accepted"), 2);
  EXPECT_EQ(batches.at("duplicate"), 1);
  ASSERT_EQ(batches.at("rejected").size(), transport::kAckReasonNames.size());
  for (const auto reason : transport::kAckReasonNames) {
    EXPECT_EQ(batches.at("rejected").at(std::string(reason)), 0) << reason;
  }
  EXPECT_GT(batches.at("bytes_stored").get<std::uint64_t>(), 0U);
  EXPECT_EQ(summary.at("errors_sent").size(), transport::kProtocolErrorCodeNames.size());
  EXPECT_EQ(summary.at("errors_received").size(), transport::kProtocolErrorCodeNames.size());
  EXPECT_EQ(summary.at("store").at("run").at("batches_stored"), 2);
  EXPECT_EQ(summary.at("store").at("recovery").at("entries"), 0);
  const Json& streams = summary.at("stream_state").at("streams");
  ASSERT_EQ(streams.size(), 1U);
  EXPECT_EQ(streams.at(0).at("collector_id"), "collector-1");
  EXPECT_EQ(streams.at(0).at("highest_contiguous_sequence"), "6");

  // Version 2 lists the session's end with its stream and its share of the batches (I-1).
  const Json& records = summary.at("session_records");
  EXPECT_EQ(records.at("limit"), kMaxSessionRecords);
  EXPECT_EQ(records.at("overflow"), 0);
  ASSERT_EQ(records.at("listed").size(), 1U);
  const Json& record = records.at("listed").at(0);
  EXPECT_EQ(record.at("index"), 1);
  EXPECT_EQ(record.at("session_id").get<std::string>().size(), 32U);
  EXPECT_EQ(record.at("collector_id"), "collector-1");
  EXPECT_EQ(record.at("boot_id"), stream.boot_id.to_string());
  EXPECT_EQ(record.at("stream_epoch"), "1");
  EXPECT_EQ(record.at("stream_nonce"), stream.stream_nonce.to_hex());
  EXPECT_EQ(record.at("hello_ack_sent"), true);
  EXPECT_EQ(record.at("end_reason"), "peer_closed");
  EXPECT_TRUE(record.at("error").is_null());
  EXPECT_EQ(record.at("batches"), Json::parse(R"({"accepted":2,"duplicate":1,"rejected":0})"));

  // An orderly stop writes the stream state file for inspection.
  const auto state = harness.file_system.contents(kStreamStateFile);
  ASSERT_TRUE(state.has_value());
  EXPECT_EQ(Json::parse(text_of(*state)).at("streams"), streams);
}

TEST(Receiver, RefusesASessionBeyondTheLimitWithServerBusy) {
  ReceiverHarness harness;
  ReceiverOptions options = fast_options();
  options.max_sessions = 1;
  ASSERT_TRUE(harness.start(options));
  auto first = harness.connect("collector-1");
  auto second = harness.connect("collector-2");
  ASSERT_NE(first, nullptr);
  ASSERT_NE(second, nullptr);
  const auto busy = as<ErrorV1>(second->receive_message());
  ASSERT_TRUE(busy.has_value());
  EXPECT_EQ(busy->code, ProtocolErrorCode::server_busy);
  EXPECT_TRUE(second->wait_closed());

  // The session that holds the slot is unaffected.
  ASSERT_TRUE(first->hello(test_stream()).has_value());
  EXPECT_EQ(status_of(first->send_batch(make_batch(test_stream(), 1, 1))), AckStatus::accepted);
  first->close();
  ASSERT_TRUE(eventually([&] { return harness.receiver->active_sessions() == 0; }));

  // Once it has ended, the slot is free again.
  auto third = harness.connect("collector-2");
  ASSERT_NE(third, nullptr);
  EXPECT_TRUE(third->hello(test_stream(1, "collector-2")).has_value());
  const ReceiverCounters& counters = harness.receiver->counters();
  EXPECT_EQ(counters.connections_accepted.load(), 3U);
  EXPECT_EQ(counters.sessions_refused_busy.load(), 1U);
  EXPECT_EQ(counters.sent(ProtocolErrorCode::server_busy), 1U);
  EXPECT_EQ(counters.sessions_started.load(), 2U);
}

TEST(Receiver, AStopSendsShuttingDownToEverySession) {
  ReceiverHarness harness;
  ASSERT_TRUE(harness.start());
  auto first = harness.connect("collector-1");
  auto second = harness.connect("collector-2");
  ASSERT_NE(first, nullptr);
  ASSERT_NE(second, nullptr);
  ASSERT_TRUE(first->hello(test_stream(1, "collector-1")).has_value());
  ASSERT_TRUE(second->hello(test_stream(1, "collector-2")).has_value());
  EXPECT_EQ(status_of(first->send_batch(make_batch(test_stream(1, "collector-1"), 1, 2))),
            AckStatus::accepted);
  EXPECT_EQ(status_of(second->send_batch(make_batch(test_stream(1, "collector-2"), 1, 5))),
            AckStatus::accepted);

  ASSERT_TRUE(harness.stop());
  for (TestClient* client : {first.get(), second.get()}) {
    const auto error = as<ErrorV1>(client->receive_message());
    ASSERT_TRUE(error.has_value());
    EXPECT_EQ(error->code, ProtocolErrorCode::shutting_down);
    EXPECT_TRUE(client->wait_closed());
  }
  EXPECT_EQ(harness.receiver->counters().sent(ProtocolErrorCode::shutting_down), 2U);
  EXPECT_EQ(harness.receiver->counters().ended(SessionEndReason::error_sent), 2U);
  EXPECT_EQ(harness.receiver->active_sessions(), 0U);

  const auto state = harness.file_system.contents(kStreamStateFile);
  ASSERT_TRUE(state.has_value());
  const Json streams = Json::parse(text_of(*state)).at("streams");
  ASSERT_EQ(streams.size(), 2U);
  EXPECT_EQ(streams.at(0).at("collector_id"), "collector-1");
  EXPECT_EQ(streams.at(0).at("highest_contiguous_sequence"), "2");
  EXPECT_EQ(streams.at(1).at("collector_id"), "collector-2");
  EXPECT_EQ(streams.at(1).at("highest_contiguous_sequence"), "5");
}

TEST(Receiver, AClosedListenerEndsTheRunInAnOrderlyWay) {
  ReceiverHarness harness;
  ASSERT_TRUE(harness.start());
  auto client = harness.connect();
  ASSERT_NE(client, nullptr);
  ASSERT_TRUE(client->hello(test_stream()).has_value());
  harness.listener->close();
  ASSERT_TRUE(harness.join());
  const auto error = as<ErrorV1>(client->receive_message());
  ASSERT_TRUE(error.has_value());
  EXPECT_EQ(error->code, ProtocolErrorCode::shutting_down);
  EXPECT_TRUE(harness.file_system.contents(kStreamStateFile).has_value());
}

TEST(Receiver, HandshakeFailuresAreCountedAndServiceGoesOn) {
  ReceiverHarness harness;
  ASSERT_TRUE(harness.start_on(
      std::make_unique<FaultyListener>(
          harness.network.listener(),
          std::vector<ConnectionErrorCode>{
              ConnectionErrorCode::tls, ConnectionErrorCode::identity, ConnectionErrorCode::closed,
              ConnectionErrorCode::network, ConnectionErrorCode::timed_out}),
      fast_options()));
  auto client = harness.connect();
  ASSERT_NE(client, nullptr);
  EXPECT_TRUE(client->hello(test_stream()).has_value());
  EXPECT_EQ(harness.receiver->counters().accept_failures.load(), 5U);
  EXPECT_EQ(harness.receiver->counters().connections_accepted.load(), 1U);
  EXPECT_TRUE(harness.stop());
}

TEST(Receiver, AFailingListenerEndsTheRunWithAnError) {
  ReceiverHarness harness;
  ASSERT_TRUE(
      harness.start_on(std::make_unique<FaultyListener>(
                           harness.network.listener(),
                           std::vector<ConnectionErrorCode>{ConnectionErrorCode::configuration}),
                       fast_options()));
  const auto outcome = harness.join();
  ASSERT_FALSE(outcome);
  EXPECT_EQ(outcome.error().code, ErrorCode::io_error);
  // The run still ended in order: the stream state was written.
  EXPECT_TRUE(harness.file_system.contents(kStreamStateFile).has_value());
}

TEST(Receiver, RunsOnlyOnce) {
  ReceiverHarness harness;
  ASSERT_TRUE(harness.start());
  ASSERT_TRUE(harness.stop());
  auto listener = harness.network.listener();
  const auto again = harness.receiver->run(*listener);
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, ErrorCode::invalid_state);
}

TEST(Receiver, ADuplicateResendAfterARestartIsRecognized) {
  ReceiverHarness harness;
  const auto stream = test_stream();
  const auto batch = make_batch(stream, 1, 3);
  ASSERT_TRUE(harness.start());
  {
    auto client = harness.connect();
    ASSERT_NE(client, nullptr);
    ASSERT_TRUE(client->hello(stream).has_value());
    const auto ack = client->send_batch(batch);
    ASSERT_TRUE(ack.has_value());
    EXPECT_EQ(ack->status, AckStatus::accepted);
    EXPECT_TRUE(ack->durable);
  }
  ASSERT_TRUE(harness.stop());
  // A power loss after the run: only what was fsynced survives.
  harness.file_system.crash();

  ASSERT_TRUE(harness.start());
  EXPECT_EQ(harness.receiver->recovery().entries, 1U);
  auto client = harness.connect();
  ASSERT_NE(client, nullptr);
  const auto hello = client->hello(stream);
  ASSERT_TRUE(hello.has_value());
  EXPECT_EQ(hello->highest_contiguous_sequence, std::optional<std::uint64_t>(3));
  const auto resend = client->send_batch(batch);
  ASSERT_TRUE(resend.has_value());
  EXPECT_EQ(resend->batch_id, batch.batch_id);
  EXPECT_EQ(resend->status, AckStatus::duplicate);
  EXPECT_TRUE(resend->durable);
  EXPECT_EQ(resend->highest_contiguous_sequence, std::optional<std::uint64_t>(3));
  ASSERT_TRUE(harness.stop());
  EXPECT_EQ(harness.receiver->store().stats().batches_stored, 0U);
}

TEST(Receiver, HelloAckReportsTheDurableCoverageAfterARestart) {
  ReceiverHarness harness;
  const auto stream = test_stream();
  ASSERT_TRUE(harness.start());
  {
    auto client = harness.connect();
    ASSERT_NE(client, nullptr);
    ASSERT_TRUE(client->hello(stream).has_value());
    const auto prefix = client->send_batch(make_batch(stream, 1, 3));
    ASSERT_TRUE(prefix.has_value());
    EXPECT_EQ(prefix->highest_contiguous_sequence, std::optional<std::uint64_t>(3));
    const auto ahead = client->send_batch(make_batch(stream, 7, 9));
    ASSERT_TRUE(ahead.has_value());
    EXPECT_EQ(ahead->status, AckStatus::accepted);
    EXPECT_EQ(ahead->highest_contiguous_sequence, std::optional<std::uint64_t>(3));
  }
  ASSERT_TRUE(harness.stop());
  harness.file_system.crash();

  ASSERT_TRUE(harness.start());
  auto client = harness.connect();
  ASSERT_NE(client, nullptr);
  const auto hello = client->hello(stream);
  ASSERT_TRUE(hello.has_value());
  // Contiguous from 1: [7, 9] is held but does not count until [4, 6] arrives.
  EXPECT_EQ(hello->highest_contiguous_sequence, std::optional<std::uint64_t>(3));
  const auto gap = client->send_batch(make_batch(stream, 4, 6));
  ASSERT_TRUE(gap.has_value());
  EXPECT_EQ(gap->status, AckStatus::accepted);
  EXPECT_EQ(gap->highest_contiguous_sequence, std::optional<std::uint64_t>(9));
  ASSERT_TRUE(harness.stop());
}

TEST(Receiver, ABatchStoredBeforeACrashIsStoredOnceWhenResent) {
  ReceiverHarness harness;
  const auto stream = test_stream();
  const auto first = make_batch(stream, 1, 3);
  const auto second = make_batch(stream, 4, 6);
  ReceiverOptions options = fast_options();
  options.hooks.crash_after_stored = 2;
  options.hooks.crash_mode = CrashMode::abrupt_stop;
  ASSERT_TRUE(harness.start(options));
  {
    auto client = harness.connect();
    ASSERT_NE(client, nullptr);
    ASSERT_TRUE(client->hello(stream).has_value());
    EXPECT_EQ(status_of(client->send_batch(first)), AckStatus::accepted);
    ASSERT_TRUE(client->send(second));
    EXPECT_TRUE(client->wait_closed());
    EXPECT_EQ(client->frames_while_waiting(), 0U) << "stored, but neither ACK nor ERROR";
  }
  ASSERT_TRUE(harness.join());
  EXPECT_TRUE(harness.receiver->crash_point_reached());
  EXPECT_EQ(harness.summary().at("crash_point_reached"), true);
  EXPECT_FALSE(harness.file_system.contents(kStreamStateFile).has_value());
  // The process dies at that point: only what was fsynced survives.
  harness.file_system.crash();

  ASSERT_TRUE(harness.start());
  EXPECT_EQ(harness.receiver->recovery().entries, 2U);
  {
    auto client = harness.connect();
    ASSERT_NE(client, nullptr);
    const auto hello = client->hello(stream);
    ASSERT_TRUE(hello.has_value());
    EXPECT_EQ(hello->highest_contiguous_sequence, std::optional<std::uint64_t>(6));
    // The collector never saw an ACK for the second batch and resends it.
    const auto resend = client->send_batch(second);
    ASSERT_TRUE(resend.has_value());
    EXPECT_EQ(resend->status, AckStatus::duplicate);
    EXPECT_TRUE(resend->durable);
    EXPECT_EQ(resend->highest_contiguous_sequence, std::optional<std::uint64_t>(6));
  }
  ASSERT_TRUE(harness.stop());
  EXPECT_EQ(harness.receiver->store().stats().batches_stored, 0U);

  // Stored once: the next start finds the same two entries.
  ASSERT_TRUE(harness.start());
  EXPECT_EQ(harness.receiver->recovery().entries, 2U);
  EXPECT_EQ(harness.receiver->recovery().duplicate_entries, 0U);
  ASSERT_TRUE(harness.stop());
}

TEST(Receiver, RecoversATornFinalEntryAndReportsIt) {
  ReceiverHarness harness;
  const auto stream = test_stream();
  ASSERT_TRUE(harness.start());
  {
    auto client = harness.connect();
    ASSERT_NE(client, nullptr);
    ASSERT_TRUE(client->hello(stream).has_value());
    EXPECT_EQ(status_of(client->send_batch(make_batch(stream, 1, 3))), AckStatus::accepted);
  }
  ASSERT_TRUE(harness.stop());
  // A crash in the middle of the next append left part of an entry at the end of the segment.
  const auto intact = harness.file_system.contents(kSegment1);
  ASSERT_TRUE(intact.has_value());
  Bytes torn = *intact;
  const auto entry = intact->begin() + static_cast<std::ptrdiff_t>(kLogHeaderBytes);
  torn.insert(torn.end(), entry, entry + 20);
  harness.file_system.overwrite(kSegment1, torn);

  ASSERT_TRUE(harness.start());
  EXPECT_EQ(harness.receiver->recovery().torn_entries_truncated, 1U);
  EXPECT_EQ(harness.receiver->recovery().entries, 1U);
  EXPECT_EQ(harness.file_system.contents(kSegment1), intact);
  auto client = harness.connect();
  ASSERT_NE(client, nullptr);
  const auto hello = client->hello(stream);
  ASSERT_TRUE(hello.has_value());
  EXPECT_EQ(hello->highest_contiguous_sequence, std::optional<std::uint64_t>(3));
  EXPECT_EQ(status_of(client->send_batch(make_batch(stream, 4, 6))), AckStatus::accepted);
  ASSERT_TRUE(harness.stop());
  EXPECT_EQ(harness.summary().at("store").at("recovery").at("torn_entries_truncated"), 1);
}

TEST(Receiver, AStopDuringASlowAckStillAnswersTheBatch) {
  ReceiverHarness harness;
  ReceiverOptions options = fast_options();
  // Real time, but a stop ends the wait.
  options.hooks.ack_delay = 30s;
  ASSERT_TRUE(harness.start(options));
  auto client = harness.connect();
  ASSERT_NE(client, nullptr);
  const auto stream = test_stream();
  ASSERT_TRUE(client->hello(stream).has_value());
  ASSERT_TRUE(client->send(make_batch(stream, 1, 3)));
  // Counted when the ACK is decided, before the delay.
  ASSERT_TRUE(
      eventually([&] { return harness.receiver->counters().batches_accepted.load() == 1; }));
  EXPECT_FALSE(client->receive(50ms).has_value());

  const auto stopping = std::chrono::steady_clock::now();
  ASSERT_TRUE(harness.stop());
  EXPECT_LT(std::chrono::steady_clock::now() - stopping, 10s);
  const auto ack = as<AckV1>(client->receive_message());
  ASSERT_TRUE(ack.has_value());
  EXPECT_EQ(ack->status, AckStatus::accepted);
  EXPECT_TRUE(ack->durable);
  const auto error = as<ErrorV1>(client->receive_message());
  ASSERT_TRUE(error.has_value());
  EXPECT_EQ(error->code, ProtocolErrorCode::shutting_down);
}

TEST(Receiver, ServesSeveralCollectorsAtOnce) {
  ReceiverHarness harness;
  ASSERT_TRUE(harness.start());
  constexpr std::uint64_t kBatches = 20;
  constexpr std::uint64_t kEventsPerBatch = 5;
  const std::vector<std::string> collectors{"collector-1", "collector-2", "collector-3"};
  std::vector<std::unique_ptr<TestClient>> clients;
  clients.reserve(collectors.size());
  for (const auto& collector : collectors) {
    clients.push_back(harness.connect(collector));
    ASSERT_NE(clients.back(), nullptr);
  }
  std::atomic<std::uint64_t> durable_acks{0};
  std::vector<std::thread> threads;
  threads.reserve(collectors.size());
  for (std::size_t index = 0; index < collectors.size(); ++index) {
    threads.emplace_back([&, index] {
      const auto stream = test_stream(1, collectors[index]);
      if (!clients[index]->hello(stream).has_value()) {
        return;
      }
      for (std::uint64_t batch = 0; batch < kBatches; ++batch) {
        const auto ack = clients[index]->send_batch(
            make_batch(stream, batch * kEventsPerBatch + 1, (batch + 1) * kEventsPerBatch));
        if (ack.has_value() && ack->status == AckStatus::accepted && ack->durable) {
          durable_acks.fetch_add(1);
        }
      }
    });
  }
  for (auto& thread : threads) {
    thread.join();
  }
  EXPECT_EQ(durable_acks.load(), collectors.size() * kBatches);
  for (const auto& collector : collectors) {
    EXPECT_EQ(harness.receiver->store().highest_contiguous(test_stream(1, collector)),
              std::optional<std::uint64_t>(kBatches * kEventsPerBatch))
        << collector;
  }
  ASSERT_TRUE(harness.stop());
  EXPECT_EQ(harness.receiver->counters().sessions_established.load(), collectors.size());
}

// I-1: each session's end is recorded with its stream, in start order, whatever order the sessions
// end in; a session that ended before HELLO has no stream, and the batch counts of the records add
// up to the receiver's.
TEST(Receiver, RecordsHowEachSessionEndedInStartOrder) {
  ReceiverHarness harness;
  ReceiverOptions options = fast_options();
  options.hooks.reject_reason = transport::AckReason::storage_unavailable;
  options.hooks.reject_count = 1;
  ASSERT_TRUE(harness.start(options));
  const auto one = test_stream(1, "collector-1");
  const auto two = test_stream(7, "collector-2");

  // Session 1: HELLO, a rejected batch, an accepted one, then stays open until the stop.
  auto first = harness.connect("collector-1");
  ASSERT_NE(first, nullptr);
  ASSERT_TRUE(first->hello(one).has_value());
  EXPECT_EQ(status_of(first->send_batch(make_batch(one, 1, 2))), AckStatus::rejected);
  EXPECT_EQ(status_of(first->send_batch(make_batch(one, 1, 2))), AckStatus::accepted);
  // Session 2: closed before any HELLO.
  auto second = harness.connect("collector-2");
  ASSERT_NE(second, nullptr);
  ASSERT_TRUE(
      eventually([&] { return harness.receiver->counters().sessions_started.load() == 2U; }));
  second->close();
  ASSERT_TRUE(eventually(
      [&] { return harness.receiver->counters().ended(SessionEndReason::peer_closed) == 1; }));
  // Session 3: HELLO, a batch, then the collector's ERROR shutting_down.
  auto third = harness.connect("collector-2");
  ASSERT_NE(third, nullptr);
  ASSERT_TRUE(third->hello(two).has_value());
  EXPECT_EQ(status_of(third->send_batch(make_batch(two, 1, 4))), AckStatus::accepted);
  ASSERT_TRUE(third->send(ErrorV1{ProtocolErrorCode::shutting_down, "stopping"}));
  ASSERT_TRUE(eventually(
      [&] { return harness.receiver->counters().ended(SessionEndReason::error_received) == 1; }));
  ASSERT_TRUE(harness.stop());

  const Json summary = harness.summary();
  const Json& listed = summary.at("session_records").at("listed");
  ASSERT_EQ(listed.size(), 3U);
  EXPECT_EQ(summary.at("session_records").at("overflow"), 0);
  // Start order, although session 1 ended last.
  EXPECT_EQ(listed.at(0).at("index"), 1);
  EXPECT_EQ(listed.at(1).at("index"), 2);
  EXPECT_EQ(listed.at(2).at("index"), 3);

  EXPECT_EQ(listed.at(0).at("collector_id"), "collector-1");
  EXPECT_EQ(listed.at(0).at("stream_epoch"), "1");
  EXPECT_EQ(listed.at(0).at("end_reason"), "error_sent");
  EXPECT_EQ(listed.at(0).at("error"), "shutting_down");
  EXPECT_EQ(listed.at(0).at("batches"),
            Json::parse(R"({"accepted":1,"duplicate":0,"rejected":1})"));

  for (const char* key :
       {"session_id", "collector_id", "boot_id", "stream_epoch", "stream_nonce"}) {
    EXPECT_TRUE(listed.at(1).at(key).is_null()) << key;
  }
  EXPECT_EQ(listed.at(1).at("hello_ack_sent"), false);
  EXPECT_EQ(listed.at(1).at("end_reason"), "peer_closed");
  EXPECT_TRUE(listed.at(1).at("error").is_null());

  EXPECT_EQ(listed.at(2).at("collector_id"), "collector-2");
  EXPECT_EQ(listed.at(2).at("stream_epoch"), "7");
  EXPECT_EQ(listed.at(2).at("stream_nonce"), two.stream_nonce.to_hex());
  EXPECT_EQ(listed.at(2).at("hello_ack_sent"), true);
  EXPECT_EQ(listed.at(2).at("end_reason"), "error_received");
  EXPECT_EQ(listed.at(2).at("error"), "shutting_down");
  EXPECT_NE(listed.at(2).at("session_id"), listed.at(0).at("session_id"));

  // The records account for every counted batch and end.
  std::uint64_t accepted = 0;
  std::uint64_t rejected = 0;
  for (const Json& record : listed) {
    accepted += record.at("batches").at("accepted").get<std::uint64_t>();
    rejected += record.at("batches").at("rejected").get<std::uint64_t>();
  }
  EXPECT_EQ(accepted, summary.at("batches").at("accepted").get<std::uint64_t>());
  EXPECT_EQ(rejected, 1U);
  EXPECT_EQ(summary.at("sessions").at("started"), 3);
}

// Sessions started after the limit are counted, not listed.
TEST(Receiver, CountsTheSessionsBeyondTheRecordLimit) {
  ReceiverHarness harness;
  ReceiverOptions options = fast_options();
  options.session_record_limit = 2;
  ASSERT_TRUE(harness.start(options));
  for (int session = 1; session <= 3; ++session) {
    auto client = harness.connect();
    ASSERT_NE(client, nullptr);
    ASSERT_TRUE(client->hello(test_stream(static_cast<std::uint64_t>(session))).has_value());
    client->close();
    ASSERT_TRUE(eventually([&] {
      return harness.receiver->counters().ended(SessionEndReason::peer_closed) ==
             static_cast<std::uint64_t>(session);
    }));
  }
  ASSERT_TRUE(harness.stop());
  const Json records = harness.summary().at("session_records");
  EXPECT_EQ(records.at("limit"), 2);
  EXPECT_EQ(records.at("overflow"), 1);
  ASSERT_EQ(records.at("listed").size(), 2U);
  EXPECT_EQ(records.at("listed").at(0).at("stream_epoch"), "1");
  EXPECT_EQ(records.at("listed").at(1).at("stream_epoch"), "2");
}

TEST(Receiver, CreateRefusesInvalidOptionsAndAnUnusableStore) {
  MemoryFileSystem file_system;
  const FakeClock clock(test_boot_id(), 1, std::nullopt);
  const auto refused = [&](const std::function<void(ReceiverOptions&)>& change) {
    ReceiverOptions options = fast_options();
    change(options);
    auto created = Receiver::create(options, Enrollment{}, file_system, clock);
    return !created && created.error().code == ErrorCode::invalid_argument;
  };
  EXPECT_TRUE(refused([](ReceiverOptions& options) { options.max_sessions = 0; }));
  EXPECT_TRUE(
      refused([](ReceiverOptions& options) { options.max_sessions = kMaxSessionsLimit + 1; }));
  EXPECT_TRUE(refused([](ReceiverOptions& options) { options.accept_wait = 0ms; }));
  EXPECT_TRUE(refused(
      [](ReceiverOptions& options) { options.session_record_limit = kMaxSessionRecords + 1; }));
  EXPECT_TRUE(refused([](ReceiverOptions& options) {
    options.hooks.reject_reason = transport::AckReason::storage_unavailable;
    options.hooks.reject_count = 0;
  }));
  EXPECT_TRUE(refused(
      [](ReceiverOptions& options) { options.session.limits.heartbeat_interval_ms = 999; }));
  EXPECT_TRUE(refused([](ReceiverOptions& options) { options.store.max_segment_bytes = 1; }));

  // A state directory that others can read fails closed.
  ASSERT_TRUE(file_system.create_private_directory("/state"));
  file_system.set_permissions("/state", 0755);
  const auto created = Receiver::create(fast_options(), Enrollment{}, file_system, clock);
  EXPECT_FALSE(created);
}

}  // namespace
}  // namespace agentforge::sensor::receiver
