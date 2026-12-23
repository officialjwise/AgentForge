#pragma once

#include <cstddef>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/result.hpp"

/// Parts of a ledger in an export bundle (ADR-0040 section 10A), as pure functions. No files: the
/// vault writes and the offline verifier reads them, and neither links the other.
namespace agentforge::evidence::exports {

/// What an export manifest states about one excerpt.
struct Excerpt {
  std::string log_id;
  ledger::LogHead after;  // The head before the first line; position 0 is the start of the log.
  ledger::LogHead last;   // The head after the last line.
  std::uint64_t elided_count = 0;

  friend bool operator==(const Excerpt&, const Excerpt&) = default;
};

[[nodiscard]] JsonValue excerpt_to_json(const Excerpt& excerpt);
/// Strict, and at least one line; no more elided entries than lines; the genesis hash at 0.
[[nodiscard]] Result<Excerpt> decode_excerpt(const JsonValue& value);

/// Why the lines are not the excerpt the manifest states. The first that applies is reported.
enum class ExcerptCheck : std::uint8_t {
  ok,
  not_an_entry,         // The line is neither an entry nor an elided entry of this log's kind.
  wrong_log,            // As ledger::LinkCheck, up to entry_hash_mismatch.
  wrong_position,       //
  chain_break,          //
  body_hash_mismatch,   //
  entry_hash_mismatch,  //
  wrong_end,            // The last line is not the stated one.
  wrong_elided_count,   // More or fewer entries are elided than stated.
};

[[nodiscard]] std::string_view to_string(ExcerptCheck check) noexcept;

struct ExcerptFinding {
  ExcerptCheck check = ExcerptCheck::ok;
  std::size_t index = 0;  // The line it was found at; the number of lines for the last two and ok.

  friend bool operator==(const ExcerptFinding&, const ExcerptFinding&) = default;
};

/// Walks the lines from `excerpt.after` to `excerpt.last`. It shows that the lines are one
/// unbroken part of the log. That the log itself is the vault's needs a signed checkpoint that
/// covers `last`, and nothing here shows why an entry was elided. Signatures of custody entries
/// are a separate question: ledger::verify_entry_signature().
[[nodiscard]] Result<ExcerptFinding> check_excerpt(ledger::LogKind kind, const Excerpt& excerpt,
                                                   std::span<const std::string> lines);

}  // namespace agentforge::evidence::exports
