#include "agentforge/forensics/retention.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "access_fixture.hpp"
#include "agentforge/forensics/disposition.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
using testing::because;
using testing::kApproval;
using testing::kCaseA;
using testing::kCaseB;
using testing::kTenantA;
using testing::numbered;
using testing::SimulatedSource;
using testing::why;

/// src-a in batches 1 and 3, src-b in batch 2, ten minutes apart.
class RetentionTest : public testing::AccessFixture {
 protected:
  void SetUp() override {
    AccessFixture::SetUp();
    first_.produce(10);
    second_.produce(10);
    expect_accepted(first_, first_.batch(1, 3, 1));
    sources_->advance(600);
    expect_accepted(second_, second_.batch(1, 2, 2));
    sources_->advance(600);
    expect_accepted(first_, first_.batch(4, 5, 3));
  }
  void set_period(std::optional<std::uint64_t> seconds) {
    auto policy = default_tenant_policy(kTenantA);
    policy.retain_for_seconds = seconds;
    const auto set = vault_->set_policy(policy, actor(), because("a test", "CHG-1"));
    ASSERT_TRUE(set) << why(set);
    ASSERT_TRUE(store().refresh());
  }
  /// The shortest period there is, and it is over.
  void end_every_period() {
    set_period(1);
    sources_->advance(1);
  }
  [[nodiscard]] const HeldBatch& batch(std::uint32_t number) {
    return *ledger().batch(SimulatedSource::batch_id(number));
  }
  [[nodiscard]] RetentionView view(std::uint32_t number, std::string_view case_id = {}) {
    return retention_of(store(), batch(number), sources_->clock.now_utc(), case_id);
  }
  /// The states of the three batches.
  [[nodiscard]] std::string states(std::string_view case_id = {}) {
    std::string found;
    for (const std::uint32_t number : {1U, 2U, 3U}) {
      found += std::string(found.empty() ? "" : " ") +
               std::string(to_string(view(number, case_id).state));
    }
    return found;
  }
  [[nodiscard]] std::string hold(std::string_view case_id) {
    const auto placed = place_hold(store(), std::string(case_id), "litigation", actor());
    EXPECT_TRUE(placed) << why(placed);
    return placed ? placed.value() : "";
  }
  [[nodiscard]] VaultResult<std::string> release(const std::string& hold_id) {
    return release_hold(store(), hold_id, "settled", std::string(kApproval), actor());
  }

  SimulatedSource first_;
  SimulatedSource second_{{.source_id = "src-b"}};
};

// ---- The period ------------------------------------------------------------------------------

TEST_F(RetentionTest, WithoutAPeriodEverythingIsKept) {
  sources_->advance(std::int64_t{100} * 365 * 86'400);
  EXPECT_EQ(states(), "retained retained retained");
  EXPECT_FALSE(view(1).eligible_since.has_value());
}

TEST_F(RetentionTest, TheEndOfThePeriodMakesABatchEligibleAndNothingElse) {
  set_period(1'200);
  // The batches arrived at 12:00, 12:10 and 12:20, and it is 12:20.
  EXPECT_EQ(states(), "eligible retained retained");
  EXPECT_EQ(view(1).eligible_since, sources_->clock.now_utc());
  EXPECT_EQ(view(1).policy_version, 2U);
  sources_->advance(599);
  EXPECT_EQ(states(), "eligible retained retained");
  sources_->advance(1);
  EXPECT_EQ(states(), "eligible eligible retained");
  sources_->advance(600);
  const auto files = files_->files_under(layout().directory);
  const auto entries_before = ledger().batches().size();
  ASSERT_TRUE(ingestor_->close_releases());
  ASSERT_TRUE(ingestor_->check_heartbeats());
  ASSERT_TRUE(ingestor_->summarize(true));
  restart_on(files_->after_process_death());
  EXPECT_EQ(states(), "eligible eligible eligible");
  EXPECT_EQ(files_->files_under(layout().directory), files) << "nobody removed anything";
  EXPECT_EQ(ledger().batches().size(), entries_before);
}

TEST_F(RetentionTest, TheNewestPolicyApplies) {
  end_every_period();
  EXPECT_EQ(states(), "eligible eligible eligible");
  set_period(3'600);
  EXPECT_EQ(states(), "retained retained retained");
  EXPECT_EQ(view(1).policy_version, 3U);
  EXPECT_EQ(batch(1).retention_policy_version, 1U) << "as it was when the batch arrived";
  set_period(std::nullopt);
  EXPECT_EQ(states(), "retained retained retained");
}

TEST_F(RetentionTest, APeriodBeyondTheLastYearNeverEnds) {
  for (const auto seconds : {~std::uint64_t{0}, std::uint64_t{1} << 62U, std::uint64_t{1} << 40U}) {
    auto policy = default_tenant_policy(kTenantA);
    policy.retain_for_seconds = seconds;
    if (!vault_->set_policy(policy, actor(), because("a test", "CHG-1"))) {
      continue;  // The contract has its own limit.
    }
    ASSERT_TRUE(store().refresh());
    EXPECT_EQ(states(), "retained retained retained") << seconds;
  }
}

// ---- Holds -----------------------------------------------------------------------------------

TEST_F(RetentionTest, AHoldCoversWhatTheScopeOfTheCaseTouches) {
  end_every_period();
  register_scope(scope_of());
  const auto placed = hold(kCaseA);
  EXPECT_EQ(states(), "held eligible held");
  EXPECT_EQ(view(1).hold_custody_ids, std::vector{placed});
  EXPECT_FALSE(view(1).eligible_since.has_value());
  const auto record = custody("hold_placed").front();
  EXPECT_EQ(text(record, "case_id"), kCaseA);
  EXPECT_EQ(text(record, "reason"), "litigation");
  EXPECT_EQ(*record.find("evidence_count")->if_integer(), 5);
  EXPECT_EQ(text(*record.find("retention_policy"), "policy_version"), "2");
  // What arrives later under the same scope is held too.
  expect_accepted(first_, first_.batch(6, 7, 4));
  EXPECT_EQ(to_string(view(4).state), "held");
  // Also after a restart.
  restart_on(files_->after_power_loss());
  EXPECT_EQ(states(), "held eligible held");
}

TEST_F(RetentionTest, ANarrowerScopeTakesNothingOutOfAHold) {
  end_every_period();
  register_scope(scope_of(kCaseA, 1, {"src-a", "src-b"}));
  const auto wide = hold(kCaseA);
  register_scope(scope_of(kCaseA, 2, {"src-b"}));
  EXPECT_EQ(states(), "held held held");
  const auto narrow = hold(kCaseA);
  EXPECT_EQ(view(1).hold_custody_ids, std::vector{wide});
  EXPECT_EQ(view(2).hold_custody_ids, (std::vector{wide, narrow}));
  ASSERT_TRUE(release(wide));
  EXPECT_EQ(states(), "eligible held eligible");
  // A wider version later reaches further.
  register_scope(scope_of(kCaseA, 3, {"src-a", "src-b"}));
  EXPECT_EQ(states(), "held held held");
}

// Access to a case can always be taken away, also while a hold on the case is in force: a scope
// gives access, and a hold preserves. A narrower scope, a closed case and a revoked one each leave
// under the hold everything that it protected, and nothing of it can be disposed of.
TEST_F(RetentionTest, AHoldKeepsEverythingWhenItsCaseIsNarrowedClosedOrRevoked) {
  end_every_period();
  register_scope(scope_of(kCaseA, 1, {"src-a", "src-b"}));
  const auto placed = hold(kCaseA);
  const auto expect_all_protected = [&](std::string_view after) {
    EXPECT_EQ(states(), "held held held") << after;
    for (std::uint32_t number = 1; number <= 3; ++number) {
      EXPECT_EQ(view(number).hold_custody_ids, std::vector{placed}) << after;
      const auto outcome = dispose_original(store(),
                                            {.batch_id = SimulatedSource::batch_id(number),
                                             .reason = "its period has ended",
                                             .approval_id = std::string(kApproval)},
                                            actor());
      ASSERT_TRUE(outcome) << why(outcome);
      EXPECT_EQ(outcome.value().refusal, "evidence_held") << after << ", batch " << number;
    }
  };
  ASSERT_NO_FATAL_FAILURE(expect_all_protected("the hold was placed"));

  register_scope(scope_of(kCaseA, 2, {"src-b"}));
  ASSERT_NO_FATAL_FAILURE(expect_all_protected("the scope was narrowed"));
  auto closed = scope_of(kCaseA, 3, {"src-b"});
  closed.status = access::CaseStatus::closed;
  register_scope(closed);
  ASSERT_NO_FATAL_FAILURE(expect_all_protected("the case was closed"));
  auto revoked = scope_of(kCaseA, 4, {"src-b"});
  revoked.status = access::CaseStatus::revoked;
  register_scope(revoked);
  ASSERT_NO_FATAL_FAILURE(expect_all_protected("the case was revoked"));
  restart_on(files_->after_power_loss());
  ASSERT_NO_FATAL_FAILURE(expect_all_protected("a restart"));

  // Only the release of the hold ends its protection.
  ASSERT_TRUE(release(placed));
  EXPECT_EQ(states(), "eligible eligible eligible");
}

TEST_F(RetentionTest, ARangeThatCutsABatchHoldsAllOfIt) {
  end_every_period();
  auto scope = scope_of();
  const auto middle = ids_of(1)[1];
  scope.evidence_ranges = {{.first_evidence_id = middle, .last_evidence_id = middle}};
  register_scope(scope);
  static_cast<void>(hold(kCaseA));
  EXPECT_EQ(states(), "held eligible eligible");
  EXPECT_EQ(*custody("hold_placed").front().find("evidence_count")->if_integer(), 1)
      << "the count is of records in the scope";
}

TEST_F(RetentionTest, EachCaseSeesItsOwnHoldsOnly) {
  end_every_period();
  register_scope(scope_of(kCaseA));
  register_scope(scope_of(kCaseB));
  const auto of_a = hold(kCaseA);
  EXPECT_EQ(states(), "held eligible held");
  EXPECT_EQ(states(kCaseA), "held eligible held");
  EXPECT_EQ(states(kCaseB), "eligible eligible eligible");
  // The same through the interface.
  Ask question{.operation = "evidence.get", .query = testing::get_query(ids_of(1).front())};
  const auto for_a = ask(question);
  EXPECT_EQ(text(*for_a.answer.result.find("item")->find("retention"), "state"), "held");
  question.case_id = kCaseB;
  const auto for_b = ask(question);
  const auto& retention = *for_b.answer.result.find("item")->find("retention");
  EXPECT_EQ(text(retention, "state"), "eligible");
  EXPECT_TRUE(retention.find("hold_custody_ids")->if_array()->empty());
  // And in the history of the record.
  const auto holds_in_history = [&](std::string_view case_id) {
    Ask of_record{.operation = "custody.history",
                  .query = testing::history_query(ids_of(1).front()),
                  .case_id = std::string(case_id)};
    const auto entries = items(ask(of_record), "entries");
    return std::ranges::count_if(entries, [&](const evidence::JsonValue& entry) {
      return text(entry, "custody_id") == of_a;
    });
  };
  EXPECT_EQ(holds_in_history(kCaseA), 1);
  EXPECT_EQ(holds_in_history(kCaseB), 0);
}

TEST_F(RetentionTest, TwoHoldsEndOneByOne) {
  end_every_period();
  register_scope(scope_of(kCaseA));
  register_scope(scope_of(kCaseB));
  const auto one = hold(kCaseA);
  const auto two = hold(kCaseB);
  ASSERT_TRUE(release(one));
  EXPECT_EQ(states(), "held eligible held");
  const auto released = custody("hold_released").front();
  EXPECT_EQ(text(*released.find("details"), "hold_custody_id"), one);
  EXPECT_EQ(text(released, "approval_id"), kApproval);
  EXPECT_EQ(release(one).error().code, VaultErrorCode::not_found) << "it has ended";
  ASSERT_TRUE(release(two));
  EXPECT_EQ(states(), "eligible eligible eligible");
}

TEST_F(RetentionTest, AHoldOnlyPreservesSoItIsPlacedOnAClosedCaseToo) {
  end_every_period();
  register_scope(scope_of());
  auto revoked = scope_of(kCaseA, 2);
  revoked.status = access::CaseStatus::revoked;
  register_scope(revoked);
  static_cast<void>(hold(kCaseA));
  EXPECT_EQ(states(), "held eligible held");
}

TEST_F(RetentionTest, WhatAHoldNeeds) {
  register_scope(scope_of());
  const auto records = custody().size();
  EXPECT_EQ(place_hold(store(), std::string(kCaseB), "x", actor()).error().code,
            VaultErrorCode::not_registered);
  EXPECT_EQ(place_hold(store(), std::string(kCaseA), "", actor()).error().code,
            VaultErrorCode::invalid_argument);
  EXPECT_EQ(custody().size(), records);
  const auto placed = hold(kCaseA);
  for (const auto& [reason, approval] :
       std::vector<std::pair<std::string, std::string>>{{"", std::string(kApproval)},
                                                        {"x", ""},
                                                        {"x", "someone said so"},
                                                        {"x", numbered("pdc", 1)}}) {
    EXPECT_EQ(release_hold(store(), placed, reason, approval, actor()).error().code,
              VaultErrorCode::invalid_argument);
  }
  EXPECT_EQ(release(numbered("cus", 999)).error().code, VaultErrorCode::not_found);
  EXPECT_EQ(states(), "held retained held");
  EXPECT_EQ(custody().size(), records + 1);
}

TEST_F(RetentionTest, ACaseHasAsManyHoldsAsItsAnswersCanName) {
  register_scope(scope_of());
  std::string last;
  for (std::size_t number = 0; number < kMaxHoldsPerCase; ++number) {
    last = hold(kCaseA);
  }
  EXPECT_EQ(place_hold(store(), std::string(kCaseA), "one more", actor()).error().code,
            VaultErrorCode::invalid_argument);
  const Ask question{.operation = "evidence.get", .query = testing::get_query(ids_of(1).front())};
  EXPECT_EQ(ask(question).code(), "");
  ASSERT_TRUE(release(last));
  static_cast<void>(hold(kCaseA));
}

TEST_F(RetentionTest, AHoldIsDurableWhenItIsPlaced) {
  register_scope(scope_of());
  const auto placed = hold(kCaseA);
  restart_on(files_->after_power_loss());
  EXPECT_EQ(view(1).hold_custody_ids, std::vector{placed});
}

}  // namespace
}  // namespace agentforge::forensics
