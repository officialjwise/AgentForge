#include "wire_answer.hpp"

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

namespace agentforge::forensics {
namespace {

using transport::AckReason;
using transport::AckStatus;
using transport::ProtocolErrorCode;

[[nodiscard]] IngestOutcome refused(std::string reason, bool partly_held = false) {
  IngestOutcome outcome;
  outcome.reason = std::move(reason);
  outcome.partly_held = partly_held;
  return outcome;
}
[[nodiscard]] IngestOutcome decided(IngestStatus status) {
  IngestOutcome outcome;
  outcome.status = status;
  return outcome;
}

TEST(WireAnswerTest, WhatIsHeldIsAcknowledgedUnderBothRules) {
  for (const auto rules : {AnswerRules::published, AnswerRules::evaluation}) {
    const auto accepted = answer_batch(decided(IngestStatus::accepted), rules);
    EXPECT_EQ(accepted.status, AckStatus::accepted);
    for (const auto held : {IngestStatus::duplicate, IngestStatus::restated}) {
      EXPECT_EQ(answer_batch(decided(held), rules).status, AckStatus::duplicate);
    }
    EXPECT_EQ(accepted.reason, std::nullopt);
    EXPECT_EQ(accepted.error, std::nullopt);
  }
}

TEST(WireAnswerTest, ThePublishedMeaningsAreUsedUnderBothRules) {
  for (const auto rules : {AnswerRules::published, AnswerRules::evaluation}) {
    EXPECT_EQ(answer_batch(refused("vault_full"), rules).reason, AckReason::storage_unavailable);
    EXPECT_EQ(answer_batch(refused("collector_id_mismatch"), rules).reason,
              AckReason::collector_mismatch);
    EXPECT_EQ(answer_batch(refused("batch_conflict", true), rules).reason,
              AckReason::sequence_overlap);
    for (const auto* gone : {"unknown_collector", "collector_suspended", "collector_revoked"}) {
      EXPECT_EQ(answer_batch(refused(gone), rules).error, ProtocolErrorCode::unknown_collector);
      EXPECT_EQ(answer_hello(refused(gone)).error, ProtocolErrorCode::unknown_collector);
    }
    EXPECT_EQ(answer_batch(refused("internal_error"), rules).error,
              ProtocolErrorCode::internal_error);
  }
}

/// A refusal that is not retryable makes the collector give up its copy. Under the published rules
/// that happens only for a reason whose published meaning covers the finding.
TEST(WireAnswerTest, AFindingWithoutAPublishedAnswerLeavesTheBatchWithTheCollector) {
  for (const auto* reason : {"equivocation", "batch_conflict", "schema_invalid", "event_invalid",
                             "source_not_owned", "a_reason_of_a_later_version"}) {
    const auto answer = answer_batch(refused(reason), AnswerRules::published);
    EXPECT_EQ(answer.error, ProtocolErrorCode::internal_error) << reason;
    EXPECT_EQ(answer.reason, std::nullopt) << reason;
  }
}

TEST(WireAnswerTest, TheWiderMeaningsBelongToTheEvaluationRules) {
  const std::vector<std::pair<std::string, AckReason>> wider{
      {"equivocation", AckReason::sequence_overlap},
      {"batch_conflict", AckReason::sequence_overlap},
      {"schema_invalid", AckReason::invalid_batch},
      {"event_invalid", AckReason::invalid_batch},
  };
  for (const auto& [reason, expected] : wider) {
    const auto answer = answer_batch(refused(reason), AnswerRules::evaluation);
    EXPECT_EQ(answer.status, AckStatus::rejected);
    EXPECT_EQ(answer.reason, expected) << reason;
    EXPECT_EQ(answer.error, std::nullopt) << reason;
  }
}

TEST(WireAnswerTest, WhatCouldNotBeDecidedIsSentAgain) {
  const auto answer = answer_unavailable();
  EXPECT_EQ(answer.status, AckStatus::rejected);
  ASSERT_TRUE(answer.reason.has_value());
  EXPECT_TRUE(transport::is_retryable(*answer.reason));
}

}  // namespace
}  // namespace agentforge::forensics
