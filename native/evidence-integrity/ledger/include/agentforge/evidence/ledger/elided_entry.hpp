#pragma once

#include <cstdint>
#include <string>
#include <string_view>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/result.hpp"

/// Entries whose content an excerpt leaves out (ADR-0040 sections 3 and 10A). The body goes, its
/// hash stays, and the chain can still be checked.
namespace agentforge::evidence::ledger {

/// True when the body holds the random value that keeps its hash from being confirmed by guessing:
/// `salt` (32 lowercase hex) in an evidence ledger, `custody_id` in a custody ledger. False for the
/// other logs, whose entries no excerpt contains.
[[nodiscard]] bool has_blinding_value(LogKind kind, const JsonValue& body);

/// Elided entry v1 (packages/contracts/schemas/evidence/elided-entry.v1.schema.json).
struct ElidedEntry {
  std::string log_id;
  std::uint64_t position = 0;  // From 1.
  Sha256Digest prev_entry_hash;
  Sha256Digest body_hash;

  friend bool operator==(const ElidedEntry&, const ElidedEntry&) = default;
};

/// Fails with invalid_argument when the body has no blinding value: its hash could then disclose
/// what the elision is meant to hide.
[[nodiscard]] Result<ElidedEntry> elide_entry(LogKind kind, const LogEntry& entry);

/// One line of an excerpt, without the newline, in canonical form.
[[nodiscard]] Result<std::string> encode_elided_entry(const ElidedEntry& entry);
/// Strict: exactly the contract's members, and the line is its own canonical form.
[[nodiscard]] Result<ElidedEntry> decode_elided_entry(std::string_view line);

/// Checks an elided entry against the head before it: wrong_log, wrong_position, chain_break or
/// ok. A wrong body hash cannot show here; it breaks the chain at the next entry.
[[nodiscard]] LinkCheck check_elided_entry(std::string_view log_id, const LogHead& head,
                                           const ElidedEntry& entry) noexcept;
/// The head after the entry: its hash follows from the predecessor and the body hash.
[[nodiscard]] Result<LogHead> head_after(LogKind kind, const ElidedEntry& entry);

}  // namespace agentforge::evidence::ledger
