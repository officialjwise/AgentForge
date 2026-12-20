#pragma once

// Shared fixtures of the TLS tests: temporary directories, the development PKI every test uses,
// loopback connection helpers and a raw OpenSSL client for handshakes make_connector refuses to
// make. Everything runs on 127.0.0.1 and writes only below fresh temporary directories.

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <future>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#include <openssl/ssl.h>

#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/tls/dev_pki.hpp"
#include "agentforge/sensor/tls/tls.hpp"
#include "agentforge/sensor/transport/connection.hpp"

namespace agentforge::sensor::tls::testing {

using namespace std::chrono_literals;

inline constexpr std::string_view kCollectorId = "test-collector";
inline constexpr std::string_view kSecondCollectorId = "second-collector";
inline constexpr std::string_view kOtherCollectorId = "other-collector";
inline constexpr std::chrono::milliseconds kTestTimeout{5000};

using ConnectionResult = Result<std::unique_ptr<transport::Connection>, transport::ConnectionError>;

/// A fresh directory (mode 0700) under the system temporary directory, removed with its contents.
class TemporaryDirectory {
 public:
  TemporaryDirectory();
  ~TemporaryDirectory();
  TemporaryDirectory(const TemporaryDirectory&) = delete;
  TemporaryDirectory& operator=(const TemporaryDirectory&) = delete;
  TemporaryDirectory(TemporaryDirectory&&) = delete;
  TemporaryDirectory& operator=(TemporaryDirectory&&) = delete;

  [[nodiscard]] const std::filesystem::path& path() const noexcept { return path_; }

 private:
  std::filesystem::path path_;
};

/// The development PKI of this test binary, generated once on first use (collectors kCollectorId
/// and kSecondCollectorId, other collector kOtherCollectorId, negative fixtures included).
class TestPki {
 public:
  static const TestPki& get();

  [[nodiscard]] const std::filesystem::path& directory() const noexcept { return directory_; }
  [[nodiscard]] std::string ca() const;
  [[nodiscard]] std::string other_ca() const;
  [[nodiscard]] dev_pki::Pair receiver() const;
  [[nodiscard]] dev_pki::Pair collector(std::string_view id = kCollectorId) const;
  [[nodiscard]] dev_pki::Pair negative(std::string_view name) const;

  TestPki(const TestPki&) = delete;
  TestPki& operator=(const TestPki&) = delete;
  TestPki(TestPki&&) = delete;
  TestPki& operator=(TestPki&&) = delete;
  ~TestPki() = default;

 private:
  TestPki();

  TemporaryDirectory root_;
  std::filesystem::path directory_;
};

/// A loopback receiver on an ephemeral port presenting `receiver`, trusting the test CA.
[[nodiscard]] ServerOptions server_options(const dev_pki::Pair& receiver);
/// A collector presenting `collector`, trusting the test CA, expecting `server_name`.
[[nodiscard]] ClientOptions client_options(std::uint16_t port, const dev_pki::Pair& collector,
                                           std::string server_name = "localhost");

/// listener.accept(timeout) on another thread.
[[nodiscard]] std::future<ConnectionResult> accept_async(
    transport::Listener& listener, std::chrono::milliseconds timeout = kTestTimeout);

/// One connection attempt: the collector side and the receiver side of it.
struct Attempt {
  ConnectionResult client;
  ConnectionResult server;
};
/// Connects with `options` to `listener` while it accepts on another thread. make_connector must
/// accept `options` (the test fails otherwise).
[[nodiscard]] Attempt attempt(transport::Listener& listener, const ClientOptions& options);

/// True when the collector side was refused: either connect() failed with `code`, or (TLS 1.3,
/// where the collector finishes first) the first read fails with `code`.
[[nodiscard]] bool collector_refused(ConnectionResult& client, transport::ConnectionErrorCode code);

[[nodiscard]] std::vector<std::uint8_t> pattern(std::size_t size, std::uint8_t seed);

/// Reads exactly `size` bytes within `timeout`.
[[nodiscard]] Result<std::vector<std::uint8_t>, transport::ConnectionError> read_exactly(
    transport::Connection& connection, std::size_t size, std::chrono::milliseconds timeout);

/// chmod(2) with POSIX mode bits such as 0644 (std::filesystem::perms has no enumerator for most
/// combinations).
void set_mode(const std::filesystem::path& path, unsigned mode);

/// A copy of `source` named `name` in `directory`, with POSIX mode bits `mode`.
[[nodiscard]] std::string copy_with_mode(const std::filesystem::path& source,
                                         const std::filesystem::path& directory,
                                         std::string_view name, unsigned mode);

/// A blocking TLS client built directly on OpenSSL with verification on (the test CA and the
/// name "localhost"), for handshakes make_connector refuses to make: without a client certificate,
/// or offering at most TLS 1.2. Socket timeouts bound every call to a few seconds.
class RawTlsClient {
 public:
  RawTlsClient(std::uint16_t port, int max_version, const dev_pki::Pair* certificate);
  ~RawTlsClient();
  RawTlsClient(const RawTlsClient&) = delete;
  RawTlsClient& operator=(const RawTlsClient&) = delete;
  RawTlsClient(RawTlsClient&&) = delete;
  RawTlsClient& operator=(RawTlsClient&&) = delete;

  /// SSL_connect: 1 on success.
  int handshake();
  /// SSL_read of one byte: > 0 for data, <= 0 for failure or close.
  int read_one();
  /// Closes the TCP connection without TLS close_notify.
  void abort();

 private:
  int fd_{-1};
  SSL_CTX* context_{nullptr};
  SSL* ssl_{nullptr};
};

/// A plain TCP socket connected to 127.0.0.1:port that sends nothing.
class SilentTcpClient {
 public:
  explicit SilentTcpClient(std::uint16_t port);
  ~SilentTcpClient();
  SilentTcpClient(const SilentTcpClient&) = delete;
  SilentTcpClient& operator=(const SilentTcpClient&) = delete;
  SilentTcpClient(SilentTcpClient&&) = delete;
  SilentTcpClient& operator=(SilentTcpClient&&) = delete;

 private:
  int fd_{-1};
};

/// A plain TCP listener on 127.0.0.1 that never accepts or answers: the kernel completes TCP
/// connections into its backlog, so a TLS client's handshake gets no reply.
class SilentTcpListener {
 public:
  SilentTcpListener();
  ~SilentTcpListener();
  SilentTcpListener(const SilentTcpListener&) = delete;
  SilentTcpListener& operator=(const SilentTcpListener&) = delete;
  SilentTcpListener(SilentTcpListener&&) = delete;
  SilentTcpListener& operator=(SilentTcpListener&&) = delete;

  [[nodiscard]] std::uint16_t port() const noexcept { return port_; }

 private:
  int fd_{-1};
  std::uint16_t port_{0};
};

}  // namespace agentforge::sensor::tls::testing
