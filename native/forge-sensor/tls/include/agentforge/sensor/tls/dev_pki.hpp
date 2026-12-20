#pragma once

// Development PKI for the loopback test receiver (Phase 1D, ADR-0023 decision 3): a throwaway CA,
// a receiver certificate, one client certificate per collector, and the negative fixtures the TLS
// and receiver tests need. Never for production.
//
//   - Keys are ECDSA P-256; certificates are X.509 v3, signed with SHA-256, valid for a short time
//     (30 days by default, at most 90), with random 128-bit serial numbers.
//   - The CA private keys exist only in memory during generate() and are never written: no further
//     certificate can be issued from a generated CA.
//   - Files are PEM: <name>.crt (certificate, mode 0644) and <name>.key (unencrypted PKCS#8
//     private key, mode 0600, created exclusively, never through an existing link).
//   - The output directory (and its negative/ subdirectory) is created with mode 0700; an existing
//     one must be a real directory owned by the caller without group or other permissions.
//   - Existing files are replaced only with `force`; without it, generate() writes nothing if any
//     file it would write already exists.
//   - A directory inside a Git work tree is refused unless it lies below that work tree's build/
//     directory, which is ignored by Git.
//   - Nothing is printed; key material never leaves the key files.
//
// Layout of the output directory:
//   ca.crt                               the trust anchor of both sides
//   receiver.crt, receiver.key           SAN DNS:<server_name> and IP:127.0.0.1; EKU serverAuth
//   collector-<id>.crt, .key             SAN URI urn:agentforge:collector:<id>; EKU clientAuth
//   negative/other-ca.crt                a second CA that nothing trusts
//   negative/collector-other-ca.*        a valid collector certificate signed by the other CA
//   negative/collector-expired.*         expired a day ago (first collector ID)
//   negative/collector-not-yet-valid.*   valid from tomorrow (first collector ID)
//   negative/receiver-not-yet-valid.*    receiver certificate valid from tomorrow
//   negative/collector-no-uri.*          SAN DNS:collector.invalid only, no URI
//   negative/collector-two-uris.*        URIs for the first collector ID and other_collector_id
//   negative/collector-other-id.*        a valid certificate naming other_collector_id
//   negative/receiver-wrong-name.*       SAN DNS:wrong-name.invalid only

#include <chrono>
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/error.hpp"
#include "agentforge/sensor/result.hpp"

namespace agentforge::sensor::tls::dev_pki {

inline constexpr std::string_view kCa = "ca";
inline constexpr std::string_view kReceiver = "receiver";
inline constexpr std::string_view kNegativeDirectory = "negative";
inline constexpr std::string_view kOtherCa = "other-ca";
inline constexpr std::string_view kCollectorOtherCa = "collector-other-ca";
inline constexpr std::string_view kCollectorExpired = "collector-expired";
inline constexpr std::string_view kCollectorNotYetValid = "collector-not-yet-valid";
inline constexpr std::string_view kReceiverNotYetValid = "receiver-not-yet-valid";
inline constexpr std::string_view kCollectorNoUri = "collector-no-uri";
inline constexpr std::string_view kCollectorTwoUris = "collector-two-uris";
inline constexpr std::string_view kCollectorOtherId = "collector-other-id";
inline constexpr std::string_view kReceiverWrongName = "receiver-wrong-name";
/// The only DNS name of the receiver-wrong-name certificate.
inline constexpr std::string_view kWrongServerName = "wrong-name.invalid";

inline constexpr std::chrono::hours kDefaultValidity{24 * 30};
inline constexpr std::chrono::hours kMaximumValidity{24 * 90};

struct Options {
  std::filesystem::path output_directory;
  /// One client certificate each; at least one, no duplicates. The first is also the subject of
  /// the negative client fixtures.
  std::vector<std::string> collector_ids;
  /// The receiver certificate's DNS name (not an IP literal); IP 127.0.0.1 is always added.
  std::string server_name{"localhost"};
  /// The collector ID that collector-other-id and collector-two-uris name; not in collector_ids.
  std::string other_collector_id{"other-collector"};
  /// Validity of the regular certificates: positive, at most kMaximumValidity.
  std::chrono::hours validity{kDefaultValidity};
  bool negative_fixtures{true};
  /// Replace files that already exist.
  bool force{false};
};

struct Generated {
  /// Every file written, in writing order.
  std::vector<std::filesystem::path> files;
};

/// Generates the PKI. Errors: invalid_argument for bad options or a refused location,
/// invalid_state when a file exists and `force` is off, io_error for file-system failures,
/// internal_error when OpenSSL fails.
[[nodiscard]] Result<Generated> generate(const Options& options);

/// The certificate and key files of one name in a PKI directory: <name>.crt and <name>.key.
struct Pair {
  std::filesystem::path certificate;
  std::filesystem::path key;
};
[[nodiscard]] Pair pair(const std::filesystem::path& directory, std::string_view name);

/// "collector-<id>": the file name of a collector's client certificate and key.
[[nodiscard]] std::string collector_name(std::string_view collector_id);

/// Refuses (invalid_argument) a directory inside a Git work tree unless it is below that work
/// tree's build/ directory. The nearest enclosing directory holding a `.git` entry (a directory, or
/// a file in a linked work tree) is the work tree; symbolic links are resolved first.
[[nodiscard]] Result<void> check_output_location(const std::filesystem::path& directory);

}  // namespace agentforge::sensor::tls::dev_pki
