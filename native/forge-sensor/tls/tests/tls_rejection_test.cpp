// TLS handshakes that must fail, and configurations that must be refused (Phase 1D, ADR-0023
// decision 3): untrusted CAs on either side, expired and not-yet-valid certificates, certificates
// made for the other side, missing or malformed collector identities, a server name mismatch,
// TLS 1.2, unsafe key files and non-loopback binds. There is no switch that turns verification off;
// the last tests show the ways one might try.

#include <array>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <utility>

#include <gtest/gtest.h>
#include <openssl/bio.h>
#include <openssl/evp.h>
#include <openssl/pem.h>

#include "tls_test_support.hpp"

namespace agentforge::sensor::tls::testing {
namespace {

namespace fs = std::filesystem;
using transport::ConnectionErrorCode;
using transport::Listener;

std::unique_ptr<Listener> listen_with(const dev_pki::Pair& receiver) {
  auto listener = make_listener(server_options(receiver));
  if (!listener) {
    ADD_FAILURE() << listener.error().message;
    return nullptr;
  }
  return std::move(listener).value();
}

bool contains(const std::string& text, std::string_view part) {
  return text.find(part) != std::string::npos;
}

// --- The collector verifies the receiver ------------------------------------------------------

TEST(TlsRejectionTest, CollectorRejectsAReceiverItsCaDidNotSign) {
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  auto options = client_options(listener->port(), TestPki::get().collector());
  options.ca_file = TestPki::get().other_ca();
  auto result = attempt(*listener, options);
  ASSERT_FALSE(result.client);
  EXPECT_EQ(result.client.error().code, ConnectionErrorCode::tls) << result.client.error().message;
  EXPECT_TRUE(contains(result.client.error().message, "did not verify"))
      << result.client.error().message;
  ASSERT_FALSE(result.server);
  EXPECT_EQ(result.server.error().code, ConnectionErrorCode::tls) << result.server.error().message;
}

TEST(TlsRejectionTest, CollectorRejectsANotYetValidReceiver) {
  auto listener = listen_with(TestPki::get().negative(dev_pki::kReceiverNotYetValid));
  ASSERT_NE(listener, nullptr);
  auto result = attempt(*listener, client_options(listener->port(), TestPki::get().collector()));
  ASSERT_FALSE(result.client);
  EXPECT_EQ(result.client.error().code, ConnectionErrorCode::tls);
  EXPECT_TRUE(contains(result.client.error().message, "not yet valid"))
      << result.client.error().message;
  EXPECT_FALSE(result.server);
}

TEST(TlsRejectionTest, CollectorRejectsAReceiverCertificateForAnotherName) {
  auto listener = listen_with(TestPki::get().negative(dev_pki::kReceiverWrongName));
  ASSERT_NE(listener, nullptr);
  auto result = attempt(*listener, client_options(listener->port(), TestPki::get().collector()));
  ASSERT_FALSE(result.client);
  EXPECT_EQ(result.client.error().code, ConnectionErrorCode::identity)
      << result.client.error().message;
  EXPECT_TRUE(contains(result.client.error().message, "localhost"))
      << result.client.error().message;
  EXPECT_FALSE(result.server);
}

TEST(TlsRejectionTest, CollectorRejectsAReceiverWithoutTheExpectedIpAddress) {
  auto listener = listen_with(TestPki::get().negative(dev_pki::kReceiverWrongName));
  ASSERT_NE(listener, nullptr);
  auto result =
      attempt(*listener, client_options(listener->port(), TestPki::get().collector(), "127.0.0.1"));
  ASSERT_FALSE(result.client);
  EXPECT_EQ(result.client.error().code, ConnectionErrorCode::identity)
      << result.client.error().message;
}

TEST(TlsRejectionTest, CollectorExpectingAnotherNameRejectsTheRegularReceiver) {
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  auto result = attempt(*listener, client_options(listener->port(), TestPki::get().collector(),
                                                  std::string(dev_pki::kWrongServerName)));
  ASSERT_FALSE(result.client);
  EXPECT_EQ(result.client.error().code, ConnectionErrorCode::identity)
      << result.client.error().message;
}

TEST(TlsRejectionTest, CollectorRejectsAReceiverPresentingAClientCertificate) {
  // A collector's certificate (extended key usage clientAuth only) cannot act as a receiver's.
  auto listener = listen_with(TestPki::get().collector());
  ASSERT_NE(listener, nullptr);
  auto result = attempt(*listener, client_options(listener->port(), TestPki::get().collector()));
  ASSERT_FALSE(result.client);
  EXPECT_EQ(result.client.error().code, ConnectionErrorCode::tls) << result.client.error().message;
  EXPECT_TRUE(contains(result.client.error().message, "purpose")) << result.client.error().message;
  EXPECT_FALSE(result.server);
}

// --- The receiver verifies the collector ------------------------------------------------------

TEST(TlsRejectionTest, ReceiverRejectsACollectorItsCaDidNotSign) {
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  auto result = attempt(
      *listener,
      client_options(listener->port(), TestPki::get().negative(dev_pki::kCollectorOtherCa)));
  ASSERT_FALSE(result.server);
  EXPECT_EQ(result.server.error().code, ConnectionErrorCode::tls) << result.server.error().message;
  EXPECT_TRUE(contains(result.server.error().message, "did not verify"))
      << result.server.error().message;
  EXPECT_TRUE(collector_refused(result.client, ConnectionErrorCode::tls));
}

TEST(TlsRejectionTest, ReceiverRejectsAnExpiredCollector) {
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  auto result = attempt(
      *listener,
      client_options(listener->port(), TestPki::get().negative(dev_pki::kCollectorExpired)));
  ASSERT_FALSE(result.server);
  EXPECT_EQ(result.server.error().code, ConnectionErrorCode::tls);
  EXPECT_TRUE(contains(result.server.error().message, "expired")) << result.server.error().message;
  EXPECT_TRUE(collector_refused(result.client, ConnectionErrorCode::tls));
}

TEST(TlsRejectionTest, ReceiverRejectsANotYetValidCollector) {
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  auto result = attempt(
      *listener,
      client_options(listener->port(), TestPki::get().negative(dev_pki::kCollectorNotYetValid)));
  ASSERT_FALSE(result.server);
  EXPECT_EQ(result.server.error().code, ConnectionErrorCode::tls);
  EXPECT_TRUE(contains(result.server.error().message, "not yet valid"))
      << result.server.error().message;
  EXPECT_TRUE(collector_refused(result.client, ConnectionErrorCode::tls));
}

TEST(TlsRejectionTest, ReceiverRejectsACollectorPresentingAServerCertificate) {
  // The receiver's certificate (extended key usage serverAuth only) cannot act as a collector's.
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  auto result = attempt(*listener, client_options(listener->port(), TestPki::get().receiver()));
  ASSERT_FALSE(result.server);
  EXPECT_EQ(result.server.error().code, ConnectionErrorCode::tls) << result.server.error().message;
  EXPECT_TRUE(contains(result.server.error().message, "purpose")) << result.server.error().message;
  EXPECT_TRUE(collector_refused(result.client, ConnectionErrorCode::tls));
}

TEST(TlsRejectionTest, ReceiverRequiresAClientCertificate) {
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  RawTlsClient raw(listener->port(), TLS1_3_VERSION, nullptr);
  auto accepted = accept_async(*listener);
  // TLS 1.3: the client finishes its side before the receiver checks for a certificate.
  const int handshake = raw.handshake();
  auto server = accepted.get();
  ASSERT_FALSE(server);
  EXPECT_EQ(server.error().code, ConnectionErrorCode::tls) << server.error().message;
  EXPECT_TRUE(handshake != 1 || raw.read_one() <= 0);
}

TEST(TlsRejectionTest, ReceiverRejectsACertificateWithoutACollectorUri) {
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  auto result =
      attempt(*listener,
              client_options(listener->port(), TestPki::get().negative(dev_pki::kCollectorNoUri)));
  ASSERT_FALSE(result.server);
  EXPECT_EQ(result.server.error().code, ConnectionErrorCode::identity)
      << result.server.error().message;
  EXPECT_TRUE(contains(result.server.error().message, "exactly one URI"))
      << result.server.error().message;
  // The refusal happens inside the handshake, so the collector receives a TLS alert.
  EXPECT_TRUE(collector_refused(result.client, ConnectionErrorCode::tls));
}

TEST(TlsRejectionTest, ReceiverRejectsACertificateWithTwoUris) {
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  auto result = attempt(
      *listener,
      client_options(listener->port(), TestPki::get().negative(dev_pki::kCollectorTwoUris)));
  ASSERT_FALSE(result.server);
  EXPECT_EQ(result.server.error().code, ConnectionErrorCode::identity)
      << result.server.error().message;
  EXPECT_TRUE(contains(result.server.error().message, "carries 2"))
      << result.server.error().message;
  EXPECT_TRUE(collector_refused(result.client, ConnectionErrorCode::tls));
}

TEST(TlsRejectionTest, ReceiverReportsTheIdentityTheCertificateNames) {
  // TLS accepts any well-formed collector identity; matching it against the collector the session
  // claims to be is the receiver session's job, which reads it from peer_identity().
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  auto result = attempt(
      *listener,
      client_options(listener->port(), TestPki::get().negative(dev_pki::kCollectorOtherId)));
  ASSERT_TRUE(result.server) << result.server.error().message;
  EXPECT_EQ(result.server.value()->peer_identity(), kOtherCollectorId);
}

TEST(TlsRejectionTest, ReceiverRefusesAClientOfferingAtMostTls12) {
  auto listener = listen_with(TestPki::get().receiver());
  ASSERT_NE(listener, nullptr);
  const auto collector = TestPki::get().collector();
  RawTlsClient raw(listener->port(), TLS1_2_VERSION, &collector);
  auto accepted = accept_async(*listener);
  EXPECT_NE(raw.handshake(), 1);
  auto server = accepted.get();
  ASSERT_FALSE(server);
  EXPECT_EQ(server.error().code, ConnectionErrorCode::tls) << server.error().message;
}

// --- Configuration ----------------------------------------------------------------------------

class TlsConfigurationTest : public ::testing::Test {
 protected:
  [[nodiscard]] const fs::path& scratch() const { return scratch_.path(); }

 private:
  TemporaryDirectory scratch_;
};

TEST_F(TlsConfigurationTest, KeyFilesReadableByGroupOrOthersAreRefusedOnBothSides) {
  const auto receiver = TestPki::get().receiver();
  for (const unsigned mode : {0644U, 0640U, 0604U}) {
    auto server = server_options(receiver);
    server.key_file = copy_with_mode(receiver.key, scratch(), "receiver.key", mode);
    auto listener = make_listener(server);
    ASSERT_FALSE(listener);
    EXPECT_EQ(listener.error().code, ConnectionErrorCode::configuration);
    EXPECT_TRUE(contains(listener.error().message, "0600")) << listener.error().message;

    const auto collector = TestPki::get().collector();
    auto client = client_options(4000, collector);
    client.key_file = copy_with_mode(collector.key, scratch(), "collector.key", mode);
    auto connector = make_connector(client);
    ASSERT_FALSE(connector);
    EXPECT_EQ(connector.error().code, ConnectionErrorCode::configuration);
  }
  // The same key with mode 0600 is accepted.
  auto client = client_options(4000, TestPki::get().collector());
  client.key_file =
      copy_with_mode(TestPki::get().collector().key, scratch(), "collector.key", 0600U);
  EXPECT_TRUE(make_connector(client));
}

TEST_F(TlsConfigurationTest, UnusableFilesAreRefused) {
  const auto collector = TestPki::get().collector();
  {
    auto client = client_options(4000, collector);
    client.key_file = (scratch() / "missing.key").string();
    auto connector = make_connector(client);
    ASSERT_FALSE(connector);
    EXPECT_EQ(connector.error().code, ConnectionErrorCode::configuration);
  }
  {
    auto client = client_options(4000, collector);
    client.certificate_file = TestPki::get().receiver().certificate.string();
    auto connector = make_connector(client);
    ASSERT_FALSE(connector);
    EXPECT_EQ(connector.error().code, ConnectionErrorCode::configuration);
    EXPECT_TRUE(contains(connector.error().message, "mismatch")) << connector.error().message;
  }
  {
    const fs::path garbage = scratch() / "garbage.crt";
    std::ofstream(garbage)
        << "-----BEGIN CERTIFICATE-----\nnot base64\n-----END CERTIFICATE-----\n";
    auto client = client_options(4000, collector);
    client.certificate_file = garbage.string();
    auto connector = make_connector(client);
    ASSERT_FALSE(connector);
    EXPECT_EQ(connector.error().code, ConnectionErrorCode::configuration);
    auto server = server_options(TestPki::get().receiver());
    server.ca_file = garbage.string();
    auto listener = make_listener(server);
    ASSERT_FALSE(listener);
    EXPECT_EQ(listener.error().code, ConnectionErrorCode::configuration);
  }
}

TEST_F(TlsConfigurationTest, EncryptedKeyIsRefusedWithoutAPrompt) {
  const auto collector = TestPki::get().collector();
  BIO* in = BIO_new_file(collector.key.c_str(), "r");
  ASSERT_NE(in, nullptr);
  EVP_PKEY* key = PEM_read_bio_PrivateKey(in, nullptr, nullptr, nullptr);
  BIO_free(in);
  ASSERT_NE(key, nullptr);
  const fs::path encrypted = scratch() / "encrypted.key";
  BIO* out = BIO_new_file(encrypted.c_str(), "w");
  ASSERT_NE(out, nullptr);
  std::array<char, 9> passphrase{'t', 'e', 's', 't', '-', 'o', 'n', 'l', 'y'};
  const int written =
      PEM_write_bio_PKCS8PrivateKey(out, key, EVP_aes_256_cbc(), passphrase.data(),
                                    static_cast<int>(passphrase.size()), nullptr, nullptr);
  BIO_free(out);
  EVP_PKEY_free(key);
  ASSERT_EQ(written, 1);
  set_mode(encrypted, 0600U);
  auto client = client_options(4000, collector);
  client.key_file = encrypted.string();
  auto connector = make_connector(client);
  ASSERT_FALSE(connector);
  EXPECT_EQ(connector.error().code, ConnectionErrorCode::configuration);
}

TEST_F(TlsConfigurationTest, TheReceiverBindsOnlyLoopbackLiterals) {
  for (const char* address :
       {"0.0.0.0", "::", "192.0.2.1", "10.0.0.1", "localhost", "", "127.0.0"}) {
    auto server = server_options(TestPki::get().receiver());
    server.bind_address = address;
    auto listener = make_listener(server);
    ASSERT_FALSE(listener) << address;
    EXPECT_EQ(listener.error().code, ConnectionErrorCode::configuration) << address;
  }
  auto server = server_options(TestPki::get().receiver());
  server.bind_address = "127.0.0.1";
  EXPECT_TRUE(make_listener(server));
}

TEST_F(TlsConfigurationTest, IncompleteClientOptionsAreRefused) {
  const auto collector = TestPki::get().collector();
  auto no_host = client_options(4000, collector);
  no_host.host.clear();
  auto no_port = client_options(0, collector);
  auto no_timeout = client_options(4000, collector);
  no_timeout.handshake_timeout = std::chrono::milliseconds{0};
  for (const auto& options : {no_host, no_port, no_timeout}) {
    auto connector = make_connector(options);
    ASSERT_FALSE(connector);
    EXPECT_EQ(connector.error().code, ConnectionErrorCode::configuration);
  }
}

// --- No way around verification ---------------------------------------------------------------

TEST_F(TlsConfigurationTest, NoOptionSkipsPeerVerification) {
  const auto collector = TestPki::get().collector();
  // Without an expected server name the collector does not start: the name check cannot be off.
  auto unnamed = client_options(4000, collector, "");
  auto connector = make_connector(unnamed);
  ASSERT_FALSE(connector);
  EXPECT_EQ(connector.error().code, ConnectionErrorCode::configuration);
  // Without a CA file neither side starts: chain verification cannot be off.
  auto no_ca = client_options(4000, collector);
  no_ca.ca_file.clear();
  EXPECT_FALSE(make_connector(no_ca));
  auto server_no_ca = server_options(TestPki::get().receiver());
  server_no_ca.ca_file.clear();
  EXPECT_FALSE(make_listener(server_no_ca));
  // A CA file without certificates trusts nothing; it is refused rather than accepted as empty.
  const fs::path empty = scratch() / "empty.crt";
  std::ofstream(empty) << "";
  auto empty_ca = client_options(4000, collector);
  empty_ca.ca_file = empty.string();
  EXPECT_FALSE(make_connector(empty_ca));
  auto server_empty_ca = server_options(TestPki::get().receiver());
  server_empty_ca.ca_file = empty.string();
  EXPECT_FALSE(make_listener(server_empty_ca));
  // And a receiver that trusts only the other CA admits no collector of the regular CA: the
  // listener's verification is live, not configured away.
  auto server = server_options(TestPki::get().receiver());
  server.ca_file = TestPki::get().other_ca();
  auto listener = make_listener(server);
  ASSERT_TRUE(listener) << listener.error().message;
  auto result = attempt(*listener.value(), client_options(listener.value()->port(), collector));
  ASSERT_FALSE(result.server);
  EXPECT_EQ(result.server.error().code, ConnectionErrorCode::tls);
}

}  // namespace
}  // namespace agentforge::sensor::tls::testing
