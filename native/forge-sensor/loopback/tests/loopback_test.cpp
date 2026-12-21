// End-to-end loopback tests of Phase 1D delivery (ADR-0023): the encrypted spool, the sender, TLS
// 1.3 with mutual authentication over 127.0.0.1 and the development test receiver, all real (POSIX
// files, sockets, OpenSSL) in one process. Each library has its own tests against in-memory
// doubles; these check what only the composition shows: a batch spooled by the collector ends
// durable in the receiver's log exactly once, through a receiver restart, a crash between store
// and ACK, a full spool, a slow receiver and refused identities, and a refused collector keeps
// every batch. The TLS handshake rules themselves (TLS 1.2, a missing client certificate and the
// other certificate faults) are tested in tls/tests/tls_rejection_test.cpp.

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>
#include <stdlib.h>  // NOLINT(modernize-deprecated-headers): mkdtemp is POSIX, not in <cstdlib>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/collector/delivery_runtime.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/mock/mock_event_source.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/receiver/enrollment.hpp"
#include "agentforge/sensor/receiver/receiver.hpp"
#include "agentforge/sensor/receiver/session.hpp"
#include "agentforge/sensor/sender/sender.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/tls/dev_pki.hpp"
#include "agentforge/sensor/tls/tls.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "agentforge/sensor/transport/batcher.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "agentforge/sensor/workload_resolver.hpp"
#include "memory_file_system.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

using namespace std::chrono_literals;
namespace fs = std::filesystem;
namespace dev_pki = tls::dev_pki;
using transport::ConnectionErrorCode;
using transport::ProtocolErrorCode;
using transport::RandomId;
using transport::StreamIdentity;

constexpr std::string_view kCollector = "loop-collector-1";
constexpr std::string_view kSecondCollector = "loop-collector-2";
constexpr std::string_view kOtherCollector = "loop-other";
constexpr std::chrono::milliseconds kWait = 30s;

class TemporaryDirectory {
 public:
  TemporaryDirectory() {
    std::string name = (fs::temp_directory_path() / "agentforge-loopback-XXXXXX").string();
    if (::mkdtemp(name.data()) == nullptr) {
      throw std::runtime_error("test setup: mkdtemp failed");
    }
    path_ = name;
  }
  TemporaryDirectory(const TemporaryDirectory&) = delete;
  TemporaryDirectory& operator=(const TemporaryDirectory&) = delete;
  TemporaryDirectory(TemporaryDirectory&&) = delete;
  TemporaryDirectory& operator=(TemporaryDirectory&&) = delete;
  ~TemporaryDirectory() {
    std::error_code ignored;
    fs::remove_all(path_, ignored);
  }
  [[nodiscard]] const fs::path& path() const noexcept { return path_; }

 private:
  fs::path path_;
};

/// The development PKI, generated once for the test program (outside any Git work tree).
const fs::path& pki() {
  static const TemporaryDirectory root;
  static const fs::path directory = [] {
    dev_pki::Options options;
    options.output_directory = root.path() / "pki";
    options.collector_ids = {std::string(kCollector), std::string(kSecondCollector)};
    options.other_collector_id = std::string(kOtherCollector);
    auto generated = dev_pki::generate(options);
    if (!generated) {
      throw std::runtime_error("test setup: dev_pki::generate: " + generated.error().message);
    }
    return options.output_directory;
  }();
  return directory;
}

dev_pki::Pair regular(std::string_view name) { return dev_pki::pair(pki(), name); }
dev_pki::Pair negative(std::string_view name) {
  return dev_pki::pair(pki() / dev_pki::kNegativeDirectory, name);
}

StreamIdentity stream_of(std::string_view collector) {
  return StreamIdentity{std::string(collector),
                        BootId::parse("6f1e2d3c-4b5a-4968-8776-655443322110").value(), 1,
                        RandomId::parse("0123456789abcdef0123456789abcdef").value()};
}

/// A batch as the composition spools it: the encoded BATCH payload under its batch ID.
struct Batch {
  spool::RecordId id;
  std::uint64_t first{0};
  std::uint64_t last{0};
  std::uint32_t events{0};
  std::string payload;
};

Batch make_batch(std::uint32_t index, std::uint64_t first, std::uint32_t events = 2,
                 std::size_t pad = 0) {
  transport::BatchV1 batch;
  for (std::size_t byte = 0; byte < batch.batch_id.bytes.size(); ++byte) {
    batch.batch_id.bytes[byte] = static_cast<std::uint8_t>(0xA5U ^ byte);
  }
  batch.batch_id.bytes[0] = static_cast<std::uint8_t>(index >> 24U);
  batch.batch_id.bytes[1] = static_cast<std::uint8_t>(index >> 16U);
  batch.batch_id.bytes[2] = static_cast<std::uint8_t>(index >> 8U);
  batch.batch_id.bytes[3] = static_cast<std::uint8_t>(index);
  batch.stream = stream_of(kCollector);
  batch.first_sequence = first;
  batch.last_sequence = first + events - 1;
  batch.created_monotonic_ns = 1000 + index;
  for (std::uint32_t offset = 0; offset < events; ++offset) {
    const std::uint64_t sequence = first + offset;
    batch.events.push_back(
        transport::BatchEvent{sequence, R"({"sequence":")" + std::to_string(sequence) +
                                            R"(","pad":")" + std::string(pad, 'p') + R"("})"});
  }
  auto payload = transport::encode_payload(transport::MessageV1{batch});
  if (!payload) {
    throw std::runtime_error("test setup: encode_payload: " + payload.error().message);
  }
  Batch made;
  made.id.bytes = batch.batch_id.bytes;
  made.first = batch.first_sequence;
  made.last = batch.last_sequence;
  made.events = events;
  made.payload = std::move(payload).value();
  return made;
}

template <typename Predicate>
bool eventually(Predicate predicate, std::chrono::milliseconds timeout = kWait) {
  const auto deadline = std::chrono::steady_clock::now() + timeout;
  while (std::chrono::steady_clock::now() < deadline) {
    if (predicate()) {
      return true;
    }
    std::this_thread::sleep_for(10ms);
  }
  return predicate();
}

/// What the collector side uses: the CA it trusts, its certificate and the receiver's name.
struct CollectorSetup {
  std::string collector_id{kCollector};
  fs::path ca{regular(dev_pki::kCa).certificate};
  dev_pki::Pair identity{regular(dev_pki::collector_name(kCollector))};
  std::string server_name{"localhost"};
};

class Loopback : public ::testing::Test {
 protected:
  void SetUp() override {
    file_system_ = spool::make_posix_file_system();
    state_directory_ = scratch_.path() / "receiver";
    fs::create_directory(state_directory_);
    fs::permissions(state_directory_, fs::perms::owner_all, fs::perm_options::replace);
  }

  void TearDown() override {
    stop_sender();
    stop_receiver();
  }

  void open_spool(std::uint64_t budget_bytes = std::uint64_t{64} * 1024 * 1024,
                  std::uint64_t segment_bytes = std::uint64_t{4} * 1024 * 1024,
                  std::size_t max_payload_bytes = std::size_t{1024} * 1024) {
    spool::SpoolOptions options;
    options.directory = (scratch_.path() / "spool").string();
    options.collector_id = std::string(kCollector);
    options.budget_bytes = budget_bytes;
    options.segment_bytes = segment_bytes;
    options.max_payload_bytes = max_payload_bytes;
    auto opened = spool::Spool::open(options, *file_system_);
    ASSERT_TRUE(opened) << opened.error().message;
    spool_ = std::move(opened).value();
  }

  spool::AppendResult append(const Batch& batch) {
    const spool::Bytes bytes(batch.payload.begin(), batch.payload.end());
    spool::BatchInput input;
    input.batch_id = batch.id;
    input.boot_id = stream_of(kCollector).boot_id;
    input.stream_epoch = stream_of(kCollector).stream_epoch;
    input.stream_nonce = stream_of(kCollector).stream_nonce.bytes;
    input.first_sequence = batch.first;
    input.last_sequence = batch.last;
    input.event_count = batch.events;
    input.created_monotonic_ns = 1000;
    input.payload = bytes;
    auto appended = spool_->append(input);
    EXPECT_TRUE(appended) << (appended ? "" : appended.error().message);
    if (sender_) {
      sender_->notify();
    }
    return appended ? appended.value() : spool::AppendResult{spool::AppendOutcome::dropped, 0};
  }

  /// Appends `count` batches of two events, continuing the stream's sequence numbers.
  void append_batches(std::uint32_t count) {
    for (std::uint32_t index = 0; index < count; ++index) {
      ASSERT_EQ(append(next_batch()).outcome, spool::AppendOutcome::stored);
    }
  }

  [[nodiscard]] std::uint64_t pending() const { return spool_->usage().pending_records; }

  void start_receiver(receiver::TestHooks hooks = {},
                      const std::vector<std::string>& enrolled = {std::string(kCollector)},
                      const dev_pki::Pair& certificate = regular(dev_pki::kReceiver)) {
    receiver::ReceiverOptions options;
    options.store.directory = state_directory_.string();
    options.session.limits.heartbeat_interval_ms = 1000;
    options.session.hello_timeout = 5s;
    options.session.poll_interval = 20ms;
    options.accept_wait = 20ms;
    options.hooks = std::move(hooks);
    auto enrollment = receiver::Enrollment::from_ids(enrolled);
    ASSERT_TRUE(enrollment) << enrollment.error().message;
    auto created = receiver::Receiver::create(std::move(options), std::move(enrollment).value(),
                                              *file_system_, clock_);
    ASSERT_TRUE(created) << created.error().message;
    receiver_ = std::move(created).value();
    tls::ServerOptions server;
    server.bind_address = "127.0.0.1";
    server.port = port_;  // 0 the first time; the same port after a restart
    server.ca_file = regular(dev_pki::kCa).certificate.string();
    server.certificate_file = certificate.certificate.string();
    server.key_file = certificate.key.string();
    server.handshake_timeout = 2s;
    auto listener = tls::make_listener(server);
    ASSERT_TRUE(listener) << listener.error().message;
    listener_ = std::move(listener).value();
    port_ = listener_->port();
    receiver_thread_ = std::thread([this] { run_failed_ = !receiver_->run(*listener_); });
  }

  /// Stops the receiver and waits for its run to end; the object stays for inspection.
  void stop_receiver() {
    if (!receiver_) {
      return;
    }
    receiver_->stop();
    if (receiver_thread_.joinable()) {
      receiver_thread_.join();
    }
    if (listener_) {
      listener_->close();
      listener_.reset();
    }
  }

  /// A receiver on the same port and state directory: the previous one must have stopped.
  void restart_receiver(receiver::TestHooks hooks = {}) {
    stop_receiver();
    receiver_.reset();
    start_receiver(std::move(hooks));
  }

  void start_sender(const CollectorSetup& setup = {}) {
    tls::ClientOptions client;
    client.host = "127.0.0.1";
    client.port = port_;
    client.server_name = setup.server_name;
    client.ca_file = setup.ca.string();
    client.certificate_file = setup.identity.certificate.string();
    client.key_file = setup.identity.key.string();
    client.connect_timeout = 2s;
    client.handshake_timeout = 2s;
    auto connector = tls::make_connector(client);
    ASSERT_TRUE(connector) << connector.error().message;
    connector_ = std::move(connector).value();
    sender::SenderOptions options;
    options.collector_id = setup.collector_id;
    options.backoff = transport::BackoffOptions{20ms, 2, 200ms};
    options.connect_timeout = 2s;
    options.write_timeout = 2s;
    options.hello_ack_timeout = 2s;
    options.poll_slice = 20ms;
    options.resync_interval = 500ms;
    options.settle_retry_interval = 50ms;
    auto created = sender::Sender::create(options, *spool_, *connector_, clock_, random_,
                                          stream_of(setup.collector_id));
    ASSERT_TRUE(created) << created.error().message;
    sender_ = std::move(created).value();
    ASSERT_TRUE(sender_->start());
  }

  void stop_sender() {
    if (sender_) {
      sender_->stop(2s);
      sender_.reset();
    }
    connector_.reset();
  }

  [[nodiscard]] std::optional<std::uint64_t> highest_contiguous() {
    return receiver_->store().highest_contiguous(stream_of(kCollector));
  }

  /// Opens the receiver's log once more, without serving, and returns what recovery found.
  [[nodiscard]] receiver::StoreRecovery recover_log() {
    stop_receiver();
    receiver_.reset();
    receiver::StoreOptions options;
    options.directory = state_directory_.string();
    auto store = receiver::BatchStore::open(options, *file_system_);
    EXPECT_TRUE(store) << (store ? "" : store.error().message);
    if (!store) {
      return {};
    }
    receiver::StoreRecovery recovery = store.value()->recovery();
    store.value()->close();
    return recovery;
  }

  /// The collector was refused: it kept trying, nothing was stored and every batch is pending.
  void expect_refused(std::uint64_t batches) {
    EXPECT_TRUE(eventually([this] { return sender_->status().connect_attempts >= 3; }));
    EXPECT_EQ(pending(), batches);
    EXPECT_EQ(receiver_->counters().sessions_established.load(), 0U);
    EXPECT_EQ(receiver_->counters().batches_accepted.load(), 0U);
    EXPECT_EQ(sender_->status().batches_sent, 0U);
  }

  /// Opens the spool on the in-memory file system instead, whose crash model and fault injection
  /// the ledger tests use (spool/tests/memory_file_system.hpp). The receiver stays on POSIX files.
  void open_memory_spool(std::uint64_t budget_bytes) {
    spool::SpoolOptions options;
    options.directory = "/spool";
    options.collector_id = std::string(kCollector);
    options.budget_bytes = budget_bytes;
    options.segment_bytes = 1024;
    options.max_payload_bytes = 512;
    auto opened = spool::Spool::open(options, memory_file_system_);
    ASSERT_TRUE(opened) << opened.error().message;
    spool_ = std::move(opened).value();
  }

  /// The collector stops without closing its spool, and the in-memory file system loses what was
  /// not durable.
  void crash_memory_spool() {
    stop_sender();
    spool_.reset();
    memory_file_system_.crash(spool::testing::CrashMode::lose_volatile);
  }

  [[nodiscard]] spool::testing::MemoryFileSystem& memory_file_system() {
    return memory_file_system_;
  }

  [[nodiscard]] spool::Spool& spool() { return *spool_; }
  [[nodiscard]] receiver::Receiver& receiver() { return *receiver_; }
  [[nodiscard]] sender::Sender& sender() { return *sender_; }
  [[nodiscard]] bool run_failed() const { return run_failed_.load(); }
  [[nodiscard]] const fs::path& scratch() const { return scratch_.path(); }
  [[nodiscard]] spool::SpoolFileSystem& file_system() { return *file_system_; }
  [[nodiscard]] std::uint16_t port() const { return port_; }

  /// The next batch of the stream: a new ID and the sequence numbers after the last batch made.
  [[nodiscard]] Batch next_batch(std::uint32_t events = 2, std::size_t pad = 0) {
    Batch batch = make_batch(next_index_++, next_sequence_, events, pad);
    next_sequence_ = batch.last + 1;
    return batch;
  }

 private:
  TemporaryDirectory scratch_;
  fs::path state_directory_;
  std::unique_ptr<spool::SpoolFileSystem> file_system_;
  SystemClock clock_;
  transport::OpenSslRandomSource random_;
  // Declared before the spool, so that it outlives a spool opened on it.
  spool::testing::MemoryFileSystem memory_file_system_;
  std::unique_ptr<spool::Spool> spool_;
  std::unique_ptr<receiver::Receiver> receiver_;
  std::unique_ptr<transport::Listener> listener_;
  std::thread receiver_thread_;
  std::atomic<bool> run_failed_{false};
  std::uint16_t port_{0};
  std::unique_ptr<transport::Connector> connector_;
  std::unique_ptr<sender::Sender> sender_;
  std::uint32_t next_index_{1};
  std::uint64_t next_sequence_{1};
};

TEST_F(Loopback, DeliversEverySpooledBatchDurablyExactlyOnce) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(20));
  ASSERT_NO_FATAL_FAILURE(start_receiver());
  ASSERT_NO_FATAL_FAILURE(start_sender());

  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending() << " still pending";
  // The sender settles a record in the spool before it counts the ACK in its status.
  EXPECT_TRUE(eventually([this] { return sender().status().durable_acks == 20; }));
  EXPECT_EQ(highest_contiguous(), std::optional<std::uint64_t>{40});
  const sender::SenderStatus status = sender().status();
  EXPECT_EQ(status.quarantined, 0U);
  EXPECT_EQ(status.unsendable_records, 0U);
  EXPECT_EQ(receiver().counters().batches_accepted.load(), 20U);
  EXPECT_EQ(receiver().counters().batches_duplicate.load(), 0U);
  EXPECT_EQ(spool().usage().durable_acks, 20U);

  stop_sender();
  const receiver::StoreRecovery recovery = recover_log();
  EXPECT_EQ(recovery.entries, 20U);
  EXPECT_EQ(recovery.duplicate_entries, 0U);
  EXPECT_FALSE(run_failed());
}

TEST_F(Loopback, BatchesSpooledWhileTheReceiverIsDownArriveAfterItRestarts) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(start_receiver());
  ASSERT_NO_FATAL_FAILURE(start_sender());
  ASSERT_NO_FATAL_FAILURE(append_batches(10));
  ASSERT_TRUE(eventually([this] { return pending() == 0; }));

  stop_receiver();
  const std::uint64_t attempts = sender().status().connect_attempts;
  ASSERT_NO_FATAL_FAILURE(append_batches(10));
  // The receiver is down: the sender keeps retrying and every new batch stays pending.
  EXPECT_TRUE(eventually([&] { return sender().status().connect_attempts >= attempts + 2; }));
  EXPECT_EQ(pending(), 10U);

  ASSERT_NO_FATAL_FAILURE(restart_receiver());
  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending() << " still pending";
  EXPECT_EQ(receiver().recovery().entries, 10U);
  EXPECT_EQ(receiver().counters().batches_accepted.load(), 10U);
  EXPECT_EQ(receiver().counters().batches_duplicate.load(), 0U);
  EXPECT_EQ(highest_contiguous(), std::optional<std::uint64_t>{40});

  stop_sender();
  const receiver::StoreRecovery recovery = recover_log();
  EXPECT_EQ(recovery.entries, 20U);
  EXPECT_EQ(recovery.duplicate_entries, 0U);
}

TEST_F(Loopback, ACrashBetweenStoreAndAckLosesNothingAndStoresNothingTwice) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(10));
  receiver::TestHooks crash;
  crash.crash_after_stored = 4;  // the fourth batch is durable, its ACK is never sent
  crash.crash_mode = receiver::CrashMode::abrupt_stop;
  ASSERT_NO_FATAL_FAILURE(start_receiver(crash));
  ASSERT_NO_FATAL_FAILURE(start_sender());

  ASSERT_TRUE(eventually([this] { return receiver().crash_point_reached(); }));
  stop_receiver();
  // The stop closes the connection without reading what the sender wrote after the fourth batch,
  // so the peer may see a reset before it reads every ACK already sent: up to three arrive.
  ASSERT_TRUE(eventually([this] { return !sender().status().connected; }));
  const std::uint64_t acked = sender().status().durable_acks;
  EXPECT_LE(acked, 3U);
  EXPECT_EQ(pending(), 10U - acked);

  // After the restart, HELLO_ACK reports sequence 8 as durable: the stored batches the sender did
  // not see acknowledged (the fourth at least) are settled by that coverage (DC-SEN-027), not sent
  // again, and the other six are delivered.
  ASSERT_NO_FATAL_FAILURE(restart_receiver());
  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending() << " still pending";
  EXPECT_EQ(receiver().recovery().entries, 4U);
  EXPECT_EQ(sender().status().settled_by_coverage, 4U - acked);
  EXPECT_EQ(receiver().counters().batches_accepted.load(), 6U);
  EXPECT_EQ(receiver().counters().batches_duplicate.load(), 0U);
  EXPECT_EQ(highest_contiguous(), std::optional<std::uint64_t>{20});

  stop_sender();
  const receiver::StoreRecovery recovery = recover_log();
  EXPECT_EQ(recovery.entries, 10U);
  EXPECT_EQ(recovery.duplicate_entries, 0U);
}

TEST_F(Loopback, SpoolLossArrivesAsAnExplicitLossBatchWithNoSilentGap) {
  // A spool that holds only a few batches of about 2 KiB, so that appends are dropped.
  constexpr std::size_t kPayload = 4096;
  constexpr std::uint64_t kSegment = 8192;
  ASSERT_NO_FATAL_FAILURE(open_spool(kSegment + 4096, kSegment, kPayload));
  std::uint32_t stored = 0;
  std::uint32_t dropped = 0;
  for (std::uint32_t attempt = 0; attempt < 40 && dropped < 3; ++attempt) {
    const spool::AppendResult result = append(next_batch(2, 1000));
    if (result.outcome == spool::AppendOutcome::stored) {
      ++stored;
    } else {
      ++dropped;
    }
  }
  ASSERT_GT(stored, 0U);
  ASSERT_EQ(dropped, 3U);
  EXPECT_EQ(spool().usage().dropped_batches, 3U);

  ASSERT_NO_FATAL_FAILURE(start_receiver());
  ASSERT_NO_FATAL_FAILURE(start_sender());
  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending() << " still pending";

  // Space is free again: the next batch closes the drop episode with a marker of its own.
  const Batch last = next_batch(2, 1000);
  const spool::AppendResult closing = append(last);
  EXPECT_EQ(closing.outcome, spool::AppendOutcome::stored);
  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending() << " still pending";

  // Every sequence number is either delivered or covered by a delivered loss marker.
  EXPECT_EQ(highest_contiguous(), std::optional<std::uint64_t>{last.last});
  const sender::SenderStatus status = sender().status();
  EXPECT_GE(status.loss_batches_sent, 1U);
  EXPECT_EQ(status.quarantined, 0U);
  EXPECT_EQ(status.unsendable_records, 0U);
  EXPECT_EQ(receiver().counters().batches_accepted.load(),
            std::uint64_t{stored} + 1 + status.loss_batches_sent);
}

// L12 (DC-SEN-024; decision preparation 14.6; DEC-1D-121): what the receiver sees of the silent
// window that L4 pins in spool/tests/spool_ledger_fault_test.cpp. Three runs of one collector on
// the in-memory file system, then delivery over TLS to the real test receiver:
//   run 1 fills a small spool until a batch is dropped, which is recorded as usual, and closes;
//   run 2 opens the same full spool, drops one batch and crashes. Its drop episode is still open,
//   so no closing marker exists yet and the loss ledger is the episode's only record;
//   run 3 opens the spool again with room, which replays the ledger into loss markers, and
//   delivers everything it holds.
// The cases differ only in run 2's ledger write: no fault (the control); a transient fault, which
// C1's immediate retry absorbs (DEC-1D-123); or a persistent one, which outlasts the retry, so the
// crash comes before any later retry (FORMAT.md P-1). One
// drop only: later drops within a second of the last ledger write are not written by design
// (P-1) and are lost at a crash with or without a fault; that interval is tested by L10.
class LoopbackSilentWindow : public Loopback {
 protected:
  struct Ranges {
    std::uint64_t stored_batches{0};
    std::uint64_t recorded_last{0};  // the end of run 1's dropped batch
    std::uint64_t first_dropped{0};  // run 2's dropped batch
    std::uint64_t last_dropped{0};
  };

  enum class Fault : std::uint8_t { none, transient, persistent };

  // `fail_step` is the operation of the ledger's atomic write that fails (0 create_file to
  // 4 sync_directory): once, or from there on until the crash.
  void run_three(Fault fault, std::size_t fail_step, Ranges& ranges) {
    // 3072 bytes: small enough to fill with a few batches, large enough that the bytes it leaves
    // in use are themselves a valid budget (a segment, two marker slots and the reserve).
    ASSERT_NO_FATAL_FAILURE(open_memory_spool(3072));
    for (;;) {
      const Batch batch = next_batch();
      const spool::AppendOutcome outcome = append(batch).outcome;
      if (outcome == spool::AppendOutcome::dropped) {
        ranges.recorded_last = batch.last;
        break;
      }
      ASSERT_EQ(outcome, spool::AppendOutcome::stored);
      ASSERT_LT(++ranges.stored_batches, 100U);
    }
    ASSERT_GT(ranges.stored_batches, 0U);
    ASSERT_TRUE(spool().close());
    EXPECT_EQ(spool().usage().loss_ledger_write_failures, 0U);
    // Run 2's budget is what run 1 left in use, so it has no room for an opening marker (as in
    // the ledger fault tests' fixture).
    ASSERT_NO_FATAL_FAILURE(open_memory_spool(spool().usage().used_bytes));
    EXPECT_EQ(spool().usage().previous_run, spool::PreviousRun::closed) << "C2: run 1 closed";
    EXPECT_FALSE(spool().usage().previous_run_unclean);
    const std::size_t at = memory_file_system().mutating_operations() + fail_step;
    if (fault == Fault::transient) {
      memory_file_system().fail_once(at);
    } else if (fault == Fault::persistent) {
      memory_file_system().fail_from(at);
    }
    const Batch dropped = next_batch();
    ASSERT_EQ(append(dropped).outcome, spool::AppendOutcome::dropped);
    ASSERT_EQ(spool().usage().loss_markers_unwritten, 1U)
        << "precondition: no opening marker, so the ledger is the episode's only record";
    ranges.first_dropped = dropped.first;
    ranges.last_dropped = dropped.last;
    // The write and, under C1, its immediate retry: each failed attempt is counted.
    std::uint64_t failures = 0;
    if (fault == Fault::transient) {
      failures = 1;
    } else if (fault == Fault::persistent) {
      failures = 2;
    }
    ASSERT_EQ(spool().usage().loss_ledger_write_failures, failures);
    crash_memory_spool();
    memory_file_system().stop_failing();

    ASSERT_NO_FATAL_FAILURE(open_memory_spool(std::uint64_t{64} * 1024));
    EXPECT_EQ(spool().usage().loss_ledger_write_failures, 0U)
        << "the counter starts again at 0, so the new run's counters show nothing";
    // C2 (DEC-1D-123): the run marker does. Run 2 ended without close, so run 3 reports a possible
    // loss of unknown extent (health spool_previous_run_unclean) whatever the ledger kept.
    EXPECT_EQ(spool().usage().previous_run, spool::PreviousRun::open);
    EXPECT_TRUE(spool().usage().previous_run_unclean);
    ASSERT_NO_FATAL_FAILURE(start_receiver());
    ASSERT_NO_FATAL_FAILURE(start_sender());
    ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending() << " still pending";
  }
};

TEST_F(LoopbackSilentWindow, L12_ControlEveryDroppedRangeArrivesAsALossBatch) {
  Ranges ranges;
  ASSERT_NO_FATAL_FAILURE(run_three(Fault::none, 0, ranges));
  EXPECT_EQ(highest_contiguous(), std::optional<std::uint64_t>{ranges.last_dropped})
      << "every number is delivered or covered by a delivered loss marker";
  const sender::SenderStatus status = sender().status();
  EXPECT_GE(status.loss_batches_sent, 1U);
  EXPECT_EQ(receiver().counters().batches_accepted.load(),
            ranges.stored_batches + status.loss_batches_sent);
}

class LoopbackSilentWindowStep : public LoopbackSilentWindow,
                                 public ::testing::WithParamInterface<std::size_t> {};

TEST_P(LoopbackSilentWindowStep, L12_ATransientFaultIsRetriedAndTheRangeArrives) {
  Ranges ranges;
  ASSERT_NO_FATAL_FAILURE(run_three(Fault::transient, GetParam(), ranges));
  EXPECT_EQ(highest_contiguous(), std::optional<std::uint64_t>{ranges.last_dropped})
      << "C1: the retry made the range durable before the crash";
}

TEST_P(LoopbackSilentWindowStep, L12_APersistentFaultLeavesNoTraceAtTheReceiver) {
  Ranges ranges;
  ASSERT_NO_FATAL_FAILURE(run_three(Fault::persistent, GetParam(), ranges));
  ASSERT_EQ(ranges.first_dropped, ranges.recorded_last + 1);
  // Run 1's recorded drop arrives as a loss batch, as in the control. Run 2's range does not:
  // the receiver's coverage of the stream ends exactly where run 1's record ends.
  EXPECT_EQ(highest_contiguous(), std::optional<std::uint64_t>{ranges.recorded_last});
  const sender::SenderStatus status = sender().status();
  EXPECT_GE(status.loss_batches_sent, 1U);
  EXPECT_EQ(receiver().counters().batches_accepted.load(),
            ranges.stored_batches + status.loss_batches_sent)
      << "nothing above the recorded range is held";
  // The stream ends there. No later batch of it follows, because a restarted collector starts a
  // new stream epoch (DeliveryPipeline.ARestartedCollectorStartsAboveEveryReservedEpoch), so the
  // receiver does not even see a sequence gap: the unrecorded range at the end of the crashed
  // stream is indistinguishable from events that were never produced.
}

INSTANTIATE_TEST_SUITE_P(EachOperationOfTheAtomicWrite, LoopbackSilentWindowStep,
                         ::testing::Values(std::size_t{0}, std::size_t{1}, std::size_t{2},
                                           std::size_t{3}, std::size_t{4}));

// The narrower side of the window. With room, a drop's first act is to write an opening loss
// marker into the spool itself; when that write fails, the batch joins the episode's pending range
// and the ledger records it (FORMAT.md P-1). A crash then loses nothing: the range arrives.
TEST_F(Loopback, L12_AFailedOpeningMarkerFallsBackToTheLedgerAndTheRangeArrives) {
  ASSERT_NO_FATAL_FAILURE(open_memory_spool(3072));
  std::uint64_t stored = 0;
  std::uint64_t recorded_last = 0;
  for (;;) {
    const Batch batch = next_batch();
    const spool::AppendOutcome outcome = append(batch).outcome;
    if (outcome == spool::AppendOutcome::dropped) {
      recorded_last = batch.last;
      break;
    }
    ASSERT_EQ(outcome, spool::AppendOutcome::stored);
    ASSERT_LT(++stored, 100U);
  }
  ASSERT_TRUE(spool().close());
  // The same budget again: run 1's closing marker used one slot, so room for an opening marker is
  // still kept free (two slots are reserved), and the fault makes its first operation fail.
  ASSERT_NO_FATAL_FAILURE(open_memory_spool(3072));
  memory_file_system().fail_once(memory_file_system().mutating_operations());
  const Batch dropped = next_batch();
  ASSERT_EQ(dropped.first, recorded_last + 1);
  ASSERT_EQ(append(dropped).outcome, spool::AppendOutcome::dropped);
  ASSERT_EQ(spool().usage().loss_markers_unwritten, 1U) << "the opening marker was not written";
  ASSERT_EQ(spool().usage().loss_ledger_write_failures, 0U) << "the ledger write succeeded";
  crash_memory_spool();

  ASSERT_NO_FATAL_FAILURE(open_memory_spool(std::uint64_t{64} * 1024));
  ASSERT_NO_FATAL_FAILURE(start_receiver());
  ASSERT_NO_FATAL_FAILURE(start_sender());
  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending() << " still pending";
  EXPECT_EQ(highest_contiguous(), std::optional<std::uint64_t>{dropped.last});
}

TEST_F(Loopback, ASlowReceiverDelaysDeliveryButLosesNothing) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(40));
  receiver::TestHooks slow;
  slow.ack_delay = 25ms;
  ASSERT_NO_FATAL_FAILURE(start_receiver(slow));
  ASSERT_NO_FATAL_FAILURE(start_sender());

  ASSERT_TRUE(eventually([this] { return pending() == 0; })) << pending() << " still pending";
  EXPECT_EQ(receiver().counters().batches_accepted.load(), 40U);
  EXPECT_EQ(receiver().counters().batches_duplicate.load(), 0U);
  EXPECT_EQ(highest_contiguous(), std::optional<std::uint64_t>{80});
  EXPECT_EQ(sender().status().heartbeat_timeouts, 0U);
}

TEST_F(Loopback, AnUnenrolledCollectorIsRefusedAndKeepsItsBatches) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(3));
  ASSERT_NO_FATAL_FAILURE(start_receiver({}, {std::string(kSecondCollector)}));
  ASSERT_NO_FATAL_FAILURE(start_sender());

  ASSERT_TRUE(eventually(
      [this] { return receiver().counters().sent(ProtocolErrorCode::unknown_collector) >= 2; }));
  EXPECT_EQ(sender().status().last_receiver_error,
            std::optional<ProtocolErrorCode>{ProtocolErrorCode::unknown_collector});
  EXPECT_EQ(pending(), 3U);
  EXPECT_EQ(receiver().counters().batches_accepted.load(), 0U);
  EXPECT_EQ(sender().status().batches_sent, 0U);
}

TEST_F(Loopback, ACertificateNamingAnotherCollectorIsRefused) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(3));
  // Both IDs are enrolled: the certificate names one, the HELLO the other.
  ASSERT_NO_FATAL_FAILURE(
      start_receiver({}, {std::string(kCollector), std::string(kOtherCollector)}));
  CollectorSetup mismatched;
  mismatched.identity = negative(dev_pki::kCollectorOtherId);
  ASSERT_NO_FATAL_FAILURE(start_sender(mismatched));

  ASSERT_TRUE(eventually([this] {
    return receiver().counters().sent(ProtocolErrorCode::collector_id_mismatch) >= 2;
  }));
  EXPECT_EQ(sender().status().last_receiver_error,
            std::optional<ProtocolErrorCode>{ProtocolErrorCode::collector_id_mismatch});
  EXPECT_EQ(pending(), 3U);
  EXPECT_EQ(receiver().counters().batches_accepted.load(), 0U);
}

TEST_F(Loopback, ACollectorTrustingAnotherCaRefusesTheReceiver) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(3));
  ASSERT_NO_FATAL_FAILURE(start_receiver());
  CollectorSetup other_ca;
  other_ca.ca = negative(dev_pki::kOtherCa).certificate;
  ASSERT_NO_FATAL_FAILURE(start_sender(other_ca));

  expect_refused(3);
  EXPECT_EQ(sender().status().last_connection_error,
            std::optional<ConnectionErrorCode>{ConnectionErrorCode::tls});
}

TEST_F(Loopback, AnExpiredCollectorCertificateIsRefused) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(3));
  ASSERT_NO_FATAL_FAILURE(start_receiver());
  CollectorSetup expired;
  expired.identity = negative(dev_pki::kCollectorExpired);
  ASSERT_NO_FATAL_FAILURE(start_sender(expired));

  expect_refused(3);
  EXPECT_TRUE(eventually([this] { return receiver().counters().accept_failures.load() >= 2; }));
}

TEST_F(Loopback, ClockSkewThatMakesACertificateNotYetValidIsRefused) {
  // The collector's certificate starts in the future (a receiver clock behind the issuer's).
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(3));
  ASSERT_NO_FATAL_FAILURE(start_receiver());
  CollectorSetup early;
  early.identity = negative(dev_pki::kCollectorNotYetValid);
  ASSERT_NO_FATAL_FAILURE(start_sender(early));

  expect_refused(3);
  EXPECT_TRUE(eventually([this] { return receiver().counters().accept_failures.load() >= 2; }));
}

TEST_F(Loopback, AReceiverCertificateNotYetValidIsRefusedByTheCollector) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(3));
  ASSERT_NO_FATAL_FAILURE(
      start_receiver({}, {std::string(kCollector)}, negative(dev_pki::kReceiverNotYetValid)));
  ASSERT_NO_FATAL_FAILURE(start_sender());

  expect_refused(3);
  EXPECT_EQ(sender().status().last_connection_error,
            std::optional<ConnectionErrorCode>{ConnectionErrorCode::tls});
}

TEST_F(Loopback, ACollectorExpectingAnotherReceiverNameRefusesTheConnection) {
  ASSERT_NO_FATAL_FAILURE(open_spool());
  ASSERT_NO_FATAL_FAILURE(append_batches(3));
  ASSERT_NO_FATAL_FAILURE(start_receiver());
  CollectorSetup wrong_name;
  wrong_name.server_name = std::string(dev_pki::kWrongServerName);
  ASSERT_NO_FATAL_FAILURE(start_sender(wrong_name));

  expect_refused(3);
  EXPECT_EQ(sender().status().last_connection_error,
            std::optional<ConnectionErrorCode>{ConnectionErrorCode::identity});
}

// The collector as its main assembles it (Phase 1D composition): configuration 1.3 names the
// state directory and the TLS files, the runtime builds its TLS connector from them, and the real
// pipeline replays the main fixture through it, over 127.0.0.1, to the receiver.
TEST_F(Loopback, ACollectorRunReachesTheReceiverWholeOverTls) {
  start_receiver();
  SensorConfig config;
  config.config_version = "loopback-config-1";
  config.collector_id = std::string(kCollector);
  config.source = SourceSelection::mock;
  SpoolConfig spool_config;
  spool_config.directory = (scratch() / "collector-state").string();
  config.spool = spool_config;
  DeliveryConfig delivery;
  delivery.host = "127.0.0.1";
  delivery.port = port();
  delivery.server_name = "localhost";
  delivery.ca_file = regular(dev_pki::kCa).certificate.string();
  delivery.cert_file = regular(dev_pki::collector_name(kCollector)).certificate.string();
  delivery.key_file = regular(dev_pki::collector_name(kCollector)).key.string();
  delivery.batch_max_events = 4;
  delivery.backoff_base = 20ms;
  delivery.backoff_cap = 200ms;
  config.delivery = delivery;

  SystemClock clock(test::boot(1));
  transport::RandomBatchIdSource ids;
  transport::OpenSslRandomSource random;
  collector::DeliveryRuntimeOptions runtime_options;
  runtime_options.stop_timeout = 2s;
  auto opened = collector::DeliveryRuntime::open(
      config, {file_system(), clock, ids, random, nullptr}, runtime_options);
  ASSERT_TRUE(opened) << opened.error().message;
  collector::DeliveryRuntime& runtime = *opened.value();

  PipelineOptions base = test::default_options();
  base.collector_id = std::string(kCollector);
  auto options = runtime.pipeline_options(base);
  ASSERT_TRUE(options) << options.error().message;
  auto source = mock::MockEventSource::from_fixture(test::main_fixture());
  ASSERT_TRUE(source);
  StaticWorkloadResolver resolver(test::fixture_workloads(), std::nullopt);
  ProcessNormalizer normalizer(clock, resolver, options.value().config_version);
  RecordingHealthReporter reporter;
  auto pipeline = SensorPipeline::create(
      std::move(options).value(), SensorPipeline::Parts{*source.value(), normalizer, runtime.sink(),
                                                        clock, reporter, &runtime.health()});
  ASSERT_TRUE(pipeline) << pipeline.error().message;
  ASSERT_TRUE(runtime.start());
  ASSERT_TRUE(pipeline.value()->start());
  ASSERT_TRUE(pipeline.value()->wait_until_idle(kWait));
  pipeline.value()->stop();
  const HealthSnapshot snapshot = pipeline.value()->snapshot();
  ASSERT_TRUE(snapshot.last_sequence.has_value());
  EXPECT_TRUE(runtime.drain(kWait)) << "the spool did not drain to the receiver";
  runtime.stop();
  EXPECT_EQ(runtime.health().transport_loss(), std::optional<std::uint64_t>(0));
  EXPECT_TRUE(runtime.health().degraded_reasons().empty());
  ASSERT_TRUE(runtime.close());

  stop_receiver();
  EXPECT_FALSE(run_failed());
  const StreamIdentity stream{std::string(kCollector), snapshot.boot_id, snapshot.stream_epoch,
                              runtime.stream_nonce()};
  EXPECT_EQ(receiver().store().highest_contiguous(stream), snapshot.last_sequence)
      << "every sequence number of the run is durable at the receiver";
}

}  // namespace
}  // namespace agentforge::sensor
