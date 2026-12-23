#include "agentforge/forensics/custody_state.hpp"

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/custody.hpp"
#include "contract_files.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
using evidence::JsonValue;
using testing::contract;
using testing::why;

constexpr std::string_view kCaseA = "case_01j0000000e008000000000001";
constexpr std::string_view kCaseB = "case_01j0000000e008000000000002";
constexpr std::string_view kServiceA = "svc_01j0000000e008000000000001";
constexpr std::string_view kServiceB = "svc_01j0000000e008000000000002";
constexpr std::string_view kApproval = "apr_01j0000000e008000000000001";
constexpr std::string_view kConflict = "cfl_01j0000000e008000000000001";
constexpr std::string_view kExport = "exp_01j0000000e008000000000001";

[[nodiscard]] std::string numbered(std::string_view prefix, std::uint32_t number) {
  const auto digits = std::to_string(number);
  return std::string(prefix) + "_01j0000000e008" + std::string(12 - digits.size(), '0') + digits;
}
[[nodiscard]] evidence::Sha256Digest hash(char digit) {
  return evidence::parse_hash_string("sha256:" + std::string(64, digit)).value();
}

/// What one test says about an access.
struct Attempt {
  std::uint32_t access = 1;
  std::int64_t number = 1;
  std::string service{kServiceA};
  std::string key = "key-1";
  char query = '1';
  std::string case_id{kCaseA};
  std::string operation = "evidence.list";
};

[[nodiscard]] JsonValue access_object(const Attempt& attempt) {
  return JsonValue::object({
      {"access_id", numbered("acc", attempt.access)},
      {"idempotency_key", attempt.key},
      {"attempt", attempt.number},
      {"operation", attempt.operation},
      {"service_id", attempt.service.empty() ? JsonValue(nullptr) : JsonValue(attempt.service)},
      {"session_ref", nullptr},
      {"client_id", nullptr},
      {"auth_time_utc", nullptr},
      {"mfa", nullptr},
      {"decision_id", nullptr},
      {"decision_policy_version", nullptr},
      {"correlation_id", nullptr},
      {"scope_version", nullptr},
      {"scope_digest", nullptr},
      {"query_hash", hash(attempt.query).to_string()},
  });
}

class CustodyStateTest : public ::testing::Test {
 protected:
  [[nodiscard]] static CustodyEntry entry(std::string action, std::string_view case_id = {}) {
    CustodyEntry made;
    made.action = std::move(action);
    made.actor = vault_actor("test-vault");
    made.case_id = case_id;
    made.details = JsonValue::object({});
    return made;
  }
  [[nodiscard]] static CustodyEntry access(std::string phase, const Attempt& attempt,
                                           std::vector<std::string_view> evidence = {}) {
    auto made = entry("access", attempt.case_id);
    made.phase = std::move(phase);
    made.access = access_object(attempt);
    evidence::JsonArray ids(evidence.begin(), evidence.end());
    made.details = JsonValue::object({
        {"target_access_id", nullptr},
        {"target_attempt", nullptr},
        {"stated_by", made.phase == "access_recorded" ? "control_plane" : "vault"},
        {"access_kind", nullptr},
        {"occurred_at_utc", nullptr},
        {"evidence_ids", evidence.empty() ? JsonValue(nullptr) : JsonValue(std::move(ids))},
    });
    return made;
  }
  [[nodiscard]] static CustodyEntry reported(std::string phase, const Attempt& own,
                                             const Attempt& target) {
    auto made = access(std::move(phase), own);
    made.details.set("stated_by", "control_plane");
    made.details.set("target_access_id", numbered("acc", target.access));
    made.details.set("target_attempt", target.number);
    return made;
  }
  [[nodiscard]] static access::CaseScope scope(std::string_view case_id, std::uint64_t version,
                                               std::vector<std::string> sources = {"src-a"}) {
    return {.tenant_id = std::string(testing::kTenantA),
            .case_id = std::string(case_id),
            .scope_version = version,
            .purpose = "incident_response",
            .source_ids = std::move(sources),
            .ingest_from_utc = std::nullopt,
            .ingest_until_utc = std::nullopt,
            .evidence_ranges = {}};
  }
  [[nodiscard]] static CustodyEntry registration(const access::CaseScope& scope,
                                                 JsonValue resolution = nullptr) {
    auto made = entry("case_scope_registered", scope.case_id);
    made.details =
        JsonValue::object({{"scope_digest", access::case_scope_digest(scope).value().to_string()},
                           {"case_scope", access::case_scope_to_json(scope)},
                           {"resolution", std::move(resolution)}});
    return made;
  }
  [[nodiscard]] static CustodyEntry conflict(const access::CaseScope& registered) {
    auto made = entry("case_scope_conflict", registered.case_id);
    made.details = JsonValue::object(
        {{"conflict_id", kConflict},
         {"scope_version", std::to_string(registered.scope_version)},
         {"registered_digest", access::case_scope_digest(registered).value().to_string()},
         {"offered_digest", hash('9').to_string()}});
    return made;
  }
  [[nodiscard]] static CustodyEntry exported(std::string phase) {
    auto made = entry("export", kCaseA);
    made.phase = std::move(phase);
    made.reason = "for the lab";
    made.evidence_count = 2;
    made.object_hashes = {hash('a')};
    made.details = JsonValue::object(
        {{"export_id", kExport}, {"mode", "full"}, {"manifest_hash", hash('7').to_string()}});
    return made;
  }

  /// Applies the record after the ones before it. Its identifier is numbered like its position.
  VaultResult<void> add(const CustodyEntry& entry) {
    const auto position = state_.locations().size() + 1;
    const auto body = custody_body(entry, numbered("cus", static_cast<std::uint32_t>(position)),
                                   sources_.clock.now_utc(), testing::test_tool());
    if (!body) {
      return VaultResult<void>::failure(body.error());
    }
    const auto checked = state_.check(body.value());
    const auto before = state_.locations().size();
    auto applied = state_.apply(
        body.value(), {.position = position, .location = {.segment = 1, .offset = position}});
    EXPECT_EQ(static_cast<bool>(checked), static_cast<bool>(applied));
    EXPECT_EQ(state_.locations().size(), before + (applied ? 1U : 0U));
    return applied;
  }
  void accept(const CustodyEntry& entry) {
    const auto added = add(entry);
    ASSERT_TRUE(added) << why(added);
  }
  void refuse(const CustodyEntry& entry) {
    const auto added = add(entry);
    ASSERT_FALSE(added) << entry.action << " " << entry.phase;
    EXPECT_EQ(added.error().code, VaultErrorCode::log_corrupt) << added.error().detail;
  }
  [[nodiscard]] static AttemptKey key(const Attempt& attempt) {
    return {numbered("acc", attempt.access), attempt.number};
  }

  testing::TestSources sources_;
  CustodyState state_;
};

TEST_F(CustodyStateTest, TheGoldenRecordsAreUnderstood) {
  const auto file = contract("fixtures/evidence-log/bodies/custody.json");
  const auto* bodies = file.find("bodies")->if_array();
  ASSERT_NE(bodies, nullptr);
  ASSERT_FALSE(bodies->empty());
  std::uint64_t position = 0;
  for (const auto& body : *bodies) {
    const auto applied = state_.apply(body, {.position = ++position, .location = {}});
    ASSERT_TRUE(applied) << position << ": " << why(applied);
  }
  EXPECT_FALSE(state_.acquired_commits().empty());
}

TEST_F(CustodyStateTest, TwoAcquisitionsOfOneCommitAreCorruption) {
  auto acquired = entry("acquisition");
  acquired.object_hashes = {hash('a')};
  acquired.details = acquisition_details({.batch_id = "bat_01j0000000e008000000000001",
                                          .collector_id = "col-1",
                                          .source_id = "src-a",
                                          .stream_epoch = 0,
                                          .first_sequence = 1,
                                          .last_sequence = 3,
                                          .commit_position = 5,
                                          .basis = std::string(kBasisIngestion)});
  accept(acquired);
  EXPECT_TRUE(state_.acquired_commits().contains(5));
  EXPECT_EQ(state_.records_of_object(hash('a')), std::vector<std::uint64_t>{1});
  EXPECT_TRUE(state_.records_of_object(hash('b')).empty());
  refuse(acquired);
}

// ---- Cases -----------------------------------------------------------------------------------

TEST_F(CustodyStateTest, ScopeVersionsFollowEachOther) {
  refuse(registration(scope(kCaseA, 2)));
  accept(registration(scope(kCaseA, 1)));
  refuse(registration(scope(kCaseA, 1)));  // A repeat is acknowledged and never written.
  refuse(registration(scope(kCaseA, 3)));
  accept(registration(scope(kCaseA, 2, {"src-a", "src-b"})));
  accept(registration(scope(kCaseB, 1)));
  const auto* record = state_.find_case(kCaseA);
  ASSERT_NE(record, nullptr);
  EXPECT_EQ(record->versions.size(), 2U);
  EXPECT_EQ(record->scope().source_ids.size(), 2U);
  EXPECT_EQ(record->records, (std::vector<std::uint64_t>{1, 2}));
  EXPECT_EQ(state_.find_case(kCaseB)->records, std::vector<std::uint64_t>{3});
}

TEST_F(CustodyStateTest, AScopeIsWhatItsDigestSaysAndOfItsCase) {
  auto other_digest = registration(scope(kCaseA, 1));
  other_digest.details.set("scope_digest", hash('1').to_string());
  refuse(other_digest);
  auto other_case = registration(scope(kCaseA, 1));
  other_case.case_id = kCaseB;
  refuse(other_case);
}

TEST_F(CustodyStateTest, AConflictStaysOpenUntilAVersionResolvesIt) {
  const auto first = scope(kCaseA, 1);
  accept(registration(first));
  refuse(conflict(scope(kCaseA, 2)));
  accept(conflict(first));
  ASSERT_TRUE(state_.find_case(kCaseA)->conflict.has_value());
  EXPECT_EQ(state_.find_case(kCaseA)->registered.open_conflict_id, std::string(kConflict));
  refuse(conflict(first));
  refuse(registration(scope(kCaseA, 2)));
  const auto resolution = [](std::string_view last) {
    return JsonValue::object({{"conflict_id", kConflict},
                              {"superseded", JsonValue::object({{"first", "2"}, {"last", last}})},
                              {"decision_id", "pdc_01j0000000e008000000000001"}});
  };
  refuse(registration(scope(kCaseA, 5), resolution("3")));
  accept(registration(scope(kCaseA, 5), resolution("4")));
  EXPECT_FALSE(state_.find_case(kCaseA)->conflict.has_value());
  EXPECT_FALSE(state_.find_case(kCaseA)->registered.open_conflict_id.has_value());
  EXPECT_EQ(state_.find_case(kCaseA)->scope().scope_version, 5U);
}

TEST_F(CustodyStateTest, NothingIsRecordedForAnUnregisteredCase) {
  refuse(access("release_attempted", {}));
  auto hold = entry("hold_placed", kCaseA);
  hold.reason = "an incident";
  refuse(hold);
}

// ---- Accesses --------------------------------------------------------------------------------

class CustodyAccessTest : public CustodyStateTest {
 protected:
  void SetUp() override {
    accept(registration(scope(kCaseA, 1)));
    accept(registration(scope(kCaseB, 1)));
  }
};

TEST_F(CustodyAccessTest, AnAttemptIsUsedOnceAndARetryIsTheNextOne) {
  accept(access("release_refused", {}));
  ASSERT_NE(state_.attempt(key({})), nullptr);
  EXPECT_FALSE(state_.attempt(key({}))->outcome_custody_id.empty());
  refuse(access("release_attempted", {}));
  accept(access("release_attempted", {.number = 2}));
  EXPECT_TRUE(state_.attempt(key({.number = 2}))->outcome_custody_id.empty());
  EXPECT_EQ(state_.open_releases().size(), 1U);
}

TEST_F(CustodyAccessTest, AnAccessAndItsKeyStandForOneRequest) {
  accept(access("release_refused", {}));
  refuse(access("release_refused", {.number = 2, .key = "key-2"}));
  refuse(access("release_refused", {.number = 2, .query = '2'}));
  refuse(access("release_refused", {.number = 2, .case_id = std::string(kCaseB)}));
  refuse(access("release_refused", {.number = 2, .operation = "evidence.get"}));
  refuse(access("release_refused", {.number = 2, .service = std::string(kServiceB)}));
  refuse(access("release_refused", {.access = 2}));  // The same key for another access.
  accept(access("release_refused", {.access = 2, .service = std::string(kServiceB)}));
  accept(access("release_refused", {.access = 3, .key = "key-3"}));
}

TEST_F(CustodyAccessTest, AReleaseHasOneOutcome) {
  refuse(access("release_completed", {}));
  accept(access("release_attempted", {}));
  accept(access("release_completed", {}));
  EXPECT_EQ(state_.attempt(key({}))->custody_id, numbered("cus", 3));
  EXPECT_EQ(state_.attempt(key({}))->outcome_custody_id, numbered("cus", 4));
  EXPECT_TRUE(state_.open_releases().empty());
  refuse(access("release_failed", {}));
  refuse(access("release_completed", {.number = 2}));
}

TEST_F(CustodyAccessTest, TheControlPlaneStatesAnOutcomeInAnAccessOfItsOwn) {
  const Attempt target{};
  const Attempt own{.access = 9, .key = "key-9", .operation = "custody.record_outcome"};
  accept(access("release_attempted", target, {numbered("evd", 1)}));
  auto other_service = own;
  other_service.service = kServiceB;
  refuse(reported("release_failed", other_service, target));
  auto other_case = own;
  other_case.case_id = kCaseB;
  refuse(reported("release_failed", other_case, target));
  refuse(reported("release_failed", own, {.number = 2}));
  accept(reported("release_failed", own, target));
  EXPECT_EQ(state_.attempt(key(target))->outcome_custody_id, numbered("cus", 4));
  EXPECT_NE(state_.attempt(key(own)), nullptr);
  auto again = own;
  again.number = 2;
  refuse(reported("release_failed", again, target));
  refuse(access("release_completed", target));
  // The record of the outcome belongs to what is known about the evidence.
  EXPECT_EQ(state_.records_of_evidence(numbered("evd", 1), kCaseA),
            (std::vector<std::uint64_t>{3, 4}));
}

TEST_F(CustodyAccessTest, TheTwoSidesNeverSpeakForEachOther) {
  accept(access("release_attempted", {}));
  auto no_target = access("release_completed", {});
  no_target.details.set("stated_by", "control_plane");
  refuse(no_target);
  auto attempt = access("release_attempted", {.number = 2});
  attempt.details.set("stated_by", "control_plane");
  refuse(attempt);
  auto recorded = access("access_recorded", {.number = 2});
  recorded.details.set("stated_by", "vault");
  refuse(recorded);
  refuse(access("release_imagined", {.number = 2}));
  accept(access("access_recorded", {.number = 2}));
  EXPECT_FALSE(state_.attempt(key({.number = 2}))->outcome_custody_id.empty());
}

TEST_F(CustodyAccessTest, WhoWasGivenARecordIsFoundPerCase) {
  const auto first = numbered("evd", 1);
  const auto second = numbered("evd", 2);
  accept(access("release_attempted", {}, {first, second}));  // 3
  accept(access("release_completed", {}));                   // 4
  accept(access("release_attempted", {.access = 2, .key = "key-2", .case_id = std::string(kCaseB)},
                {second}));  // 5
  EXPECT_EQ(state_.records_of_evidence(first, kCaseA), (std::vector<std::uint64_t>{3, 4}));
  EXPECT_EQ(state_.records_of_evidence(second, kCaseA), (std::vector<std::uint64_t>{3, 4}));
  EXPECT_EQ(state_.records_of_evidence(second, kCaseB), std::vector<std::uint64_t>{5});
  EXPECT_EQ(state_.records_of_evidence(second, ""), (std::vector<std::uint64_t>{3, 4, 5}));
  EXPECT_TRUE(state_.records_of_evidence(first, kCaseB).empty());
  refuse(access("release_attempted", {.access = 3, .key = "key-3"}, {second, first}));
}

// ---- Holds, dispositions, copies and exports ---------------------------------------------------

TEST_F(CustodyAccessTest, AHoldIsReleasedOnceAndByItsOwnCase) {
  auto hold = entry("hold_placed", kCaseA);
  hold.reason = "an incident";
  accept(registration(scope(kCaseA, 2)));
  accept(hold);
  ASSERT_EQ(state_.holds().size(), 1U);
  EXPECT_EQ(state_.holds().front().first_version, 1U);
  auto release = entry("hold_released", kCaseB);
  release.reason = "closed";
  release.approval_id = kApproval;
  release.details = JsonValue::object({{"hold_custody_id", numbered("cus", 4)}});
  refuse(release);
  release.case_id = kCaseA;
  accept(release);
  EXPECT_TRUE(state_.hold(numbered("cus", 4))->released);
  refuse(release);
}

TEST_F(CustodyAccessTest, AnOriginalIsDisposedOfOnce) {
  auto disposition = entry("disposition");
  disposition.reason = "no longer needed";
  disposition.approval_id = kApproval;
  disposition.object_hashes = {hash('a')};
  disposition.details = JsonValue::object(
      {{"batch_id", "bat_01j0000000e008000000000001"}, {"tombstone_position", nullptr}});
  accept(disposition);  // Refused, and recorded.
  EXPECT_TRUE(state_.dispositions().empty());
  disposition.details.set("tombstone_position", "12");
  refuse(disposition);  // Under no policy.
  disposition.retention_policy = PolicyReference{.version = 1, .hash = hash('5')};
  accept(disposition);
  EXPECT_EQ(state_.dispositions().at("bat_01j0000000e008000000000001").tombstone_position, 12U);
  refuse(disposition);
  EXPECT_EQ(state_.records_of_object(hash('a')), (std::vector<std::uint64_t>{3, 4}));
}

TEST_F(CustodyAccessTest, RemovedLogEndsAreCounted) {
  auto removed = entry("retained_copy_removed");
  removed.reason = "looked at";
  removed.object_hashes = {hash('a')};
  removed.details = JsonValue::object({{"kind", "quarantine_copy"}});
  accept(removed);
  EXPECT_EQ(state_.removed_ends(hash('a')), 0U);
  removed.details = JsonValue::object({{"kind", "recovered_bytes"}});
  accept(removed);
  accept(removed);
  EXPECT_EQ(state_.removed_ends(hash('a')), 2U);
}

TEST_F(CustodyAccessTest, AnExportIsAttemptedOnceAndHasOneOutcome) {
  refuse(exported("release_completed"));
  accept(exported("release_attempted"));
  EXPECT_EQ(state_.open_releases().size(), 1U);
  refuse(exported("release_attempted"));
  auto other = exported("release_completed");
  other.details.set("manifest_hash", hash('8').to_string());
  refuse(other);
  accept(exported("outcome_indeterminate"));
  EXPECT_TRUE(state_.open_releases().empty());
  EXPECT_EQ(state_.exports().at(std::string(kExport)).originals.size(), 1U);
  refuse(exported("release_failed"));
}

TEST_F(CustodyAccessTest, AnUnknownActionIsListedAndChangesNothingElse) {
  auto body = custody_body(entry("verification", kCaseA), numbered("cus", 3),
                           sources_.clock.now_utc(), testing::test_tool())
                  .value();
  body.set("action", "transfer");
  ASSERT_TRUE(state_.apply(body, {.position = 3, .location = {}}));
  EXPECT_EQ(state_.locations().size(), 3U);
  EXPECT_EQ(state_.find_case(kCaseA)->records.back(), 3U);
}

}  // namespace
}  // namespace agentforge::forensics
