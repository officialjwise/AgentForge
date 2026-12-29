#include "agentforge/forensics/access.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "access_fixture.hpp"
#include "agentforge/evidence/envelope.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
using evidence::JsonValue;
using testing::Fault;
using testing::get_query;
using testing::history_query;
using testing::kCaseA;
using testing::kCaseB;
using testing::kDecision;
using testing::kPurpose;
using testing::kTenantA;
using testing::kTenantB;
using testing::list_query;
using testing::numbered;
using testing::Operation;
using testing::OperationKind;
using testing::SimulatedCrash;
using testing::SimulatedSource;
using testing::texts;
using testing::why;

/// Two sources with evidence that arrived over an hour: src-a in batches 1, 3 and 5, src-b in 2
/// and 4. Case A sees src-a.
class AccessTest : public testing::AccessFixture {
 protected:
  void SetUp() override {
    AccessFixture::SetUp();
    first_.produce(20);
    second_.produce(20);
    other_.produce(5);
    expect_accepted(first_, first_.batch(1, 3, 1));
    sources_->advance(600);
    expect_accepted(second_, second_.batch(1, 2, 2));
    sources_->advance(600);
    expect_accepted(first_, first_.batch(4, 5, 3));
    sources_->advance(600);
    expect_accepted(second_, second_.batch(3, 5, 4));
    sources_->advance(600);
    expect_accepted(first_, first_.batch(6, 7, 5));
    sources_->advance(600);
    expect_accepted(other_, other_.batch(1, 3, 6));
    register_scope(scope_of());
  }
  [[nodiscard]] static Ask list(std::int64_t limit = 100, JsonValue cursor = nullptr) {
    return {.operation = "evidence.list", .query = list_query(limit, std::move(cursor))};
  }
  [[nodiscard]] static Ask get(std::string evidence_id) {
    return {.operation = "evidence.get", .query = get_query(std::move(evidence_id))};
  }
  [[nodiscard]] static Ask history(JsonValue evidence_id = nullptr, std::int64_t limit = 100,
                                   JsonValue cursor = nullptr) {
    return {.operation = "custody.history",
            .query = history_query(std::move(evidence_id), limit, std::move(cursor))};
  }
  [[nodiscard]] static Ask with(Ask ask, std::string_view member, JsonValue value) {
    ask.query.set(member, std::move(value));
    return ask;
  }
  [[nodiscard]] std::vector<std::string> ids_of_all(const std::vector<std::uint32_t>& batches) {
    std::vector<std::string> all;
    for (const auto batch : batches) {
      std::ranges::copy(ids_of(batch), std::back_inserter(all));
    }
    return all;
  }
  /// Every page of a list, one after the other. `limit_of` gives the limit of each page.
  template <typename AskPage>
  [[nodiscard]] std::vector<Served> pages(const AskPage& ask_page) {
    std::vector<Served> all;
    JsonValue next(nullptr);
    while (all.empty() || (!next.is_null() && all.size() < 50)) {
      all.push_back(ask(ask_page(all.size(), next)));
      EXPECT_EQ(all.back().code(), "");
      next = cursor(all.back());
    }
    return all;
  }
  [[nodiscard]] static std::vector<std::string> members(const JsonValue& body,
                                                        std::string_view name) {
    std::vector<std::string> found;
    if (const auto* items = body.find(name)->if_array(); items != nullptr) {
      for (const auto& item : *items) {
        found.push_back(*item.if_string());
      }
    }
    return found;
  }

  SimulatedSource first_;
  SimulatedSource second_{{.source_id = "src-b"}};
  SimulatedSource other_{{.collector_id = "col-2", .source_id = "src-a", .key_label = "key-2"}};
};

// ---- A read and its records ------------------------------------------------------------------

TEST_F(AccessTest, AListShowsTheCaseInTheOrderOfTheLedgerAsItIsStored) {
  const auto served = ask(list());
  EXPECT_EQ(ids(served), ids_of_all({1, 3, 5}));
  EXPECT_TRUE(cursor(served).is_null());
  std::uint64_t before = 0;
  for (const auto& item : items(served)) {
    const auto position = evidence::parse_decimal_u64(text(item, "ledger_position")).value();
    EXPECT_GT(position, before);
    before = position;
    const auto& envelope = *item.find("envelope");
    const auto* batch = ledger().batch_of_evidence(text(envelope, "evidence_id"));
    ASSERT_NE(batch, nullptr);
    EXPECT_EQ(text(envelope, "ingest_time_utc"), evidence::format_utc(batch->accepted_at_utc));
    const auto entry = store().ledger().log().read_run(batch->first_ref, batch->last_ref);
    ASSERT_TRUE(entry);
    const auto hash = evidence::envelope_hash(envelope).value().to_string();
    EXPECT_TRUE(std::ranges::any_of(entry.value(), [&](const LogEntry& ref) {
      return ref.position == position && text(ref.body, "envelope_hash") == hash &&
             text(ref.body, "evidence_id") == text(envelope, "evidence_id");
    })) << position;
    EXPECT_EQ(text(*item.find("retention"), "state"), "retained");
  }
}

TEST_F(AccessTest, TheCustodyRecordSaysWhoAskedForWhatAndWhatTheyWereGiven) {
  auto question = list(2);
  question.reason = "weekly review";
  const auto served = ask(question);
  ASSERT_EQ(items(served).size(), 2U);
  ASSERT_TRUE(finish(served).value());
  const auto records = custody("access");
  ASSERT_EQ(records.size(), 2U);
  const auto& attempted = records.front();
  EXPECT_EQ(text(attempted, "custody_id"), served.answer.custody_id);
  EXPECT_EQ(text(attempted, "phase"), "release_attempted");
  EXPECT_EQ(text(attempted, "case_id"), kCaseA);
  EXPECT_EQ(text(attempted, "purpose"), kPurpose);
  EXPECT_EQ(text(attempted, "reason"), "weekly review");
  EXPECT_TRUE(attempted.find("outcome_code")->is_null());
  EXPECT_EQ(*attempted.find("evidence_count")->if_integer(), 2);
  EXPECT_EQ(members(*attempted.find("details"), "evidence_ids"), ids(served));
  const auto& actor = *attempted.find("actor");
  EXPECT_EQ(text(actor, "id"), "usr_01j0000000e008000000000001");
  EXPECT_EQ(text(actor, "authentication"), "control_plane_attested");
  const auto& details = *attempted.find("access");
  EXPECT_EQ(text(details, "access_id"), served.context.access_id);
  EXPECT_EQ(text(details, "service_id"), service_id());
  EXPECT_EQ(text(details, "operation"), "evidence.list");
  EXPECT_EQ(text(details, "decision_id"), kDecision);
  EXPECT_EQ(text(details, "scope_version"), "1");
  EXPECT_EQ(text(details, "scope_digest"),
            access::case_scope_digest(scope_of()).value().to_string());
  EXPECT_EQ(text(details, "query_hash"),
            access::access_query_hash(list_query(2)).value().to_string());
  EXPECT_TRUE(*details.find("mfa")->find("fresh")->if_bool());

  const auto& completed = records.back();
  EXPECT_EQ(text(completed, "phase"), "release_completed");
  EXPECT_EQ(text(completed, "outcome_code"), "ok");
  EXPECT_EQ(*completed.find("access"), details);
  EXPECT_TRUE(completed.find("details")->find("evidence_ids")->is_null());
  EXPECT_EQ(*completed.find("evidence_count"), *attempted.find("evidence_count"));
}

TEST_F(AccessTest, OneRecordIsGivenWithItsCustodyRecord) {
  const auto wanted = ids_of(3).back();
  const auto served = ask(get(wanted));
  ASSERT_EQ(served.code(), "");
  EXPECT_EQ(text(*served.answer.result.find("item")->find("envelope"), "evidence_id"), wanted);
  EXPECT_EQ(members(*custody("access").back().find("details"), "evidence_ids"),
            std::vector{wanted});
}

TEST_F(AccessTest, TheRecordIsDurableBeforeAnythingIsReleased) {
  for (const auto& question : {list(), get(ids_of(1).front()), history()}) {
    files_->clear_operations();
    const auto served = ask(question);
    ASSERT_EQ(served.code(), "");
    // Nothing after the last flush: all that was written before the answer is safe.
    ASSERT_FALSE(files_->operations().empty());
    EXPECT_EQ(files_->operations().back().kind, OperationKind::sync_file);
    const auto left = files_->after_power_loss();
    EXPECT_NE(
        left->content(files_->files_under(layout().custody).back()).find(served.answer.custody_id),
        std::string::npos);
  }
}

TEST_F(AccessTest, WithoutACustodyRecordNothingIsReleased) {
  for (const auto kind : {OperationKind::append, OperationKind::sync_file}) {
    const auto wanted = ids_of(1).front();
    files_->set_fault_plan([&, kind](std::size_t, const Operation& operation) {
      const bool hit = operation.kind == kind && operation.path.starts_with(layout().custody);
      return Fault{.kind = hit ? Fault::Kind::fail : Fault::Kind::none,
                   .error = kind == OperationKind::sync_file ? VaultErrorCode::flush_failed
                                                             : VaultErrorCode::io_error};
    });
    for (const auto& question : {get(wanted), list(), history()}) {
      expect_refused_with(question, "custody_unavailable");
    }
    restart_on(files_->after_process_death());
    ASSERT_TRUE(ingestor_->blocked().empty()) << ingestor_->blocked().begin()->second.detail;
  }
}

TEST_F(AccessTest, WhatAnotherProcessWroteIsFlushedBeforeItIsShown) {
  // Another writer appended to the ledger, and its flush has not happened when this one reads.
  auto elsewhere = Ingestor::open(*vault_);
  ASSERT_TRUE(elsewhere);
  bool flushed = false;
  files_->set_fault_plan([&](std::size_t, const Operation& operation) {
    if (operation.kind == OperationKind::sync_file && operation.path.starts_with(layout().ledger)) {
      flushed = true;
    }
    return Fault{};
  });
  ASSERT_TRUE(elsewhere.value()->ingest(first_.submitter(), first_.batch(8, 9, 7)));
  flushed = false;
  EXPECT_EQ(ids(ask(list())).size(), 9U);
  EXPECT_TRUE(flushed);
}

// ---- Pages -----------------------------------------------------------------------------------

TEST_F(AccessTest, PagesHaveNoHoleAndNoRepetition) {
  const auto all = ids_of_all({1, 3, 5});
  for (std::int64_t limit = 1; limit <= 8; ++limit) {
    std::vector<std::string> found;
    for (const auto& page :
         pages([&](std::size_t, const JsonValue& next) { return list(limit, next); })) {
      EXPECT_LE(items(page).size(), static_cast<std::size_t>(limit));
      std::ranges::copy(ids(page), std::back_inserter(found));
    }
    EXPECT_EQ(found, all) << limit;
  }
}

TEST_F(AccessTest, APageThatStopsEarlySaysHowToGoOn) {
  options_.batches_per_page = 1;
  const auto all = pages([&](std::size_t, const JsonValue& next) { return list(100, next); });
  ASSERT_EQ(all.size(), 3U);
  EXPECT_EQ(ids(all[0]), ids_of(1));
  EXPECT_EQ(ids(all[1]), ids_of(3));
  EXPECT_EQ(ids(all[2]), ids_of(5));
}

TEST_F(AccessTest, AListEndsWhereItEndedWhenItBegan) {
  const auto all = ids_of_all({1, 3, 5});
  std::vector<std::string> found;
  std::uint32_t number = 10;
  std::uint64_t sequence = 8;
  for (const auto& page :
       pages([&](std::size_t, const JsonValue& next) { return list(2, next); })) {
    std::ranges::copy(ids(page), std::back_inserter(found));
    expect_accepted(first_, first_.batch(sequence, sequence, number++));
    ++sequence;
  }
  EXPECT_EQ(found, all);
  EXPECT_GT(ids(ask(list())).size(), all.size());
}

TEST_F(AccessTest, ACursorBelongsToOneList) {
  const auto next = cursor(ask(list(2)));
  ASSERT_FALSE(next.is_null());
  EXPECT_EQ(ask(list(3, next)).code(), "") << "another limit is allowed";
  register_scope(scope_of(kCaseB));
  auto other_case = list(2, next);
  other_case.case_id = kCaseB;
  expect_refused_with(other_case, "cursor_invalid");
  expect_refused_with(with(list(2, next), "event_types", texts({"sensor.process"})),
                      "cursor_invalid");
  expect_refused_with(with(list(2, next), "source_ids", texts({"src-a"})), "cursor_invalid");
  expect_refused_with(with(list(2, next), "ingest_from_utc", "2026-03-01T00:00:00Z"),
                      "cursor_invalid");
  expect_refused_with(history(nullptr, 2, next), "cursor_invalid");
  auto changed = *next.if_string();
  for (const std::size_t place : {std::size_t{0}, changed.size() / 2, changed.size() - 2}) {
    auto copy = changed;
    copy[place] = copy[place] == 'A' ? 'B' : 'A';
    const auto served = ask(list(2, copy));
    // A changed place in the log is only another place. It shows nothing outside the scope.
    if (served.code().empty()) {
      const auto all = ids_of_all({1, 3, 5});
      for (const auto& id : ids(served)) {
        EXPECT_NE(std::ranges::find(all, id), all.end());
      }
    } else {
      EXPECT_EQ(served.code(), "cursor_invalid");
    }
  }
  auto later = scope_of(kCaseA, 2);
  register_scope(later);
  expect_refused_with(list(2, next), "cursor_invalid");
}

TEST_F(AccessTest, ACursorThatNamesMoreThanTheLogIsRefused) {
  const auto next = *cursor(ask(list(2))).if_string();
  auto bytes = evidence::from_base64url(next).value();
  bytes.back() = 0xff;
  bytes[bytes.size() - 2] = 0xff;
  expect_refused_with(list(2, evidence::to_base64url(bytes)), "cursor_invalid");
}

// ---- What is in scope ------------------------------------------------------------------------

TEST_F(AccessTest, FiltersOnlyNarrow) {
  EXPECT_EQ(ids(ask(with(list(), "source_ids", texts({"src-a"})))), ids_of_all({1, 3, 5}));
  EXPECT_TRUE(ids(ask(with(list(), "event_types", texts({"sensor.file"})))).empty());
  EXPECT_EQ(ids(ask(with(list(), "event_types", texts({"sensor.file", "sensor.process"})))).size(),
            7U);
  // Batch 3 arrived at 12:20 sharp: from is inclusive, until is not.
  EXPECT_EQ(ids(ask(with(list(), "ingest_from_utc", "2026-03-01T12:20:00Z"))), ids_of_all({3, 5}));
  EXPECT_EQ(ids(ask(with(list(), "ingest_until_utc", "2026-03-01T12:20:00Z"))), ids_of(1));
  // An empty page has a record all the same, with an empty list.
  const auto nothing = ask(with(list(), "ingest_from_utc", "2027-01-01T00:00:00Z"));
  EXPECT_TRUE(ids(nothing).empty());
  EXPECT_TRUE(cursor(nothing).is_null());
  const auto record = custody("access").back();
  EXPECT_EQ(*record.find("evidence_count")->if_integer(), 0);
  EXPECT_TRUE(record.find("details")->find("evidence_ids")->if_array()->empty());
}

TEST_F(AccessTest, ASourceOutsideTheCaseIsRefusedFromTheScopeAlone) {
  for (const std::string source : {"src-b", "src-no-such"}) {
    expect_refused_with(with(list(), "source_ids", texts({"src-a", source})), "scope_outside_case");
  }
  EXPECT_EQ(text(custody("access").back(), "phase"), "release_refused");
  EXPECT_EQ(text(custody("access").back(), "outcome_code"), "scope_outside_case");
}

TEST_F(AccessTest, TheTimesAndRangesOfTheScopeBoundEveryOperation) {
  auto bounded = scope_of(kCaseA, 2, {"src-a", "src-b"});
  bounded.ingest_from_utc = evidence::testing::utc("2026-03-01T12:10:00Z");
  bounded.ingest_until_utc = evidence::testing::utc("2026-03-01T12:40:00Z");
  register_scope(bounded);
  EXPECT_EQ(ids(ask(list())), ids_of_all({2, 3, 4}));
  // The filter is cut to the scope, not refused.
  EXPECT_EQ(ids(ask(with(list(), "ingest_from_utc", "2026-01-01T00:00:00Z"))).size(), 7U);
  expect_refused_with(get(ids_of(1).front()), "not_found");
  EXPECT_EQ(ask(get(ids_of(2).front())).code(), "");
  expect_refused_with(get(ids_of(5).front()), "not_found");

  const auto third = ids_of(3);
  const auto fourth = ids_of(4);
  bounded.scope_version = 3;
  bounded.evidence_ranges = {
      {.first_evidence_id = third.back(), .last_evidence_id = fourth.front()}};
  register_scope(bounded);
  EXPECT_EQ(ids(ask(list())), (std::vector{third.back(), fourth.front()}));
  expect_refused_with(get(third.front()), "not_found");
  expect_refused_with(history(third.front()), "not_found");
  EXPECT_EQ(ask(history(third.back())).code(), "");
}

TEST_F(AccessTest, WhatIsNotInScopeLooksLikeWhatDoesNotExist) {
  // The counting generator of the tests gives the first ones of this batch twice.
  const auto elsewhere = ids_of(6, kTenantB).back();
  ASSERT_EQ(ledger().batch_of_evidence(elsewhere), nullptr);
  std::set<std::string> answers;
  for (const auto& evidence_id : {ids_of(2).front(), elsewhere, numbered("evd", 999'999)}) {
    for (const auto& question : {get(evidence_id), history(evidence_id)}) {
      const auto served = ask(question);
      EXPECT_EQ(served.code(), "not_found");
      EXPECT_FALSE(served.answer.operator_alert);
      auto response = access_response(served.context, served.answer);
      response.set("access_id", nullptr);
      response.set("custody_id", nullptr);
      response.set("operation", nullptr);
      answers.insert(evidence::canonicalize(response).value());
    }
  }
  EXPECT_EQ(answers.size(), 1U);
}

TEST_F(AccessTest, TheScopeOfTheVaultDecidesNotTheRequest) {
  // The control plane authorized against a wider scope that it never registered.
  auto wider = scope_of(kCaseA, 1, {"src-a", "src-b"});
  auto question = list();
  question.scope = wider;
  expect_refused_with(question, "scope_conflict");
  ASSERT_EQ(custody("case_scope_conflict").size(), 1U);
  // From now on every read is refused, also the right one.
  expect_refused_with(list(), "scope_conflict");
  expect_refused_with(get(ids_of(1).front()), "scope_conflict");
  expect_refused_with(history(), "scope_conflict");
  EXPECT_EQ(custody("case_scope_conflict").size(), 1U);
  const auto state = ask({.operation = "case_scope.get", .query = JsonValue::object({})});
  const auto& open = *state.answer.result.find("open_conflict");
  EXPECT_EQ(text(open, "offered_digest"), access::case_scope_digest(wider).value().to_string());
}

TEST_F(AccessTest, ARevokedCaseIsClosedForReadsAndOpenForFacts) {
  const auto served = ask(list());
  auto revoked = scope_of(kCaseA, 2);
  revoked.status = access::CaseStatus::revoked;
  register_scope(revoked);
  expect_refused_with(list(), "scope_revoked");
  expect_refused_with(history(), "scope_revoked");
  const auto stated =
      ask({.operation = "custody.record_outcome",
           .query = JsonValue::object({{"target_access_id", served.context.access_id},
                                       {"target_attempt", 1},
                                       {"phase", "release_failed"},
                                       {"outcome_code", "caller_disconnected"},
                                       {"observed_at_utc", "2026-03-01T12:50:00Z"}}),
           .as_service = true});
  EXPECT_EQ(stated.code(), "");
}

// ---- The sources of a case -------------------------------------------------------------------

using Names = std::vector<std::string>;

TEST_F(AccessTest, TheVaultSaysWhichSourcesOfTheCaseBelongToTheTenant) {
  EXPECT_EQ(confirmed(ask(confirmation()).answer.result), Names{"src-a+"});
  // From the next version on it is about the sources of that version, all of them and no others.
  const auto scope = scope_of(kCaseA, 2, {"col-1", "src-b", "src-nobody"});
  register_scope(scope);
  const auto custody_before = custody().size();
  const auto rejected_before = rejected("access").size();
  files_->clear_operations();

  const auto served = ask(confirmation());

  ASSERT_EQ(served.code(), "");
  EXPECT_EQ(confirmed(served.answer.result), (Names{"col-1+", "src-b+", "src-nobody-"}));
  const auto& registered = *served.answer.result.find("registered");
  EXPECT_EQ(text(registered, "scope_version"), "2");
  EXPECT_EQ(text(registered, "scope_digest"), access::case_scope_digest(scope).value().to_string());
  EXPECT_EQ(text(registered, "status"), "open");
  // It is no release, and the question changed nothing.
  EXPECT_TRUE(served.answer.custody_id.empty());
  EXPECT_FALSE(served.answer.release_until.has_value());
  EXPECT_EQ(custody().size(), custody_before);
  EXPECT_EQ(rejected("access").size(), rejected_before);
  EXPECT_TRUE(std::ranges::none_of(files_->operations(), [](const Operation& operation) {
    return operation.kind == OperationKind::append;
  }));
  // It reads, so an entry for reads serves it too.
  options_.reads_only = true;
  EXPECT_EQ(confirmed(ask(confirmation()).answer.result),
            (Names{"col-1+", "src-b+", "src-nobody-"}));
}

TEST_F(AccessTest, ASourceOfAnotherTenantIsAnsweredLikeOneThatNobodyHas) {
  enroll_with(kTenantB, "col-3", {"src-only-b"});
  register_scope(scope_of(kCaseA, 2, {"src-only-b"}));
  register_scope(scope_of(kCaseB, 1, {"src-only-x"}));
  const auto custody_before = custody().size();
  const auto custody_of_b = custody({}, kTenantB).size();

  const auto foreign = ask(confirmation(kCaseA));
  const auto unknown = ask(confirmation(kCaseB));

  EXPECT_EQ(confirmed(foreign.answer.result), Names{"src-only-b-"});
  EXPECT_EQ(confirmed(unknown.answer.result), Names{"src-only-x-"});
  // Apart from the name that the question was about, the two answers have the same bytes.
  auto same = evidence::canonicalize(*foreign.answer.result.find("sources")).value();
  same.replace(same.find("src-only-b"), 10, "src-only-x");
  EXPECT_EQ(same, evidence::canonicalize(*unknown.answer.result.find("sources")).value());
  EXPECT_EQ(foreign.answer.custody_id, unknown.answer.custody_id);
  EXPECT_FALSE(foreign.answer.operator_alert || unknown.answer.operator_alert);
  // And no record says that the names differ, here or there.
  EXPECT_EQ(custody().size(), custody_before);
  EXPECT_EQ(custody({}, kTenantB).size(), custody_of_b);
  EXPECT_TRUE(rejected("access").empty());
  EXPECT_TRUE(rejected("access", kTenantB).empty());
}

TEST_F(AccessTest, TwoTenantsCanHaveASourceOfTheSameName) {
  // Both have enrolled "src-a". Each is told that it has it, and not that the other one does.
  register_scope(scope_of(kCaseB, 1, {"src-a", "src-b"}, kTenantB));
  EXPECT_EQ(confirmed(ask(confirmation()).answer.result), Names{"src-a+"});
  EXPECT_EQ(confirmed(ask(confirmation(kCaseB, kTenantB)).answer.result),
            (Names{"src-a+", "src-b+"}));
}

TEST_F(AccessTest, ASourceThatWasEnrolledOnceStaysWithTheTenant) {
  register_scope(scope_of(kCaseA, 2, {"src-c"}));
  const auto answer = [this] { return confirmed(ask(confirmation()).answer.result); };
  const auto set = [this](EnrollmentStatus status) {
    const auto changed = set_enrollment_status(*vault_, SubmitterType::collector, "col-3", status,
                                               actor(), testing::because("a test"));
    ASSERT_TRUE(changed) << why(changed);
  };
  EXPECT_EQ(answer(), Names{"src-c-"});
  enroll_with(kTenantA, "col-3", {"src-c"});
  EXPECT_EQ(answer(), Names{"src-c+"});
  set(EnrollmentStatus::suspended);
  EXPECT_EQ(answer(), Names{"src-c+"});
  set(EnrollmentStatus::active);
  enroll_with(kTenantA, "col-3", {"src-d"});
  ASSERT_EQ(vault_->registry().state().enrollment(SubmitterType::collector, "col-3")->source_ids,
            Names{"src-d"});
  EXPECT_EQ(answer(), Names{"src-c+"}) << "the newest enrollment no longer names it";
  set(EnrollmentStatus::revoked);
  EXPECT_EQ(answer(), Names{"src-c+"});
  // A new process reads the same from the registry's log.
  restart_on(files_->after_power_loss());
  EXPECT_EQ(answer(), Names{"src-c+"});
}

TEST_F(AccessTest, TheSourcesAreConfirmedForTheRegisteredScopeAlone) {
  const auto first = scope_of(kCaseA, 1);
  const auto second = scope_of(kCaseA, 2, {"src-a", "src-b"});
  register_scope(second);
  const auto expect_refused_on_record = [this](const Ask& question, std::string_view code) {
    const auto before = custody().size();
    expect_refused_with(question, code);
    ASSERT_EQ(custody().size(), before + 1);
    const auto record = custody().back();
    EXPECT_EQ(text(record, "phase"), "release_refused");
    EXPECT_EQ(text(record, "outcome_code"), code);
    EXPECT_EQ(text(*record.find("access"), "operation"), "case_scope.confirm_sources");
    EXPECT_EQ(evidence::canonicalize(record).value().find("src-"), std::string::npos)
        << "the refusal names no source";
  };
  auto question = confirmation();
  question.scope = first;  // The scope changed after the control plane asked.
  expect_refused_on_record(question, "scope_stale");
  question.scope = scope_of(kCaseA, 3, {"src-a"});
  expect_refused_on_record(question, "scope_version_unregistered");
  question = confirmation();
  question.purpose = "scope_reconciliation";
  expect_refused_on_record(question, "scope_outside_case");
  // A case that this tenant does not have: in the log of refusals, as for a read.
  const auto rejected_before = rejected("access").size();
  expect_refused_with(confirmation(kCaseB), "case_not_registered");
  EXPECT_EQ(rejected("access").size(), rejected_before + 1);

  auto closed = scope_of(kCaseA, 3, {"src-a"});
  closed.status = access::CaseStatus::closed;
  register_scope(closed);
  const auto served = ask(confirmation());
  EXPECT_EQ(confirmed(served.answer.result), Names{"src-a+"});
  EXPECT_EQ(text(*served.answer.result.find("registered"), "status"), "closed");
  auto revoked = scope_of(kCaseA, 4, {"src-a"});
  revoked.status = access::CaseStatus::revoked;
  register_scope(revoked);
  expect_refused_on_record(confirmation(), "scope_revoked");
}

TEST_F(AccessTest, AQuestionWithAnotherDigestStopsTheCase) {
  auto question = confirmation();
  question.scope = scope_of(kCaseA, 1, {"src-a", "src-b"});
  expect_refused_with(question, "scope_conflict");
  ASSERT_EQ(custody("case_scope_conflict").size(), 1U);
  // From now on nothing is confirmed and nothing is read, also with the right digest.
  expect_refused_with(confirmation(), "scope_conflict");
  expect_refused_with(list(), "scope_conflict");
  EXPECT_EQ(custody("case_scope_conflict").size(), 1U);
}

TEST_F(AccessTest, NobodyIsToldAboutSourcesWithoutACase) {
  DevelopmentRequest request{.operation = "case_scope.confirm_sources",
                             .case_id = std::string(kCaseA),
                             .reason = {},
                             .query = JsonValue::object({})};
  EXPECT_EQ(confirmed(ask_as_developer(request).answer.result), Names{"src-a+"});
  // Without a case it may list everything, but there is no scope whose sources to confirm.
  request.case_id.clear();
  // Each refusal is on record without a case. Only a case that a question names and the tenant does
  // not have sends the refusal to the rejection log instead (ADR-0040, section 12.5).
  const auto expect_refused_on_record = [this](const Served& served) {
    EXPECT_EQ(served.code(), "case_not_registered");
    EXPECT_TRUE(served.answer.result.is_null());
    EXPECT_FALSE(served.answer.custody_id.empty());
    const auto record = custody().back();
    EXPECT_EQ(text(record, "custody_id"), served.answer.custody_id);
    EXPECT_EQ(text(record, "phase"), "release_refused");
    EXPECT_EQ(text(record, "outcome_code"), "case_not_registered");
    EXPECT_TRUE(record.find("case_id")->is_null());
  };
  expect_refused_on_record(ask_as_developer(request));
  request.reason = "looking at a test vault";
  expect_refused_on_record(ask_as_developer(request));
  // Neither may a service. The vault's entry refuses such a request before it comes this far.
  auto made = call(confirmation());
  made.context.case_id.clear();
  expect_refused_on_record(serve(made));
  EXPECT_TRUE(rejected("access").empty());
}

// ---- Attempts --------------------------------------------------------------------------------

TEST_F(AccessTest, AnAttemptCountsOnce) {
  auto question = list(2);
  question.access = 900;
  question.key = "the-key";
  ASSERT_EQ(ask(question).code(), "");
  const auto records = custody().size();
  expect_refused_with(question, "request_replayed");
  auto other_access = question;
  other_access.access = 901;
  expect_refused_with(other_access, "request_replayed");
  auto other_query = question;
  other_query.attempt = 2;
  other_query.query = list_query(3);
  expect_refused_with(other_query, "request_replayed");
  auto other_key = question;
  other_key.attempt = 2;
  other_key.key = "another-key";
  expect_refused_with(other_key, "request_replayed");
  EXPECT_EQ(custody().size(), records) << "the ledger holds the first use only";
  const auto refused = rejected("access");
  ASSERT_EQ(refused.size(), 4U);
  EXPECT_EQ(text(refused.front(), "reason"), "request_replayed");
  EXPECT_EQ(text(refused.front(), "submitter_id"), service_id());

  question.attempt = 2;
  EXPECT_EQ(ask(question).code(), "") << "the next attempt of the same access";
  auto of_another_service = question;
  of_another_service.access = 902;
  of_another_service.other_service = true;
  EXPECT_EQ(ask(of_another_service).code(), "") << "keys belong to a service";
}

TEST_F(AccessTest, AnAttemptIsRememberedAfterARestart) {
  auto question = list(2);
  question.access = 900;
  ASSERT_EQ(ask(question).code(), "");
  restart_on(files_->after_power_loss());
  expect_refused_with(question, "request_replayed");
}

// ---- How a release ends ----------------------------------------------------------------------

TEST_F(AccessTest, EachReleaseGetsOneOutcome) {
  const auto failed = ask(list());
  const auto recorded = finish(failed, "caller_disconnected");
  ASSERT_TRUE(recorded);
  EXPECT_FALSE(recorded.value());
  EXPECT_EQ(text(custody("access").back(), "phase"), "release_failed");
  EXPECT_EQ(text(custody("access").back(), "outcome_code"), "caller_disconnected");
  EXPECT_EQ(finish(failed).error().code, VaultErrorCode::already_exists);

  const auto late = ask(list());
  sources_->advance(kReleaseDeadlineSeconds - 1);
  const auto in_time = ask(list());
  sources_->advance(1);
  EXPECT_FALSE(finish(late).value());
  EXPECT_EQ(text(custody("access").back(), "phase"), "release_failed");
  EXPECT_EQ(text(custody("access").back(), "outcome_code"), "response_sent_after_deadline")
      << "the program around this wrote all of it, so the record must not say that nothing left";
  EXPECT_TRUE(finish(in_time).value());
  EXPECT_TRUE(store().custody().state().open_releases().empty());
}

TEST_F(AccessTest, ARefusalNeedsNoOutcome) {
  const auto refused = ask(get(numbered("evd", 1)));
  const auto records = custody().size();
  EXPECT_FALSE(finish(refused).value());
  const auto state = ask({.operation = "case_scope.get", .query = JsonValue::object({})});
  EXPECT_TRUE(finish(state).value());
  EXPECT_EQ(custody().size(), records);
}

// An entry that serves reads only: forge-accessd. What states or registers something goes to the
// command, and here it is refused on record, before it changed anything.
TEST_F(AccessTest, AnEntryForReadsRefusesEverythingElseOnRecord) {
  options_.reads_only = true;
  EXPECT_EQ(ask(list()).code(), "");
  EXPECT_EQ(ask({.operation = "custody.history", .query = testing::history_query()}).code(), "");
  EXPECT_EQ(ask({.operation = "case_scope.get", .query = JsonValue::object({})}).code(), "");
  const auto served = ask(list());
  const auto before = custody().size();
  const auto ledger_before = store().ledger().log().head();

  const auto wider = scope_of(testing::kCaseA, 2, {"src-a", "src-b"});
  expect_refused_with(registration(wider), "operation_unsupported");
  EXPECT_EQ(text(custody("access").back(), "phase"), "release_refused");
  EXPECT_EQ(text(custody("access").back(), "outcome_code"), "operation_unsupported");
  expect_refused_with({.operation = "custody.record_outcome",
                       .query = JsonValue::object({{"target_access_id", served.context.access_id},
                                                   {"target_attempt", 1},
                                                   {"phase", "release_failed"},
                                                   {"outcome_code", "caller_disconnected"},
                                                   {"observed_at_utc", "2026-03-01T12:50:00Z"}}),
                       .as_service = true},
                      "operation_unsupported");

  EXPECT_EQ(custody().size(), before + 2) << "the two refusals, and nothing they asked for";
  EXPECT_EQ(store().ledger().log().head(), ledger_before);
  // The scope of the case is the one it had.
  EXPECT_EQ(ask(list()).code(), "");
  // And the release that the statement named is still open: nothing was stated about it.
  EXPECT_FALSE(store().custody().state().open_releases().empty());
}

// What a program that keeps the store open asks before anything is read: are the files still the
// verified ones? The question is asked under the lock that the reading shares.
TEST_F(AccessTest, WhenTheFilesAreNotTheVerifiedOnesNothingIsReadOrRecorded) {
  int asked = 0;
  options_.still_intact = [&asked](TenantStore& /*store*/) {
    ++asked;
    return VaultResult<void>::success();
  };
  EXPECT_EQ(ask(list()).code(), "");
  EXPECT_EQ(asked, 2) << "before anything is read, and again before the attempt is recorded";
  const auto before = custody().size();

  options_.still_intact = [&asked](TenantStore& /*store*/) {
    ++asked;
    return vault_fail<void>(VaultErrorCode::log_changed, "a test");
  };
  const auto refused = ask(list());

  EXPECT_EQ(asked, 3) << "the first look ended the call";
  EXPECT_EQ(refused.code(), "vault_unverified");
  EXPECT_TRUE(refused.answer.result.is_null());
  EXPECT_FALSE(refused.answer.release_until.has_value());
  EXPECT_EQ(custody().size(), before) << "a vault that may be damaged is not written";
}

// The files can change while the answer is read. The second look is under the same lock as the
// first, after the reading and before the attempt goes on record.
TEST_F(AccessTest, AChangeWhileTheAnswerIsReadIsFoundBeforeTheAttemptIsRecorded) {
  ASSERT_EQ(ask(list()).code(), "");
  const auto before = custody().size();
  int asked = 0;
  options_.still_intact = [&asked](TenantStore& /*store*/) {
    return ++asked == 1 ? VaultResult<void>::success()
                        : vault_fail<void>(VaultErrorCode::log_changed, "a test");
  };

  const auto refused = ask(list());

  EXPECT_EQ(asked, 2);
  EXPECT_EQ(refused.code(), "vault_unverified");
  EXPECT_TRUE(refused.answer.result.is_null()) << "what was read does not leave";
  EXPECT_FALSE(refused.answer.release_until.has_value());
  EXPECT_EQ(custody().size(), before) << "no attempt was recorded";

  // What does not read is asked once: nothing lies between two looks.
  asked = 0;
  options_.still_intact = [&asked](TenantStore& /*store*/) {
    ++asked;
    return VaultResult<void>::success();
  };
  static_cast<void>(ask({.operation = "case_scope.get", .query = JsonValue::object({})}));
  EXPECT_EQ(asked, 1);
}

TEST_F(AccessTest, ACallThatIsTooLateReleasesNothing) {
  options_.deadline_seconds = 0;
  expect_refused_with(list(), "limit_exceeded");
  EXPECT_EQ(text(custody("access").back(), "phase"), "release_refused");
}

// The time limit holds for what does not read as well: nothing is registered or stated late.
TEST_F(AccessTest, AStatementThatIsTooLateIsNotRecordedAsMade) {
  const auto open = ask(list());
  ASSERT_EQ(open.code(), "");
  const auto registrations = custody("case_scope_registered").size();
  const auto outcomes = store().custody().state().open_releases().size();
  ASSERT_EQ(outcomes, 1U);
  options_.deadline_seconds = 0;

  expect_refused_with(registration(scope_of(kCaseA, 2, {"src-a", "src-b"})), "limit_exceeded");
  EXPECT_EQ(custody("case_scope_registered").size(), registrations);

  expect_refused_with(
      {.operation = "custody.record_access",
       .query = JsonValue::object({{"evidence_ids", texts(ids_of(1))},
                                   {"access_kind", "cached_metadata"},
                                   {"occurred_at_utc", "2026-03-01T12:49:59.25Z"}})},
      "limit_exceeded");
  EXPECT_NE(text(custody("access").back(), "phase"), "access_recorded");

  expect_refused_with({.operation = "custody.record_outcome",
                       .query = JsonValue::object({{"target_access_id", open.context.access_id},
                                                   {"target_attempt", 1},
                                                   {"phase", "release_failed"},
                                                   {"outcome_code", "caller_restarted"},
                                                   {"observed_at_utc", "2026-03-01T12:50:00Z"}}),
                       .as_service = true},
                      "limit_exceeded");
  EXPECT_EQ(store().custody().state().open_releases().size(), 1U) << "the attempt has no outcome";

  // In time, each of them is taken.
  options_.deadline_seconds = kReleaseDeadlineSeconds;
  EXPECT_EQ(ask(registration(scope_of(kCaseA, 2, {"src-a", "src-b"}))).code(), "");
  EXPECT_EQ(custody("case_scope_registered").size(), registrations + 1);
}

TEST_F(AccessTest, AnAbandonedReleaseIsClosedAsNotKnown) {
  const auto abandoned = ask(list());
  sources_->advance(kReleaseDeadlineSeconds);
  ASSERT_TRUE(ingestor_->close_releases());
  EXPECT_EQ(custody("access").size(), 1U) << "its caller could still be running";
  sources_->advance(1);
  ASSERT_TRUE(ingestor_->close_releases());
  const auto records = custody("access");
  ASSERT_EQ(records.size(), 2U);
  EXPECT_EQ(text(records.back(), "phase"), "outcome_indeterminate");
  EXPECT_EQ(text(records.back(), "outcome_code"), "outcome_not_recorded");
  EXPECT_EQ(text(*records.back().find("actor"), "type"), "vault");
  EXPECT_EQ(finish(abandoned).error().code, VaultErrorCode::already_exists)
      << "nobody is told of a success that no record states";
  ASSERT_TRUE(ingestor_->close_releases());
  EXPECT_EQ(custody("access").size(), 2U);
}

TEST_F(AccessTest, RecoveryClosesWhatAStoppedProcessLeft) {
  static_cast<void>(ask(list()));
  static_cast<void>(ask(get(ids_of(1).front())));
  sources_->advance(kReleaseDeadlineSeconds + 1);
  restart_on(files_->after_power_loss());
  ASSERT_TRUE(ingestor_->recovered().contains(kTenantA));
  EXPECT_EQ(ingestor_->recovered().find(kTenantA)->second.releases_closed, 2U);
  EXPECT_TRUE(store().custody().state().open_releases().empty());
  restart_on(files_->after_process_death());
  EXPECT_TRUE(ingestor_->recovered().empty());
}

// ---- What the control plane states -----------------------------------------------------------

TEST_F(AccessTest, TheControlPlaneReportsAnAccessItServedItself) {
  const auto seen = ids_of(1);
  Ask report{.operation = "custody.record_access",
             .query = JsonValue::object({{"evidence_ids", texts(seen)},
                                         {"access_kind", "cached_metadata"},
                                         {"occurred_at_utc", "2026-03-01T12:49:59.25Z"}})};
  const auto served = ask(report);
  ASSERT_EQ(served.code(), "") << served.answer.refusal->detail;
  EXPECT_FALSE(served.answer.release_until.has_value()) << "the vault released nothing";
  const auto record = custody("access").back();
  EXPECT_EQ(text(record, "phase"), "access_recorded");
  EXPECT_EQ(text(*record.find("details"), "stated_by"), "control_plane");
  EXPECT_EQ(members(*record.find("details"), "evidence_ids"), seen);
  EXPECT_TRUE(store().custody().state().open_releases().empty());

  // One record that is not in scope, and nothing is recorded for any of them.
  auto mixed = seen;
  mixed.push_back(ids_of(2).front());
  std::ranges::sort(mixed);
  expect_refused_with(with(report, "evidence_ids", texts(mixed)), "not_found");
  EXPECT_EQ(text(custody("access").back(), "phase"), "release_refused");
}

TEST_F(AccessTest, TheControlPlaneStatesAnOutcomeOnce) {
  const auto served = ask(list());
  const auto outcome = [&](std::string access_id, std::int64_t attempt = 1) {
    return Ask{.operation = "custody.record_outcome",
               .query = JsonValue::object({{"target_access_id", std::move(access_id)},
                                           {"target_attempt", attempt},
                                           {"phase", "outcome_indeterminate"},
                                           {"outcome_code", "caller_restarted"},
                                           {"observed_at_utc", "2026-03-01T12:50:00Z"}}),
               .as_service = true};
  };
  register_scope(scope_of(kCaseB));
  auto from_another_service = outcome(served.context.access_id);
  from_another_service.other_service = true;
  auto from_another_case = outcome(served.context.access_id);
  from_another_case.case_id = kCaseB;
  for (const auto& question :
       {from_another_service, from_another_case, outcome(served.context.access_id, 2),
        outcome(numbered("acc", 999))}) {
    expect_refused_with(question, "not_found");
  }
  const auto stated = ask(outcome(served.context.access_id));
  ASSERT_EQ(stated.code(), "");
  EXPECT_TRUE(*stated.answer.result.find("appended")->if_bool());
  const auto record = custody("access").back();
  EXPECT_EQ(text(record, "custody_id"), text(stated.answer.result, "recorded_custody_id"));
  EXPECT_EQ(text(*record.find("details"), "target_access_id"), served.context.access_id);
  const auto count = custody().size();
  const auto again = ask(outcome(served.context.access_id));
  EXPECT_FALSE(*again.answer.result.find("appended")->if_bool());
  EXPECT_EQ(text(again.answer.result, "recorded_custody_id"), text(record, "custody_id"));
  EXPECT_EQ(custody().size(), count);
  EXPECT_FALSE(finish(served));
}

// ---- Custody history -------------------------------------------------------------------------

TEST_F(AccessTest, TheHistoryOfACaseIsItsOwnRecords) {
  register_scope(scope_of(kCaseB));
  const auto of_a = ask(list(2));
  auto of_b = list(2);
  of_b.case_id = kCaseB;
  static_cast<void>(ask(of_b));
  const auto served = ask(history());
  std::vector<std::string> actions;
  for (const auto& entry : items(served, "entries")) {
    actions.push_back(text(entry, "action") + "/" + text(entry, "phase"));
  }
  EXPECT_EQ(actions,
            (std::vector<std::string>{"case_scope_registered/", "access/release_attempted"}))
      << "and not the reading itself";
  const auto entries = items(served, "entries");
  EXPECT_EQ(text(entries.back(), "custody_id"), of_a.answer.custody_id);
  EXPECT_EQ(members(entries.back(), "evidence_ids"), ids(of_a));
  EXPECT_EQ(items(ask(history()), "entries").size(), 3U) << "but the next one shows it";
}

TEST_F(AccessTest, TheHistoryOfARecordFollowsItThroughTheVault) {
  register_scope(scope_of(kCaseB));
  const auto wanted = ids_of(3).front();
  auto question = get(wanted);
  question.reason = "to compare";
  const auto read = ask(question);
  ASSERT_TRUE(finish(read).value());
  static_cast<void>(ask(get(ids_of(1).front())));  // Another record.
  question.case_id = kCaseB;
  static_cast<void>(ask(question));  // Another case.
  const auto entries = items(ask(history(wanted)), "entries");
  ASSERT_EQ(entries.size(), 3U);
  EXPECT_EQ(text(entries[0], "action"), "acquisition");
  EXPECT_TRUE(entries[0].find("evidence_count")->is_null()) << "could speak of other records";
  EXPECT_TRUE(entries[0].find("reason")->is_null());
  EXPECT_EQ(text(entries[1], "phase"), "release_attempted");
  EXPECT_EQ(text(entries[1], "reason"), "to compare");
  EXPECT_EQ(text(entries[2], "phase"), "release_completed");
  EXPECT_EQ(text(entries[2], "access_id"), read.context.access_id);
}

TEST_F(AccessTest, TheHistoryHasPagesToo) {
  for (int reads = 0; reads < 5; ++reads) {
    static_cast<void>(ask(list(1)));
  }
  std::vector<std::string> found;
  for (const auto& page :
       pages([&](std::size_t, const JsonValue& next) { return history(nullptr, 2, next); })) {
    EXPECT_LE(items(page, "entries").size(), 2U);
    for (const auto& entry : items(page, "entries")) {
      found.push_back(text(entry, "custody_id"));
    }
  }
  EXPECT_EQ(found.size(), 6U) << "the registration and five reads, none of the pages";
  EXPECT_EQ(std::set(found.begin(), found.end()).size(), found.size());
}

// ---- Cases -----------------------------------------------------------------------------------

/// The rules of registration as the contract gives them: every sequence of fixtures/scope-rules is
/// played against a vault, whose answers and records must be the ones stated.
class ScopeRules : public testing::AccessFixture,
                   public ::testing::WithParamInterface<std::string> {
 protected:
  /// The vault chooses its conflict identifiers itself.
  [[nodiscard]] JsonValue with_own_conflict(JsonValue resolution) const {
    if (!resolution.is_null()) {
      const auto named = conflicts_.find(text(resolution, "conflict_id"));
      if (named != conflicts_.end()) {
        resolution.set("conflict_id", named->second);
      }
    }
    return resolution;
  }
  [[nodiscard]] Ask question(const JsonValue& step) const {
    if (text(step, "step") == "register") {
      const auto& query = *step.find("query");
      auto scope = access::decode_case_scope(*query.find("case_scope")).value();
      return registration(scope, with_own_conflict(*query.find("resolution")));
    }
    Ask ask{.operation = "evidence.list",
            .query = list_query(1),
            .tenant = text(step, "tenant_id"),
            .case_id = text(step, "case_id"),
            .purpose = text(step, "purpose")};
    return ask;
  }
  /// The call, with the scope reference of a read as the step names it.
  [[nodiscard]] AccessCall call_of(const JsonValue& step) {
    auto made = call(question(step));
    if (text(step, "step") == "read") {
      made.context.caller->scope_version =
          evidence::parse_decimal_u64(text(step, "scope_version")).value();
      made.context.caller->scope_digest =
          evidence::parse_hash_string(text(step, "scope_digest")).value();
    }
    return made;
  }
  std::map<std::string, std::string> conflicts_;
};

TEST_P(ScopeRules, AreAppliedByTheVault) {
  const auto vector = testing::contract("fixtures/evidence-access/scope-rules/" + GetParam());
  std::size_t number = 0;
  for (const auto& step : *vector.find("steps")->if_array()) {
    SCOPED_TRACE("step " + std::to_string(number++));
    const auto made = call_of(step);
    const auto tenant = text(step, "step") == "register"
                            ? text(*step.find("query")->find("case_scope"), "tenant_id")
                            : text(step, "tenant_id");
    const auto custody_before = bodies(layout(tenant).custody).size();
    const auto rejected_before = rejected("access", tenant).size();
    const auto served = serve(made, tenant);
    const auto& expected = *step.find("expected");
    EXPECT_EQ(served.code(), text(expected, "code"));
    const auto version = served.answer.refusal.has_value()
                             ? served.answer.refusal->registered_scope_version
                             : std::nullopt;
    EXPECT_EQ(version.has_value() ? std::to_string(*version) : "",
              text(expected, "registered_scope_version"));
    const auto* alert = expected.find("operator_alert");
    EXPECT_EQ(served.answer.operator_alert, alert != nullptr && *alert->if_bool());

    // What the ledger gained.
    const auto action = text(expected, "action");
    const auto* conflicts = expected.find("record_conflict");
    const bool conflict =
        action == "record_conflict" || (conflicts != nullptr && *conflicts->if_bool());
    const auto custody_after = bodies(layout(tenant).custody);
    const auto gained = custody_after.size() - custody_before;
    const bool refused_unknown =
        served.answer.refusal.has_value() && served.answer.custody_id.empty();
    EXPECT_EQ(gained, action == "acknowledge" || refused_unknown ? 0U : conflict ? 2U : 1U);
    EXPECT_EQ(rejected("access", tenant).size() - rejected_before, refused_unknown ? 1U : 0U);
    if (action == "append") {
      EXPECT_EQ(text(custody_after.back(), "action"), "case_scope_registered");
      EXPECT_EQ(text(*custody_after.back().find("details"), "scope_digest"),
                text(step, "scope_digest"));
    }
    if (conflict) {
      const auto& record = custody_after[custody_before];
      ASSERT_EQ(text(record, "action"), "case_scope_conflict");
      conflicts_[text(step, "conflict_id_if_recorded")] =
          text(*record.find("details"), "conflict_id");
    }
  }
  // A new process finds the same cases.
  std::map<std::string, access::RegisteredCase> before;
  for (const auto tenant : {kTenantA, kTenantB}) {
    for (const auto& [case_id, record] : store(tenant).custody().state().cases()) {
      before.insert_or_assign(std::string(tenant) + case_id, record.registered);
    }
  }
  restart_on(files_->after_power_loss());
  std::size_t cases = 0;
  for (const auto tenant : {kTenantA, kTenantB}) {
    for (const auto& [case_id, record] : store(tenant).custody().state().cases()) {
      EXPECT_EQ(record.registered, before.at(std::string(tenant) + case_id));
      ++cases;
    }
  }
  EXPECT_EQ(cases, before.size());
}

[[nodiscard]] std::vector<std::string> scope_rule_files() {
  std::vector<std::string> names;
  const std::filesystem::path directory(AGENTFORGE_CONTRACTS_DIR
                                        "/fixtures/evidence-access/scope-rules");
  for (const auto& entry : std::filesystem::directory_iterator(directory)) {
    names.push_back(entry.path().filename().string());
  }
  std::ranges::sort(names);
  return names;
}
INSTANTIATE_TEST_SUITE_P(Contract, ScopeRules, ::testing::ValuesIn(scope_rule_files()),
                         [](const auto& parameter) {
                           auto name = parameter.param.substr(0, parameter.param.find('.'));
                           std::ranges::replace(name, '-', '_');
                           return name;
                         });

TEST_F(AccessTest, ACaseOfAnotherTenantStaysUntouched) {
  const auto custody_before = files_->content(files_->files_under(layout().custody).back());
  const auto ledger_before = files_->content(files_->files_under(layout().ledger).back());
  const auto taken = ask(registration(scope_of(kCaseA, 1, {"src-a"}, kTenantB)));
  EXPECT_EQ(taken.code(), "not_found");
  EXPECT_TRUE(taken.answer.operator_alert);
  EXPECT_FALSE(taken.answer.refusal->registered_scope_version.has_value());
  EXPECT_TRUE(taken.answer.custody_id.empty());
  ASSERT_EQ(rejected("access", kTenantB).size(), 1U);
  EXPECT_EQ(text(rejected("access", kTenantB).front(), "reason"), "not_found");
  EXPECT_TRUE(rejected("access").empty());
  EXPECT_EQ(files_->content(files_->files_under(layout().custody).back()), custody_before);
  EXPECT_EQ(files_->content(files_->files_under(layout().ledger).back()), ledger_before);
  EXPECT_EQ(ask(list()).code(), "");
}

TEST_F(AccessTest, ACaseIsNotRegisteredWhileAnotherLedgerCannotBeRead) {
  const auto path = files_->files_under(layout(kTenantB).custody).front();
  auto damaged = files_->content(path);
  damaged[damaged.size() / 3] ^= 1;
  files_->overwrite(path, damaged);
  const auto served = ask(registration(scope_of(kCaseB)));
  EXPECT_EQ(served.code(), "vault_unverified") << "the identifier could be taken there";
  EXPECT_EQ(custody("case_scope_registered").size(), 1U);
  EXPECT_EQ(ask(registration(scope_of(kCaseA, 2))).code(), "") << "a known case needs no look";
}

TEST_F(AccessTest, ARegistrationSpeaksOfTheCaseItNames) {
  const auto scope = scope_of(kCaseB);
  auto made = call(registration(scope));
  made.context.case_id = kCaseA;
  EXPECT_EQ(serve(made).code(), "request_invalid");
  made = call(registration(scope));
  made.context.caller->scope_version = 2;
  EXPECT_EQ(serve(made).code(), "request_invalid");
  EXPECT_EQ(custody("case_scope_registered").size(), 1U);
}

TEST_F(AccessTest, AStoppedRegistrationIsThereOrNot) {
  const auto question = registration(scope_of(kCaseB));
  const auto base = files_->after_process_death();
  restart_on(base->after_process_death());
  files_->clear_operations();
  ASSERT_EQ(ask(question).code(), "");
  const auto operations = files_->operations().size();
  std::set<std::size_t> found;
  for (std::size_t stop = 0; stop <= operations; ++stop) {
    SCOPED_TRACE(stop);
    restart_on(base->after_process_death());
    bool answered = false;
    std::size_t number = 0;
    files_->set_fault_plan([&](std::size_t, const Operation& operation) {
      return Fault{.kind = number++ == stop ? Fault::Kind::crash : Fault::Kind::none,
                   .partial_bytes = operation.bytes / 2};
    });
    try {
      answered = ask(question).code().empty();
    } catch (const SimulatedCrash&) {
      answered = false;
    }
    restart_on(files_->after_power_loss(stop % 2 == 0 ? 0 : 200));
    ASSERT_TRUE(ingestor_->blocked().empty()) << ingestor_->blocked().begin()->second.detail;
    const bool there = store().custody().state().find_case(kCaseB) != nullptr;
    EXPECT_TRUE(there || !answered);
    found.insert(there ? 1 : 0);
    const auto again = ask(registration(scope_of(kCaseB)));
    EXPECT_EQ(again.code(), "");
    EXPECT_EQ(*again.answer.result.find("appended")->if_bool(), !there);
  }
  EXPECT_EQ(found.size(), 2U);
}

// ---- The development tool --------------------------------------------------------------------

TEST_F(AccessTest, TheDevelopmentToolSaysThatItsUserIsNotAuthenticated) {
  const DevelopmentRequest request{.operation = "evidence.list",
                                   .case_id = std::string(kCaseA),
                                   .reason = {},
                                   .query = list_query()};
  const auto served = ask_as_developer(request);
  EXPECT_EQ(ids(served), ids_of_all({1, 3, 5}));
  const auto record = custody("access").back();
  EXPECT_EQ(text(*record.find("actor"), "authentication"), "dev_local_unauthenticated");
  EXPECT_TRUE(record.find("access")->find("service_id")->is_null());
  EXPECT_TRUE(record.find("access")->find("decision_id")->is_null());
  EXPECT_EQ(text(record, "purpose"), kPurpose) << "of the registered scope";
}

TEST_F(AccessTest, WithoutACaseTheDevelopmentToolNeedsAReason) {
  DevelopmentRequest request{
      .operation = "evidence.list", .case_id = {}, .reason = {}, .query = list_query()};
  EXPECT_EQ(ask_as_developer(request).code(), "reason_required");
  request.reason = "looking at a test vault";
  const auto everything = ask_as_developer(request);
  EXPECT_EQ(ids(everything), ids_of_all({1, 2, 3, 4, 5}));
  EXPECT_TRUE(custody("access").back().find("case_id")->is_null());
  request.operation = "custody.history";
  request.query = history_query();
  const auto records = custody().size();
  EXPECT_EQ(items(ask_as_developer(request), "entries").size(), records);
  // A service cannot leave the case out.
  auto made = call(list());
  made.context.case_id.clear();
  EXPECT_EQ(serve(made).code(), "request_invalid");
}

TEST_F(AccessTest, TheDevelopmentToolStatesNothingForTheControlPlane) {
  const auto served = ask(list());
  const auto outcome =
      ask_as_developer({.operation = "custody.record_outcome",
                        .case_id = std::string(kCaseA),
                        .reason = "a test",
                        .query = JsonValue::object({{"target_access_id", served.context.access_id},
                                                    {"target_attempt", 1},
                                                    {"phase", "release_failed"},
                                                    {"outcome_code", "x"},
                                                    {"observed_at_utc", "2026-03-01T12:50:00Z"}})});
  EXPECT_EQ(outcome.code(), "operation_unsupported");
  const auto report =
      ask_as_developer({.operation = "custody.record_access",
                        .case_id = std::string(kCaseA),
                        .reason = "a test",
                        .query = JsonValue::object({{"evidence_ids", texts({ids_of(1).front()})},
                                                    {"access_kind", "cached_metadata"},
                                                    {"occurred_at_utc", "2026-03-01T12:50:00Z"}})});
  EXPECT_EQ(report.code(), "operation_unsupported");
}

TEST_F(AccessTest, ADevelopmentRequestIsReadStrictly) {
  const auto refused = [&](const DevelopmentRequest& request) {
    const auto call = development_call(*vault_, request);
    return call ? std::string() : std::string(to_string(call.error().code));
  };
  EXPECT_EQ(refused({.operation = "evidence.delete",
                     .case_id = {},
                     .reason = "x",
                     .query = JsonValue::object({})}),
            "operation_unsupported");
  EXPECT_EQ(refused({.operation = "evidence.get",
                     .case_id = {},
                     .reason = "x",
                     .query = JsonValue::object({})}),
            "request_invalid");
  EXPECT_EQ(
      refused(
          {.operation = "evidence.list", .case_id = {}, .reason = "x", .query = list_query(101)}),
      "request_invalid");
  EXPECT_EQ(refused({.operation = "evidence.list",
                     .case_id = {},
                     .reason = std::string(600, 'x'),
                     .query = list_query()}),
            "request_invalid");
}

// ---- A vault that cannot serve ---------------------------------------------------------------

TEST_F(AccessTest, ALockedOrDamagedVaultReleasesNothing) {
  {
    const auto lock = store().lock();
    ASSERT_TRUE(lock);
    expect_refused_with(list(), "lock_timeout");
  }
  const auto& batch = *ledger().batch_of_evidence(ids_of(1).front());
  const auto path = store().derived().path_of(batch.envelopes.hash);
  auto damaged = files_->content(path);
  damaged[damaged.size() / 2] ^= 1;
  files_->overwrite(path, damaged);
  const auto served = ask(list());
  EXPECT_TRUE(served.answer.refusal.has_value());
  EXPECT_EQ(served.code(), "vault_unverified");
  EXPECT_EQ(text(custody("access").back(), "phase"), "release_refused");
}

}  // namespace
}  // namespace agentforge::forensics
