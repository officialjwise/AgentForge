// The ingestion service as it really runs: a vault on disk, forge-ingestd's own code, TLS 1.3 with
// client certificates over 127.0.0.1, the test client, and the sensor's encrypted spool and sender.

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <optional>
#include <random>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/sender/sender.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/tls/dev_pki.hpp"
#include "agentforge/sensor/tls/tls.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "ingest_client.hpp"
#include "ingestd_tool.hpp"
#include "opened_vault.hpp"
#include "simulated_source.hpp"
#include "support.hpp"
#include "temporary_directory.hpp"
#include "tls_endpoints.hpp"

namespace agentforge::forensics {
namespace {

namespace dev_pki = sensor::tls::dev_pki;
namespace fs = std::filesystem;
using namespace std::chrono_literals;
using testing::kTenantA;
using testing::kTenantB;
using testing::SimulatedSource;
using testing::TemporaryDirectory;
using testing::why;

constexpr auto kPatience = 30s;

/// Made once for the test program. Two collectors are enrolled, and "col-9" only has a certificate.
[[nodiscard]] const std::string& certificates() {
  static const TemporaryDirectory directory;
  static const std::string made = [] {
    dev_pki::Options options;
    options.output_directory = directory.at("pki");
    options.collector_ids = {"col-1", "col-2", "col-9"};
    const auto generated = dev_pki::generate(options);
    EXPECT_TRUE(generated);
    return directory.at("pki");
  }();
  return made;
}

[[nodiscard]] std::string content_of(const fs::path& path) {
  std::ifstream file(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}

template <typename Predicate>
[[nodiscard]] bool eventually(const Predicate& predicate) {
  const auto deadline = std::chrono::steady_clock::now() + kPatience;
  while (!predicate()) {
    if (std::chrono::steady_clock::now() >= deadline) {
      return false;
    }
    std::this_thread::sleep_for(5ms);
  }
  return true;
}

class IngestLoopbackTest : public ::testing::Test {
 protected:
  void SetUp() override {
    root_ = scratch_.at("vault");
    options_.root = root_;
    options_.ca_file = certificates() + "/ca.crt";
    options_.certificate_file = certificates() + "/receiver.crt";
    options_.key_file = certificates() + "/receiver.key";
    options_.port_file = scratch_.at("port");
    options_.service.accept_wait = 20ms;
    options_.service.session.poll_interval = 20ms;
    make_vault();
  }
  void TearDown() override {
    if (service_.joinable()) {
      static_cast<void>(stop());
    }
  }

  void make_vault() {
    InitRequest request;
    request.root = root_;
    request.config.vault_id = "loopback-vault";
    request.config.development_actor_id = "usr_01j0000000e008000000000009";
    request.config.keystore_directory = scratch_.at("keys");
    request.config.anchor_directory = scratch_.at("anchors");
    request.config.accept_unsigned = accept_unsigned_;
    const auto files = make_posix_file_system(SyncMode::full);
    const auto created = init_vault(*files, std::move(request), sources_.get());
    ASSERT_TRUE(created) << why(created);
    enroll("col-1", kTenantA, key_of("collector-col-1"));
    enroll("col-2", kTenantB, key_of("collector-col-2"));
  }
  [[nodiscard]] static std::string key_of(std::string_view name) {
    const auto key =
        sensor::tls::certificate_key_sha256(certificates() + "/" + std::string(name) + ".crt");
    EXPECT_TRUE(key);
    return key.value();
  }
  void enroll(std::string_view collector, std::string_view tenant, std::string key) {
    const auto opened = open_vault(root_, sources_.get(), testing::test_tool());
    ASSERT_TRUE(opened) << why(opened);
    CollectorEnrollment request;
    request.collector_id = collector;
    request.tenant_id = tenant;
    request.certificate_spki_sha256 = std::move(key);
    request.source_ids = {std::string(collector)};
    const auto enrolled =
        enroll_collector(*opened.value().vault, request, opened.value().vault->tool_user(),
                         testing::because("a test"));
    ASSERT_TRUE(enrolled) << why(enrolled);
  }

  void start() {
    fs::remove(options_.port_file);
    stop_.store(false);
    service_ = std::thread([this] {
      status_ = run_ingestd(options_, listen_with_tls, stop_, out_, err_);
      ended_.store(true);
    });
    ASSERT_TRUE(eventually([this] { return ended_.load() || fs::exists(options_.port_file); }));
    ASSERT_FALSE(ended_.load()) << err_.str();
    std::ifstream(options_.port_file) >> port_;
    options_.listen_port = port_;  // The same after a restart.
  }
  [[nodiscard]] ExitStatus stop() {
    stop_.store(true);
    service_.join();
    ended_.store(false);
    return status_;
  }

  [[nodiscard]] IngestClientOptions client_of(std::string_view collector) const {
    IngestClientOptions client;
    client.host = "127.0.0.1";
    client.port = port_;
    client.collector_id = collector;
    client.ca_file = options_.ca_file;
    client.certificate_file = certificates() + "/collector-" + std::string(collector) + ".crt";
    client.key_file = certificates() + "/collector-" + std::string(collector) + ".key";
    client.batches = 5;
    client.records = 20;
    client.window = 3;
    return client;
  }
  [[nodiscard]] static IngestReport send(const IngestClientOptions& client) {
    const auto connector = connect_with_tls(client);
    EXPECT_TRUE(connector);
    auto connection = connector.value()->connect(10s);
    EXPECT_TRUE(connection);
    return send_synthetic_batches(std::move(connection).value(), client);
  }

  /// What a new process finds: recovery changes nothing, and the ledger verifies while it opens.
  void inspect(std::string_view tenant, const std::function<void(const LedgerState&)>& look) {
    const auto opened = open_vault(root_, sources_.get(), testing::test_tool());
    ASSERT_TRUE(opened) << why(opened);
    const auto ingestor = Ingestor::open(*opened.value().vault);
    ASSERT_TRUE(ingestor) << why(ingestor);
    EXPECT_TRUE(ingestor.value()->blocked().empty());
    EXPECT_TRUE(ingestor.value()->recovered().empty()) << "the service had not finished";
    look(ingestor.value()->store(tenant)->ledger().state());
  }

  TemporaryDirectory scratch_;
  std::string root_;
  SystemSources sources_;
  IngestdOptions options_;
  bool accept_unsigned_ = true;
  std::ostringstream out_;
  std::ostringstream err_;
  std::atomic<bool> stop_{false};
  std::atomic<bool> ended_{false};
  ExitStatus status_ = ExitStatus::run;
  std::uint16_t port_ = 0;
  std::thread service_;
};

TEST_F(IngestLoopbackTest, WhatTheClientSentIsInTheVault) {
  start();
  const auto report = send(client_of("col-1"));
  EXPECT_EQ(report.failure, "");
  EXPECT_EQ(report.accepted, 5U);
  EXPECT_EQ(report.latencies.size(), 5U);
  EXPECT_EQ(report.held_before, std::nullopt);
  EXPECT_EQ(report.held_after, 100U);
  const auto other = send(client_of("col-2"));
  EXPECT_EQ(other.accepted, 5U) << other.failure;
  EXPECT_EQ(stop(), ExitStatus::ok) << err_.str();
  EXPECT_NE(out_.str().find(R"("batches_accepted":"10")"), std::string::npos) << out_.str();
  for (const auto tenant : {kTenantA, kTenantB}) {
    inspect(tenant, [](const LedgerState& state) { EXPECT_EQ(state.batches().size(), 5U); });
  }
}

TEST_F(IngestLoopbackTest, ARestartedServiceGoesOnWithTheStream) {
  start();
  auto client = client_of("col-1");
  const auto first = send(client);
  ASSERT_EQ(first.accepted, 5U) << first.failure;
  ASSERT_EQ(stop(), ExitStatus::ok);
  start();
  client.stream_nonce = first.stream.stream_nonce;
  const auto second = send(client);
  EXPECT_EQ(second.held_before, 100U);
  EXPECT_EQ(second.accepted, 5U) << second.failure;
  EXPECT_EQ(second.held_after, 200U);
  ASSERT_EQ(stop(), ExitStatus::ok);
  inspect(kTenantA, [](const LedgerState& state) { EXPECT_EQ(state.batches().size(), 10U); });
}

TEST_F(IngestLoopbackTest, OnlyTheEnrolledCertificateOpensTheDoor) {
  // A second key for col-2: the certificate of the enrollment is another one than the client's.
  enroll("col-2", kTenantB, key_of("collector-col-1"));
  start();
  EXPECT_NE(send(client_of("col-9")).failure.find("ERROR unknown_collector"), std::string::npos);
  EXPECT_NE(send(client_of("col-2")).failure.find("ERROR unknown_collector"), std::string::npos);

  // The name is right and the authority is not. TLS 1.3 tells the client when it first reads.
  auto stranger = client_of("col-1");
  stranger.certificate_file = certificates() + "/negative/collector-other-ca.crt";
  stranger.key_file = certificates() + "/negative/collector-other-ca.key";
  EXPECT_NE(send(stranger).failure, "");
  ASSERT_EQ(stop(), ExitStatus::ok);
  EXPECT_EQ(out_.str().find("batches_accepted"), std::string::npos) << out_.str();
  EXPECT_NE(out_.str().find(R"("connections_failed":"1")"), std::string::npos) << out_.str();
  EXPECT_NE(out_.str().find(R"("hellos_refused_unknown_collector":"2")"), std::string::npos);
}

// A vault made with --process-crash-only does not flush against a loss of power, and the service
// tells a collector that its batch is durable, after which the collector deletes it. So the
// service does not serve such a vault unless it is started with an option that says so.
TEST_F(IngestLoopbackTest, AVaultThatFlushesLessIsServedOnlyWhenToldTo) {
  auto weak = options_;
  weak.root = scratch_.at("weak-vault");
  InitRequest request;
  request.root = weak.root;
  request.config.vault_id = "weak-vault";
  request.config.development_actor_id = "usr_01j0000000e008000000000009";
  request.config.keystore_directory = scratch_.at("weak-keys");
  request.config.anchor_directory = scratch_.at("weak-anchors");
  request.config.accept_unsigned = true;
  request.config.sync_mode = SyncMode::process_crash_only;
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  const auto created = init_vault(*files, std::move(request), sources_.get());
  ASSERT_TRUE(created) << why(created);

  // A service that served it all the same would end by itself after this second, and the test
  // would say so instead of waiting for ever.
  weak.run_for = std::chrono::seconds(1);
  EXPECT_EQ(run_ingestd(weak, listen_with_tls, stop_, out_, err_), ExitStatus::configuration);
  EXPECT_NE(err_.str().find("--serve-process-crash-only"), std::string::npos) << err_.str();
  EXPECT_EQ(out_.str().find("\"serving\""), std::string::npos) << out_.str();

  weak.serve_process_crash_only = true;
  EXPECT_EQ(run_ingestd(weak, listen_with_tls, stop_, out_, err_), ExitStatus::ok) << err_.str();
  EXPECT_NE(out_.str().find(R"("flush":"process_crash_only")"), std::string::npos) << out_.str();
}

TEST_F(IngestLoopbackTest, TheProgramSaysWhyItDoesNotStart) {
  auto elsewhere = options_;
  elsewhere.root = scratch_.at("nothing");
  EXPECT_EQ(run_ingestd(elsewhere, listen_with_tls, stop_, out_, err_), ExitStatus::configuration);
  EXPECT_NE(err_.str().find("cannot open the vault"), std::string::npos);
  auto exposed = options_;
  exposed.listen_host = "0.0.0.0";
  EXPECT_EQ(run_ingestd(exposed, listen_with_tls, stop_, out_, err_), ExitStatus::listener);

  const auto main_with = [this](const std::vector<std::string_view>& arguments) {
    return ingestd_main(arguments, listen_with_tls, out_, err_);
  };
  EXPECT_EQ(main_with({"--help"}), ExitStatus::ok);
  EXPECT_EQ(main_with({}), ExitStatus::usage);
  EXPECT_EQ(main_with({"--root", root_}), ExitStatus::usage) << "no certificates";
  EXPECT_EQ(main_with({"--root", root_, "--tls-dir", certificates(), "--listen", "nowhere"}),
            ExitStatus::usage);
  EXPECT_EQ(main_with({"--root", root_, "--tls-dir", certificates(), "--unheard-of"}),
            ExitStatus::usage);
  EXPECT_EQ(main_with({"--root", root_, "--tls-dir", certificates(), "--max-batch-bytes=1"}),
            ExitStatus::usage);
}

// ---- The sensor's own sender -----------------------------------------------------------------

/// Batches wait in the sensor's encrypted spool, and its sender brings them to the service.
class IngestSenderTest : public IngestLoopbackTest {
 protected:
  void SetUp() override {
    IngestLoopbackTest::SetUp();
    sensor::spool::SpoolOptions spool;
    spool.directory = scratch_.at("spool");
    spool.collector_id = "col-1";
    auto opened = sensor::spool::Spool::open(spool, *spool_files_);
    ASSERT_TRUE(opened) << opened.error().message;
    spool_ = std::move(opened).value();
  }
  void TearDown() override {
    stop_sender();
    IngestLoopbackTest::TearDown();
  }

  void store(const transport::BatchV1& batch) {
    const auto payload = transport::encode_payload(batch).value();
    const std::vector<std::uint8_t> bytes(payload.begin(), payload.end());
    sensor::spool::BatchInput input;
    input.batch_id.bytes = batch.batch_id.bytes;
    input.boot_id = batch.stream.boot_id;
    input.stream_epoch = batch.stream.stream_epoch;
    input.stream_nonce = batch.stream.stream_nonce.bytes;
    input.first_sequence = batch.first_sequence;
    input.last_sequence = batch.last_sequence;
    input.event_count = static_cast<std::uint32_t>(batch.events.size());
    input.created_monotonic_ns = 1000;
    input.payload = bytes;
    const auto stored = spool_->append(input);
    ASSERT_TRUE(stored);
    ASSERT_EQ(stored.value().outcome, sensor::spool::AppendOutcome::stored);
    if (sender_ != nullptr) {
      sender_->notify();
    }
  }
  void start_sender() {
    auto connector = connect_with_tls(client_of("col-1"));
    ASSERT_TRUE(connector);
    connector_ = std::move(connector).value();
    sensor::sender::SenderOptions options;
    options.collector_id = "col-1";
    options.backoff = sensor::transport::BackoffOptions{20ms, 2, 200ms};
    options.poll_slice = 10ms;
    auto created = sensor::sender::Sender::create(options, *spool_, *connector_, clock_, random_,
                                                  source_.transport_stream());
    ASSERT_TRUE(created) << created.error().message;
    sender_ = std::move(created).value();
    ASSERT_TRUE(sender_->start());
  }
  void stop_sender() {
    if (sender_ != nullptr) {
      sender_->stop(2s);
      sender_.reset();
    }
  }
  [[nodiscard]] std::uint64_t pending() const { return spool_->usage().pending_records; }

  SimulatedSource source_{SimulatedSource::Options{.collector_id = "col-1", .source_id = "col-1"}};

 private:
  sensor::SystemClock clock_;
  sensor::transport::OpenSslRandomSource random_;
  std::unique_ptr<sensor::spool::SpoolFileSystem> spool_files_ =
      sensor::spool::make_posix_file_system();
  std::unique_ptr<sensor::spool::Spool> spool_;
  std::unique_ptr<sensor::transport::Connector> connector_;

 protected:
  std::unique_ptr<sensor::sender::Sender> sender_;
};

TEST_F(IngestSenderTest, TheSpoolEmptiesAcrossARestartOfTheService) {
  source_.produce(60);
  const auto store_batches = [this](std::uint32_t from, std::uint32_t to) {
    for (auto number = from; number <= to; ++number) {
      store(source_.transport_batch((std::uint64_t{number} * 3) - 2, std::uint64_t{number} * 3,
                                    number));
    }
  };
  store_batches(1, 10);
  start();
  start_sender();
  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending();
  ASSERT_EQ(stop(), ExitStatus::ok) << err_.str();
  store_batches(11, 20);
  EXPECT_EQ(pending(), 10U) << "nobody confirmed them";
  start();
  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending();
  EXPECT_EQ(sender_->status().quarantined, 0U);
  stop_sender();
  ASSERT_EQ(stop(), ExitStatus::ok);
  inspect(kTenantA, [](const LedgerState& state) { EXPECT_EQ(state.batches().size(), 20U); });
}

/// What a collector of transport 1.0 does with each answer, in the published meanings and in the
/// wider ones under evaluation (ADR-0040 section 14).
class IngestSenderRulesTest : public IngestSenderTest,
                              public ::testing::WithParamInterface<AnswerRules> {
 protected:
  void SetUp() override {
    options_.service.session.answers = GetParam();
    IngestSenderTest::SetUp();
  }
  /// `refused` waits in the spool between two good batches.
  void expect_what_the_rules_say(transport::AckReason wider) {
    start();
    start_sender();
    if (GetParam() == AnswerRules::published) {
      ASSERT_TRUE(eventually([this] { return sender_->status().reconnects >= 2; }));
      EXPECT_EQ(sender_->status().last_receiver_error,
                transport::ProtocolErrorCode::internal_error);
      EXPECT_EQ(sender_->status().quarantined, 0U);
      EXPECT_EQ(pending(), 2U) << "the refused batch and what follows it";
    } else {
      ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending();
      EXPECT_EQ(sender_->status().quarantined, 1U);
      EXPECT_EQ(sender_->status().last_rejection_reason, wider);
    }
    const auto held = GetParam() == AnswerRules::published ? 1U : 2U;
    stop_sender();
    ASSERT_EQ(stop(), ExitStatus::ok);
    inspect(kTenantA,
            [held](const LedgerState& state) { EXPECT_EQ(state.batches().size(), held); });
  }
};

TEST_P(IngestSenderRulesTest, ABatchThatIsNoAcceptableEvidence) {
  source_.produce(6);
  store(source_.transport_batch(1, 2, 1));
  auto unacceptable = source_.transport_batch(3, 4, 2);
  unacceptable.events.back().json = R"({"sequence":"4","schema":"agentforge.sensor.unheard_of"})";
  store(unacceptable);
  store(source_.transport_batch(5, 6, 3));
  expect_what_the_rules_say(transport::AckReason::invalid_batch);
}

/// With the published rules the session ends first. After the reconnect HELLO_ACK says that the
/// number is held, which transport 1.0 counts as an acknowledgement. So the collector gives up its
/// copy with both sets of rules, and the vault has to have kept one.
TEST_P(IngestSenderRulesTest, AHeldNumberThatComesBackWithAnotherRecord) {
  source_.produce(6);
  store(source_.transport_batch(1, 2, 1));
  // Number 2 again, with the record that was number 4.
  auto contradiction = source_.transport_batch(4, 4, 2, SequenceRange{.first = 2, .last = 2});
  auto& event = contradiction.events.front();
  event.sequence = 2;
  auto record = evidence::parse_json(event.json).value();
  record.set("sequence", "2");
  event.json = evidence::canonicalize(record).value();
  store(contradiction);
  store(source_.transport_batch(5, 6, 3));
  start();
  start_sender();
  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending();
  if (GetParam() == AnswerRules::published) {
    EXPECT_EQ(sender_->status().last_receiver_error, transport::ProtocolErrorCode::internal_error);
    EXPECT_EQ(sender_->status().quarantined, 0U);
  } else {
    EXPECT_EQ(sender_->status().last_rejection_reason, transport::AckReason::sequence_overlap);
    EXPECT_EQ(sender_->status().quarantined, 1U);
  }
  stop_sender();
  ASSERT_EQ(stop(), ExitStatus::ok);
  const auto refused = transport::encode_payload(contradiction).value();
  const auto copies = std::ranges::count_if(
      fs::recursive_directory_iterator(root_), [&refused](const fs::directory_entry& entry) {
        return entry.is_regular_file() &&
               entry.path().string().find("/quarantine/") != std::string::npos &&
               content_of(entry.path()) == refused;
      });
  EXPECT_EQ(copies, 1);
  inspect(kTenantA, [](const LedgerState& state) { EXPECT_EQ(state.batches().size(), 2U); });
}

/// The published meaning of `sequence_overlap`, so both sets of rules use it.
TEST_P(IngestSenderRulesTest, ARangeThatIsPartlyHeld) {
  source_.produce(6);
  store(source_.transport_batch(1, 3, 1));
  store(source_.transport_batch(3, 4, 2));
  store(source_.transport_batch(5, 6, 3));
  start();
  start_sender();
  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending();
  EXPECT_EQ(sender_->status().quarantined, 1U);
  EXPECT_EQ(sender_->status().last_rejection_reason, transport::AckReason::sequence_overlap);
  EXPECT_EQ(sender_->status().last_receiver_error, std::nullopt);
}

INSTANTIATE_TEST_SUITE_P(Ingest, IngestSenderRulesTest,
                         ::testing::Values(AnswerRules::published, AnswerRules::evaluation),
                         [](const auto& tested) { return std::string(to_string(tested.param)); });

/// A vault that takes signed batches only. No answer of transport 1.0 names that cause.
class IngestSignedOnlyTest : public IngestSenderTest {
 protected:
  void SetUp() override {
    accept_unsigned_ = false;
    IngestSenderTest::SetUp();
  }
};

TEST_F(IngestSignedOnlyTest, ACollectorOfTheFirstVersionKeepsEverything) {
  source_.produce(2);
  store(source_.transport_batch(1, 2, 1));
  EXPECT_EQ(run_ingestd(options_, listen_with_tls, stop_, out_, err_), ExitStatus::configuration)
      << "the published rules have no answer for it";
  options_.service.session.answers = AnswerRules::evaluation;
  start();
  start_sender();
  ASSERT_TRUE(eventually([this] { return sender_->status().reconnects >= 2; }));
  EXPECT_EQ(sender_->status().last_receiver_error,
            transport::ProtocolErrorCode::unsupported_version);
  EXPECT_EQ(sender_->status().quarantined, 0U);
  EXPECT_EQ(pending(), 1U);
}

}  // namespace
}  // namespace agentforge::forensics
