#include "wire_answer.hpp"

#include <algorithm>
#include <array>
#include <string_view>

namespace agentforge::forensics {
namespace {

using transport::AckReason;
using transport::AckStatus;
using transport::ProtocolErrorCode;

constexpr std::string_view kKeptText = "the batch is refused and stays with the collector";

[[nodiscard]] WireAnswer acknowledge(AckStatus status) noexcept {
  return {.status = status, .reason = std::nullopt, .error = std::nullopt, .detail = ""};
}
[[nodiscard]] WireAnswer reject(AckReason reason) noexcept {
  return {.status = AckStatus::rejected, .reason = reason, .error = std::nullopt, .detail = ""};
}
[[nodiscard]] WireAnswer end_session(ProtocolErrorCode code, std::string_view detail) noexcept {
  return {.status = AckStatus::rejected, .reason = std::nullopt, .error = code, .detail = detail};
}

[[nodiscard]] bool is_about_the_collector(std::string_view reason) noexcept {
  constexpr std::array<std::string_view, 3> kReasons{"unknown_collector", "collector_suspended",
                                                     "collector_revoked"};
  return std::ranges::find(kReasons, reason) != kReasons.end();
}

[[nodiscard]] WireAnswer not_enrolled() noexcept {
  return end_session(ProtocolErrorCode::unknown_collector,
                     "the certificate has no active enrollment");
}

}  // namespace

std::string_view to_string(AnswerRules rules) noexcept {
  return rules == AnswerRules::published ? "published" : "evaluation";
}

WireAnswer answer_batch(const IngestOutcome& outcome, AnswerRules rules) noexcept {
  switch (outcome.status) {
    case IngestStatus::accepted:
      return acknowledge(AckStatus::accepted);
    case IngestStatus::duplicate:
    case IngestStatus::restated:
      return acknowledge(AckStatus::duplicate);
    case IngestStatus::refused:
      break;
  }
  if (outcome.partly_held) {
    return reject(AckReason::sequence_overlap);
  }
  if (outcome.reason == "vault_full") {
    return reject(AckReason::storage_unavailable);
  }
  if (outcome.reason == "collector_id_mismatch") {
    return reject(AckReason::collector_mismatch);
  }
  if (is_about_the_collector(outcome.reason)) {
    return not_enrolled();
  }
  if (rules == AnswerRules::published || outcome.reason == "internal_error") {
    return end_session(ProtocolErrorCode::internal_error, kKeptText);
  }
  const bool contradiction = outcome.reason == "equivocation" || outcome.reason == "batch_conflict";
  return reject(contradiction ? AckReason::sequence_overlap : AckReason::invalid_batch);
}

WireAnswer answer_unavailable() noexcept { return reject(AckReason::storage_unavailable); }

WireAnswer answer_hello(const IngestOutcome& refused) noexcept {
  return is_about_the_collector(refused.reason)
             ? not_enrolled()
             : end_session(ProtocolErrorCode::internal_error,
                           "the vault cannot take this collector's batches");
}

}  // namespace agentforge::forensics
