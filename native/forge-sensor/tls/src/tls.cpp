#include "agentforge/sensor/tls/tls.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cerrno>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <openssl/bio.h>
#include <openssl/err.h>
#include <openssl/ssl.h>
#include <openssl/x509.h>
#include <openssl/x509_vfy.h>
#include <openssl/x509v3.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/types.h>

#include "key_digest.hpp"
#include "openssl_errors.hpp"
#include "posix_socket.hpp"

namespace agentforge::sensor::tls {
namespace {

using detail::Deadline;
using detail::openssl_errors;
using detail::WaitResult;
using transport::Connection;
using transport::ConnectionError;
using transport::ConnectionErrorCode;

/// Longest single poll() while a read or write waits. The other thread may change what OpenSSL
/// waits for (it holds the SSL object between our polls), so a waiting call re-asks OpenSSL at
/// least this often instead of trusting one long poll.
constexpr std::chrono::milliseconds kPollSlice{50};
/// Bound on sending close_notify in close().
constexpr std::chrono::milliseconds kCloseTimeout{250};
/// Unread input discarded before closing, so the kernel ends the stream with FIN, not RST, and
/// the peer can still read a TLS alert or close_notify sent just before.
constexpr std::size_t kDrainLimit = std::size_t{256} * 1024;
constexpr short kReadable = POLLIN;
constexpr short kWritable = POLLOUT;

struct SslContextFree {
  void operator()(SSL_CTX* context) const noexcept { SSL_CTX_free(context); }
};
using SslContextPtr = std::unique_ptr<SSL_CTX, SslContextFree>;
struct SslFree {
  void operator()(SSL* ssl) const noexcept { SSL_free(ssl); }
};
using SslPtr = std::unique_ptr<SSL, SslFree>;
struct GeneralNamesFree {
  void operator()(GENERAL_NAMES* names) const noexcept { GENERAL_NAMES_free(names); }
};
using GeneralNamesPtr = std::unique_ptr<GENERAL_NAMES, GeneralNamesFree>;

ConnectionError failure(ConnectionErrorCode code, std::string message) {
  return ConnectionError{code, std::move(message)};
}

ConnectionError openssl_failure(ConnectionErrorCode code, std::string_view what) {
  std::string message(what);
  message += ": ";
  message += openssl_errors();
  return failure(code, std::move(message));
}

// ---------------------------------------------------------------------------------------------
// The socket BIO. OpenSSL's own socket BIO writes with write(2), which raises SIGPIPE on Linux when
// the peer has reset the connection; this one uses send(2) with MSG_NOSIGNAL there (macOS sets
// SO_NOSIGPIPE on the socket instead). It also records what the socket reported, so failures are
// classified from what was observed rather than from OpenSSL's error text.

struct SocketState {
  int fd{-1};
  /// errno of the last failure that was not "try again"; 0 if none.
  int last_errno{0};
  /// recv() returned 0: the peer closed its sending direction.
  bool end_of_stream{false};
};

SocketState* socket_state(BIO* bio) noexcept {
  return static_cast<SocketState*>(BIO_get_data(bio));
}

int socket_bio_write(BIO* bio, const char* data, int length) {
  BIO_clear_retry_flags(bio);
  SocketState* state = socket_state(bio);
  if (state == nullptr || length < 0) {
    return -1;
  }
  for (;;) {
    const ssize_t sent =
        ::send(state->fd, data, static_cast<std::size_t>(length), detail::send_flags());
    if (sent >= 0) {
      return static_cast<int>(sent);
    }
    const int reason = errno;
    if (reason == EINTR) {
      continue;
    }
    if (reason == EAGAIN || reason == EWOULDBLOCK) {
      BIO_set_retry_write(bio);
      return -1;
    }
    state->last_errno = reason;
    return -1;
  }
}

int socket_bio_read(BIO* bio, char* data, int length) {
  BIO_clear_retry_flags(bio);
  SocketState* state = socket_state(bio);
  if (state == nullptr || length < 0) {
    return -1;
  }
  for (;;) {
    const ssize_t received = ::recv(state->fd, data, static_cast<std::size_t>(length), 0);
    if (received > 0) {
      return static_cast<int>(received);
    }
    if (received == 0) {
      if (length > 0) {
        state->end_of_stream = true;
        BIO_set_flags(bio, BIO_FLAGS_IN_EOF);
      }
      return 0;
    }
    const int reason = errno;
    if (reason == EINTR) {
      continue;
    }
    if (reason == EAGAIN || reason == EWOULDBLOCK) {
      BIO_set_retry_read(bio);
      return -1;
    }
    state->last_errno = reason;
    return -1;
  }
}

long socket_bio_ctrl(BIO* bio, int command, long /*number*/, void* /*pointer*/) {
  switch (command) {
    case BIO_CTRL_FLUSH:
      return 1;
    case BIO_CTRL_EOF:
      // The record layer tells a clean end of stream from a failure through this.
      return BIO_test_flags(bio, BIO_FLAGS_IN_EOF) != 0 ? 1 : 0;
    default:
      return 0;
  }
}

int socket_bio_create(BIO* bio) {
  BIO_set_data(bio, nullptr);
  BIO_set_init(bio, 0);
  return 1;
}

int socket_bio_destroy(BIO* bio) {
  if (bio == nullptr) {
    return 0;
  }
  // The state belongs to the connection, not to the BIO.
  BIO_set_data(bio, nullptr);
  BIO_set_init(bio, 0);
  return 1;
}

/// Created once and kept for the life of the process (OpenSSL keeps a pointer in every BIO).
const BIO_METHOD* socket_bio_method() {
  static BIO_METHOD* const method = []() -> BIO_METHOD* {
    const int index = BIO_get_new_index();
    if (index == -1) {
      return nullptr;
    }
    BIO_METHOD* created = BIO_meth_new(index | BIO_TYPE_SOURCE_SINK, "agentforge-socket");
    if (created == nullptr) {
      return nullptr;
    }
    if (BIO_meth_set_write(created, &socket_bio_write) != 1 ||
        BIO_meth_set_read(created, &socket_bio_read) != 1 ||
        BIO_meth_set_ctrl(created, &socket_bio_ctrl) != 1 ||
        BIO_meth_set_create(created, &socket_bio_create) != 1 ||
        BIO_meth_set_destroy(created, &socket_bio_destroy) != 1) {
      BIO_meth_free(created);
      return nullptr;
    }
    return created;
  }();
  return method;
}

/// Unread input is discarded without waiting (the socket is non-blocking), up to kDrainLimit.
void drain_input(int fd) noexcept {
  std::array<char, 4096> buffer{};
  std::size_t drained = 0;
  while (drained < kDrainLimit) {
    const ssize_t received = ::recv(fd, buffer.data(), buffer.size(), 0);
    if (received > 0) {
      drained += static_cast<std::size_t>(received);
      continue;
    }
    if (received < 0 && errno == EINTR) {
      continue;
    }
    return;
  }
}

// ---------------------------------------------------------------------------------------------
// Collector identity.

/// What the receiver's verify callback concluded about the client certificate.
struct PeerIdentity {
  std::string collector_id;
  /// Why the identity was refused; empty if it was not.
  std::string refusal;
};

int peer_identity_index() {
  static const int index = SSL_get_ex_new_index(0, nullptr, nullptr, nullptr, nullptr);
  return index;
}

/// The collector ID named by a client certificate: exactly one URI subject alternative name in
/// total, `urn:agentforge:collector:<id>` with a valid ID.
Result<std::string, ConnectionError> collector_identity(const X509* certificate) {
  using R = Result<std::string, ConnectionError>;
  if (certificate == nullptr) {
    return R::failure(failure(ConnectionErrorCode::identity, "no client certificate"));
  }
  int critical = 0;
  const GeneralNamesPtr names(static_cast<GENERAL_NAMES*>(
      X509_get_ext_d2i(certificate, NID_subject_alt_name, &critical, nullptr)));
  if (!names) {
    std::string reason = "the client certificate has no subjectAltName extension";
    if (critical == -2) {
      reason = "the client certificate has more than one subjectAltName extension";
    } else if (critical != -1) {
      reason = "the client certificate's subjectAltName extension cannot be read";
    }
    return R::failure(failure(ConnectionErrorCode::identity,
                              reason + "; it must name the collector as one URI " +
                                  std::string(kCollectorUriPrefix) + "<collector_id>"));
  }
  std::vector<std::string> uris;
  const int count = sk_GENERAL_NAME_num(names.get());
  for (int position = 0; position < count; ++position) {
    int type = 0;
    const void* value =
        GENERAL_NAME_get0_value(sk_GENERAL_NAME_value(names.get(), position), &type);
    if (type != GEN_URI) {
      continue;
    }
    const auto* uri = static_cast<const ASN1_IA5STRING*>(value);
    const unsigned char* data = ASN1_STRING_get0_data(uri);
    const int length = ASN1_STRING_length(uri);
    if (data == nullptr || length < 0) {
      uris.emplace_back();
      continue;
    }
    const std::span<const unsigned char> bytes(data, static_cast<std::size_t>(length));
    uris.emplace_back(bytes.begin(), bytes.end());
  }
  if (uris.size() != 1) {
    return R::failure(failure(ConnectionErrorCode::identity,
                              "the client certificate must carry exactly one URI subjectAltName, " +
                                  std::string(kCollectorUriPrefix) + "<collector_id>; it carries " +
                                  std::to_string(uris.size())));
  }
  auto collector_id = collector_id_from_uri(uris.front());
  if (!collector_id) {
    // The URI itself is not echoed: it is peer-controlled text of any length.
    return R::failure(failure(ConnectionErrorCode::identity,
                              "the client certificate's URI subjectAltName is not " +
                                  std::string(kCollectorUriPrefix) +
                                  "<collector_id> with an ID of 1 to 128 characters of "
                                  "[A-Za-z0-9._-]"));
  }
  return R::success(std::move(*collector_id));
}

/// Receiver side: runs inside chain verification, after OpenSSL has accepted the certificate at
/// depth 0, so that a refused identity fails the handshake and the collector receives a TLS alert.
int verify_collector_identity(int preverified, X509_STORE_CTX* store) {
  if (preverified != 1 || X509_STORE_CTX_get_error_depth(store) != 0) {
    return preverified;
  }
  const int index = peer_identity_index();
  auto* ssl =
      static_cast<SSL*>(X509_STORE_CTX_get_ex_data(store, SSL_get_ex_data_X509_STORE_CTX_idx()));
  auto* peer = (ssl == nullptr || index < 0)
                   ? nullptr
                   : static_cast<PeerIdentity*>(SSL_get_ex_data(ssl, index));
  if (peer == nullptr) {
    X509_STORE_CTX_set_error(store, X509_V_ERR_APPLICATION_VERIFICATION);
    return 0;
  }
  try {
    auto identity = collector_identity(X509_STORE_CTX_get_current_cert(store));
    if (!identity) {
      peer->refusal = std::move(identity).error().message;
      X509_STORE_CTX_set_error(store, X509_V_ERR_APPLICATION_VERIFICATION);
      return 0;
    }
    peer->collector_id = std::move(identity).value();
    return 1;
  } catch (...) {
    // Nothing may unwind through OpenSSL's C frames.
    X509_STORE_CTX_set_error(store, X509_V_ERR_APPLICATION_VERIFICATION);
    return 0;
  }
}

// ---------------------------------------------------------------------------------------------
// Contexts (ADR-0023 decision 3).

int refuse_passphrase(char* /*buffer*/, int /*size*/, int /*writing*/, void* /*user_data*/) {
  // An encrypted key fails to load instead of prompting on a terminal.
  return -1;
}

Result<SslContextPtr, ConnectionError> make_context(bool server, const std::string& ca_file,
                                                    const std::string& certificate_file,
                                                    const std::string& key_file) {
  using R = Result<SslContextPtr, ConnectionError>;
  const auto configuration = [](std::string message) {
    return R::failure(failure(ConnectionErrorCode::configuration, std::move(message)));
  };
  if (ca_file.empty()) {
    return configuration("a CA file is required: peer verification is never skipped");
  }
  if (certificate_file.empty()) {
    return configuration("a certificate file is required");
  }
  if (auto checked = check_key_file(key_file); !checked) {
    return R::failure(std::move(checked).error());
  }
  ERR_clear_error();
  SslContextPtr context(SSL_CTX_new(server ? TLS_server_method() : TLS_client_method()));
  if (!context) {
    return R::failure(openssl_failure(ConnectionErrorCode::internal, "SSL_CTX_new"));
  }
  SSL_CTX* raw = context.get();
  if (SSL_CTX_set_min_proto_version(raw, TLS1_3_VERSION) != 1 ||
      SSL_CTX_set_max_proto_version(raw, TLS1_3_VERSION) != 1) {
    return R::failure(openssl_failure(ConnectionErrorCode::internal, "cannot require TLS 1.3"));
  }
  static_cast<void>(SSL_CTX_set_options(raw, SSL_OP_NO_TICKET | SSL_OP_NO_COMPRESSION));
  // SSL_OP_NO_TICKET alone still lets a TLS 1.3 server issue stateful tickets.
  if (SSL_CTX_set_num_tickets(raw, 0) != 1) {
    return R::failure(openssl_failure(ConnectionErrorCode::internal, "cannot disable tickets"));
  }
  static_cast<void>(SSL_CTX_set_session_cache_mode(raw, SSL_SESS_CACHE_OFF));
  static_cast<void>(
      SSL_CTX_set_mode(raw, SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER));
  SSL_CTX_set_default_passwd_cb(raw, &refuse_passphrase);
  // RFC 5280 checks that OpenSSL leaves off by default (critical basicConstraints on CAs, key
  // identifiers, no empty subjects without a critical subjectAltName, named EC curves).
  if (X509_VERIFY_PARAM_set_flags(SSL_CTX_get0_param(raw), X509_V_FLAG_X509_STRICT) != 1) {
    return R::failure(openssl_failure(ConnectionErrorCode::internal, "cannot set X.509 flags"));
  }
  if (SSL_CTX_load_verify_file(raw, ca_file.c_str()) != 1) {
    return R::failure(openssl_failure(ConnectionErrorCode::configuration,
                                      "cannot load the CA file '" + ca_file + "'"));
  }
  if (SSL_CTX_use_certificate_chain_file(raw, certificate_file.c_str()) != 1) {
    return R::failure(
        openssl_failure(ConnectionErrorCode::configuration,
                        "cannot load the certificate file '" + certificate_file + "' (PEM)"));
  }
  if (SSL_CTX_use_PrivateKey_file(raw, key_file.c_str(), SSL_FILETYPE_PEM) != 1) {
    return R::failure(openssl_failure(ConnectionErrorCode::configuration,
                                      "cannot load the key file '" + key_file +
                                          "' (an unencrypted PEM key matching the certificate)"));
  }
  if (SSL_CTX_check_private_key(raw) != 1) {
    return R::failure(openssl_failure(ConnectionErrorCode::configuration,
                                      "the key in '" + key_file +
                                          "' does not match the certificate in '" +
                                          certificate_file + "'"));
  }
  if (server) {
    SSL_CTX_set_verify(raw, SSL_VERIFY_PEER | SSL_VERIFY_FAIL_IF_NO_PEER_CERT,
                       &verify_collector_identity);
    STACK_OF(X509_NAME)* names = SSL_load_client_CA_file(ca_file.c_str());
    if (names == nullptr) {
      return R::failure(openssl_failure(ConnectionErrorCode::configuration,
                                        "cannot read CA names from '" + ca_file + "'"));
    }
    SSL_CTX_set_client_CA_list(raw, names);
    static constexpr std::array<unsigned char, 18> kSessionContext{
        'a', 'g', 'e', 'n', 't', 'f', 'o', 'r', 'g', 'e', '-', 'r', 'e', 'c', 'e', 'i', 'v', 'e'};
    if (SSL_CTX_set_session_id_context(raw, kSessionContext.data(), kSessionContext.size()) != 1) {
      return R::failure(openssl_failure(ConnectionErrorCode::internal, "session id context"));
    }
  } else {
    SSL_CTX_set_verify(raw, SSL_VERIFY_PEER, nullptr);
  }
  return R::success(std::move(context));
}

// ---------------------------------------------------------------------------------------------
// The connection.

enum class Role : std::uint8_t { client, server };

ConnectionError locally_closed() {
  return failure(ConnectionErrorCode::shut_down, "the connection was closed locally");
}

class TlsConnection final : public Connection {
 public:
  /// Takes the connected socket; the handshake is still to be done.
  static Result<std::unique_ptr<TlsConnection>, ConnectionError> create(SSL_CTX* context,
                                                                        detail::Fd socket,
                                                                        Role role) {
    using R = Result<std::unique_ptr<TlsConnection>, ConnectionError>;
    auto wake = detail::WakePipe::create();
    if (!wake) {
      return R::failure(std::move(wake).error());
    }
    auto connection =
        std::make_unique<TlsConnection>(std::move(socket), std::move(wake).value(), role);
    const BIO_METHOD* method = socket_bio_method();
    const int index = peer_identity_index();
    ERR_clear_error();
    SslPtr ssl(SSL_new(context));
    if (method == nullptr || index < 0 || !ssl) {
      return R::failure(openssl_failure(ConnectionErrorCode::internal, "SSL_new"));
    }
    BIO* bio = BIO_new(method);
    if (bio == nullptr) {
      return R::failure(openssl_failure(ConnectionErrorCode::internal, "BIO_new"));
    }
    BIO_set_data(bio, &connection->socket_state_);
    BIO_set_init(bio, 1);
    // One reference, passed to the SSL object, which frees the BIO with itself.
    SSL_set_bio(ssl.get(), bio, bio);
    if (SSL_set_ex_data(ssl.get(), index, &connection->peer_) != 1) {
      return R::failure(openssl_failure(ConnectionErrorCode::internal, "SSL_set_ex_data"));
    }
    if (role == Role::client) {
      SSL_set_connect_state(ssl.get());
    } else {
      SSL_set_accept_state(ssl.get());
    }
    connection->ssl_ = std::move(ssl);
    return R::success(std::move(connection));
  }

  TlsConnection(detail::Fd socket, detail::WakePipe wake, Role role)
      : socket_(std::move(socket)), wake_(std::move(wake)), role_(role) {
    socket_state_.fd = socket_.get();
  }

  ~TlsConnection() override { shut_down(); }
  TlsConnection(const TlsConnection&) = delete;
  TlsConnection& operator=(const TlsConnection&) = delete;
  TlsConnection(TlsConnection&&) = delete;
  TlsConnection& operator=(TlsConnection&&) = delete;

  /// Sets the SNI host name. SSL_set_tlsext_host_name() is a macro that casts its argument in C
  /// style, which gcc reports under -Wold-style-cast; this is the call it expands to. OpenSSL
  /// copies the name.
  [[nodiscard]] bool send_server_name(std::string name) {
    return SSL_ctrl(ssl_.get(), SSL_CTRL_SET_TLSEXT_HOSTNAME, TLSEXT_NAMETYPE_host_name,
                    name.data()) == 1;
  }

  /// Collector side, before the handshake: the receiver's certificate must match `name`, a DNS
  /// name (also sent as SNI) or an IP literal.
  Result<void, ConnectionError> expect_server_name(const std::string& name) {
    using R = Result<void, ConnectionError>;
    ERR_clear_error();
    X509_VERIFY_PARAM* parameters = SSL_get0_param(ssl_.get());
    X509_VERIFY_PARAM_set_hostflags(parameters, X509_CHECK_FLAG_NO_PARTIAL_WILDCARDS);
    if (detail::is_ip_literal(name)) {
      if (X509_VERIFY_PARAM_set1_ip_asc(parameters, name.c_str()) != 1) {
        return R::failure(openssl_failure(ConnectionErrorCode::configuration,
                                          "invalid server address '" + name + "'"));
      }
    } else if (SSL_set1_host(ssl_.get(), name.c_str()) != 1 || !send_server_name(name)) {
      return R::failure(openssl_failure(ConnectionErrorCode::configuration,
                                        "invalid server name '" + name + "'"));
    }
    expected_name_ = name;
    return R::success();
  }

  /// Runs the handshake until `deadline`. A readable `abort_fd` (the listener's wake pipe) stops
  /// it with `shut_down`.
  Result<void, ConnectionError> handshake(Deadline deadline, int abort_fd) {
    using R = Result<void, ConnectionError>;
    for (;;) {
      short events = 0;
      {
        const std::lock_guard lock(mutex_);
        ERR_clear_error();
        const int status = SSL_do_handshake(ssl_.get());
        if (status == 1) {
          return finish_handshake();
        }
        const int reason = SSL_get_error(ssl_.get(), status);
        if (reason == SSL_ERROR_WANT_READ) {
          events = kReadable;
        } else if (reason == SSL_ERROR_WANT_WRITE) {
          events = kWritable;
        } else {
          return R::failure(handshake_failure(reason));
        }
      }
      switch (detail::wait_for(socket_.get(), events, abort_fd, deadline)) {
        case WaitResult::ready:
          break;
        case WaitResult::timed_out:
          return R::failure(failure(ConnectionErrorCode::timed_out,
                                    "the TLS handshake did not finish within its timeout"));
        case WaitResult::woken:
          return R::failure(failure(ConnectionErrorCode::shut_down,
                                    "the listener was closed during the TLS handshake"));
        case WaitResult::failed:
          return R::failure(detail::system_error(ConnectionErrorCode::network, "poll", errno));
      }
    }
  }

  Result<std::size_t, ConnectionError> read_some(std::span<std::uint8_t> out,
                                                 std::chrono::milliseconds timeout) override {
    using R = Result<std::size_t, ConnectionError>;
    const Deadline deadline = detail::deadline_after(timeout);
    for (;;) {
      short events = 0;
      {
        const std::lock_guard lock(mutex_);
        if (closed_.load(std::memory_order_acquire)) {
          return R::failure(locally_closed());
        }
        if (failure_) {
          return R::failure(*failure_);
        }
        if (end_of_input_) {
          return R::failure(*end_of_input_);
        }
        if (out.empty()) {
          return R::success(0);
        }
        ERR_clear_error();
        std::size_t count = 0;
        const int status = SSL_read_ex(ssl_.get(), out.data(), out.size(), &count);
        if (status == 1) {
          return R::success(count);
        }
        const int reason = SSL_get_error(ssl_.get(), status);
        if (reason == SSL_ERROR_WANT_READ) {
          events = kReadable;
        } else if (reason == SSL_ERROR_WANT_WRITE) {
          events = kWritable;
        } else {
          return R::failure(read_failure(reason));
        }
      }
      const Deadline slice = std::min(deadline, detail::deadline_after(kPollSlice));
      const WaitResult waited = detail::wait_for(socket_.get(), events, wake_.read_fd(), slice);
      if (waited == WaitResult::failed) {
        const int reason = errno;
        const std::lock_guard lock(mutex_);
        return R::failure(fail(detail::system_error(ConnectionErrorCode::network, "poll", reason)));
      }
      if (waited == WaitResult::timed_out && std::chrono::steady_clock::now() >= deadline) {
        return R::success(0);
      }
      // Ready, woken by close() (reported above), or the end of a slice: ask OpenSSL again.
    }
  }

  Result<void, ConnectionError> write_all(std::span<const std::uint8_t> bytes,
                                          std::chrono::milliseconds timeout) override {
    using R = Result<void, ConnectionError>;
    const Deadline deadline = detail::deadline_after(timeout);
    std::span<const std::uint8_t> remaining = bytes;
    for (;;) {
      short events = 0;
      {
        const std::lock_guard lock(mutex_);
        if (closed_.load(std::memory_order_acquire)) {
          return R::failure(locally_closed());
        }
        if (failure_) {
          return R::failure(*failure_);
        }
        if (remaining.empty()) {
          return R::success();
        }
        ERR_clear_error();
        std::size_t written = 0;
        // After WANT_WRITE the retry passes the same bytes again, as OpenSSL requires.
        const int status = SSL_write_ex(ssl_.get(), remaining.data(), remaining.size(), &written);
        if (status == 1) {
          remaining = remaining.subspan(std::min(written, remaining.size()));
          continue;
        }
        const int reason = SSL_get_error(ssl_.get(), status);
        if (reason == SSL_ERROR_WANT_WRITE) {
          events = kWritable;
        } else if (reason == SSL_ERROR_WANT_READ) {
          events = kReadable;
        } else {
          return R::failure(write_failure(reason));
        }
      }
      const Deadline slice = std::min(deadline, detail::deadline_after(kPollSlice));
      const WaitResult waited = detail::wait_for(socket_.get(), events, wake_.read_fd(), slice);
      if (waited == WaitResult::failed) {
        const int reason = errno;
        const std::lock_guard lock(mutex_);
        return R::failure(fail(detail::system_error(ConnectionErrorCode::network, "poll", reason)));
      }
      if (waited == WaitResult::timed_out && std::chrono::steady_clock::now() >= deadline) {
        // Part of a record may be buffered: the stream cannot continue, and close() must not try
        // to append close_notify to it.
        const std::lock_guard lock(mutex_);
        return R::failure(fail(failure(ConnectionErrorCode::timed_out,
                                       "the write did not finish within its timeout")));
      }
    }
  }

  void close() noexcept override { shut_down(); }

  [[nodiscard]] const std::string& peer_identity() const noexcept override {
    return peer_identity_;
  }
  [[nodiscard]] const std::string& peer_key_sha256() const noexcept override {
    return peer_key_sha256_;
  }

 private:
  /// Called with mutex_ held.
  Result<void, ConnectionError> finish_handshake() {
    using R = Result<void, ConnectionError>;
    if (SSL_version(ssl_.get()) != TLS1_3_VERSION) {
      return R::failure(failure(ConnectionErrorCode::tls, "the peer did not negotiate TLS 1.3"));
    }
    const X509* certificate = SSL_get0_peer_certificate(ssl_.get());
    if (certificate == nullptr || SSL_get_verify_result(ssl_.get()) != X509_V_OK) {
      return R::failure(
          failure(ConnectionErrorCode::tls, "the peer's certificate was not verified"));
    }
    if (role_ == Role::server) {
      // The verify callback already accepted the certificate; derive the identity again from the
      // certificate the session holds and insist both agree.
      auto identity = collector_identity(certificate);
      if (!identity) {
        return R::failure(std::move(identity).error());
      }
      if (identity.value() != peer_.collector_id) {
        return R::failure(
            failure(ConnectionErrorCode::identity,
                    "the client certificate's identity changed during the handshake"));
      }
      auto key = detail::public_key_sha256(certificate);
      if (!key) {
        return R::failure(std::move(key).error());
      }
      peer_identity_ = std::move(identity).value();
      peer_key_sha256_ = std::move(key).value();
    } else {
      peer_identity_ = expected_name_;
    }
    can_send_close_notify_ = true;
    return R::success();
  }

  /// Called with mutex_ held.
  ConnectionError handshake_failure(int reason) {
    const std::string errors = openssl_errors();
    if (!peer_.refusal.empty()) {
      return failure(ConnectionErrorCode::identity, peer_.refusal);
    }
    const long verified = SSL_get_verify_result(ssl_.get());
    if (verified != X509_V_OK) {
      const std::string why = X509_verify_cert_error_string(verified);
      if (role_ == Role::client && (verified == X509_V_ERR_HOSTNAME_MISMATCH ||
                                    verified == X509_V_ERR_IP_ADDRESS_MISMATCH)) {
        return failure(
            ConnectionErrorCode::identity,
            "the receiver's certificate does not match '" + expected_name_ + "': " + why);
      }
      return failure(ConnectionErrorCode::tls,
                     std::string(role_ == Role::client ? "the receiver's" : "the collector's") +
                         " certificate did not verify: " + why);
    }
    if (socket_state_.last_errno != 0) {
      return detail::system_error(ConnectionErrorCode::network, "TLS handshake",
                                  socket_state_.last_errno);
    }
    if (socket_state_.end_of_stream) {
      return failure(ConnectionErrorCode::tls,
                     "the peer closed the connection during the TLS handshake: " + errors);
    }
    if (reason == SSL_ERROR_SYSCALL) {
      return failure(ConnectionErrorCode::network, "the TLS handshake failed: " + errors);
    }
    return failure(ConnectionErrorCode::tls, "the TLS handshake failed: " + errors);
  }

  /// Called with mutex_ held.
  ConnectionError read_failure(int reason) {
    const std::string errors = openssl_errors();
    if (reason == SSL_ERROR_ZERO_RETURN) {
      // The peer will send nothing more; this side may still write and answer close_notify.
      end_of_input_ =
          failure(ConnectionErrorCode::closed, "the peer closed the connection (TLS close_notify)");
      return *end_of_input_;
    }
    if (socket_state_.end_of_stream && socket_state_.last_errno == 0) {
      // A TCP end of stream without close_notify. Only whole records reach the reader (each is
      // authenticated); the protocol's framing and acknowledgements detect a truncated exchange.
      return fail(failure(ConnectionErrorCode::closed,
                          "the peer closed the connection without a TLS close_notify"));
    }
    if (socket_state_.last_errno != 0) {
      return fail(
          detail::system_error(ConnectionErrorCode::network, "read", socket_state_.last_errno));
    }
    if (reason == SSL_ERROR_SYSCALL) {
      return fail(failure(ConnectionErrorCode::network, "read failed: " + errors));
    }
    return fail(failure(ConnectionErrorCode::tls, "TLS read failed: " + errors));
  }

  /// Called with mutex_ held.
  ConnectionError write_failure(int reason) {
    const std::string errors = openssl_errors();
    if (socket_state_.last_errno != 0) {
      return fail(
          detail::system_error(ConnectionErrorCode::network, "write", socket_state_.last_errno));
    }
    if (reason == SSL_ERROR_SYSCALL) {
      return fail(failure(ConnectionErrorCode::network, "write failed: " + errors));
    }
    return fail(failure(ConnectionErrorCode::tls, "TLS write failed: " + errors));
  }

  /// Records a failure after which the connection is unusable; later calls return it again.
  /// Called with mutex_ held.
  ConnectionError fail(ConnectionError error) {
    can_send_close_notify_ = false;
    if (!failure_) {
      failure_ = std::move(error);
    }
    return *failure_;
  }

  void shut_down() noexcept {
    if (closed_.exchange(true, std::memory_order_acq_rel)) {
      return;
    }
    wake_.signal();
    const std::lock_guard lock(mutex_);
    if (ssl_ && can_send_close_notify_) {
      can_send_close_notify_ = false;
      const Deadline deadline = detail::deadline_after(kCloseTimeout);
      for (;;) {
        ERR_clear_error();
        const int status = SSL_shutdown(ssl_.get());
        if (status >= 0 || SSL_get_error(ssl_.get(), status) != SSL_ERROR_WANT_WRITE ||
            detail::wait_for(socket_.get(), kWritable, -1, deadline) != WaitResult::ready) {
          break;
        }
      }
    }
    drain_input(socket_.get());
    static_cast<void>(::shutdown(socket_.get(), SHUT_RDWR));
    ERR_clear_error();
  }

  // Declaration order matters: ssl_ is destroyed first, and its BIO and ex_data point at
  // socket_state_ and peer_; the descriptor is closed last.
  detail::Fd socket_;
  detail::WakePipe wake_;
  SocketState socket_state_;
  PeerIdentity peer_;
  SslPtr ssl_;
  Role role_;
  std::string expected_name_;
  std::string peer_identity_;
  std::string peer_key_sha256_;
  std::mutex mutex_;
  std::atomic<bool> closed_{false};
  // Guarded by mutex_.
  bool can_send_close_notify_{false};
  std::optional<ConnectionError> failure_;
  std::optional<ConnectionError> end_of_input_;
};

// ---------------------------------------------------------------------------------------------
// Connector and listener.

class TlsConnector final : public transport::Connector {
 public:
  TlsConnector(ClientOptions options, SslContextPtr context)
      : options_(std::move(options)), context_(std::move(context)) {}

  Result<std::unique_ptr<Connection>, ConnectionError> connect(
      std::chrono::milliseconds timeout) override {
    using R = Result<std::unique_ptr<Connection>, ConnectionError>;
    const Deadline deadline = detail::deadline_after(timeout);
    auto socket = detail::connect_tcp(options_.host, options_.port,
                                      std::min(timeout, options_.connect_timeout));
    if (!socket) {
      return R::failure(std::move(socket).error());
    }
    auto connection =
        TlsConnection::create(context_.get(), std::move(socket).value(), Role::client);
    if (!connection) {
      return R::failure(std::move(connection).error());
    }
    if (auto named = connection.value()->expect_server_name(options_.server_name); !named) {
      return R::failure(std::move(named).error());
    }
    const Deadline handshake_deadline =
        std::min(deadline, detail::deadline_after(options_.handshake_timeout));
    if (auto done = connection.value()->handshake(handshake_deadline, -1); !done) {
      return R::failure(std::move(done).error());
    }
    return R::success(std::move(connection).value());
  }

 private:
  ClientOptions options_;
  SslContextPtr context_;
};

class TlsListener final : public transport::Listener {
 public:
  TlsListener(ServerOptions options, SslContextPtr context, detail::BoundSocket bound,
              detail::WakePipe wake)
      : options_(std::move(options)),
        context_(std::move(context)),
        socket_(std::move(bound.socket)),
        port_(bound.port),
        wake_(std::move(wake)) {}

  ~TlsListener() override { stop(); }
  TlsListener(const TlsListener&) = delete;
  TlsListener& operator=(const TlsListener&) = delete;
  TlsListener(TlsListener&&) = delete;
  TlsListener& operator=(TlsListener&&) = delete;

  /// Waits up to `timeout` for a connection; its handshake then gets handshake_timeout of its own.
  Result<std::unique_ptr<Connection>, ConnectionError> accept(
      std::chrono::milliseconds timeout) override {
    using R = Result<std::unique_ptr<Connection>, ConnectionError>;
    const Deadline deadline = detail::deadline_after(timeout);
    for (;;) {
      if (closed_.load(std::memory_order_acquire)) {
        return R::failure(failure(ConnectionErrorCode::shut_down, "the listener was closed"));
      }
      const WaitResult waited =
          detail::wait_for(socket_.get(), kReadable, wake_.read_fd(), deadline);
      if (waited == WaitResult::woken) {
        continue;
      }
      if (waited == WaitResult::timed_out) {
        return R::success(nullptr);
      }
      if (waited == WaitResult::failed) {
        return R::failure(detail::system_error(ConnectionErrorCode::network, "poll", errno));
      }
      auto accepted = detail::accept_ready(socket_.get());
      if (!accepted) {
        return R::failure(std::move(accepted).error());
      }
      if (!accepted.value().valid()) {
        continue;  // The pending connection went away before accept().
      }
      auto connection =
          TlsConnection::create(context_.get(), std::move(accepted).value(), Role::server);
      if (!connection) {
        return R::failure(std::move(connection).error());
      }
      if (auto done = connection.value()->handshake(
              detail::deadline_after(options_.handshake_timeout), wake_.read_fd());
          !done) {
        return R::failure(std::move(done).error());
      }
      return R::success(std::move(connection).value());
    }
  }

  [[nodiscard]] std::uint16_t port() const noexcept override { return port_; }

  void close() noexcept override { stop(); }

 private:
  void stop() noexcept {
    if (!closed_.exchange(true, std::memory_order_acq_rel)) {
      wake_.signal();
    }
  }

  ServerOptions options_;
  SslContextPtr context_;
  detail::Fd socket_;
  std::uint16_t port_;
  detail::WakePipe wake_;
  std::atomic<bool> closed_{false};
};

}  // namespace

Result<std::unique_ptr<transport::Connector>, ConnectionError> make_connector(
    const ClientOptions& options) {
  using R = Result<std::unique_ptr<transport::Connector>, ConnectionError>;
  if (options.host.empty()) {
    return R::failure(failure(ConnectionErrorCode::configuration, "a receiver host is required"));
  }
  if (options.port == 0) {
    return R::failure(failure(ConnectionErrorCode::configuration, "a receiver port is required"));
  }
  if (options.server_name.empty()) {
    return R::failure(failure(ConnectionErrorCode::configuration,
                              "the receiver's expected server name is required: the name check is "
                              "never skipped"));
  }
  if (options.connect_timeout <= std::chrono::milliseconds{0} ||
      options.handshake_timeout <= std::chrono::milliseconds{0}) {
    return R::failure(failure(ConnectionErrorCode::configuration,
                              "the connect and handshake timeouts must be positive"));
  }
  auto context = make_context(false, options.ca_file, options.certificate_file, options.key_file);
  if (!context) {
    return R::failure(std::move(context).error());
  }
  return R::success(std::make_unique<TlsConnector>(options, std::move(context).value()));
}

Result<std::unique_ptr<transport::Listener>, ConnectionError> make_listener(
    const ServerOptions& options) {
  using R = Result<std::unique_ptr<transport::Listener>, ConnectionError>;
  if (!detail::is_loopback_literal(options.bind_address)) {
    return R::failure(failure(ConnectionErrorCode::configuration,
                              "the receiver binds only a loopback IP literal (127.0.0.0/8 or ::1), "
                              "not '" +
                                  options.bind_address + "'"));
  }
  if (options.handshake_timeout <= std::chrono::milliseconds{0} || options.backlog <= 0) {
    return R::failure(failure(ConnectionErrorCode::configuration,
                              "the handshake timeout and the backlog must be positive"));
  }
  auto context = make_context(true, options.ca_file, options.certificate_file, options.key_file);
  if (!context) {
    return R::failure(std::move(context).error());
  }
  auto wake = detail::WakePipe::create();
  if (!wake) {
    return R::failure(std::move(wake).error());
  }
  auto bound = detail::listen_loopback(options.bind_address, options.port, options.backlog);
  if (!bound) {
    return R::failure(std::move(bound).error());
  }
  return R::success(std::make_unique<TlsListener>(
      options, std::move(context).value(), std::move(bound).value(), std::move(wake).value()));
}

}  // namespace agentforge::sensor::tls
