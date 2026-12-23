#include "agentforge/forensics/disposition.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "access_fixture.hpp"
#include "agentforge/forensics/retention.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::because;
using testing::Fault;
using testing::kApproval;
using testing::kCaseA;
using testing::kTenantA;
using testing::MemoryFileSystem;
using testing::numbered;
using testing::Operation;
using testing::OperationKind;
using testing::SimulatedCrash;
using testing::SimulatedSource;
using testing::why;

/// Three batches whose period has ended.
class DispositionTest : public testing::AccessFixture {
 protected:
  void SetUp() override {
    AccessFixture::SetUp();
    source_.produce(12);
    for (std::uint32_t number = 1; number <= 3; ++number) {
      expect_accepted(source_, source_.batch(2 * number - 1, 2 * number, number));
    }
    end_every_period();
    register_scope(scope_of());
  }
  void set_period(std::optional<std::uint64_t> seconds) {
    auto policy = default_tenant_policy(kTenantA);
    policy.retain_for_seconds = seconds;
    ASSERT_TRUE(vault_->set_policy(policy, actor(), because("a test", "CHG-1")));
    ASSERT_TRUE(store().refresh());
  }
  /// The shortest period there is, and it is over.
  void end_every_period() {
    set_period(1);
    sources_->advance(1);
  }
  [[nodiscard]] static DispositionRequest request(std::uint32_t number) {
    return {.batch_id = SimulatedSource::batch_id(number),
            .reason = "its period has ended",
            .approval_id = std::string(kApproval)};
  }
  [[nodiscard]] VaultResult<DispositionOutcome> dispose(const DispositionRequest& wanted) {
    return dispose_original(store(), wanted, actor());
  }
  void expect_refusal(const DispositionRequest& wanted, std::string_view code) {
    const auto objects = files_->files_under(layout().acquired);
    const auto entries_before = store().ledger().log().head().position;
    const auto records = custody("disposition").size();
    const auto outcome = dispose(wanted);
    ASSERT_TRUE(outcome) << why(outcome);
    EXPECT_EQ(outcome.value().refusal, code);
    const auto after = custody("disposition");
    ASSERT_EQ(after.size(), records + 1);
    EXPECT_EQ(text(after.back(), "custody_id"), outcome.value().custody_id);
    EXPECT_EQ(text(after.back(), "outcome_code"), code);
    EXPECT_TRUE(after.back().find("details")->find("tombstone_position")->is_null());
    EXPECT_EQ(store().ledger().log().head().position, entries_before);
    EXPECT_EQ(files_->files_under(layout().acquired), objects);
  }
  [[nodiscard]] const HeldBatch& batch(std::uint32_t number) {
    return *ledger().batch(SimulatedSource::batch_id(number));
  }
  [[nodiscard]] bool original_is_there(std::uint32_t number) {
    return store().acquired().contains(batch(number).acquired.hash).value();
  }

  SimulatedSource source_;
};

// ---- What it takes ---------------------------------------------------------------------------

TEST_F(DispositionTest, AnOriginalIsRemovedAfterItsTwoRecords) {
  const auto acquired = batch(1).acquired;
  files_->clear_operations();
  const auto outcome = dispose(request(1));
  ASSERT_TRUE(outcome) << why(outcome);
  EXPECT_EQ(outcome.value().refusal, "");
  EXPECT_FALSE(original_is_there(1));
  EXPECT_TRUE(original_is_there(2));

  // Custody record, then tombstone, each flushed, then the removal.
  std::vector<std::string> order;
  for (const auto& operation : files_->operations()) {
    const auto place = operation.path.starts_with(layout().custody)    ? "custody"
                       : operation.path.starts_with(layout().ledger)   ? "ledger"
                       : operation.path.starts_with(layout().acquired) ? "original"
                                                                       : "";
    if (*place != '\0') {
      order.push_back(std::string(to_string(operation.kind)) + " " + place);
    }
  }
  const std::vector<std::string> expected{"append custody", "sync_file custody", "append ledger",
                                          "sync_file ledger", "remove original"};
  ASSERT_GE(order.size(), expected.size());
  EXPECT_TRUE(std::equal(expected.begin(), expected.end(), order.begin()))
      << ::testing::PrintToString(order);

  const auto record = custody("disposition").back();
  EXPECT_EQ(text(record, "outcome_code"), "ok");
  EXPECT_EQ(text(record, "approval_id"), kApproval);
  EXPECT_EQ(text(record, "reason"), "its period has ended");
  EXPECT_EQ(*record.find("evidence_count")->if_integer(), 2);
  const auto tombstones = entries("disposition_tombstone");
  ASSERT_EQ(tombstones.size(), 1U);
  const auto& tombstone = tombstones.front();
  EXPECT_EQ(text(tombstone, "batch_id"), SimulatedSource::batch_id(1));
  EXPECT_EQ(text(tombstone, "disposed_object_hash"), acquired.hash.to_string());
  EXPECT_EQ(text(tombstone, "custody_id"), outcome.value().custody_id);
  EXPECT_EQ(text(tombstone, "retention_policy_version_at_ingest"), "1");
  EXPECT_EQ(text(tombstone, "retention_policy_version_applied"), "2");
  EXPECT_FALSE(*tombstone.find("erasure")->if_bool());
  EXPECT_EQ(*tombstone.find("remaining")->find("envelope_count")->if_integer(), 2);
}

TEST_F(DispositionTest, AReaderOfACaseSeesThatItHappenedAndNotTheReason) {
  ASSERT_TRUE(dispose(request(1)));
  const auto entries = items(
      ask({.operation = "custody.history", .query = testing::history_query(ids_of(1).front())}),
      "entries");
  const auto found = std::ranges::find_if(
      entries, [](const JsonValue& entry) { return text(entry, "action") == "disposition"; });
  ASSERT_NE(found, entries.end());
  EXPECT_EQ(text(*found, "outcome_code"), "ok");
  EXPECT_TRUE(found->find("reason")->is_null()) << "it could speak of evidence outside the case";
  EXPECT_TRUE(found->find("evidence_count")->is_null());
}

TEST_F(DispositionTest, WhatRemainsStaysReadableAndSaysWhatHappened) {
  const auto evidence_ids = ids_of(1);
  ASSERT_TRUE(dispose(request(1)));
  EXPECT_EQ(ids_of(1), evidence_ids);
  const auto served =
      ask({.operation = "evidence.get", .query = testing::get_query(evidence_ids.front())});
  ASSERT_EQ(served.code(), "");
  EXPECT_EQ(text(*served.answer.result.find("item")->find("retention"), "state"),
            "original_disposed");
  const auto history = items(
      ask({.operation = "custody.history", .query = testing::history_query(evidence_ids.front())}),
      "entries");
  EXPECT_TRUE(std::ranges::any_of(history, [](const JsonValue& entry) {
    return text(entry, "action") == "disposition" && text(entry, "outcome_code") == "ok";
  }));
  // The collector may send it again. It is still held, and its original does not come back.
  EXPECT_EQ(ingest(source_, source_.batch(1, 2, 1)).status, IngestStatus::duplicate);
  EXPECT_FALSE(original_is_there(1));
  EXPECT_EQ(ledger().coverage(source_.stream(), "col-1", source_.nonce()), 6U);
  // And a restart has nothing to repair.
  restart_on(files_->after_power_loss());
  EXPECT_TRUE(ingestor_->recovered().empty());
  EXPECT_TRUE(ingestor_->blocked().empty());
  expect_refusal(request(1), "already_disposed");
}

TEST_F(DispositionTest, ARefusalIsRecordedAndRemovesNothing) {
  auto without_approval = request(1);
  without_approval.approval_id.clear();
  expect_refusal(without_approval, "approval_missing");
  auto unknown = request(99);
  expect_refusal(unknown, "batch_not_found");
  unknown.approval_id.clear();
  expect_refusal(unknown, "approval_missing");
  set_period(3'600);
  expect_refusal(request(1), "within_retention");
  set_period(std::nullopt);
  sources_->advance(1'000'000);
  expect_refusal(request(1), "within_retention");
}

TEST_F(DispositionTest, AHoldStopsItUntilTheLastOneEnds) {
  const auto one = place_hold(store(), std::string(kCaseA), "litigation", actor()).value();
  const auto two = place_hold(store(), std::string(kCaseA), "audit", actor()).value();
  expect_refusal(request(1), "evidence_held");
  ASSERT_TRUE(release_hold(store(), one, "settled", std::string(kApproval), actor()));
  expect_refusal(request(1), "evidence_held");
  ASSERT_TRUE(release_hold(store(), two, "done", std::string(kApproval), actor()));
  const auto outcome = dispose(request(1));
  ASSERT_TRUE(outcome);
  EXPECT_EQ(outcome.value().refusal, "");
}

TEST_F(DispositionTest, ARequestThatIsNoneIsNotRecorded) {
  const auto records = custody().size();
  auto wrong = request(1);
  wrong.reason.clear();
  EXPECT_EQ(dispose(wrong).error().code, VaultErrorCode::invalid_argument);
  wrong = request(1);
  wrong.batch_id = "batch 1";
  EXPECT_EQ(dispose(wrong).error().code, VaultErrorCode::invalid_argument);
  wrong = request(1);
  wrong.approval_id = numbered("pdc", 1);
  EXPECT_EQ(dispose(wrong).error().code, VaultErrorCode::invalid_argument);
  EXPECT_EQ(custody().size(), records);
}

TEST_F(DispositionTest, TheBytesNoLongerCount) {
  const auto before = store().evidence_bytes();
  const auto size = batch(1).acquired.bytes;
  const auto ledgers =
      store().ledger().log().stored_bytes() + store().custody().log().stored_bytes();
  ASSERT_TRUE(dispose(request(1)));
  const auto grown =
      store().ledger().log().stored_bytes() + store().custody().log().stored_bytes() - ledgers;
  EXPECT_EQ(store().evidence_bytes(), before - size + grown);
}

// ---- Stops -----------------------------------------------------------------------------------

struct Left {
  std::string name;
  /// Unset: the process ends. Set: the power fails, and each file keeps up to this many bytes.
  std::optional<std::size_t> torn;
};

class StoppedDispositionTest : public DispositionTest, public ::testing::WithParamInterface<Left> {
 protected:
  /// Decided and finished, or not decided. Nothing in between.
  void expect_all_or_nothing(bool answered) {
    ASSERT_TRUE(ingestor_->blocked().empty()) << ingestor_->blocked().begin()->second.detail;
    const auto decided = store().custody().state().dispositions().size();
    EXPECT_TRUE(decided == 1 || !answered);
    EXPECT_EQ(batch(1).disposed(), decided == 1);
    EXPECT_EQ(entries("disposition_tombstone").size(), decided);
    EXPECT_EQ(original_is_there(1), decided == 0);
    EXPECT_EQ(ids_of(1).size(), 2U);
    if (decided == 1) {
      const auto& disposition = store().custody().state().dispositions().begin()->second;
      EXPECT_EQ(batch(1).tombstone_position, disposition.tombstone_position);
    } else {
      EXPECT_TRUE(store().acquired().get(batch(1).acquired.hash, batch(1).acquired.bytes));
    }
    for (const std::uint32_t other : {2U, 3U}) {
      EXPECT_TRUE(original_is_there(other));
    }
  }
};

TEST_P(StoppedDispositionTest, IsFinishedByRecoveryOrNeverHappened) {
  const auto base = files_->after_process_death();
  restart_on(base->after_process_death());
  files_->clear_operations();
  ASSERT_TRUE(dispose(request(1)));
  const auto operations = files_->operations().size();
  ASSERT_GE(operations, 6U);
  std::set<std::string> ends;
  for (std::size_t stop = 0; stop <= operations; ++stop) {
    for (const std::size_t half : {std::size_t{0}, std::size_t{1}, std::size_t{2}}) {
      SCOPED_TRACE("operation " + std::to_string(stop) + ", part " + std::to_string(half));
      restart_on(base->after_process_death());
      std::size_t number = 0;
      files_->set_fault_plan([&](std::size_t, const Operation& operation) {
        return Fault{.kind = number++ == stop ? Fault::Kind::crash : Fault::Kind::none,
                     .partial_bytes = operation.bytes * half / 2};
      });
      bool answered = false;
      try {
        answered = static_cast<bool>(dispose(request(1)));
      } catch (const SimulatedCrash&) {
        answered = false;
      }
      const auto& torn = GetParam().torn;
      restart_on(torn.has_value() ? files_->after_power_loss(*torn)
                                  : files_->after_process_death());
      ASSERT_NO_FATAL_FAILURE(expect_all_or_nothing(answered));
      const auto found = ingestor_->recovered().find(kTenantA);
      if (found != ingestor_->recovered().end()) {
        ends.insert(std::to_string(found->second.dispositions_completed) + "/" +
                    std::to_string(found->second.disposed_originals_removed));
      }
      // The removal of a stopped process may not have been flushed. A loss of power then brings the
      // file back, and the next start removes it again. After that nothing is left to do.
      restart_on(files_->after_power_loss());
      ASSERT_NO_FATAL_FAILURE(expect_all_or_nothing(answered));
      restart_on(files_->after_power_loss());
      EXPECT_TRUE(ingestor_->recovered().empty());
      expect_accepted(source_, source_.batch(7, 8, 4));
      const auto again = dispose(request(1));
      ASSERT_TRUE(again) << why(again);
      EXPECT_TRUE(batch(1).disposed());
      EXPECT_FALSE(original_is_there(1));
      if (HasFailure()) {
        return;
      }
    }
  }
  EXPECT_TRUE(ends.contains("1/1")) << "a stop between the record and the tombstone";
  EXPECT_TRUE(ends.contains("0/1")) << "a stop between the tombstone and the removal";
}

INSTANTIATE_TEST_SUITE_P(Recovery, StoppedDispositionTest,
                         ::testing::Values(Left{.name = "Process", .torn = std::nullopt},
                                           Left{.name = "Power", .torn = 0},
                                           Left{.name = "PowerWithSomeBytes", .torn = 300}),
                         [](const auto& parameter) { return parameter.param.name; });

TEST_F(DispositionTest, AnotherProcessDoesNotWritePastAnUnfinishedOne) {
  auto elsewhere = Ingestor::open(*vault_);
  ASSERT_TRUE(elsewhere);
  files_->set_fault_plan([&](std::size_t, const Operation& operation) {
    const bool tombstone =
        operation.kind == OperationKind::append && operation.path.starts_with(layout().ledger);
    return Fault{.kind = tombstone ? Fault::Kind::crash : Fault::Kind::none};
  });
  EXPECT_THROW(static_cast<void>(dispose(request(1))), SimulatedCrash);
  files_->set_fault_plan(nullptr);
  const auto entries_before = files_->content(files_->files_under(layout().ledger).back());
  const auto outcome = elsewhere.value()->ingest(source_.submitter(), source_.batch(7, 8, 4));
  EXPECT_FALSE(outcome);
  EXPECT_EQ(outcome.error().code, VaultErrorCode::recovery_needed);
  EXPECT_EQ(files_->content(files_->files_under(layout().ledger).back()), entries_before);
  EXPECT_TRUE(files_->files_under(layout().acquired).size() == 3U);
  elsewhere.value().reset();
  restart_on(files_->after_process_death());
  EXPECT_TRUE(batch(1).disposed());
  expect_accepted(source_, source_.batch(7, 8, 4));
}

TEST_F(DispositionTest, AnOriginalThatIsMissingWithoutADispositionIsDamage) {
  ASSERT_TRUE(files_->remove(store().acquired().path_of(batch(2).acquired.hash)));
  restart_on(files_->after_process_death());
  ASSERT_TRUE(ingestor_->blocked().contains(kTenantA));
  EXPECT_EQ(ingestor_->blocked().find(kTenantA)->second.code, VaultErrorCode::log_corrupt);
}

// ---- Other copies ----------------------------------------------------------------------------

class RetainedCopyTest : public DispositionTest {
 protected:
  [[nodiscard]] VaultResult<std::string> remove(RetainedCopy kind,
                                                const evidence::Sha256Digest& hash,
                                                const std::string& reason = "looked at") {
    return remove_retained_copy(store(), kind, hash, reason, actor());
  }
  [[nodiscard]] static evidence::Sha256Digest hash_of(std::string_view bytes) {
    return object_hash(evidence::as_bytes(bytes)).value();
  }
  void expect_removal(RetainedCopy kind, const evidence::Sha256Digest& hash,
                      const std::string& directory) {
    const auto files = files_->files_under(directory).size();
    const auto removed = remove(kind, hash);
    ASSERT_TRUE(removed) << why(removed);
    EXPECT_EQ(files_->files_under(directory).size(), files - 1);
    const auto record = custody("retained_copy_removed").back();
    EXPECT_EQ(text(record, "custody_id"), removed.value());
    EXPECT_EQ(text(record, "reason"), "looked at");
    EXPECT_EQ(text(*record.find("details"), "kind"), to_string(kind));
    EXPECT_EQ(*record.find("object_hashes")->if_array()->front().if_string(), hash.to_string());
  }
};

TEST_F(RetainedCopyTest, ACopyOfARefusedBatchIsRemovedByCommandOnly) {
  auto conflicting = source_.batch(9, 10, 1);
  const auto hash = hash_of(conflicting.received);
  expect_refused(source_, std::move(conflicting), "batch_conflict");
  ASSERT_EQ(files_->files_under(layout().quarantine).size(), 1U);
  const auto quarantined = store().quarantine_bytes();
  EXPECT_GT(quarantined, 0U);
  EXPECT_EQ(remove(RetainedCopy::quarantine_copy, hash, "").error().code,
            VaultErrorCode::invalid_argument);
  EXPECT_EQ(remove(RetainedCopy::orphan_object, hash).error().code, VaultErrorCode::not_found);
  EXPECT_EQ(remove(RetainedCopy::quarantine_copy, hash_of("x")).error().code,
            VaultErrorCode::not_found);
  ASSERT_NO_FATAL_FAILURE(expect_removal(RetainedCopy::quarantine_copy, hash, layout().quarantine));
  EXPECT_EQ(store().quarantine_bytes(), 0U);
  EXPECT_EQ(remove(RetainedCopy::quarantine_copy, hash).error().code, VaultErrorCode::not_found);
  restart_on(files_->after_power_loss());
  EXPECT_TRUE(ingestor_->blocked().empty());
}

TEST_F(RetainedCopyTest, EvidenceIsNeverSuchACopy) {
  for (const auto kind : {RetainedCopy::quarantine_copy, RetainedCopy::recovered_bytes,
                          RetainedCopy::orphan_object}) {
    EXPECT_EQ(remove(kind, batch(1).acquired.hash).error().code, VaultErrorCode::not_found);
    EXPECT_EQ(remove(kind, batch(1).envelopes.hash).error().code, VaultErrorCode::not_found);
  }
  EXPECT_TRUE(custody("retained_copy_removed").empty());
}

TEST_F(RetainedCopyTest, AnOrphanIsRemovedAfterItWasListed) {
  files_->set_fault_plan([&](std::size_t, const Operation& operation) {
    const bool ledger_write =
        operation.kind == OperationKind::append && operation.path.starts_with(layout().ledger);
    return Fault{.kind = ledger_write ? Fault::Kind::crash : Fault::Kind::none};
  });
  auto lost = source_.batch(7, 8, 4);
  const auto hash = hash_of(lost.received);
  EXPECT_THROW(static_cast<void>(ingestor_->ingest(source_.submitter(), lost)), SimulatedCrash);
  restart_on(files_->after_power_loss());
  ASSERT_EQ(ingestor_->recovered().find(kTenantA)->second.orphans_listed, 2U);
  const auto before = store().evidence_bytes();
  ASSERT_NO_FATAL_FAILURE(expect_removal(RetainedCopy::orphan_object, hash, layout().acquired));
  EXPECT_LT(store().evidence_bytes(), before);
  restart_on(files_->after_process_death());
  EXPECT_TRUE(ingestor_->recovered().empty());
  // The batch arrives after all, and its original is no orphan any more.
  expect_accepted(source_, lost);
  EXPECT_EQ(remove(RetainedCopy::orphan_object, hash).error().code, VaultErrorCode::not_found);
}

TEST_F(RetainedCopyTest, RecoveredBytesAreRemovedAndTheirRecordsStillAddUp) {
  const std::string half = R"({"half":)";
  // The same damage twice, at two places.
  for (int time = 0; time < 2; ++time) {
    const auto path = files_->files_under(layout().custody).back();
    files_->overwrite(path, files_->content(path) + half);
    restart_on(files_->after_process_death());
    ASSERT_TRUE(ingestor_->blocked().empty());
    register_scope(scope_of(kCaseA, static_cast<std::uint64_t>(time) + 2));
  }
  ASSERT_EQ(files_->files_under(layout().recovery).size(), 2U);
  for (std::size_t left = 2; left > 0; --left) {
    ASSERT_NO_FATAL_FAILURE(
        expect_removal(RetainedCopy::recovered_bytes, hash_of(half), layout().recovery));
    restart_on(files_->after_power_loss());
    EXPECT_TRUE(ingestor_->blocked().empty());
    EXPECT_TRUE(ingestor_->recovered().empty()) << "what is recorded is not recorded again";
  }
  EXPECT_EQ(remove(RetainedCopy::recovered_bytes, hash_of(half)).error().code,
            VaultErrorCode::not_found);
}

TEST_F(RetainedCopyTest, AStoppedRemovalLeavesTheCopyOrNothing) {
  expect_refused(source_, source_.batch(9, 10, 1), "batch_conflict");
  const auto hash = hash_of(files_->content(files_->files_under(layout().quarantine).front()));
  const auto base = files_->after_process_death();
  files_->clear_operations();
  ASSERT_TRUE(remove(RetainedCopy::quarantine_copy, hash));
  const auto operations = files_->operations().size();
  for (std::size_t stop = 0; stop < operations; ++stop) {
    SCOPED_TRACE(stop);
    restart_on(base->after_process_death());
    std::size_t number = 0;
    files_->set_fault_plan([&](std::size_t, const Operation& operation) {
      return Fault{.kind = number++ == stop ? Fault::Kind::crash : Fault::Kind::none,
                   .partial_bytes = operation.bytes / 2};
    });
    EXPECT_THROW(static_cast<void>(remove(RetainedCopy::quarantine_copy, hash)), SimulatedCrash);
    restart_on(files_->after_power_loss(stop % 2 == 0 ? 0 : 100));
    ASSERT_TRUE(ingestor_->blocked().empty()) << ingestor_->blocked().begin()->second.detail;
    const auto there = files_->files_under(layout().quarantine).size();
    EXPECT_TRUE(there == 1 || custody("retained_copy_removed").size() == 1)
        << "nothing disappears without its record";
  }
}

}  // namespace
}  // namespace agentforge::forensics
