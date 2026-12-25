#include "agentforge/forensics/custody.hpp"

#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "contract_files.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::contract;

[[nodiscard]] std::string presence_name(Presence presence) {
  switch (presence) {
    case Presence::never:
      return "never";
    case Presence::optional:
      return "optional";
    case Presence::required:
      return "required";
  }
  return "";
}

[[nodiscard]] CustodyEntry acquisition_entry() {
  CustodyEntry entry;
  entry.action = "acquisition";
  entry.actor = vault_actor("test-vault");
  entry.outcome_code = "ok";
  entry.details = acquisition_details({.batch_id = "bat_01j0000000e008000000000001",
                                       .collector_id = "collector-1",
                                       .source_id = "src-a",
                                       .stream_epoch = 0,
                                       .first_sequence = 1,
                                       .last_sequence = 3,
                                       .commit_position = 5,
                                       .basis = std::string(kBasisIngestion)});
  return entry;
}

const evidence::UtcTime kNow = evidence::testing::utc("2026-03-01T12:00:00Z");
constexpr std::string_view kCustodyId = "cus_01j0000000e008000000000001";

TEST(CustodyActionsTest, TheTableIsTheContractsTable) {
  const auto file = contract("schemas/evidence/custody-actions.json");
  const auto* actions = file.find("actions")->if_object();
  ASSERT_NE(actions, nullptr);
  ASSERT_EQ(actions->size(), kCustodyActions.size());
  for (std::size_t index = 0; index < actions->size(); ++index) {
    const auto& member = (*actions)[index];
    const auto& rule = kCustodyActions.at(index);
    EXPECT_EQ(member.name, rule.name);
    EXPECT_EQ(*member.value.find("phase")->if_string(), rule.phase_required ? "required" : "none");
    EXPECT_EQ(*member.value.find("access")->if_string(), presence_name(rule.access));
    EXPECT_EQ(*member.value.find("reason")->if_string(),
              rule.reason_required ? "required" : "optional");
    EXPECT_EQ(*member.value.find("approval")->if_string(),
              rule.approval_required ? "required" : "optional");
  }
}

TEST(CustodyBodyTest, WhatTheContractDemandsIsDemandedBeforeWriting) {
  EXPECT_TRUE(custody_body(acquisition_entry(), kCustodyId, kNow, testing::test_tool()));
  const auto refused = [](const CustodyEntry& entry) {
    const auto body = custody_body(entry, kCustodyId, kNow, testing::test_tool());
    EXPECT_FALSE(body) << entry.action;
    if (!body) {
      EXPECT_EQ(body.error().code, VaultErrorCode::invalid_argument);
    }
  };
  auto unknown = acquisition_entry();
  unknown.action = "borrowed";
  refused(unknown);
  auto phase = acquisition_entry();
  phase.phase = "release_attempted";
  refused(phase);
  auto access = acquisition_entry();
  access.access = JsonValue::object({});
  refused(access);
  auto no_details = acquisition_entry();
  no_details.details = JsonValue();
  refused(no_details);
  for (const auto& rule : kCustodyActions) {
    CustodyEntry entry = acquisition_entry();
    entry.action = rule.name;
    entry.phase = rule.phase_required ? "release_attempted" : "";
    entry.access = rule.access == Presence::required ? JsonValue::object({}) : JsonValue();
    entry.reason = rule.reason_required ? "because" : "";
    entry.approval_id = rule.approval_required ? "apr_01j0000000e008000000000001" : "";
    EXPECT_TRUE(custody_body(entry, kCustodyId, kNow, testing::test_tool())) << rule.name;
    if (rule.reason_required) {
      auto without = entry;
      without.reason.clear();
      refused(without);
      without.reason = "two\nlines";
      refused(without);
    }
    if (rule.approval_required) {
      auto without = entry;
      without.approval_id.clear();
      refused(without);
    }
    if (rule.phase_required) {
      auto without = entry;
      without.phase.clear();
      refused(without);
    }
    if (rule.access == Presence::required) {
      auto without = entry;
      without.access = JsonValue();
      refused(without);
    }
  }
}

TEST(CustodyBodyTest, ADispositionRefusedForItsMissingApprovalIsRecordedWithoutOne) {
  auto entry = acquisition_entry();
  entry.action = "disposition";
  entry.reason = "no longer needed";
  EXPECT_FALSE(custody_body(entry, kCustodyId, kNow, testing::test_tool()));
  entry.outcome_code = kApprovalMissing;
  EXPECT_TRUE(custody_body(entry, kCustodyId, kNow, testing::test_tool()));
}

TEST(CustodyBodyTest, TheMembersAreTheContractsMembers) {
  const auto body =
      custody_body(acquisition_entry(), kCustodyId, kNow, testing::test_tool()).value();
  const auto schema = contract("schemas/evidence/custody-record.v1.schema.json");
  const auto* required = schema.find("properties")->find("body")->find("required")->if_array();
  ASSERT_NE(required, nullptr);
  ASSERT_EQ(body.if_object()->size(), required->size());
  for (const auto& name : *required) {
    EXPECT_NE(body.find(*name.if_string()), nullptr) << *name.if_string();
  }
}

}  // namespace
}  // namespace agentforge::forensics
