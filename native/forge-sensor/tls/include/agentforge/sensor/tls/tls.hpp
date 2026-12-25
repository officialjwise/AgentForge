#pragma once

// TLS 1.3 with mutual authentication over TCP for the ForgeSensor transport (Phase 1D, ADR-0023
// decision 3), implementing the transport's Connection, Connector and Listener interfaces.
//
// Settings, none of which can be turned off:
//   - TLS 1.3 only (minimum and maximum), through OpenSSL 3.5;
//   - peer verification always: the collector verifies the receiver's chain against its CA file and
//     the expected server name (DNS name, or IP address for an IP literal); the receiver requires a
//     client certificate and verifies its chain against its CA file;
//   - no session tickets and no session cache, so no resumption; no compression;
//   - private key files must not be readable or writable by group or others (mode 0600 or
//     stricter); a broader file is refused before it is read.
//
// Identity: the receiver maps a client certificate to a collector ID through exactly one URI
// subject alternative name `urn:agentforge:collector:<collector_id>`, where the ID is 1 to 128
// characters of [A-Za-z0-9._-] (the HELLO collector_id pattern). Any other URI SAN, a second one,
// or none fails with `identity`.
//
// In TLS 1.3 the client finishes its handshake before the server has checked the client
// certificate. A collector whose certificate the receiver rejects therefore connects successfully
// and learns of the rejection on its first read (a TLS alert, reported as `tls`).
//
// Sockets are POSIX (macOS and Linux) and non-blocking; every call is bounded by its timeout.
// SIGPIPE is never raised: writes use MSG_NOSIGNAL (Linux) or SO_NOSIGPIPE (macOS).

#include <chrono>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/connection.hpp"

namespace agentforge::sensor::tls {

/// The URI SAN prefix that names a collector in its client certificate.
inline constexpr std::string_view kCollectorUriPrefix = "urn:agentforge:collector:";

/// Collector side.
struct ClientOptions {
  /// Address to connect to: an IP literal or a host name.
  std::string host;
  std::uint16_t port{0};
  /// The name the receiver's certificate must match: a DNS name (SAN dNSName), or an IP literal
  /// (SAN iPAddress). Required; never empty.
  std::string server_name;
  /// PEM file of the CA certificates that may sign the receiver's certificate.
  std::string ca_file;
  /// PEM files of the collector's certificate (with any intermediates) and its private key.
  std::string certificate_file;
  std::string key_file;
  std::chrono::milliseconds connect_timeout{5000};
  std::chrono::milliseconds handshake_timeout{5000};
};

/// Receiver side.
struct ServerOptions {
  /// An IP literal on the loopback interface (127.0.0.0/8 or ::1). Phase 1D has only a loopback
  /// test receiver (ADR-0023 decision 13): any other address is refused with `configuration`.
  std::string bind_address{"127.0.0.1"};
  /// 0 binds an ephemeral port; Listener::port() reports the one bound.
  std::uint16_t port{0};
  /// PEM file of the CA certificates that may sign client certificates.
  std::string ca_file;
  /// PEM files of the receiver's certificate (with any intermediates) and its private key.
  std::string certificate_file;
  std::string key_file;
  std::chrono::milliseconds handshake_timeout{5000};
  int backlog{16};
};

/// Loads and checks the CA, certificate and key files once; each connect() then opens a TCP
/// connection and completes a TLS handshake. Fails with `configuration` for an empty host or
/// server name, port 0, unreadable or invalid files, a key that does not match its certificate,
/// or a key file readable by group or others.
[[nodiscard]] Result<std::unique_ptr<transport::Connector>, transport::ConnectionError>
make_connector(const ClientOptions& options);

/// Loads and checks the files, binds and listens. Fails with `configuration` for a non-loopback or
/// non-literal bind address and the same file problems as make_connector, and with `network` when
/// the address cannot be bound.
[[nodiscard]] Result<std::unique_ptr<transport::Listener>, transport::ConnectionError>
make_listener(const ServerOptions& options);

/// True for 1 to 128 characters of [A-Za-z0-9._-].
[[nodiscard]] bool is_collector_id(std::string_view text) noexcept;

/// The collector ID of a URI `urn:agentforge:collector:<id>` with a valid ID; nullopt otherwise.
[[nodiscard]] std::optional<std::string> collector_id_from_uri(std::string_view uri);

/// Refuses (with `configuration`) a key file that is missing, not a regular file, owned by another
/// user than the effective user, or readable or writable by group or others. Follows symbolic links
/// and checks the file they name.
[[nodiscard]] Result<void, transport::ConnectionError> check_key_file(const std::string& path);

/// What a listener's connections report as peer_key_sha256() for a client that presents the first
/// certificate of this PEM file. An enrollment that names a certificate takes the value from here,
/// so that both sides compute it in the same way. Fails with `configuration` for a file without a
/// readable certificate.
[[nodiscard]] Result<std::string, transport::ConnectionError> certificate_key_sha256(
    const std::string& certificate_file);

}  // namespace agentforge::sensor::tls
