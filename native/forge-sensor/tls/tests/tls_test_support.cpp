#include "tls_test_support.hpp"

#include <array>
#include <cerrno>
#include <cstdlib>
#include <stdexcept>
#include <string>
#include <system_error>
#include <utility>

#include <arpa/inet.h>
#include <netinet/in.h>
#include <openssl/err.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <unistd.h>

namespace agentforge::sensor::tls::testing {
namespace {

namespace fs = std::filesystem;

[[noreturn]] void fail_setup(const std::string& what) {
  throw std::runtime_error("test setup: " + what + ": " + std::generic_category().message(errno));
}

int loopback_socket(std::uint16_t port, bool listen) {
  const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0) {
    fail_setup("socket");
  }
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_port = htons(port);
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): the sockets API takes sockaddr*.
  auto* generic = reinterpret_cast<sockaddr*>(&address);
  if (listen) {
    if (::bind(fd, generic, sizeof(address)) != 0 || ::listen(fd, 4) != 0) {
      ::close(fd);
      fail_setup("bind/listen");
    }
  } else if (::connect(fd, generic, sizeof(address)) != 0) {
    ::close(fd);
    fail_setup("connect");
  }
  return fd;
}

}  // namespace

TemporaryDirectory::TemporaryDirectory() {
  std::string name = (fs::temp_directory_path() / "agentforge-tls-test-XXXXXX").string();
  if (::mkdtemp(name.data()) == nullptr) {
    fail_setup("mkdtemp");
  }
  path_ = name;
}

TemporaryDirectory::~TemporaryDirectory() {
  std::error_code ignored;
  fs::remove_all(path_, ignored);
}

const TestPki& TestPki::get() {
  static const TestPki pki;
  return pki;
}

TestPki::TestPki() : directory_(root_.path() / "pki") {
  dev_pki::Options options;
  options.output_directory = directory_;
  options.collector_ids = {std::string(kCollectorId), std::string(kSecondCollectorId)};
  options.other_collector_id = std::string(kOtherCollectorId);
  auto generated = dev_pki::generate(options);
  if (!generated) {
    throw std::runtime_error("test setup: dev_pki::generate: " + generated.error().message);
  }
}

std::string TestPki::ca() const {
  return dev_pki::pair(directory_, dev_pki::kCa).certificate.string();
}

std::string TestPki::other_ca() const {
  return dev_pki::pair(directory_ / dev_pki::kNegativeDirectory, dev_pki::kOtherCa)
      .certificate.string();
}

dev_pki::Pair TestPki::receiver() const { return dev_pki::pair(directory_, dev_pki::kReceiver); }

dev_pki::Pair TestPki::collector(std::string_view id) const {
  return dev_pki::pair(directory_, dev_pki::collector_name(id));
}

dev_pki::Pair TestPki::negative(std::string_view name) const {
  return dev_pki::pair(directory_ / dev_pki::kNegativeDirectory, name);
}

ServerOptions server_options(const dev_pki::Pair& receiver) {
  ServerOptions options;
  options.ca_file = TestPki::get().ca();
  options.certificate_file = receiver.certificate.string();
  options.key_file = receiver.key.string();
  options.handshake_timeout = kTestTimeout;
  return options;
}

ClientOptions client_options(std::uint16_t port, const dev_pki::Pair& collector,
                             std::string server_name) {
  ClientOptions options;
  options.host = "127.0.0.1";
  options.port = port;
  options.server_name = std::move(server_name);
  options.ca_file = TestPki::get().ca();
  options.certificate_file = collector.certificate.string();
  options.key_file = collector.key.string();
  options.connect_timeout = kTestTimeout;
  options.handshake_timeout = kTestTimeout;
  return options;
}

std::future<ConnectionResult> accept_async(transport::Listener& listener,
                                           std::chrono::milliseconds timeout) {
  return std::async(std::launch::async, [&listener, timeout] { return listener.accept(timeout); });
}

Attempt attempt(transport::Listener& listener, const ClientOptions& options) {
  auto connector = make_connector(options);
  if (!connector) {
    throw std::runtime_error("make_connector: " + connector.error().message);
  }
  auto server = accept_async(listener);
  auto client = connector.value()->connect(kTestTimeout);
  return Attempt{std::move(client), server.get()};
}

bool collector_refused(ConnectionResult& client, transport::ConnectionErrorCode code) {
  if (!client) {
    return client.error().code == code;
  }
  std::array<std::uint8_t, 1> byte{};
  auto read = client.value()->read_some(byte, kTestTimeout);
  return !read && read.error().code == code;
}

std::vector<std::uint8_t> pattern(std::size_t size, std::uint8_t seed) {
  std::vector<std::uint8_t> bytes(size);
  for (std::size_t index = 0; index < size; ++index) {
    bytes[index] = static_cast<std::uint8_t>((index * 31U + seed) & 0xFFU);
  }
  return bytes;
}

Result<std::vector<std::uint8_t>, transport::ConnectionError> read_exactly(
    transport::Connection& connection, std::size_t size, std::chrono::milliseconds timeout) {
  using R = Result<std::vector<std::uint8_t>, transport::ConnectionError>;
  std::vector<std::uint8_t> bytes(size);
  std::size_t filled = 0;
  const auto deadline = std::chrono::steady_clock::now() + timeout;
  while (filled < size) {
    const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(
        deadline - std::chrono::steady_clock::now());
    if (left <= 0ms) {
      return R::failure(
          {transport::ConnectionErrorCode::timed_out, "read_exactly: not enough bytes in time"});
    }
    auto read = connection.read_some(std::span<std::uint8_t>(bytes).subspan(filled), left);
    if (!read) {
      return R::failure(std::move(read).error());
    }
    filled += read.value();
  }
  return R::success(std::move(bytes));
}

void set_mode(const fs::path& path, unsigned mode) {
  if (::chmod(path.c_str(), static_cast<mode_t>(mode)) != 0) {
    fail_setup("chmod " + path.string());
  }
}

std::string copy_with_mode(const fs::path& source, const fs::path& directory, std::string_view name,
                           unsigned mode) {
  const fs::path target = directory / name;
  fs::copy_file(source, target, fs::copy_options::overwrite_existing);
  set_mode(target, mode);
  return target.string();
}

RawTlsClient::RawTlsClient(std::uint16_t port, int max_version, const dev_pki::Pair* certificate)
    : fd_(loopback_socket(port, false)), context_(SSL_CTX_new(TLS_client_method())) {
  constexpr timeval kSocketTimeout{5, 0};
  static_cast<void>(
      ::setsockopt(fd_, SOL_SOCKET, SO_RCVTIMEO, &kSocketTimeout, sizeof(kSocketTimeout)));
  static_cast<void>(
      ::setsockopt(fd_, SOL_SOCKET, SO_SNDTIMEO, &kSocketTimeout, sizeof(kSocketTimeout)));
#ifdef SO_NOSIGPIPE
  const int on = 1;
  static_cast<void>(::setsockopt(fd_, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof(on)));
#endif
  if (context_ == nullptr || SSL_CTX_set_max_proto_version(context_, max_version) != 1 ||
      SSL_CTX_load_verify_file(context_, TestPki::get().ca().c_str()) != 1) {
    throw std::runtime_error("test setup: raw TLS client context");
  }
  SSL_CTX_set_verify(context_, SSL_VERIFY_PEER, nullptr);
  if (certificate != nullptr &&
      (SSL_CTX_use_certificate_chain_file(context_, certificate->certificate.c_str()) != 1 ||
       SSL_CTX_use_PrivateKey_file(context_, certificate->key.c_str(), SSL_FILETYPE_PEM) != 1)) {
    throw std::runtime_error("test setup: raw TLS client certificate");
  }
  ssl_ = SSL_new(context_);
  if (ssl_ == nullptr || SSL_set1_host(ssl_, "localhost") != 1 || SSL_set_fd(ssl_, fd_) != 1) {
    throw std::runtime_error("test setup: raw TLS client");
  }
}

RawTlsClient::~RawTlsClient() {
  SSL_free(ssl_);
  SSL_CTX_free(context_);
  if (fd_ >= 0) {
    ::close(fd_);
  }
}

int RawTlsClient::handshake() {
  ERR_clear_error();
  return SSL_connect(ssl_);
}

int RawTlsClient::read_one() {
  std::array<char, 1> byte{};
  ERR_clear_error();
  return SSL_read(ssl_, byte.data(), 1);
}

void RawTlsClient::abort() {
  static_cast<void>(::shutdown(fd_, SHUT_RDWR));
  ::close(fd_);
  fd_ = -1;
}

SilentTcpClient::SilentTcpClient(std::uint16_t port) : fd_(loopback_socket(port, false)) {}

SilentTcpClient::~SilentTcpClient() { ::close(fd_); }

SilentTcpListener::SilentTcpListener() : fd_(loopback_socket(0, true)) {
  sockaddr_in bound{};
  socklen_t length = sizeof(bound);
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): the sockets API takes sockaddr*.
  if (::getsockname(fd_, reinterpret_cast<sockaddr*>(&bound), &length) != 0) {
    ::close(fd_);
    fail_setup("getsockname");
  }
  port_ = ntohs(bound.sin_port);
}

SilentTcpListener::~SilentTcpListener() { ::close(fd_); }

}  // namespace agentforge::sensor::tls::testing
