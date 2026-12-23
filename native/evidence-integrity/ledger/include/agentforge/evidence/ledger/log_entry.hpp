#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/signature.hpp"

/// The entry format and hashing of a vault's chained logs (ADR-0040 section 3), as pure functions.
/// No storage: the vault appends what these functions build, and an offline verifier checks with
/// the same functions without linking the vault.
namespace agentforge::evidence::ledger {

/// The chained logs of a vault. Each has its own domain tags, so an entry of one log can never be
/// accepted as an entry of another.
enum class LogKind : std::uint8_t {
  evidence,    // Per tenant: accepted batches, envelopes, annotations, checkpoints.
  custody,     // Per tenant: who did what with evidence. Every entry is signed.
  rejections,  // Per tenant, and one for submissions no tenant could be assigned to.
  registry,    // One per vault: enrollments, keys, policies. Every entry is signed.
};

[[nodiscard]] std::string_view to_string(LogKind kind) noexcept;
/// True for the logs whose entries each carry a signature (custody and registry).
[[nodiscard]] bool is_signed(LogKind kind) noexcept;

/// The identity of a log: "<kind>:<vault_id>:<tenant_id>", "rejections:<vault_id>:unattributed" for
/// submissions without a tenant, and "registry:<vault_id>". tenant_id is nullopt for the last two.
/// Fails with invalid_argument for a tenant where none belongs (or the reverse), an invalid
/// tenant_id, or a vault_id that is not a simple identifier of at most kMaxVaultIdLength. The
/// vault_id may not contain ':', the separator: otherwise two logs could share one identity.
inline constexpr std::size_t kMaxVaultIdLength = 64;
[[nodiscard]] Result<std::string> log_id(LogKind kind, std::string_view vault_id,
                                         std::optional<std::string_view> tenant_id);

/// What the first entry of a log names as its predecessor: H(log-genesis, UTF-8 bytes of the log's
/// identity). Every later hash depends on it, so entries cannot be moved to a log of another
/// tenant, vault or kind.
[[nodiscard]] Result<Sha256Digest> genesis_hash(std::string_view log_id);

/// H(<the log's body tag>, canonical(body)).
[[nodiscard]] Result<Sha256Digest> body_hash(LogKind kind, const JsonValue& body);

/// H(<the log's entry tag>, prev_entry_hash || body_hash), 32 raw bytes each. A chain can be
/// checked from the body hashes alone, which is what an excerpt with elided bodies needs.
[[nodiscard]] Result<Sha256Digest> entry_hash(LogKind kind, const Sha256Digest& prev_entry_hash,
                                              const Sha256Digest& body_hash);

/// The end of a log after `position` entries.
struct LogHead {
  std::uint64_t position = 0;  // 0: the log is empty.
  Sha256Digest entry_hash;     // The genesis hash while the log is empty.

  friend bool operator==(const LogHead&, const LogHead&) = default;
};

[[nodiscard]] Result<LogHead> empty_log(std::string_view log_id);

struct LogEntry {
  std::string log_id;
  std::uint64_t position = 0;  // From 1, without holes.
  Sha256Digest prev_entry_hash;
  Sha256Digest body_hash;
  Sha256Digest entry_hash;
  JsonValue body;  // An object; its contract depends on the log.
  /// Over the 32 raw bytes of entry_hash, under the log's signature tag. The entry hash covers the
  /// body, the whole history before it and the log's identity.
  std::optional<SignatureValue> signature;

  [[nodiscard]] LogHead head() const { return LogHead{position, entry_hash}; }
};

/// The next entry after `head`, unsigned. Fails with invalid_argument when the body is not an
/// object, when the position would overflow, or when an entry of the evidence or custody ledger
/// lacks the random value that lets an excerpt leave its body out (elided_entry.hpp). The caller
/// draws that value: this library has no randomness of its own.
[[nodiscard]] Result<LogEntry> next_entry(LogKind kind, std::string_view log_id,
                                          const LogHead& head, JsonValue body);
/// Signs the entry of a signed log with a custody_signing key.
[[nodiscard]] Result<LogEntry> sign_entry(LogKind kind, LogEntry entry,
                                          const Ed25519PrivateKey& key);

/// One line of a segment, without the newline: the canonical JSON of entry_version, ledger_id,
/// position, prev_entry_hash, body_hash, entry_hash, body, and signature for a signed log.
/// Canonical JSON contains no raw newline. Fails with invalid_argument when a signature is missing
/// or not allowed for the log.
[[nodiscard]] Result<std::string> encode_entry(LogKind kind, const LogEntry& entry);
/// Strict: exactly those members, and the line is its own canonical form. It checks shape only;
/// check_entry() checks the hashes and the link.
[[nodiscard]] Result<LogEntry> decode_entry(LogKind kind, std::string_view line);

/// Why an entry does not continue a log. In the order they are checked; the first one that applies
/// is reported.
enum class LinkCheck : std::uint8_t {
  ok,
  wrong_log,            // The entry names another log.
  wrong_position,       // Not the number after the head: an entry is missing, repeated or moved.
  chain_break,          // It names another predecessor.
  body_hash_mismatch,   // The body is not the one that was hashed.
  entry_hash_mismatch,  // The entry hash does not follow from the predecessor and the body hash.
};

[[nodiscard]] std::string_view to_string(LinkCheck check) noexcept;

/// Checks one entry against the head before it. An error only when hashing itself fails.
/// The signature is a separate question: verify_entry_signature().
[[nodiscard]] Result<LinkCheck> check_entry(LogKind kind, std::string_view log_id,
                                            const LogHead& head, const LogEntry& entry);

/// Verifies an entry's signature with this public key: true only when the entry carries one, names
/// `key_id` and the algorithm, and the signature is valid over the entry hash. Whether the key may
/// be trusted at that time is the verification policy's decision (ADR-0025), not this function's.
[[nodiscard]] Result<bool> verify_entry_signature(LogKind kind, const LogEntry& entry,
                                                  std::string_view key_id,
                                                  const Ed25519PublicKey& key);

}  // namespace agentforge::evidence::ledger
