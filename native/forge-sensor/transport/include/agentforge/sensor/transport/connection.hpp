#pragma once

// The byte stream that carries the transport protocol (Phase 1D, ADR-0023): ordered, reliable and
// authenticated at both ends. In production it is a TLS 1.3 connection with mutual authentication
// over TCP (agentforge::sensor::tls); in tests, the in-memory pair of transport/testing/.
//
// Every call is bounded: by its own timeout, and accept() also by the handshake bound of the
// implementation (see accept()). Errors are typed; their messages
// are diagnostics for logs, not a contract, and never contain payload bytes or key material. The
// protocol layer (frames, messages, sessions) is written against these interfaces only, so the
// sender and receiver sessions are tested without sockets and the TLS layer without sessions.

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/sensor/result.hpp"

namespace agentforge::sensor::transport {

enum class ConnectionErrorCode : std::uint8_t {
  /// The peer closed the connection: TLS close_notify, or end of stream at a clean point.
  closed,
  /// A write, connect, accept or handshake did not finish before its timeout. A read that times
  /// out is not an error: it returns 0 bytes.
  timed_out,
  /// Refused, reset, unreachable or any other socket failure.
  network,
  /// The TLS handshake or a TLS record failed, including a certificate that did not verify.
  tls,
  /// The peer's certificate verified, but its identity is not acceptable (missing or malformed
  /// collector URI, or a server name that does not match).
  identity,
  /// The configuration is unusable: unreadable or too broadly readable files, a bad address.
  configuration,
  /// The connection or listener was closed locally.
  shut_down,
  internal,
};

[[nodiscard]] std::string_view to_string(ConnectionErrorCode code) noexcept;

struct ConnectionError {
  ConnectionErrorCode code{ConnectionErrorCode::internal};
  std::string message;

  friend bool operator==(const ConnectionError&, const ConnectionError&) = default;
};

/// One authenticated connection. One reader thread and one writer thread may use it at the same
/// time; close() may be called from any thread and wakes both.
class Connection {
 public:
  virtual ~Connection() = default;
  Connection(const Connection&) = delete;
  Connection& operator=(const Connection&) = delete;
  Connection(Connection&&) = delete;
  Connection& operator=(Connection&&) = delete;

  /// Reads at most out.size() bytes, waiting at most `timeout` for the first one. Returns the
  /// number read; 0 means the timeout passed with nothing to read. Fails with `closed` once the
  /// peer has closed the connection and everything it sent has been read.
  [[nodiscard]] virtual Result<std::size_t, ConnectionError> read_some(
      std::span<std::uint8_t> out, std::chrono::milliseconds timeout) = 0;

  /// Writes every byte or fails; the whole call takes at most `timeout`. After a failure the
  /// connection is unusable and must be closed.
  [[nodiscard]] virtual Result<void, ConnectionError> write_all(
      std::span<const std::uint8_t> bytes, std::chrono::milliseconds timeout) = 0;

  /// Orderly close (TLS close_notify when the connection is still healthy), bounded by a short
  /// internal timeout. Idempotent.
  virtual void close() noexcept = 0;

  /// The peer's authenticated identity, fixed at the handshake. On the receiver side: the
  /// collector ID from the client certificate's URI SAN `urn:agentforge:collector:<id>`. On the
  /// collector side: the server name the certificate was verified against.
  [[nodiscard]] virtual const std::string& peer_identity() const noexcept = 0;

  /// Which key the peer proved to hold, fixed at the handshake: SHA-256 of its certificate's public
  /// key as a DER SubjectPublicKeyInfo, as 64 lowercase hexadecimal digits. Two certificates for
  /// one identity differ here unless they share a key.
  ///
  /// Empty means "not available" and never matches anything: whoever compares it with an enrolled
  /// key refuses an empty value. On the receiver side a TLS connection always has it, because a
  /// handshake without it fails. The collector side leaves it empty, and so does a connection
  /// without certificates.
  [[nodiscard]] virtual const std::string& peer_key_sha256() const noexcept;

 protected:
  Connection() = default;
};

/// Opens connections to one configured receiver (collector side).
class Connector {
 public:
  virtual ~Connector() = default;
  Connector(const Connector&) = delete;
  Connector& operator=(const Connector&) = delete;
  Connector(Connector&&) = delete;
  Connector& operator=(Connector&&) = delete;

  /// Connects and completes the handshake within `timeout`.
  [[nodiscard]] virtual Result<std::unique_ptr<Connection>, ConnectionError> connect(
      std::chrono::milliseconds timeout) = 0;

 protected:
  Connector() = default;
};

/// Accepts authenticated connections (receiver side).
class Listener {
 public:
  virtual ~Listener() = default;
  Listener(const Listener&) = delete;
  Listener& operator=(const Listener&) = delete;
  Listener(Listener&&) = delete;
  Listener& operator=(Listener&&) = delete;

  /// Waits at most `timeout` for one connection and completes its handshake. Returns nullptr when
  /// the timeout passed with no connection waiting. The handshake of a connection that arrived is
  /// bounded separately by the implementation (the TLS listener's handshake_timeout), so one call
  /// can take up to `timeout` plus that bound. Failures of one peer leave the listener usable:
  /// a failed handshake or certificate (`tls`, which the TLS listener also returns for a peer that
  /// closed during the handshake), an unacceptable identity (`identity`), a peer that went away
  /// (`closed`), a socket failure (`network`) and a handshake that ran out of time (`timed_out`).
  /// `shut_down` means the listener was closed, also during a handshake. `configuration` and
  /// `internal` mean the listener cannot go on.
  [[nodiscard]] virtual Result<std::unique_ptr<Connection>, ConnectionError> accept(
      std::chrono::milliseconds timeout) = 0;

  /// The bound TCP port (useful after binding port 0); 0 for listeners without one.
  [[nodiscard]] virtual std::uint16_t port() const noexcept = 0;

  /// Stops accepting; a blocked accept() returns `shut_down`. Idempotent.
  virtual void close() noexcept = 0;

 protected:
  Listener() = default;
};

}  // namespace agentforge::sensor::transport
