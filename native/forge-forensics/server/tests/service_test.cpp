#include "service.hpp"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "agentforge/sensor/transport/testing/memory_connection.hpp"
#include "vault_fixture.hpp"
#include "vault_writer.hpp"
#include "wire_client.hpp"

namespace agentforge::forensics {
namespace {

using namespace std::chrono_literals;
using evidence::JsonValue;
using sensor::transport::testing::MemoryNetwork;
using testing::kSpki;
using testing::kTenantA;
using testing::kTenantB;
using testing::SimulatedSource;
using transport::AckReason;
using transport::AckStatus;
using transport::ProtocolErrorCode;
using Fault = testing::Fault;
using Operation = testing::Operation;

constexpr auto kPatience = 10'000ms;

/// A service on the file system in memory, and collectors that reach it without sockets.
class IngestServiceTest : public testing::VaultFixture {
 protected:
  void SetUp() override {
    VaultFixture::SetUp();
    settings_.session.poll_interval = 5ms;
    settings_.session.error_linger = 5ms;
    settings_.accept_wait = 5ms;
    settings_.upkeep_interval = 5ms;
  }
  void TearDown() override { stop(); }

  [[nodiscard]] VaultResult<std::unique_ptr<Service>> create() {
    return Service::create(std::move(ingestor_), settings_, log_);
  }
  void start() {
    auto created = create();
    ASSERT_TRUE(created) << testing::why(created);
    service_ = std::move(created).value();
    // Set once, before the writer's thread exists. The tests change what it asks.
    files_->set_fault_plan([this](std::size_t number, const Operation& operation) {
      testing::MemoryFileSystem::FaultPlan plan;
      {
        const std::lock_guard lock(faults_mutex_);
        plan = faults_;
      }
      return plan ? plan(number, operation) : Fault{};
    });
    listener_.reset();  // The end of an old one closes the network.
    listener_ = network_.listener();
    network_.set_collector_key(std::string(kSpki));
    runner_ = std::thread([this] { ran_ = service_->run(*listener_).has_value(); });
  }
  void set_faults(testing::MemoryFileSystem::FaultPlan plan) {
    const std::lock_guard lock(faults_mutex_);
    faults_ = std::move(plan);
  }
  /// Afterwards the vault belongs to the test again.
  void stop() {
    if (service_ != nullptr) {
      service_->stop();
      if (runner_.joinable()) {
        runner_.join();
      }
    }
  }

  /// Transport 1.0 names the collector as the source of its events.
  [[nodiscard]] static SimulatedSource::Options options_of(std::string_view id,
                                                           std::uint64_t epoch) {
    return {.collector_id = std::string(id),
            .source_id = std::string(id),
            .key_label = "key-1",
            .epoch = epoch};
  }
  [[nodiscard]] static SimulatedSource collector(std::string_view id = "col-1",
                                                 std::uint64_t epoch = 1) {
    return SimulatedSource(options_of(id, epoch));
  }
  [[nodiscard]] WireClient connect(std::string_view identity = "col-1") {
    network_.set_collector_identity(std::string(identity));
    auto connection = network_.connector()->connect(kPatience);
    EXPECT_TRUE(connection);
    return WireClient(std::move(connection).value());
  }
  /// A session that streams.
  [[nodiscard]] WireClient streaming(const SimulatedSource& source,
                                     std::optional<std::uint64_t> held = std::nullopt) {
    auto client = connect(source.transport_stream().collector_id);
    EXPECT_TRUE(client.greet(source.transport_stream()));
    const auto answer = expect<transport::HelloAckV1>(client);
    EXPECT_EQ(answer.highest_contiguous_sequence, held);
    return client;
  }
  template <typename Message>
  [[nodiscard]] static Message expect(WireClient& client) {
    const auto message = client.receive(kPatience);
    if (!message.has_value()) {
      ADD_FAILURE() << "no message" << (client.closed() ? ", the connection is closed" : "");
      return {};
    }
    if (const auto* error = std::get_if<transport::ErrorV1>(&*message);
        error != nullptr && !std::is_same_v<Message, transport::ErrorV1>) {
      ADD_FAILURE() << "ERROR " << transport::to_string(error->code) << ": " << error->detail;
      return {};
    }
    const auto* wanted = std::get_if<Message>(&*message);
    EXPECT_NE(wanted, nullptr) << "another message, number " << message->index();
    return wanted == nullptr ? Message{} : *wanted;
  }
  static void expect_accepted(WireClient& client, const transport::BatchV1& batch) {
    ASSERT_TRUE(client.send(batch));
    const auto ack = expect<transport::AckV1>(client);
    EXPECT_EQ(ack.batch_id, batch.batch_id);
    EXPECT_EQ(ack.status, AckStatus::accepted)
        << (ack.reason.has_value() ? transport::to_string(*ack.reason) : "");
    EXPECT_TRUE(ack.durable);
  }
  static void expect_rejected(WireClient& client, const transport::BatchV1& batch,
                              AckReason reason) {
    ASSERT_TRUE(client.send(batch));
    const auto ack = expect<transport::AckV1>(client);
    EXPECT_EQ(ack.batch_id, batch.batch_id);
    EXPECT_EQ(ack.status, AckStatus::rejected);
    EXPECT_EQ(ack.reason, reason);
    EXPECT_FALSE(ack.durable);
  }
  /// The last message of the session.
  static void expect_error(WireClient& client, ProtocolErrorCode code) {
    EXPECT_EQ(expect<transport::ErrorV1>(client).code, code);
    EXPECT_EQ(client.receive(kPatience), std::nullopt);
    EXPECT_TRUE(client.closed());
  }
  static bool eventually(const std::function<bool()>& condition) {
    const auto deadline = std::chrono::steady_clock::now() + kPatience;
    while (!condition()) {
      if (std::chrono::steady_clock::now() >= deadline) {
        return false;
      }
      std::this_thread::sleep_for(1ms);
    }
    return true;
  }

  /// After stop().
  [[nodiscard]] const LedgerState& held(std::string_view tenant = kTenantA) {
    return service_->ingestor().store(tenant)->ledger().state();
  }
  [[nodiscard]] std::vector<std::string> refusals(const std::string& directory) const {
    std::vector<std::string> reasons;
    for (const auto& body : bodies(directory)) {
      reasons.push_back(text(body, "reason"));
    }
    return reasons;
  }
  [[nodiscard]] std::vector<std::string> refused_of_tenant() const {
    return refusals(layout().rejections);
  }
  [[nodiscard]] std::vector<std::string> refused_of_nobody() const {
    return refusals(vault_->layout().unattributed_rejections());
  }

  evidence::testing::FixedClock log_clock_{evidence::testing::utc("2026-03-01T12:00:00Z")};
  std::ostringstream log_text_;
  ServiceLog log_{log_text_, log_clock_};
  ServiceSettings settings_;
  MemoryNetwork network_{"col-1"};
  std::unique_ptr<sensor::transport::Listener> listener_;
  std::unique_ptr<Service> service_;
  std::thread runner_;
  std::atomic<bool> ran_{false};
  std::mutex faults_mutex_;
  testing::MemoryFileSystem::FaultPlan faults_;
};

// ---- What a collector may rely on ------------------------------------------------------------

TEST_F(IngestServiceTest, WhatIsAcknowledgedSurvivesALossOfPower) {
  start();
  auto source = collector();
  source.produce(6);
  auto client = streaming(source);
  expect_accepted(client, source.transport_batch(1, 2, 1));
  expect_accepted(client, source.transport_batch(3, 6, 2));
  stop();
  EXPECT_TRUE(ran_);

  // Everything after the last flush is gone. The next start holds both batches all the same.
  service_.reset();
  restart_on(files_->after_power_loss());
  EXPECT_EQ(ledger().batches().size(), 2U);
  start();
  auto again = streaming(source, 6);
  ASSERT_TRUE(again.send(source.transport_batch(3, 6, 2)));
  const auto ack = expect<transport::AckV1>(again);
  EXPECT_EQ(ack.status, AckStatus::duplicate);
  EXPECT_TRUE(ack.durable);
  EXPECT_EQ(ack.highest_contiguous_sequence, 6U);
}

TEST_F(IngestServiceTest, NoAnswerLeavesBeforeTheFlushesOfItsBatch) {
  start();
  auto source = collector();
  source.produce(2);
  auto client = streaming(source);
  // The writer waits in the first flush of the batch until the test lets it go on.
  std::mutex mutex;
  std::condition_variable changed;
  bool waiting = false;
  bool released = false;
  set_faults([&](std::size_t, const Operation& operation) {
    if (operation.kind == testing::OperationKind::sync_file) {
      std::unique_lock lock(mutex);
      waiting = true;
      changed.notify_all();
      changed.wait(lock, [&] { return released; });
    }
    return Fault{};
  });
  ASSERT_TRUE(client.send(source.transport_batch(1, 2, 1)));
  {
    std::unique_lock lock(mutex);
    ASSERT_TRUE(changed.wait_for(lock, kPatience, [&] { return waiting; }));
  }
  EXPECT_EQ(client.receive(50ms), std::nullopt);
  EXPECT_FALSE(client.closed());
  {
    const std::lock_guard lock(mutex);
    released = true;
  }
  changed.notify_all();
  EXPECT_EQ(expect<transport::AckV1>(client).status, AckStatus::accepted);
  stop();
  set_faults(nullptr);
}

TEST_F(IngestServiceTest, AnswersComeInTheOrderOfTheBatches) {
  start();
  auto source = collector();
  source.produce(40);
  auto client = streaming(source);
  for (std::uint32_t number = 1; number <= 40; ++number) {
    ASSERT_TRUE(client.send(source.transport_batch(number, number, number)));
  }
  for (std::uint32_t number = 1; number <= 40; ++number) {
    const auto ack = expect<transport::AckV1>(client);
    EXPECT_EQ(ack.batch_id, source.transport_batch(number, number, number).batch_id);
    EXPECT_EQ(ack.highest_contiguous_sequence, number);
  }
}

TEST_F(IngestServiceTest, ConcurrentCollectorsReachTheirOwnTenants) {
  start();
  std::vector<std::thread> threads;
  std::vector<WireClient> clients;
  std::deque<SimulatedSource> sources;
  for (const auto* const id : {"col-1", "col-2"}) {
    for (const std::uint64_t epoch : {1U, 2U}) {
      auto& source = sources.emplace_back(options_of(id, epoch));
      source.produce(20);
      clients.push_back(streaming(source));
    }
  }
  for (std::size_t index = 0; index < sources.size(); ++index) {
    threads.emplace_back([&, index] {
      const auto base = static_cast<std::uint32_t>(100 * (index + 1));
      for (std::uint32_t number = 0; number < 10; ++number) {
        const auto first = std::uint64_t{2} * number + 1;
        expect_accepted(clients[index],
                        sources[index].transport_batch(first, first + 1, base + number));
      }
    });
  }
  for (auto& thread : threads) {
    thread.join();
  }
  stop();
  EXPECT_EQ(held(kTenantA).batches().size(), 20U);
  EXPECT_EQ(held(kTenantB).batches().size(), 20U);
  EXPECT_EQ(service_->status().of("batches_accepted"), 40U);
}

// One thread stores for every tenant. Another program that holds one tenant's lock, as an export
// or a long query does, must not keep the collectors of the other tenants waiting. Before, every
// round of upkeep and every batch of the held tenant waited five seconds for that lock.
TEST_F(IngestServiceTest, AHeldLockOfOneTenantDoesNotKeepTheCollectorsOfAnotherWaiting) {
  start();
  auto one = collector("col-1");
  one.produce(4);
  auto two = collector("col-2");
  two.produce(10);
  auto first = streaming(one);
  auto second = streaming(two);
  expect_accepted(first, one.transport_batch(1, 2, 1));

  // As another program: this thread is not the writer's. Upkeep runs every 5 ms here and may hold
  // the lock at this moment, so it is waited for.
  auto lock = files_->lock(layout(kTenantA).lock_file, kPatience, "another program");
  ASSERT_TRUE(lock);
  const auto began = std::chrono::steady_clock::now();
  for (std::uint32_t number = 0; number < 5; ++number) {
    const auto from = std::uint64_t{2} * number + 1;
    expect_accepted(second, two.transport_batch(from, from + 1, 100 + number));
  }
  EXPECT_LT(std::chrono::steady_clock::now() - began, 4'000ms)
      << "five batches of the other tenant, and one wait for a lock was five seconds";

  // The held tenant's collector is told to try later, soon, and keeps its batch.
  const auto asked = std::chrono::steady_clock::now();
  expect_rejected(first, one.transport_batch(3, 4, 2), AckReason::storage_unavailable);
  EXPECT_LT(std::chrono::steady_clock::now() - asked, 3'000ms);

  // Nothing was lost and the tenant is not closed: with the lock free the same batch is taken.
  lock.value().reset();
  std::this_thread::sleep_for(800ms);  // The tenant is left alone for three quarters of a second.
  expect_accepted(first, one.transport_batch(3, 4, 2));
  stop();
  EXPECT_TRUE(service_->ingestor().blocked().empty());
  EXPECT_EQ(held(kTenantA).batches().size(), 2U);
  EXPECT_EQ(held(kTenantB).batches().size(), 5U);
}

// Another program holds one tenant's lock while the service starts. Nothing of the tenant was read,
// so it is not closed until the next start, as it was before: once the lock is free its collector
// is served, and the tenant has its upkeep.
TEST_F(IngestServiceTest, ATenantWhoseLockWasHeldWhileTheServiceStartedIsServedOnceItIsFree) {
  auto lock = files_->lock(layout(kTenantA).lock_file, 0ms, "another program");
  ASSERT_TRUE(lock);
  // The start. The test's file system tells the thread that holds a lock at once that it would
  // wait in vain, so this does not take five seconds.
  ingestor_.reset();
  ASSERT_NO_FATAL_FAILURE(open_ingestor());
  ASSERT_TRUE(ingestor_->blocked().empty());
  ASSERT_TRUE(ingestor_->not_yet_opened().contains(kTenantA));
  start();
  auto one = collector("col-1");
  one.produce(2);
  auto two = collector("col-2");
  two.produce(2);
  // The other tenant is served meanwhile. Upkeep runs every 5 ms here and finds the lock held.
  auto second = streaming(two);
  expect_accepted(second, two.transport_batch(1, 2, 1));
  std::this_thread::sleep_for(50ms);

  lock.value().reset();
  auto first = streaming(one);
  expect_accepted(first, one.transport_batch(1, 2, 1));
  stop();
  EXPECT_TRUE(service_->ingestor().blocked().empty());
  EXPECT_TRUE(service_->ingestor().not_yet_opened().empty());
  EXPECT_EQ(held(kTenantA).batches().size(), 1U);
  EXPECT_EQ(held(kTenantB).batches().size(), 1U);
  EXPECT_EQ(entries("checkpoint_written", kTenantA).size(), 1U)
      << "a tenant opened after the start is left without a checkpoint";
}

// ---- Who may connect -------------------------------------------------------------------------

TEST_F(IngestServiceTest, APeerWithoutAnEnrollmentIsTurnedAway) {
  start();
  auto source = collector("col-9");
  auto client = connect("col-9");
  ASSERT_TRUE(client.greet(source.transport_stream()));
  expect_error(client, ProtocolErrorCode::unknown_collector);
  stop();
  EXPECT_EQ(refused_of_nobody(), std::vector<std::string>{"unknown_collector"});
  EXPECT_TRUE(refused_of_tenant().empty());
}

TEST_F(IngestServiceTest, AnotherCertificateForAnEnrolledNameIsTurnedAway) {
  start();
  for (const auto& key : {std::string(64, 'b'), std::string()}) {
    network_.set_collector_key(key);
    auto client = connect();
    ASSERT_TRUE(client.greet(collector().transport_stream()));
    expect_error(client, ProtocolErrorCode::unknown_collector);
  }
  stop();
  EXPECT_EQ(refused_of_nobody().size(), 2U);
  EXPECT_TRUE(refused_of_tenant().empty()) << "a stranger writes nothing into a tenant's log";
}

class IngestStatusTest : public IngestServiceTest,
                         public ::testing::WithParamInterface<EnrollmentStatus> {};

TEST_P(IngestStatusTest, AChangedEnrollmentCountsAtOnce) {
  start();
  auto source = collector();
  source.produce(4);
  auto client = streaming(source);
  expect_accepted(client, source.transport_batch(1, 2, 1));

  // Another process, the command line, changes the enrollment while the session streams.
  auto other_sources = std::make_unique<testing::TestSources>("the command line");
  {
    const auto other =
        recover_vault(*files_, testing::kRoot, other_sources->get(), testing::test_tool());
    ASSERT_TRUE(other) << testing::why(other);
    ASSERT_TRUE(set_enrollment_status(*other.value().vault, SubmitterType::collector, "col-1",
                                      GetParam(), other.value().vault->tool_user(),
                                      testing::because("a test")));
  }
  ASSERT_TRUE(client.send(source.transport_batch(3, 4, 2)));
  expect_error(client, ProtocolErrorCode::unknown_collector);
  auto again = connect();
  ASSERT_TRUE(again.greet(source.transport_stream()));
  expect_error(again, ProtocolErrorCode::unknown_collector);
  stop();
  EXPECT_EQ(held().batches().size(), 1U);
}

INSTANTIATE_TEST_SUITE_P(Ingest, IngestStatusTest,
                         ::testing::Values(EnrollmentStatus::suspended, EnrollmentStatus::revoked),
                         [](const auto& tested) { return std::string(to_string(tested.param)); });

TEST_F(IngestServiceTest, MoreCollectorsThanAllowedAreToldToWait) {
  auto request = testing::init_request();
  request.config.max_sessions = 2;
  build(std::move(request));
  start();
  std::vector<WireClient> clients;
  clients.push_back(streaming(collector("col-1", 1)));
  clients.push_back(streaming(collector("col-1", 2)));
  auto third = connect();
  expect_error(third, ProtocolErrorCode::server_busy);
  clients.front().close();
  EXPECT_TRUE(eventually([this] { return service_->active_sessions() < 2; }));
  clients.push_back(streaming(collector("col-1", 3)));
}

// ---- What is not the protocol ----------------------------------------------------------------

TEST_F(IngestServiceTest, AHelloMustBeOneAndNameItsCollector) {
  start();
  auto stranger = connect();
  ASSERT_TRUE(stranger.greet(collector("col-2").transport_stream()));
  expect_error(stranger, ProtocolErrorCode::collector_id_mismatch);

  auto impatient = connect();
  ASSERT_TRUE(impatient.send(transport::HeartbeatV1{1}));
  expect_error(impatient, ProtocolErrorCode::unexpected_message);

  auto broken = connect();
  ASSERT_TRUE(broken.send_raw(
      transport::encode_frame(transport::MessageType::hello, R"({"message":"HELLO"})").value()));
  expect_error(broken, ProtocolErrorCode::malformed_message);

  auto payload = transport::encode_payload([] {
                   transport::HelloV1 hello;
                   hello.collector_id = "col-1";
                   return hello;
                 }())
                     .value();
  const auto major = payload.find("\"1.0\"");
  ASSERT_NE(major, std::string::npos) << payload;
  payload.replace(major, 5, "\"2.0\"");
  auto later = connect();
  ASSERT_TRUE(
      later.send_raw(transport::encode_frame(transport::MessageType::hello, payload).value()));
  expect_error(later, ProtocolErrorCode::unsupported_version);
  stop();
  EXPECT_EQ(refused_of_tenant(),
            (std::vector<std::string>{"collector_id_mismatch", "schema_invalid", "schema_invalid",
                                      "schema_invalid"}));
}

TEST_F(IngestServiceTest, AConnectionThatSaysNothingIsClosed) {
  settings_.session.hello_timeout = 20ms;
  start();
  auto client = connect();
  EXPECT_EQ(client.receive(kPatience), std::nullopt);
  EXPECT_TRUE(client.closed());
  stop();
  EXPECT_EQ(service_->status().of("sessions_ended_no_hello"), 1U);
}

TEST_F(IngestServiceTest, AFrameThatIsTooLargeEndsTheSession) {
  settings_.session.limits.max_frame_bytes = transport::kMinFrameLengthLimit;
  settings_.session.limits.max_batch_bytes = transport::kMinBatchBytes;
  start();
  auto client = streaming(collector());
  const std::string large(transport::kMinFrameLengthLimit + 1, ' ');
  ASSERT_TRUE(
      client.send_raw(transport::encode_frame(transport::MessageType::batch, large).value()));
  expect_error(client, ProtocolErrorCode::frame_too_large);
  stop();
  EXPECT_EQ(refused_of_tenant(), std::vector<std::string>{"frame_too_large"});
}

TEST_F(IngestServiceTest, ABatchThatCannotBeReadIsRefusedInItsPlace) {
  start();
  auto source = collector();
  source.produce(2);
  auto client = streaming(source);
  ASSERT_TRUE(client.send(source.transport_batch(1, 1, 1)));
  const auto unreadable = transport::RandomId::parse(std::string(32, '7')).value();
  ASSERT_TRUE(client.send_raw(
      transport::encode_frame(transport::MessageType::batch,
                              R"({"message":"BATCH","batch_id":")" + unreadable.to_hex() + "\"}")
          .value()));
  ASSERT_TRUE(client.send(source.transport_batch(2, 2, 2)));
  EXPECT_EQ(expect<transport::AckV1>(client).status, AckStatus::accepted);
  const auto refused = expect<transport::AckV1>(client);
  EXPECT_EQ(refused.batch_id, unreadable);
  EXPECT_EQ(refused.reason, AckReason::invalid_batch);
  EXPECT_EQ(expect<transport::AckV1>(client).status, AckStatus::accepted);

  ASSERT_TRUE(
      client.send_raw(transport::encode_frame(transport::MessageType::batch, "no object").value()));
  expect_error(client, ProtocolErrorCode::malformed_message);
  stop();
  EXPECT_EQ(refused_of_tenant(), (std::vector<std::string>{"schema_invalid", "schema_invalid"}));
}

TEST_F(IngestServiceTest, ABatchMustBelongToTheSession) {
  settings_.session.limits.max_batch_events = 3;
  start();
  auto source = collector();
  source.produce(8);
  auto client = streaming(source);
  auto foreign = collector("col-2");
  foreign.produce(1);
  expect_rejected(client, foreign.transport_batch(1, 1, 1), AckReason::collector_mismatch);
  expect_rejected(client, source.transport_batch(1, 4, 2), AckReason::batch_too_large);
  expect_accepted(client, source.transport_batch(1, 3, 3));

  auto other = collector("col-1", 2);
  other.produce(1);
  ASSERT_TRUE(client.send(other.transport_batch(1, 1, 4)));
  expect_error(client, ProtocolErrorCode::unexpected_message);
  stop();
  EXPECT_EQ(held().batches().size(), 1U);
}

TEST_F(IngestServiceTest, AMessageTheServiceNeverExpectsEndsTheSession) {
  start();
  auto client = streaming(collector());
  ASSERT_TRUE(client.greet(collector().transport_stream()));
  expect_error(client, ProtocolErrorCode::unexpected_message);

  auto second = streaming(collector());
  ASSERT_TRUE(second.send(transport::ErrorV1{ProtocolErrorCode::shutting_down, "a test"}));
  EXPECT_EQ(second.receive(kPatience), std::nullopt);
  EXPECT_TRUE(second.closed());
  stop();
  EXPECT_EQ(service_->status().of("sessions_ended_error_received"), 1U);
  EXPECT_EQ(service_->status().of("errors_received_shutting_down"), 1U);
}

// ---- What the vault refuses ------------------------------------------------------------------

TEST_F(IngestServiceTest, ARangeThatIsPartlyHeldIsRefusedAsPublished) {
  start();
  auto source = collector();
  source.produce(4);
  auto client = streaming(source);
  expect_accepted(client, source.transport_batch(1, 2, 1));
  expect_rejected(client, source.transport_batch(2, 4, 2), AckReason::sequence_overlap);
  expect_accepted(client, source.transport_batch(3, 4, 3));
}

/// The two rules side by side, for each of the wider meanings (ADR-0040 section 14).
class IngestAnswerRulesTest : public IngestServiceTest,
                              public ::testing::WithParamInterface<AnswerRules> {
 protected:
  void SetUp() override {
    IngestServiceTest::SetUp();
    settings_.session.answers = GetParam();
  }
  /// The vault refuses `batch`, and a good one follows it at once.
  static void refuse_and_go_on(WireClient& client, const transport::BatchV1& batch,
                               const transport::BatchV1& next, AckReason wider) {
    ASSERT_TRUE(client.send(batch));
    // The session may be over before this one leaves.
    const bool sent = client.send(next);
    if (GetParam() == AnswerRules::published) {
      expect_error(client, ProtocolErrorCode::internal_error);
      return;
    }
    ASSERT_TRUE(sent);
    const auto refused = expect<transport::AckV1>(client);
    EXPECT_EQ(refused.batch_id, batch.batch_id);
    EXPECT_EQ(refused.reason, wider);
    EXPECT_EQ(expect<transport::AckV1>(client).status, AckStatus::accepted);
  }
  [[nodiscard]] static std::size_t held_after(std::size_t before) {
    return GetParam() == AnswerRules::published ? before : before + 1;
  }
};

TEST_P(IngestAnswerRulesTest, ABatchThatIsNoAcceptableEvidence) {
  start();
  auto source = collector();
  source.produce(3);
  auto client = streaming(source);
  auto unacceptable = source.transport_batch(1, 2, 1);
  // Readable for the transport, and not an event of any known type.
  unacceptable.events.front().json = R"({"sequence":"1","schema":"agentforge.sensor.unheard_of"})";
  refuse_and_go_on(client, unacceptable, source.transport_batch(1, 3, 2), AckReason::invalid_batch);
  stop();
  EXPECT_EQ(held().batches().size(), held_after(0));
  EXPECT_EQ(refused_of_tenant().size(), 1U);
}

TEST_P(IngestAnswerRulesTest, AHeldNumberWithAnotherRecord) {
  start();
  auto source = collector();
  source.produce(4);
  auto client = streaming(source);
  expect_accepted(client, source.transport_batch(1, 2, 1));
  auto contradiction = source.transport_batch(1, 2, 2);
  auto& event = contradiction.events.front().json;
  event.replace(event.find("syn-shell"), 9, "syn-other");
  refuse_and_go_on(client, contradiction, source.transport_batch(3, 4, 3),
                   AckReason::sequence_overlap);
  stop();
  EXPECT_EQ(held().batches().size(), held_after(1));
  EXPECT_EQ(refused_of_tenant(), std::vector<std::string>{"equivocation"});
}

INSTANTIATE_TEST_SUITE_P(Ingest, IngestAnswerRulesTest,
                         ::testing::Values(AnswerRules::published, AnswerRules::evaluation),
                         [](const auto& tested) { return std::string(to_string(tested.param)); });

TEST_F(IngestServiceTest, AVaultForSignedBatchesIsNotServedWithoutAnAnswerForIt) {
  auto request = testing::init_request();
  request.config.accept_unsigned = false;
  build(std::move(request));
  const auto created = create();
  ASSERT_FALSE(created);
  EXPECT_EQ(created.error().code, VaultErrorCode::config_invalid);
}

TEST_F(IngestServiceTest, UnderTheEvaluationRulesSuchAVaultAnswersTheVersion) {
  auto request = testing::init_request();
  request.config.accept_unsigned = false;
  build(std::move(request));
  settings_.session.answers = AnswerRules::evaluation;
  start();
  auto client = connect();
  ASSERT_TRUE(client.greet(collector().transport_stream()));
  expect_error(client, ProtocolErrorCode::unsupported_version);
  stop();
  EXPECT_EQ(refused_of_tenant(), std::vector<std::string>{"unsigned_batch_rejected"});
}

TEST_F(IngestServiceTest, ASessionWithNothingButRefusalsIsEnded) {
  settings_.session.answers = AnswerRules::evaluation;
  settings_.session.refusals_in_a_row = 3;
  start();
  auto source = collector();
  source.produce(4);
  auto client = streaming(source);
  auto unacceptable = source.transport_batch(1, 1, 1);
  unacceptable.events.front().json = R"({"sequence":"1"})";
  const auto refuse = [&](std::uint32_t number) {
    unacceptable.batch_id = source.transport_batch(1, 1, number).batch_id;
    expect_rejected(client, unacceptable, AckReason::invalid_batch);
  };
  refuse(1);
  refuse(2);
  expect_accepted(client, source.transport_batch(1, 1, 3));
  refuse(4);
  refuse(5);
  refuse(6);
  expect_error(client, ProtocolErrorCode::server_busy);
}

// ---- Trouble ---------------------------------------------------------------------------------

TEST_F(IngestServiceTest, AFullVaultAsksForALaterTry) {
  start();
  auto source = collector();
  source.produce(2);
  auto client = streaming(source);
  set_faults([](std::size_t, const Operation& operation) {
    return Fault{.kind = operation.path.find("/acquired/") != std::string::npos ? Fault::Kind::fail
                                                                                : Fault::Kind::none,
                 .error = VaultErrorCode::out_of_space};
  });
  expect_rejected(client, source.transport_batch(1, 2, 1), AckReason::storage_unavailable);
  stop();
  set_faults(nullptr);
}

TEST_F(IngestServiceTest, AfterAFailedWriteNothingIsAcknowledgedUntilARestart) {
  start();
  auto source = collector();
  source.produce(6);
  auto client = streaming(source);
  expect_accepted(client, source.transport_batch(1, 2, 1));
  std::atomic<bool> failing{true};
  set_faults([&failing](std::size_t, const Operation& operation) {
    return Fault{.kind = failing.load() && operation.kind == testing::OperationKind::sync_file
                             ? Fault::Kind::fail
                             : Fault::Kind::none};
  });
  expect_rejected(client, source.transport_batch(3, 4, 2), AckReason::storage_unavailable);
  failing.store(false);
  expect_rejected(client, source.transport_batch(3, 4, 2), AckReason::storage_unavailable);
  // The other tenant is not concerned.
  auto other = collector("col-2");
  other.produce(1);
  auto neighbour = streaming(other);
  expect_accepted(neighbour, other.transport_batch(1, 1, 50));
  stop();
  set_faults(nullptr);
  EXPECT_NE(log_text_.str().find("tenant_blocked"), std::string::npos);

  service_.reset();
  restart_on(files_->after_power_loss());
  start();
  auto again = streaming(source, 2);
  expect_accepted(again, source.transport_batch(3, 4, 2));
}

TEST_F(IngestServiceTest, ACollectorThatIsFasterThanTheDiskIsSlowedDown) {
  start();
  auto source = collector();
  source.produce(40);
  auto client = streaming(source);
  std::atomic<bool> held_back{true};
  set_faults([&held_back](std::size_t, const Operation&) {
    while (held_back.load()) {
      std::this_thread::sleep_for(1ms);
    }
    return Fault{};
  });
  for (std::uint32_t number = 1; number <= 40; ++number) {
    ASSERT_TRUE(client.send(source.transport_batch(number, number, number)));
  }
  const auto waiting =
      std::size_t{vault_->config().writer_queue_batches / vault_->config().max_sessions};
  EXPECT_TRUE(eventually([&] { return service_->status().of("batches_received") == waiting; }));
  std::this_thread::sleep_for(50ms);
  EXPECT_EQ(service_->status().of("batches_received"), waiting) << "the rest stays unread";
  held_back.store(false);
  for (std::uint32_t number = 1; number <= 40; ++number) {
    EXPECT_EQ(expect<transport::AckV1>(client).status, AckStatus::accepted);
  }
  stop();
  set_faults(nullptr);
}

TEST_F(IngestServiceTest, AStopAnswersWhatWasReadAndSaysGoodbye) {
  start();
  auto source = collector();
  source.produce(3);
  auto idle = streaming(collector("col-2"));
  auto client = streaming(source);
  for (std::uint32_t number = 1; number <= 3; ++number) {
    ASSERT_TRUE(client.send(source.transport_batch(number, number, number)));
  }
  ASSERT_TRUE(eventually([this] { return service_->status().of("batches_received") == 3; }));
  service_->stop();
  for (std::uint32_t number = 1; number <= 3; ++number) {
    EXPECT_EQ(expect<transport::AckV1>(client).status, AckStatus::accepted);
  }
  expect_error(client, ProtocolErrorCode::shutting_down);
  expect_error(idle, ProtocolErrorCode::shutting_down);
  stop();
  EXPECT_EQ(entries("checkpoint_written").size(), 1U) << "nothing is left without a checkpoint";
}

TEST_F(IngestServiceTest, WhatALostConnectionSentIsKept) {
  start();
  auto source = collector();
  source.produce(2);
  {
    auto client = streaming(source);
    ASSERT_TRUE(client.send(source.transport_batch(1, 2, 1)));
    ASSERT_TRUE(eventually([this] { return service_->status().of("batches_received") == 1; }));
    network_.last_link()->sever();
  }
  ASSERT_TRUE(eventually([this] { return service_->active_sessions() == 0; }));
  auto again = streaming(source, 2);
  ASSERT_TRUE(again.send(source.transport_batch(1, 2, 1)));
  EXPECT_EQ(expect<transport::AckV1>(again).status, AckStatus::duplicate);
}

TEST_F(IngestServiceTest, SilenceIsAnsweredWithHeartbeatsAndThenWithTheEnd) {
  settings_.session.limits.heartbeat_interval_ms = transport::kMinHeartbeatIntervalMs;
  start();
  auto client = streaming(collector());
  expect_error(client, ProtocolErrorCode::heartbeat_timeout);
  EXPECT_GE(client.heartbeats(), 2U);
}

TEST_F(IngestServiceTest, TheLogNamesNoContent) {
  start();
  auto source = collector();
  source.produce(1);
  auto client = streaming(source);
  auto unacceptable = source.transport_batch(1, 1, 1);
  unacceptable.events.front().json = R"({"sequence":"1","schema":"a-telling-name"})";
  ASSERT_TRUE(client.send(unacceptable));
  expect_error(client, ProtocolErrorCode::internal_error);
  stop();
  const auto text = log_text_.str();
  EXPECT_NE(text.find("session_ended"), std::string::npos) << text;
  EXPECT_EQ(text.find("a-telling-name"), std::string::npos);
  EXPECT_EQ(service_->status().of("batches_refused"), 1U);
}

/// A job of the writer that ends by an exception answered nobody. The session does not wait for
/// that answer for ever: it ends with an error, the service still stops, and the collector, which
/// got no acknowledgement, sends the batch again and has it stored once.
TEST_F(IngestServiceTest, ASessionWhoseBatchEndedInAnExceptionEndsAndTheBatchComesAgain) {
  start();
  auto source = collector();
  source.produce(2);
  auto client = streaming(source);
  // Thrown before the operation, once, at the first file that the batch needs.
  const auto thrown = std::make_shared<std::atomic<bool>>(false);
  set_faults([thrown](std::size_t, const Operation& operation) {
    if (operation.kind == testing::OperationKind::create_file && !thrown->exchange(true)) {
      throw std::runtime_error("no memory, for example");
    }
    return Fault{};
  });
  ASSERT_TRUE(client.send(source.transport_batch(1, 2, 1)));
  expect_error(client, ProtocolErrorCode::internal_error);
  EXPECT_TRUE(thrown->load());
  set_faults(nullptr);

  auto again = streaming(source);
  ASSERT_TRUE(again.send(source.transport_batch(1, 2, 1)));
  const auto ack = expect<transport::AckV1>(again);
  EXPECT_NE(ack.status, AckStatus::rejected);
  EXPECT_TRUE(ack.durable);
  stop();
  EXPECT_EQ(held().batches().size(), 1U);
  EXPECT_NE(log_text_.str().find("job_failed"), std::string::npos) << log_text_.str();
}

/// The same for the answer to a HELLO, which the session waits for in another way. The collector
/// gets an error, comes back and is served, and the service still stops.
TEST_F(IngestServiceTest, ASessionWhoseHelloEndedInAnExceptionEndsAndTheCollectorComesAgain) {
  settings_.upkeep_interval = std::chrono::hours(1);  // Only the HELLO takes the tenant's lock.
  start();
  auto source = collector();
  source.produce(2);
  const auto thrown = std::make_shared<std::atomic<bool>>(false);
  set_faults([thrown, lock = layout().lock_file](std::size_t, const Operation& operation) {
    if (operation.kind == testing::OperationKind::lock && operation.path == lock &&
        !thrown->exchange(true)) {
      throw std::runtime_error("no memory, for example");
    }
    return Fault{};
  });
  auto client = connect();
  ASSERT_TRUE(client.greet(source.transport_stream()));
  expect_error(client, ProtocolErrorCode::server_busy);
  EXPECT_TRUE(thrown->load());
  set_faults(nullptr);

  auto again = streaming(source);
  expect_accepted(again, source.transport_batch(1, 2, 1));
  stop();
  EXPECT_EQ(held().batches().size(), 1U);
  EXPECT_NE(log_text_.str().find("job_failed"), std::string::npos) << log_text_.str();
}

/// stop() runs what is queued before the writer's thread ends, and from then on post() refuses:
/// a batch that a session has handed over is not dropped by an orderly end, and none is taken
/// that will never run.
TEST_F(IngestServiceTest, TheWriterRunsWhatIsQueuedBeforeItEndsAndTakesNothingAfterwards) {
  VaultWriter writer(std::move(ingestor_), log_, 5ms);
  writer.start();
  std::atomic<int> ran{0};
  // The first job ends only when the writer has been told to stop: post() says so by refusing.
  // The two jobs behind it still wait at that moment. The wait is bounded, so that a writer that
  // never refuses ends the test with a failure below and not with a hang.
  ASSERT_TRUE(writer.post([&](Ingestor&) {
    const auto give_up = std::chrono::steady_clock::now() + 2'000ms;
    while (writer.post([](Ingestor&) {}) && std::chrono::steady_clock::now() < give_up) {
      std::this_thread::sleep_for(1ms);
    }
    ++ran;
  }));
  ASSERT_TRUE(writer.post([&](Ingestor&) { ++ran; }));
  ASSERT_TRUE(writer.post([&](Ingestor&) { ++ran; }));
  writer.stop();
  EXPECT_EQ(ran.load(), 3);
  EXPECT_FALSE(writer.post([](Ingestor&) {}));
}

/// A collector is told only `storage_unavailable` when the vault is full, the word of transport 1.0
/// for a passing outage too, and it comes back for ever. So the service's own log says that the
/// vault is full: once, however often a batch is refused, and once more when it is over.
TEST_F(IngestServiceTest, AFullVaultIsSaidInTheLogOnceAndAgainWhenItIsOver) {
  auto policy = default_vault_policy();
  policy.vault_bytes = 150'000;
  ASSERT_TRUE(vault_->set_policy(policy, actor(), testing::because("a small vault", "CHG-1")));
  auto source = collector();
  source.produce(41);
  std::atomic<std::uint32_t> refused_at{0};
  std::atomic<bool> taken_again{false};
  VaultWriter writer(std::move(ingestor_), log_, 5ms);
  writer.start();
  const auto store = [&source](Ingestor& vault, std::uint32_t number) {
    const auto outcome = vault.ingest(source.submitter(), source.batch(number, number, number));
    return outcome.has_value() ? outcome.value().status : IngestStatus::refused;
  };
  // Each job takes longer than the writer's interval, so upkeep runs after each of them.
  ASSERT_TRUE(writer.post([&](Ingestor& vault) {
    std::uint32_t number = 1;
    while (number <= 40 && store(vault, number) != IngestStatus::refused) {
      ++number;
    }
    refused_at = number;
    EXPECT_FALSE(vault.without_room().empty());
    std::this_thread::sleep_for(12ms);
  }));
  ASSERT_TRUE(writer.post([&](Ingestor& vault) {
    EXPECT_EQ(store(vault, refused_at.load()), IngestStatus::refused);
    std::this_thread::sleep_for(12ms);
  }));
  ASSERT_TRUE(writer.post([&](Ingestor& vault) {
    auto more = default_vault_policy();
    more.vault_bytes = 4'000'000;
    EXPECT_TRUE(vault.vault().set_policy(more, actor(), testing::because("more room", "CHG-2")));
    taken_again = store(vault, refused_at.load()) == IngestStatus::accepted;
    EXPECT_TRUE(vault.without_room().empty());
    std::this_thread::sleep_for(12ms);
  }));
  writer.stop();
  ASSERT_LE(refused_at.load(), 40U);
  EXPECT_TRUE(taken_again.load());
  const auto text = log_text_.str();
  const auto count = [&text](std::string_view what) {
    std::size_t found = 0;
    for (auto at = text.find(what); at != std::string::npos; at = text.find(what, at + 1)) {
      ++found;
    }
    return found;
  };
  EXPECT_EQ(count(R"("step":"room")"), 2U) << text;
  EXPECT_EQ(count("vault_full: "), 1U) << text;
  EXPECT_NE(text.find("the vault's quota is used up"), std::string::npos) << text;
  const auto over = text.find("problem_over");
  ASSERT_NE(over, std::string::npos) << text;
  EXPECT_LT(text.find("vault_full: "), over) << text;
}

/// Upkeep does not wait for a quiet moment: while jobs keep coming, what is due between them is
/// still looked at.
TEST_F(IngestServiceTest, TheWriterDoesItsUpkeepWhileJobsKeepComing) {
  auto source = collector();
  source.produce(1);
  const auto held = ingestor_->ingest(source.submitter(), source.batch(1, 1, 1));
  ASSERT_TRUE(held) << testing::why(held);
  ASSERT_EQ(held.value().status, IngestStatus::accepted);

  std::atomic<std::size_t> before{0};
  std::atomic<std::size_t> after{0};
  std::atomic<bool> done{false};
  std::function<void(int)> step;  // Before the writer, so that it outlives the writer's thread.
  VaultWriter writer(std::move(ingestor_), log_, 5ms);
  // Each job posts the next one before it ends, so the queue is never empty between two jobs.
  // The jobs touch no file: every operation counted between the first and the last is upkeep.
  // Both counts are taken on the writer's own thread.
  step = [&](int left) {
    if (left == 0) {
      after = files_->operations().size();
      done = true;
      return;
    }
    std::this_thread::sleep_for(2ms);
    if (!writer.post([&step, left](Ingestor&) { step(left - 1); })) {
      done = true;
    }
  };
  writer.start();
  ASSERT_TRUE(writer.post([&](Ingestor&) {
    before = files_->operations().size();
    step(40);
  }));
  const auto give_up = std::chrono::steady_clock::now() + kPatience;
  while (!done && std::chrono::steady_clock::now() < give_up) {
    std::this_thread::sleep_for(1ms);
  }
  writer.stop();
  ASSERT_TRUE(done);
  EXPECT_GT(after.load(), before.load());
}

}  // namespace
}  // namespace agentforge::forensics
