#pragma once

#include <cstdint>
#include <optional>
#include <string_view>

#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/transport/protocol_error.hpp"
#include "agentforge/transport/protocol_v1.hpp"

/// What a collector is told about a finding of the vault. The vault's reasons are finer than the
/// wire, and what the collector does with an answer cannot be undone: it gives up its copy of a
/// batch after `accepted`, `duplicate` and every refusal that is not retryable.
namespace agentforge::forensics {

enum class AnswerRules : std::uint8_t {
  /// Only answers that transport 1.0 defines, in the meaning it gives them. A finding it has no
  /// answer for ends the session with internal_error, and the collector keeps the batch.
  published,
  /// Also the three wider meanings the owner approved for evaluation in development (ADR-0040
  /// section 14): invalid_batch for a batch that is no acceptable evidence, sequence_overlap for a
  /// held number that came again with another record, and unsupported_version for a minor version
  /// below the one the vault needs. The collector never sends a batch again that is refused in
  /// this way.
  evaluation,
};
[[nodiscard]] std::string_view to_string(AnswerRules rules) noexcept;

/// The answer to one message: an ACK with these members, or the end of the session.
struct WireAnswer {
  transport::AckStatus status = transport::AckStatus::rejected;
  std::optional<transport::AckReason> reason;
  /// Set: ERROR with this code, and the session ends. The members above then mean nothing.
  std::optional<transport::ProtocolErrorCode> error;
  /// For people, with an ERROR. Fixed text.
  std::string_view detail;
};

/// For a BATCH the vault decided on.
[[nodiscard]] WireAnswer answer_batch(const IngestOutcome& outcome, AnswerRules rules) noexcept;
/// For a BATCH the vault could not decide on. Nothing was acknowledged and it is sent again.
[[nodiscard]] WireAnswer answer_unavailable() noexcept;
/// For a HELLO of a collector the vault refuses.
[[nodiscard]] WireAnswer answer_hello(const IngestOutcome& refused) noexcept;

}  // namespace agentforge::forensics
