// TLS connections that succeed: mutual handshake and identities, data in both directions,
// timeouts, orderly and abrupt closes, and close() from another thread (Phase 1D, ADR-0023
// decision 3). Loopback only; certificates from the development PKI.

#include <array>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <future>
#include <iomanip>
#include <memory>
#include <span>
#include <sstream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>
#include <openssl/pem.h>
#include <openssl/sha.h>
#include <openssl/x509.h>

#include "tls_test_support.hpp"

namespace agentforge::sensor::tls::testing {
namespace {

using transport::Connection;
using transport::ConnectionErrorCode;
using transport::Listener;

constexpr std::size_t kMebibyte = std::size_t{1} << 20U;

class TlsConnectionTest : public ::testing::Test {
 protected:
  void SetUp() override {
    auto listener = make_listener(server_options(TestPki::get().receiver()));
    ASSERT_TRUE(listener) << listener.error().message;
    listener_ = std::move(listener).value();
  }

  /// A connected pair with the regular collector certificate; fails the test otherwise.
  void connect_pair() {
    auto result =
        attempt(listener(), client_options(listener().port(), TestPki::get().collector()));
    ASSERT_TRUE(result.client) << result.client.error().message;
    ASSERT_TRUE(result.server) << result.server.error().message;
    ASSERT_NE(result.server.value(), nullptr);
    client_ = std::move(result.client).value();
    server_ = std::move(result.server).value();
  }

  [[nodiscard]] Listener& listener() const { return *listener_; }
  [[nodiscard]] Connection& client() const { return *client_; }
  [[nodiscard]] Connection& server() const { return *server_; }

 private:
  std::unique_ptr<Listener> listener_;
  std::unique_ptr<Connection> client_;
  std::unique_ptr<Connection> server_;
};

TEST_F(TlsConnectionTest, MutualHandshakeEstablishesBothIdentities) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  EXPECT_EQ(server().peer_identity(), kCollectorId);
  EXPECT_EQ(client().peer_identity(), "localhost");
}

TEST_F(TlsConnectionTest, EachCollectorCertificateCarriesItsOwnIdentity) {
  auto result = attempt(
      listener(), client_options(listener().port(), TestPki::get().collector(kSecondCollectorId)));
  ASSERT_TRUE(result.client) << result.client.error().message;
  ASSERT_TRUE(result.server) << result.server.error().message;
  EXPECT_EQ(result.server.value()->peer_identity(), kSecondCollectorId);
}

/// The digest computed another way: from the public key information as the certificate has it.
std::string key_digest_of(const std::string& certificate_file) {
  const std::unique_ptr<std::FILE, int (*)(std::FILE*)> file(
      std::fopen(certificate_file.c_str(), "r"), &std::fclose);
  if (file == nullptr) {
    return "no file";
  }
  const std::unique_ptr<X509, void (*)(X509*)> certificate(
      PEM_read_X509(file.get(), nullptr, nullptr, nullptr), &X509_free);
  if (certificate == nullptr) {
    return "no certificate";
  }
  unsigned char* bytes = nullptr;
  const int length = i2d_X509_PUBKEY(X509_get_X509_PUBKEY(certificate.get()), &bytes);
  if (length <= 0) {
    return "no key";
  }
  std::array<unsigned char, SHA256_DIGEST_LENGTH> digest{};
  SHA256(bytes, static_cast<std::size_t>(length), digest.data());
  OPENSSL_free(bytes);
  std::ostringstream text;
  for (const unsigned value : digest) {
    text << std::hex << std::setw(2) << std::setfill('0') << value;
  }
  return text.str();
}

TEST_F(TlsConnectionTest, TheReceiverLearnsWhichKeyTheCollectorHolds) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  const auto certificate = TestPki::get().collector().certificate.string();
  EXPECT_EQ(server().peer_key_sha256(), key_digest_of(certificate));
  EXPECT_EQ(server().peer_key_sha256().size(), 64U);
  EXPECT_EQ(client().peer_key_sha256(), "");
  const auto enrolled = certificate_key_sha256(certificate);
  ASSERT_TRUE(enrolled) << enrolled.error().message;
  EXPECT_EQ(server().peer_key_sha256(), enrolled.value());
}

TEST_F(TlsConnectionTest, TwoCertificatesOfOneCollectorDifferInTheirKey) {
  // Another authority, because the keys of a development authority are never written.
  const TemporaryDirectory root;
  dev_pki::Options options;
  options.output_directory = root.path() / "pki";
  options.collector_ids = {std::string(kCollectorId)};
  options.negative_fixtures = false;
  const auto generated = dev_pki::generate(options);
  ASSERT_TRUE(generated) << generated.error().message;
  auto other_server = server_options(dev_pki::pair(options.output_directory, dev_pki::kReceiver));
  other_server.ca_file = (options.output_directory / "ca.crt").string();
  const auto other_listener = make_listener(other_server);
  ASSERT_TRUE(other_listener) << other_listener.error().message;
  auto other_client = client_options(
      other_listener.value()->port(),
      dev_pki::pair(options.output_directory, dev_pki::collector_name(kCollectorId)));
  other_client.ca_file = other_server.ca_file;
  const auto other = attempt(*other_listener.value(), other_client);
  ASSERT_TRUE(other.server) << other.server.error().message;

  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  EXPECT_EQ(server().peer_identity(), other.server.value()->peer_identity());
  EXPECT_NE(server().peer_key_sha256(), other.server.value()->peer_key_sha256());
  EXPECT_EQ(other.server.value()->peer_key_sha256().size(), 64U);
}

TEST(CertificateKeyTest, AFileWithoutACertificateHasNoKey) {
  const TestPki& pki = TestPki::get();
  for (const auto& path : {pki.collector().key.string(), std::string("/no/such/file.crt")}) {
    const auto digest = certificate_key_sha256(path);
    ASSERT_FALSE(digest) << path;
    EXPECT_EQ(digest.error().code, ConnectionErrorCode::configuration);
  }
}

TEST_F(TlsConnectionTest, IpLiteralServerNameIsCheckedAgainstTheIpAddressSan) {
  auto result = attempt(listener(),
                        client_options(listener().port(), TestPki::get().collector(), "127.0.0.1"));
  ASSERT_TRUE(result.client) << result.client.error().message;
  ASSERT_TRUE(result.server) << result.server.error().message;
  EXPECT_EQ(result.client.value()->peer_identity(), "127.0.0.1");
}

TEST_F(TlsConnectionTest, DataFlowsInBothDirectionsAtOnceIncludingOneMebibyte) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  const auto upload = pattern(kMebibyte, 7);
  const auto download = pattern(kMebibyte, 91);
  // One reader thread and one writer thread per connection, all four at the same time.
  auto server_reads =
      std::async(std::launch::async, [&] { return read_exactly(server(), upload.size(), 20s); });
  auto client_reads =
      std::async(std::launch::async, [&] { return read_exactly(client(), download.size(), 20s); });
  auto server_writes =
      std::async(std::launch::async, [&] { return server().write_all(download, 20s); });
  auto client_wrote = client().write_all(upload, 20s);
  ASSERT_TRUE(client_wrote) << client_wrote.error().message;
  auto server_wrote = server_writes.get();
  ASSERT_TRUE(server_wrote) << server_wrote.error().message;
  auto received_upload = server_reads.get();
  ASSERT_TRUE(received_upload) << received_upload.error().message;
  EXPECT_EQ(received_upload.value(), upload);
  auto received_download = client_reads.get();
  ASSERT_TRUE(received_download) << received_download.error().message;
  EXPECT_EQ(received_download.value(), download);
}

TEST_F(TlsConnectionTest, SmallMessagesKeepTheirOrder) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  std::vector<std::uint8_t> sent;
  for (std::uint8_t index = 0; index < 50; ++index) {
    const std::array<std::uint8_t, 3> message{index, static_cast<std::uint8_t>(index + 1), 0xA5};
    ASSERT_TRUE(client().write_all(message, kTestTimeout));
    sent.insert(sent.end(), message.begin(), message.end());
  }
  auto received = read_exactly(server(), sent.size(), kTestTimeout);
  ASSERT_TRUE(received) << received.error().message;
  EXPECT_EQ(received.value(), sent);
}

TEST_F(TlsConnectionTest, ReadTimeoutReturnsZeroBytes) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  std::array<std::uint8_t, 16> buffer{};
  const auto started = std::chrono::steady_clock::now();
  auto read = client().read_some(buffer, 100ms);
  const auto elapsed = std::chrono::steady_clock::now() - started;
  ASSERT_TRUE(read) << read.error().message;
  EXPECT_EQ(read.value(), 0U);
  EXPECT_GE(elapsed, 90ms);
  EXPECT_LT(elapsed, 3s);
  // The connection stays usable after a read timeout.
  const std::array<std::uint8_t, 2> ping{1, 2};
  ASSERT_TRUE(server().write_all(ping, kTestTimeout));
  auto data = read_exactly(client(), ping.size(), kTestTimeout);
  ASSERT_TRUE(data) << data.error().message;
}

TEST_F(TlsConnectionTest, PeerCloseNotifyIsReportedAsClosedAfterTheData) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  const std::array<std::uint8_t, 4> last{9, 8, 7, 6};
  ASSERT_TRUE(server().write_all(last, kTestTimeout));
  server().close();
  auto data = read_exactly(client(), last.size(), kTestTimeout);
  ASSERT_TRUE(data) << data.error().message;
  std::array<std::uint8_t, 8> buffer{};
  auto read = client().read_some(buffer, kTestTimeout);
  ASSERT_FALSE(read);
  EXPECT_EQ(read.error().code, ConnectionErrorCode::closed) << read.error().message;
  EXPECT_NE(read.error().message.find("close_notify"), std::string::npos);
  auto again = client().read_some(buffer, kTestTimeout);
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, ConnectionErrorCode::closed);
}

TEST_F(TlsConnectionTest, PeerEndOfStreamWithoutCloseNotifyIsReportedAsClosed) {
  const auto collector = TestPki::get().collector();
  RawTlsClient raw(listener().port(), TLS1_3_VERSION, &collector);
  auto accepted = accept_async(listener());
  ASSERT_EQ(raw.handshake(), 1);
  auto server = accepted.get();
  ASSERT_TRUE(server) << server.error().message;
  ASSERT_NE(server.value(), nullptr);
  raw.abort();
  std::array<std::uint8_t, 8> buffer{};
  auto read = server.value()->read_some(buffer, kTestTimeout);
  ASSERT_FALSE(read);
  EXPECT_EQ(read.error().code, ConnectionErrorCode::closed) << read.error().message;
  EXPECT_NE(read.error().message.find("without"), std::string::npos) << read.error().message;
}

TEST_F(TlsConnectionTest, CloseFromAnotherThreadWakesABlockedReader) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  auto reader = std::async(std::launch::async, [&] {
    std::array<std::uint8_t, 16> buffer{};
    return client().read_some(buffer, 30s);
  });
  std::this_thread::sleep_for(100ms);
  const auto started = std::chrono::steady_clock::now();
  client().close();
  ASSERT_EQ(reader.wait_for(5s), std::future_status::ready);
  EXPECT_LT(std::chrono::steady_clock::now() - started, 2s);
  auto read = reader.get();
  ASSERT_FALSE(read);
  EXPECT_EQ(read.error().code, ConnectionErrorCode::shut_down) << read.error().message;
}

TEST_F(TlsConnectionTest, CloseFromAnotherThreadWakesABlockedWriter) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  // The receiver never reads, so the socket buffers fill and the writer waits.
  const auto big = pattern(64 * kMebibyte, 3);
  auto writer = std::async(std::launch::async, [&] { return client().write_all(big, 30s); });
  std::this_thread::sleep_for(200ms);
  client().close();
  ASSERT_EQ(writer.wait_for(5s), std::future_status::ready);
  auto written = writer.get();
  ASSERT_FALSE(written);
  EXPECT_EQ(written.error().code, ConnectionErrorCode::shut_down) << written.error().message;
}

TEST_F(TlsConnectionTest, CloseIsIdempotentAndLaterCallsFailWithShutDown) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  client().close();
  client().close();
  std::array<std::uint8_t, 4> buffer{};
  auto read = client().read_some(buffer, 10ms);
  ASSERT_FALSE(read);
  EXPECT_EQ(read.error().code, ConnectionErrorCode::shut_down);
  auto written = client().write_all(buffer, 10ms);
  ASSERT_FALSE(written);
  EXPECT_EQ(written.error().code, ConnectionErrorCode::shut_down);
  EXPECT_EQ(client().peer_identity(), "localhost");
}

TEST_F(TlsConnectionTest, WriteThatCannotFinishTimesOutAndLeavesTheConnectionUnusable) {
  connect_pair();
  ASSERT_FALSE(HasFatalFailure());
  const auto big = pattern(64 * kMebibyte, 5);
  const auto started = std::chrono::steady_clock::now();
  auto written = client().write_all(big, 300ms);
  EXPECT_LT(std::chrono::steady_clock::now() - started, 3s);
  ASSERT_FALSE(written);
  EXPECT_EQ(written.error().code, ConnectionErrorCode::timed_out) << written.error().message;
  const std::array<std::uint8_t, 1> more{1};
  auto again = client().write_all(more, 10ms);
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, ConnectionErrorCode::timed_out);
}

TEST(TlsListenerTest, ReportsTheEphemeralPortItBound) {
  auto listener = make_listener(server_options(TestPki::get().receiver()));
  ASSERT_TRUE(listener) << listener.error().message;
  EXPECT_NE(listener.value()->port(), 0);
}

TEST(TlsListenerTest, AcceptWithoutAConnectionReturnsNullAfterTheTimeout) {
  auto listener = make_listener(server_options(TestPki::get().receiver()));
  ASSERT_TRUE(listener) << listener.error().message;
  const auto started = std::chrono::steady_clock::now();
  auto accepted = listener.value()->accept(100ms);
  EXPECT_GE(std::chrono::steady_clock::now() - started, 90ms);
  ASSERT_TRUE(accepted) << accepted.error().message;
  EXPECT_EQ(accepted.value(), nullptr);
}

TEST(TlsListenerTest, CloseFromAnotherThreadWakesABlockedAccept) {
  auto listener = make_listener(server_options(TestPki::get().receiver()));
  ASSERT_TRUE(listener) << listener.error().message;
  auto accepted = accept_async(*listener.value(), 30s);
  std::this_thread::sleep_for(100ms);
  listener.value()->close();
  listener.value()->close();
  ASSERT_EQ(accepted.wait_for(5s), std::future_status::ready);
  auto result = accepted.get();
  ASSERT_FALSE(result);
  EXPECT_EQ(result.error().code, ConnectionErrorCode::shut_down);
}

TEST(TlsListenerTest, ClientThatNeverSpeaksTimesOutAndTheListenerStaysUsable) {
  auto options = server_options(TestPki::get().receiver());
  options.handshake_timeout = 200ms;
  auto listener = make_listener(options);
  ASSERT_TRUE(listener) << listener.error().message;
  {
    const SilentTcpClient silent(listener.value()->port());
    auto accepted = listener.value()->accept(kTestTimeout);
    ASSERT_FALSE(accepted);
    EXPECT_EQ(accepted.error().code, ConnectionErrorCode::timed_out) << accepted.error().message;
  }
  auto result = attempt(*listener.value(),
                        client_options(listener.value()->port(), TestPki::get().collector()));
  ASSERT_TRUE(result.client) << result.client.error().message;
  ASSERT_TRUE(result.server) << result.server.error().message;
  EXPECT_EQ(result.server.value()->peer_identity(), kCollectorId);
}

TEST(TlsConnectorTest, ReceiverThatNeverAnswersTimesOutTheHandshake) {
  const SilentTcpListener silent;
  auto options = client_options(silent.port(), TestPki::get().collector());
  options.handshake_timeout = 200ms;
  auto connector = make_connector(options);
  ASSERT_TRUE(connector) << connector.error().message;
  const auto started = std::chrono::steady_clock::now();
  auto connected = connector.value()->connect(kTestTimeout);
  EXPECT_LT(std::chrono::steady_clock::now() - started, 3s);
  ASSERT_FALSE(connected);
  EXPECT_EQ(connected.error().code, ConnectionErrorCode::timed_out) << connected.error().message;
}

TEST(TlsConnectorTest, ConnectBoundsTheWholeCallByItsTimeout) {
  const SilentTcpListener silent;
  auto connector = make_connector(client_options(silent.port(), TestPki::get().collector()));
  ASSERT_TRUE(connector) << connector.error().message;
  const auto started = std::chrono::steady_clock::now();
  auto connected = connector.value()->connect(150ms);
  EXPECT_LT(std::chrono::steady_clock::now() - started, 3s);
  ASSERT_FALSE(connected);
  EXPECT_EQ(connected.error().code, ConnectionErrorCode::timed_out);
}

TEST(TlsConnectorTest, NobodyListeningIsANetworkError) {
  std::uint16_t port = 0;
  {
    auto listener = make_listener(server_options(TestPki::get().receiver()));
    ASSERT_TRUE(listener) << listener.error().message;
    port = listener.value()->port();
  }
  auto connector = make_connector(client_options(port, TestPki::get().collector()));
  ASSERT_TRUE(connector) << connector.error().message;
  auto connected = connector.value()->connect(kTestTimeout);
  ASSERT_FALSE(connected);
  EXPECT_EQ(connected.error().code, ConnectionErrorCode::network) << connected.error().message;
}

}  // namespace
}  // namespace agentforge::sensor::tls::testing
