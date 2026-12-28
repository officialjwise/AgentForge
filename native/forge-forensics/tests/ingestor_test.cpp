#include "agentforge/forensics/ingestor.hpp"

#include <algorithm>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <initializer_list>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "simulated_source.hpp"
#include "support.hpp"
#include "vault_fixture.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::because;
using testing::enrollment_request;
using testing::Fault;
using testing::kRoot;
using testing::kTenantA;
using testing::kTenantB;
using testing::MemoryFileSystem;
using testing::Operation;
using testing::OperationKind;
using testing::SimulatedCrash;
using testing::SimulatedSource;
using testing::TestSources;
using testing::why;

class IngestorTest : public testing::VaultFixture {};

/// Runs `work` as the service's writer does, on a thread that does not hold the lock which the
/// test holds, and says how long it took.
template <typename Work>
[[nodiscard]] std::chrono::milliseconds on_another_thread(Work work) {
  std::chrono::steady_clock::duration took{};
  std::thread writer([&] {
    const auto began = std::chrono::steady_clock::now();
    work();
    took = std::chrono::steady_clock::now() - began;
  });
  writer.join();
  return std::chrono::duration_cast<std::chrono::milliseconds>(took);
}

/// The status of a stored batch, or the code of the error.
template <typename T>
[[nodiscard]] std::string code_of(const VaultResult<T>& result) {
  return result ? "ok" : std::string(to_string(result.error().code));
}

// ---- What an accepted batch leaves ----------------------------------------------------------

TEST_F(IngestorTest, AnAcceptedBatchIsStoredAsItArrived) {
  SimulatedSource source;
  source.produce(3);
  auto submission = source.batch(1, 3, 1);
  const auto received = submission.received;
  const auto outcome = ingest(source, std::move(submission));
  EXPECT_EQ(outcome.status, IngestStatus::accepted);
  EXPECT_EQ(outcome.tenant_id, kTenantA);
  EXPECT_EQ(outcome.coverage, 3U);

  const auto* batch = ledger().batch(SimulatedSource::batch_id(1));
  ASSERT_NE(batch, nullptr);
  EXPECT_EQ(batch->commit_position, outcome.ledger_position);
  EXPECT_TRUE(batch->signature_verified);
  EXPECT_EQ(files_->content(store().acquired().path_of(batch->acquired.hash)), received);
}

TEST_F(IngestorTest, EveryRecordHasOneEnvelopeThatLeadsBackToIt) {
  SimulatedSource source;
  source.produce(3);
  const auto outcome = ingest(source, source.batch(1, 3, 1));
  const auto* batch = ledger().batch(SimulatedSource::batch_id(1));
  ASSERT_NE(batch, nullptr);
  const auto stored = read_held(store().derived(), *batch);
  ASSERT_TRUE(stored) << why(stored);
  const auto references = entries("envelope_ref");
  ASSERT_EQ(stored.value().records.size(), 3U);
  ASSERT_EQ(references.size(), 3U);
  const auto validator = EventValidator::create();
  ASSERT_TRUE(validator);
  for (std::size_t index = 0; index < 3; ++index) {
    const auto& envelope = stored.value().records[index].envelope;
    EXPECT_EQ(validator.value().check_envelope(envelope), "");
    EXPECT_EQ(text(envelope, "evidence_id"), text(references[index], "evidence_id"));
    EXPECT_EQ(text(envelope, "tenant_id"), kTenantA);
    EXPECT_EQ(text(envelope, "ingest_time_utc"), "2026-03-01T12:00:00Z");
    EXPECT_EQ(evidence::envelope_hash(envelope).value().to_string(),
              text(references[index], "envelope_hash"));
    // The source record follows from the envelope and its salt, without the acquired object.
    const auto record = source_record_of(stored.value().records[index]);
    ASSERT_TRUE(record) << why(record);
    EXPECT_EQ(evidence::source_record_hash(record.value()).value().to_string(),
              text(references[index], "content_hash"));
    EXPECT_EQ(evidence::source_record_hash(source.records()[index]).value().to_string(),
              text(references[index], "content_hash"));
  }
  EXPECT_EQ(outcome.first_evidence_id, text(references.front(), "evidence_id"));
  EXPECT_EQ(outcome.last_evidence_id, text(references.back(), "evidence_id"));
}

TEST_F(IngestorTest, EveryStoredArrivalHasOneCustodyRecord) {
  SimulatedSource source;
  source.produce(4);
  const auto first = ingest(source, source.batch(1, 4, 1));
  const auto second = ingest(source, source.batch(1, 2, 2));
  EXPECT_EQ(second.status, IngestStatus::restated);
  const auto records = acquisitions();
  ASSERT_EQ(records.size(), 2U);
  EXPECT_EQ(text(*records[0].find("details"), "commit_position"),
            evidence::to_decimal(first.ledger_position));
  EXPECT_EQ(text(*records[0].find("details"), "basis"), "ingestion");
  EXPECT_EQ(*records[0].find("evidence_count"), JsonValue(4));
  EXPECT_EQ(text(*records[0].find("actor"), "type"), "vault");
  EXPECT_EQ(text(*records[1].find("details"), "commit_position"),
            evidence::to_decimal(second.ledger_position));
  EXPECT_EQ(*records[1].find("evidence_count"), JsonValue(0));
}

TEST_F(IngestorTest, EvidenceIdentifiersIncreaseWhenTheClockGoesBack) {
  SimulatedSource source;
  source.produce(4);
  sources_->advance(7'200);
  const auto first = ingest(source, source.batch(1, 2, 1));
  // A generator that starts again gives lower numbers than the vault has used.
  ingestor_.reset();
  vault_.reset();
  TestSources restarted("a new process");
  restarted.clock.set(evidence::testing::utc("2026-03-01T13:00:00Z"));
  auto vault = Vault::open(*files_, kRoot, restarted.get(), testing::test_tool());
  ASSERT_TRUE(vault) << why(vault);
  vault_ = std::move(vault).value();
  open_ingestor();
  const auto second = ingest(source, source.batch(3, 4, 2));
  EXPECT_EQ(second.status, IngestStatus::accepted);
  EXPECT_GT(second.first_evidence_id, first.last_evidence_id);
  EXPECT_GT(second.last_evidence_id, second.first_evidence_id);
}

// ---- Durable before the answer --------------------------------------------------------------

TEST_F(IngestorTest, WhatWasAnsweredSurvivesALossOfPower) {
  SimulatedSource source;
  source.produce(6);
  expect_accepted(source, source.batch(1, 3, 1));
  expect_accepted(source, source.batch(4, 6, 2));
  restart_on(files_->after_power_loss());
  ASSERT_TRUE(ingestor_->blocked().empty());
  EXPECT_EQ(ledger().batches().size(), 2U);
  EXPECT_EQ(acquisitions().size(), 2U);
  for (const auto& batch : ledger().batches()) {
    EXPECT_TRUE(store().acquired().get(batch.acquired.hash, batch.acquired.bytes));
    EXPECT_TRUE(read_held(store().derived(), batch));
  }
  // A collector that never saw the answer sends the batch again.
  EXPECT_EQ(ingest(source, source.batch(4, 6, 2)).status, IngestStatus::duplicate);
}

TEST_F(IngestorTest, TheOrderIsObjectsThenLedgerThenCustody) {
  SimulatedSource source;
  source.produce(1);
  auto submission = source.batch(1, 1, 1);
  files_->clear_operations();
  expect_accepted(source, std::move(submission));
  const auto tenant = layout();
  const auto position = [&](OperationKind kind, const std::string& directory, bool last) {
    const auto& operations = files_->operations();
    std::ptrdiff_t found = -1;
    for (std::size_t index = 0; index < operations.size(); ++index) {
      if (operations[index].kind == kind && operations[index].path.starts_with(directory) &&
          (last || found < 0)) {
        found = static_cast<std::ptrdiff_t>(index);
      }
    }
    EXPECT_GE(found, 0) << testing::to_string(kind) << " " << directory;
    return found;
  };
  const auto acquired_done = position(OperationKind::sync_directory, tenant.acquired, true);
  const auto derived_done = position(OperationKind::sync_directory, tenant.derived, true);
  const auto ledger_written = position(OperationKind::append, tenant.ledger, false);
  const auto ledger_flushed = position(OperationKind::sync_file, tenant.ledger, true);
  const auto custody_written = position(OperationKind::append, tenant.custody, false);
  const auto custody_flushed = position(OperationKind::sync_file, tenant.custody, true);
  EXPECT_LT(acquired_done, ledger_written);
  EXPECT_LT(derived_done, ledger_written);
  EXPECT_LT(ledger_written, ledger_flushed);
  EXPECT_LT(ledger_flushed, custody_written);
  EXPECT_LT(custody_written, custody_flushed);
}

// Every operation of one ingestion fails once. Nothing may then be reported as stored, and a vault
// opened after a loss of power never holds half of it as evidence.
TEST_F(IngestorTest, AFailureAnywhereIsNeverAnsweredAsSuccess) {
  SimulatedSource source;
  source.produce(4);
  expect_accepted(source, source.batch(1, 2, 1));
  files_->clear_operations();
  expect_accepted(source, source.batch(3, 4, 2));
  const auto operations = files_->operations().size();
  ASSERT_GT(operations, 8U);
  for (std::size_t failing = 0; failing < operations; ++failing) {
    SCOPED_TRACE(failing);
    build(testing::init_request());
    expect_accepted(source, source.batch(1, 2, 1));
    std::size_t number = 0;
    files_->set_fault_plan([&](std::size_t, const Operation&) {
      return Fault{.kind = number++ == failing ? Fault::Kind::fail : Fault::Kind::none};
    });
    const auto outcome = ingestor_->ingest(source.submitter(), source.batch(3, 4, 2));
    files_->set_fault_plan({});
    EXPECT_FALSE(outcome) << to_string(outcome.value().status);
    // The tenant either is closed until recovery, or nothing had been written.
    const auto again = ingestor_->ingest(source.submitter(), source.batch(3, 4, 2));
    if (ingestor_->blocked().empty()) {
      ASSERT_TRUE(again) << why(again);
      EXPECT_EQ(again.value().status, IngestStatus::accepted);
    } else {
      EXPECT_FALSE(again);
    }
  }
}

// ---- Again, and in contradiction ------------------------------------------------------------

TEST_F(IngestorTest, ABatchSentAgainIsADuplicateAndStoresNothing) {
  SimulatedSource source;
  source.produce(2);
  const auto first = ingest(source, source.batch(1, 2, 1));
  const auto objects = files_->files_under(layout().acquired);
  const auto again = ingest(source, source.batch(1, 2, 1));
  EXPECT_EQ(again.status, IngestStatus::duplicate);
  EXPECT_EQ(again.ledger_position, first.ledger_position);
  EXPECT_EQ(again.coverage, 2U);
  EXPECT_EQ(files_->files_under(layout().acquired), objects);
  EXPECT_EQ(entries("duplicate_received").size(), 1U);
  EXPECT_EQ(acquisitions().size(), 1U);
}

/// "Duplicate" tells the collector that it may give up its copy. Another process stores a batch
/// and dies at its last flush: the custody record is written and not durable. This process then
/// answers the same batch as a duplicate. It flushes both logs of the tenant first, and a loss of
/// power straight after the answer takes nothing of them. A log that this process has flushed
/// itself up to its end is not flushed again, so one process alone shows nothing of this.
TEST_F(IngestorTest, ADuplicateOfABatchThatItsWriterNeverFlushedSurvivesALossOfPower) {
  SimulatedSource source;
  source.produce(2);
  const auto tenant = layout();
  {
    TestSources tool_sources("the tool");
    auto tool_vault = Vault::open(*files_, kRoot, tool_sources.get(), testing::test_tool());
    ASSERT_TRUE(tool_vault) << why(tool_vault);
    auto tool = Ingestor::open(*tool_vault.value());
    ASSERT_TRUE(tool) << why(tool);
    bool recorded = false;
    files_->set_fault_plan([&](std::size_t, const Operation& operation) {
      if (!operation.path.starts_with(tenant.custody)) {
        return Fault{};
      }
      if (operation.kind == OperationKind::append) {
        recorded = true;
      }
      const bool hit = recorded && operation.kind == OperationKind::sync_file;
      return Fault{.kind = hit ? Fault::Kind::crash : Fault::Kind::none};
    });
    EXPECT_THROW(static_cast<void>(tool.value()->ingest(source.submitter(), source.batch(1, 2, 1))),
                 SimulatedCrash);
    files_->set_fault_plan({});
    ASSERT_TRUE(recorded);
  }
  // What the dead process wrote last is not durable yet.
  bool at_risk = false;
  for (const auto& path : files_->files_under(tenant.custody)) {
    at_risk = at_risk || files_->after_power_loss()->content(path) != files_->content(path);
  }
  ASSERT_TRUE(at_risk);

  files_->clear_operations();
  EXPECT_EQ(ingest(source, source.batch(1, 2, 1)).status, IngestStatus::duplicate);
  const auto first = [&](OperationKind kind, const std::string& directory) {
    const auto& operations = files_->operations();
    for (std::size_t index = 0; index < operations.size(); ++index) {
      if (operations[index].kind == kind && operations[index].path.starts_with(directory)) {
        return static_cast<std::ptrdiff_t>(index);
      }
    }
    return std::ptrdiff_t{-1};
  };
  const auto ledger_flushed = first(OperationKind::sync_file, tenant.ledger);
  const auto custody_flushed = first(OperationKind::sync_file, tenant.custody);
  const auto noted = first(OperationKind::append, tenant.ledger);
  ASSERT_GE(ledger_flushed, 0);
  ASSERT_GE(custody_flushed, 0);
  ASSERT_GE(noted, 0);
  // The flushes come before the vault writes that it saw the duplicate, not with that entry.
  EXPECT_LT(ledger_flushed, noted);
  EXPECT_LT(custody_flushed, noted);
  const auto left = files_->after_power_loss();
  for (const auto& directory : {tenant.ledger, tenant.custody}) {
    for (const auto& path : files_->files_under(directory)) {
      EXPECT_EQ(left->content(path), files_->content(path)) << path;
    }
  }
}

TEST_F(IngestorTest, OneIdentifierWithOtherContentIsAConflictWithACopy) {
  SimulatedSource source;
  source.produce(4);
  expect_accepted(source, source.batch(1, 2, 1));
  auto other = source.batch(3, 4, 1);
  const auto received = other.received;
  expect_refused(source, std::move(other), "batch_conflict");
  const auto conflicts = entries("conflict_detected");
  ASSERT_EQ(conflicts.size(), 1U);
  EXPECT_EQ(text(conflicts.front(), "kind"), "batch_conflict");
  const auto copies = files_->files_under(layout().quarantine);
  ASSERT_EQ(copies.size(), 1U);
  EXPECT_EQ(files_->content(copies.front()), received);
  EXPECT_EQ(ledger().batches().size(), 1U);
}

TEST_F(IngestorTest, TwoRecordsForOneSequenceAreEquivocation) {
  SimulatedSource source;
  source.produce(3);
  expect_accepted(source, source.batch(1, 3, 1));
  auto changed = source.part(1, 3);
  changed[2].event.set("monotonic_ns", "1999999999");
  expect_refused(source, source.batch(changed, 2), "equivocation");
  const auto conflicts = entries("conflict_detected");
  ASSERT_EQ(conflicts.size(), 1U);
  EXPECT_EQ(text(conflicts.front(), "kind"), "equivocation");
  EXPECT_EQ(text(conflicts.front(), "sequence"), "3");
}

TEST_F(IngestorTest, ARecordThatNamesAnotherPredecessorIsEquivocation) {
  SimulatedSource source;
  source.produce(4);
  expect_accepted(source, source.batch(1, 2, 1));
  SimulatedSource fork({.nonce_digit = 'b'});  // Other salts, so other hashes.
  fork.produce(4);
  expect_refused(source, fork.batch(3, 4, 2), "equivocation");
  EXPECT_EQ(text(entries("conflict_detected").at(0), "sequence"), "2");
}

TEST_F(IngestorTest, AHeldRangeInAnotherBatchIsRestated) {
  SimulatedSource source;
  source.produce(6);
  const auto first = ingest(source, source.batch(1, 3, 1));
  const auto second = ingest(source, source.batch(4, 6, 2));
  const auto outcome = ingest(source, source.batch(2, 5, 3));
  EXPECT_EQ(outcome.status, IngestStatus::restated);
  const auto restated = entries("range_restated");
  ASSERT_EQ(restated.size(), 1U);
  EXPECT_EQ(*restated.front().find("held_commit_positions"),
            JsonValue::array({evidence::to_decimal(first.ledger_position),
                              evidence::to_decimal(second.ledger_position)}));
  EXPECT_EQ(ledger().batches().size(), 2U);
}

TEST_F(IngestorTest, ARangeHeldOnlyInPartIsRefused) {
  SimulatedSource source;
  source.produce(6);
  expect_accepted(source, source.batch(1, 3, 1));
  const auto outcome = ingest(source, source.batch(3, 6, 2));
  EXPECT_EQ(outcome.status, IngestStatus::refused);
  EXPECT_EQ(outcome.reason, "sequence_range_mismatch");
  EXPECT_TRUE(outcome.partly_held);
}

// ---- Gaps -----------------------------------------------------------------------------------

TEST_F(IngestorTest, AGapIsRecordedAndALateBatchFillsIt) {
  SimulatedSource source;
  source.produce(9);
  expect_accepted(source, source.batch(1, 3, 1));
  const auto ahead = ingest(source, source.batch(7, 9, 2));
  EXPECT_EQ(ahead.coverage, 3U);
  auto gaps = entries("gap_detected");
  ASSERT_EQ(gaps.size(), 1U);
  EXPECT_EQ(text(gaps.front(), "first_sequence"), "4");
  EXPECT_EQ(text(gaps.front(), "last_sequence"), "6");
  EXPECT_EQ(*gaps.front().find("declared"), JsonValue(false));

  const auto late = ingest(source, source.batch(4, 6, 3));
  EXPECT_EQ(late.status, IngestStatus::accepted);
  EXPECT_EQ(late.coverage, 9U);
  const auto fills = entries("gap_filled");
  ASSERT_EQ(fills.size(), 1U);
  EXPECT_EQ(*fills.front().find("links_verified"), JsonValue(true));
  EXPECT_TRUE(ledger().stream(source.stream())->open_gaps.empty());
}

TEST_F(IngestorTest, AFillThatCoversPartOfAGapLeavesTheRest) {
  SimulatedSource source;
  source.produce(9);
  expect_accepted(source, source.batch(8, 9, 1));
  expect_accepted(source, source.batch(3, 5, 2));
  const auto& gaps = ledger().stream(source.stream())->open_gaps;
  ASSERT_EQ(gaps.size(), 2U);
  EXPECT_EQ(gaps.at(1).range, (SequenceRange{.first = 1, .last = 2}));
  EXPECT_EQ(gaps.at(6).range, (SequenceRange{.first = 6, .last = 7}));
  EXPECT_EQ(*entries("gap_filled").at(0).find("links_verified"), JsonValue(false));
}

TEST_F(IngestorTest, ALateBatchWithAnotherChainIsAConflict) {
  SimulatedSource source;
  source.produce(9);
  expect_accepted(source, source.batch(1, 3, 1));
  expect_accepted(source, source.batch(7, 9, 2));
  auto forged = source.part(4, 6);
  forged.back().event.set("monotonic_ns", "1999999999");
  expect_refused(source, source.batch(forged, 3), "equivocation");
  EXPECT_EQ(ledger().stream(source.stream())->open_gaps.size(), 1U);
}

TEST_F(IngestorTest, ASignedStatementExplainsAGapAndDoesNotFillIt) {
  SimulatedSource source;
  source.produce(2);
  source.lose(3);
  source.state_loss(SequenceRange{.first = 3, .last = 5}, 3);
  expect_accepted(source, source.batch(1, 6, 1));
  const auto gaps = entries("gap_detected");
  ASSERT_EQ(gaps.size(), 1U);
  EXPECT_EQ(*gaps.front().find("declared"), JsonValue(true));
  const auto losses = entries("loss_declared");
  ASSERT_EQ(losses.size(), 1U);
  EXPECT_EQ(text(losses.front(), "source_authenticity"), "batch_signature_verified");
  EXPECT_EQ(text(losses.front(), "from_sequence"), "3");
  EXPECT_EQ(text(losses.front(), "marker_evidence_id"),
            text(entries("envelope_ref").back(), "evidence_id"));
  EXPECT_EQ(ledger().stream(source.stream())->open_gaps.size(), 1U);
}

TEST_F(IngestorTest, AStatementThatCoversPartOfAGapDoesNotExplainIt) {
  SimulatedSource source;
  source.produce(2);
  source.lose(3);
  source.state_loss(SequenceRange{.first = 3, .last = 4}, 2);
  expect_accepted(source, source.batch(1, 6, 1));
  EXPECT_EQ(*entries("gap_detected").at(0).find("declared"), JsonValue(false));
}

TEST_F(IngestorTest, AnUnsignedStatementExplainsNothing) {
  SimulatedSource source({.source_id = "col-1"});
  source.produce(2);
  source.lose(3);
  source.state_loss(SequenceRange{.first = 3, .last = 5}, 3);
  expect_accepted(source, source.unsigned_batch(1, 6, 1));
  EXPECT_EQ(*entries("gap_detected").at(0).find("declared"), JsonValue(false));
  EXPECT_EQ(text(entries("loss_declared").at(0), "source_authenticity"), "unverified");
}

// ---- Unsigned batches -----------------------------------------------------------------------

TEST_F(IngestorTest, AnUnsignedBatchIsMarkedInEveryEnvelope) {
  SimulatedSource source({.source_id = "col-1"});
  source.produce(3);
  expect_accepted(source, source.unsigned_batch(1, 3, 1));
  const auto stored = read_held(store().derived(), ledger().batches().front());
  ASSERT_TRUE(stored) << why(stored);
  EXPECT_FALSE(stored.value().manifest.has_value());
  for (const auto& record : stored.value().records) {
    EXPECT_EQ(text(record.envelope, "source_authenticity"), "unverified");
    EXPECT_EQ(text(record.envelope, "provenance_confidence"), "unknown");
    EXPECT_EQ(*record.envelope.find("signed_batch_ref"), JsonValue());
    EXPECT_EQ(*record.envelope.find("predecessor_hash"), JsonValue());
  }
  EXPECT_EQ(text(entries("batch_accepted").at(0), "source_authenticity"), "unverified");
  EXPECT_EQ(ingest(source, source.unsigned_batch(1, 3, 1)).status, IngestStatus::duplicate);
}

TEST_F(IngestorTest, AnUnsignedBatchWithoutRecordsIsKeptAndIsNoEvidence) {
  SimulatedSource source({.source_id = "col-1"});
  source.produce(1);
  const auto outcome =
      ingest(source, source.unsigned_batch(9, 9, 1, SequenceRange{.first = 1, .last = 4}));
  EXPECT_EQ(outcome.status, IngestStatus::accepted);
  EXPECT_EQ(outcome.first_evidence_id, "");
  EXPECT_EQ(outcome.coverage, 4U);
  EXPECT_TRUE(ledger().batches().empty());
  EXPECT_EQ(entries("batch_without_records").size(), 1U);
  EXPECT_EQ(acquisitions().size(), 1U);
  EXPECT_EQ(files_->files_under(layout().acquired).size(), 1U);
}

TEST_F(IngestorTest, UnsignedBatchesAreRefusedUnlessTheVaultAllowsThem) {
  auto request = testing::init_request();
  request.config.accept_unsigned = false;
  build(std::move(request));
  SimulatedSource source({.source_id = "col-1"});
  source.produce(1);
  expect_refused(source, source.unsigned_batch(1, 1, 1), "unsigned_batch_rejected");
}

TEST_F(IngestorTest, ASecondRunUnderOneEpochIsRecordedAndGetsNoCoverage) {
  SimulatedSource first;
  first.produce(2);
  expect_accepted(first, first.batch(1, 2, 1));
  SimulatedSource second({.nonce_digit = 'b'});
  second.produce(4);
  const auto coverage = ingestor_->coverage(second.submitter(), second.stream(), second.nonce());
  ASSERT_TRUE(coverage) << why(coverage);
  EXPECT_FALSE(coverage.value().has_value());
  // Its records contradict the first run's.
  expect_refused(second, second.batch(1, 4, 2), "equivocation");
}

// ---- Epochs ---------------------------------------------------------------------------------

TEST_F(IngestorTest, AnEpochThatNamesTheHeldEndIsLinked) {
  SimulatedSource first;
  first.produce(3);
  expect_accepted(first, first.batch(1, 3, 1));
  SimulatedSource second({.epoch = 2, .nonce_digit = 'b'});
  second.follows(first.end());
  second.produce(1);
  expect_accepted(second, second.batch(1, 1, 2));
  EXPECT_EQ(entries("epoch_linked").size(), 1U);
  EXPECT_TRUE(ledger().stream(second.stream())->link->linked);
}

TEST_F(IngestorTest, AnEpochIsLinkedLateWhenTheEndArrivesLate) {
  SimulatedSource first;
  first.produce(3);
  SimulatedSource second({.epoch = 2, .nonce_digit = 'b'});
  second.follows(first.end());
  second.produce(1);
  expect_accepted(second, second.batch(1, 1, 2));
  EXPECT_EQ(text(entries("epoch_link_missing").at(0), "reason"), kLinkNotHeld);
  expect_accepted(first, first.batch(1, 3, 1));
  EXPECT_EQ(entries("epoch_linked").size(), 1U);
}

TEST_F(IngestorTest, AnEpochWithoutAUsableLinkSaysWhy) {
  SimulatedSource first;
  first.produce(3);
  expect_accepted(first, first.batch(1, 3, 1));
  SimulatedSource lost({.epoch = 2, .nonce_digit = 'b'});
  lost.lost_its_state();
  lost.produce(1);
  expect_accepted(lost, lost.batch(1, 1, 2));
  SimulatedSource claims_first({.epoch = 3, .nonce_digit = 'c'});
  claims_first.produce(1);
  expect_accepted(claims_first, claims_first.batch(1, 1, 3));
  SimulatedSource differs({.epoch = 4, .nonce_digit = 'd'});
  auto end = claims_first.end();
  end.last_record_hash = first.end().last_record_hash;
  differs.follows(end);
  differs.produce(1);
  expect_accepted(differs, differs.batch(1, 1, 4));
  std::vector<std::string> reasons;
  for (const auto& entry : entries("epoch_link_missing")) {
    reasons.push_back(text(entry, "reason"));
  }
  EXPECT_EQ(reasons, (std::vector<std::string>{std::string(kLinkStateLost),
                                               std::string(kLinkEarlierEpochHeld),
                                               std::string(kLinkEndDiffers)}));
}

// ---- Who may submit -------------------------------------------------------------------------

TEST_F(IngestorTest, AnUnknownCollectorIsRecordedWithoutItsClaim) {
  SimulatedSource stranger({.collector_id = "col-9", .key_label = "key-9"});
  stranger.produce(1);
  expect_refused(stranger, stranger.batch(1, 1, 1), "unknown_collector");
  const auto records = bodies(vault_->layout().unattributed_rejections());
  ASSERT_EQ(records.size(), 1U);
  EXPECT_EQ(*records.front().find("submitter_id"), JsonValue());
  EXPECT_TRUE(bodies(layout().rejections).empty());
}

/// The tenant comes from the certificate that was enrolled, not from the name in it.
TEST_F(IngestorTest, AnotherCertificateForAnEnrolledNameIsAStranger) {
  SimulatedSource source;
  source.produce(3);
  const auto stream = source.stream();
  for (const std::string& key : {std::string(64, 'b'), std::string()}) {
    auto submitter = source.submitter();
    submitter.certificate_spki_sha256 = key;
    const auto outcome = ingestor_->ingest(submitter, source.batch(1, 3, 1));
    ASSERT_TRUE(outcome) << why(outcome);
    EXPECT_EQ(outcome.value().status, IngestStatus::refused);
    EXPECT_EQ(outcome.value().reason, "unknown_collector");
    EXPECT_EQ(outcome.value().tenant_id, "");

    const auto admission = ingestor_->admit(submitter, stream, source.nonce(), "hello");
    ASSERT_TRUE(admission) << why(admission);
    ASSERT_TRUE(admission.value().refused.has_value());
    EXPECT_EQ(admission.value().refused->reason, "unknown_collector");

    const auto refused = ingestor_->refuse(
        submitter, {.reason = "schema_invalid", .detail = "", .tenant_id = ""}, "bytes");
    ASSERT_TRUE(refused) << why(refused);
    EXPECT_EQ(refused.value().tenant_id, "");
  }
  EXPECT_TRUE(ledger().batches().empty());
  EXPECT_TRUE(bodies(layout().rejections).empty()) << "nothing says that this tenant's peer did it";
  EXPECT_EQ(bodies(vault_->layout().unattributed_rejections()).size(), 6U);
}

TEST_F(IngestorTest, ACollectorIsAdmittedWithWhatIsHeldOfItsRun) {
  SimulatedSource source;
  source.produce(4);
  const auto admit = [&](const evidence::StreamKey& stream) {
    const auto admission = ingestor_->admit(source.submitter(), stream, source.nonce(), "hello");
    EXPECT_TRUE(admission) << why(admission);
    return admission ? admission.value() : Ingestor::Admission{};
  };
  EXPECT_EQ(admit(source.stream()).held, std::nullopt);
  EXPECT_FALSE(admit(source.stream()).refused.has_value());
  expect_accepted(source, source.batch(1, 3, 1));
  EXPECT_EQ(admit(source.stream()).held, 3U);

  const auto foreign = admit({.source_id = "src-of-another", .stream_epoch = 1});
  ASSERT_TRUE(foreign.refused.has_value());
  EXPECT_EQ(foreign.refused->reason, "source_not_owned");
  EXPECT_EQ(foreign.refused->tenant_id, kTenantA);
  const auto log = bodies(layout().rejections);
  ASSERT_EQ(log.size(), 1U);
  EXPECT_EQ(text(log.front(), "reason"), "source_not_owned");

  ASSERT_TRUE(set_enrollment_status(*vault_, SubmitterType::collector, "col-1",
                                    EnrollmentStatus::suspended, actor(), because("a test")));
  const auto suspended = admit(source.stream());
  ASSERT_TRUE(suspended.refused.has_value());
  EXPECT_EQ(suspended.refused->reason, "collector_suspended");
}

TEST_F(IngestorTest, ASuspendedCollectorIsRefusedAtOnceByARunningVault) {
  SimulatedSource source;
  source.produce(2);
  expect_accepted(source, source.batch(1, 1, 1));
  ASSERT_TRUE(set_enrollment_status(*vault_, SubmitterType::collector, "col-1",
                                    EnrollmentStatus::suspended, actor(), because("a test")));
  expect_refused(source, source.batch(2, 2, 2), "collector_suspended");
  ASSERT_TRUE(set_enrollment_status(*vault_, SubmitterType::collector, "col-1",
                                    EnrollmentStatus::active, actor(), because("a test")));
  expect_accepted(source, source.batch(2, 2, 2));
}

TEST_F(IngestorTest, ACollectorCannotUseASourceOrAKeyOfAnother) {
  SimulatedSource foreign_source({.source_id = "src-z"});
  foreign_source.produce(1);
  expect_refused(foreign_source, foreign_source.batch(1, 1, 1), "source_not_owned");
  SimulatedSource foreign_key({.key_label = "key-2"});
  foreign_key.produce(1);
  expect_refused(foreign_key, foreign_key.batch(1, 1, 2), "key_not_owned");
  SimulatedSource unknown_key({.key_label = "key-7"});
  unknown_key.produce(1);
  expect_refused(unknown_key, unknown_key.batch(1, 1, 3), "key_unknown");
  EXPECT_TRUE(ledger().batches().empty());
  EXPECT_TRUE(ledger(kTenantB).batches().empty());
}

TEST_F(IngestorTest, ACollectorCannotSubmitUnderAnothersName) {
  SimulatedSource other({.collector_id = "col-2", .key_label = "key-2"});
  other.produce(1);
  SimulatedSource self;
  const auto outcome = ingestor_->ingest(self.submitter(), other.batch(1, 1, 1));
  ASSERT_TRUE(outcome) << why(outcome);
  EXPECT_EQ(outcome.value().reason, "collector_id_mismatch");
  // The record goes to the tenant of the collector that was authenticated.
  EXPECT_EQ(outcome.value().tenant_id, kTenantA);
  EXPECT_TRUE(bodies(layout(kTenantB).rejections).empty());
}

TEST_F(IngestorTest, TenantsWithEqualNamesStayApart) {
  SimulatedSource one;
  one.produce(2);
  SimulatedSource two({.collector_id = "col-2", .key_label = "key-2"});
  two.produce(3);
  // The same source name, epoch and batch identifier in both tenants.
  expect_accepted(one, one.batch(1, 2, 1));
  expect_accepted(two, two.batch(1, 3, 1));
  EXPECT_EQ(ledger(kTenantA).batches().front().range.last, 2U);
  EXPECT_EQ(ledger(kTenantB).batches().front().range.last, 3U);
  EXPECT_TRUE(entries("conflict_detected").empty());
}

// ---- Altered on the way ---------------------------------------------------------------------

TEST_F(IngestorTest, EveryAlterationHasItsReason) {
  SimulatedSource source;
  source.produce(3);
  const auto manifest = source.sign(source.part(1, 3), 1);

  auto forged = manifest;
  forged.manifest.config_version = "another";
  expect_refused(source, source.submit(forged, source.part(1, 3)), "signature_invalid");

  auto changed = source.part(1, 3);
  changed[1].event.set("monotonic_ns", "1999999999");
  expect_refused(source, source.submit(manifest, changed), "merkle_mismatch");

  auto unchained = source.part(1, 3);
  unchained[1].predecessor_hash = evidence::source_record_hash(unchained[1]).value();
  expect_refused(source, source.batch(unchained, 2), "chain_break_in_batch");

  auto no_start = source.part(1, 3);
  no_start[0].predecessor_hash = evidence::source_record_hash(no_start[1]).value();
  no_start[1].predecessor_hash = evidence::source_record_hash(no_start[0]).value();
  no_start[2].predecessor_hash = evidence::source_record_hash(no_start[1]).value();
  expect_refused(source, source.batch(no_start, 3), "chain_break_in_batch");

  auto wrong_event = source.part(1, 1);
  wrong_event[0].event.set("sequence", "2");
  expect_refused(source, source.batch(wrong_event, 4), "schema_invalid");

  EXPECT_TRUE(ledger().batches().empty());
  EXPECT_EQ(files_->files_under(layout().acquired).size(), 0U);
  EXPECT_EQ(store().rejections().counts().listed.size(), 4U);
}

// ---- An event and its record say the same (DC-EVD-017) ----------------------------------------

// The source signs both, so the signature and the chain are in order. The text of the refusal
// shows that the comparison gave it, and not a check before it.
TEST_F(IngestorTest, AnEventThatNamesAnotherPlaceThanItsRecordIsRefusedAndRecorded) {
  SimulatedSource source;
  source.produce(1);
  std::uint32_t number = 0;
  const auto expect_differs = [&](std::string_view field, std::string_view value) {
    SCOPED_TRACE(field);
    auto records = source.part(1, 1);
    ASSERT_NE(text(records.front().event, field), value);
    records.front().event.set(field, value);
    const auto outcome = ingest(source, source.batch(records, ++number));
    const auto expected =
        "record 0: " + std::string(field) + ": differs from the record's ordering";
    EXPECT_EQ(outcome.status, IngestStatus::refused) << to_string(outcome.status);
    EXPECT_EQ(outcome.reason, "schema_invalid");
    EXPECT_EQ(outcome.detail, expected);
    const auto recorded = bodies(layout().rejections);
    ASSERT_EQ(recorded.size(), number);
    EXPECT_EQ(text(recorded.back(), "reason"), "schema_invalid");
    EXPECT_EQ(text(recorded.back(), "detail"), expected);
  };
  expect_differs("collector_id", "col-2");
  expect_differs("boot_id", "00000000-0000-4000-8000-000000000002");
  expect_differs("stream_epoch", "2");
  expect_differs("sequence", "2");
  EXPECT_TRUE(ledger().batches().empty());
  EXPECT_TRUE(files_->files_under(layout().acquired).empty());

  // The same record with its own event is taken.
  expect_accepted(source, source.batch(1, 1, ++number));
}

// The comparison is made for every record of a batch, not for the first one only, and one record
// that differs refuses the whole batch.
TEST_F(IngestorTest, TheSecondEventOfABatchIsHeldAgainstItsRecordAsWell) {
  SimulatedSource source;
  source.produce(2);
  std::uint32_t number = 0;
  const auto expect_differs = [&](std::string_view field, std::string_view value) {
    SCOPED_TRACE(field);
    auto records = source.part(1, 2);
    ASSERT_EQ(records.size(), 2U);
    ASSERT_NE(text(records.back().event, field), value);
    records.back().event.set(field, value);
    const auto outcome = ingest(source, source.batch(records, ++number));
    EXPECT_EQ(outcome.status, IngestStatus::refused) << to_string(outcome.status);
    EXPECT_EQ(outcome.reason, "schema_invalid");
    EXPECT_EQ(outcome.detail,
              "record 1: " + std::string(field) + ": differs from the record's ordering");
  };
  expect_differs("collector_id", "col-2");
  expect_differs("boot_id", "00000000-0000-4000-8000-000000000002");
  expect_differs("stream_epoch", "2");
  expect_differs("sequence", "3");
  EXPECT_TRUE(ledger().batches().empty());
  EXPECT_TRUE(files_->files_under(layout().acquired).empty());

  expect_accepted(source, source.batch(1, 2, ++number));
}

// ---- Unknown is null, and no raw reference ---------------------------------------------------

/// What a source other than the sensor says about one call of a tool.
[[nodiscard]] JsonValue tool_call(std::string_view run_id) {
  return JsonValue::object({{"run_id", run_id}, {"tool", "synthetic-tool"}});
}

// Each of these passes the schemas of the event and of the envelope. The text of the refusal shows
// that the check for placeholders gave it, and not a check before it.
TEST_F(IngestorTest, AValueThatStandsInForUnknownIsRefusedAndRecorded) {
  SimulatedSource source;
  source.produce(1);
  std::uint32_t number = 0;
  const auto expect_named = [&](std::string_view field,
                                const std::function<void(evidence::SourceRecord&)>& change) {
    SCOPED_TRACE(field);
    auto records = source.part(1, 1);
    change(records.front());
    const auto outcome = ingest(source, source.batch(records, ++number));
    const auto expected =
        "record 0: placeholders: " + std::string(field) + " holds a placeholder; unknown is null";
    EXPECT_EQ(outcome.status, IngestStatus::refused) << to_string(outcome.status);
    EXPECT_EQ(outcome.reason, "schema_invalid");
    EXPECT_EQ(outcome.detail, expected);
    const auto recorded = bodies(layout().rejections);
    ASSERT_EQ(recorded.size(), number);
    EXPECT_EQ(text(recorded.back(), "reason"), "schema_invalid");
    EXPECT_EQ(text(recorded.back(), "detail"), expected);
  };
  expect_named("boot_id", [](evidence::SourceRecord& record) {
    constexpr std::string_view kNoBoot = "00000000-0000-0000-0000-000000000000";
    record.ordering.boot_id = std::string(kNoBoot);
    record.event.set("boot_id", kNoBoot);
  });
  expect_named("observed_time_utc", [](evidence::SourceRecord& record) {
    record.event.set("observed_time_utc", "1970-01-01T00:00:00Z");
  });
  expect_named("run_id", [](evidence::SourceRecord& record) {
    record.event_type = "agent.tool_call";
    record.event = tool_call("unknown");
  });
  EXPECT_TRUE(ledger().batches().empty());
  EXPECT_TRUE(files_->files_under(layout().acquired).empty());

  // The same record with a run that is known.
  auto known = source.part(1, 1);
  known.front().event_type = "agent.tool_call";
  known.front().event = tool_call("run-7");
  expect_accepted(source, source.batch(known, ++number));
  const auto stored = read_held(store().derived(), ledger().batches().front());
  ASSERT_TRUE(stored) << why(stored);
  EXPECT_EQ(text(stored.value().records.at(0).envelope, "run_id"), "run-7");
}

// The vault takes no raw evidence, so no envelope of it names any, whatever a source says.
TEST_F(IngestorTest, ARawReferenceIsNeverTakenFromWhatASourceSays) {
  constexpr std::string_view kNamed = "synthetic-raw-object-0001";
  SimulatedSource source;
  source.produce(2);
  // The sensor's contract has no such member.
  auto records = source.part(1, 2);
  records[0].event.set("raw_object_ref", kNamed);
  records[1].predecessor_hash = evidence::source_record_hash(records[0]).value();
  const auto refused = ingest(source, source.batch(records, 1));
  EXPECT_EQ(refused.status, IngestStatus::refused) << to_string(refused.status);
  EXPECT_EQ(refused.reason, "schema_invalid");
  EXPECT_EQ(refused.detail, "record 0: the document: unknown member");
  EXPECT_TRUE(ledger().batches().empty());

  // Members that a later sensor adds are tolerated, and those of another source are not known.
  records[0].event.set("schema_version", "1.999");
  records[1].event_type = "agent.tool_call";
  records[1].event = tool_call("run-7");
  records[1].event.set("raw_object_ref", kNamed);
  records[1].predecessor_hash = evidence::source_record_hash(records[0]).value();
  expect_accepted(source, source.batch(records, 2));
  const auto stored = read_held(store().derived(), ledger().batches().front());
  ASSERT_TRUE(stored) << why(stored);
  ASSERT_EQ(stored.value().records.size(), 2U);
  for (const auto& record : stored.value().records) {
    EXPECT_EQ(*record.envelope.find("raw_object_ref"), JsonValue());
    // What the source said stays in the event, as it said it.
    EXPECT_EQ(text(*record.envelope.find("metadata"), "raw_object_ref"), kNamed);
  }
}

// ---- Every reason of the registry -----------------------------------------------------------

/// One refusal for each reason: the typed reason, its audit record, a copy where the registry asks
/// for one, and nothing in the ledger.
class ReasonsTest : public testing::VaultFixture {
 protected:
  using Submitted = std::pair<Submitter, Submission>;

  void SetUp() override {
    VaultFixture::SetUp();
    source_.produce(6);
  }
  /// `submit` prepares the vault and gives what is sent. The vault is new each time.
  void expect_reason(const std::string& reason, const std::function<Submitted()>& submit) {
    SCOPED_TRACE(reason);
    build(testing::init_request());
    auto submitted = submit();
    const auto received = submitted.second.received;
    const auto held = ledger().batches().size();
    const auto outcome = ingestor_->ingest(submitted.first, std::move(submitted.second));
    ASSERT_TRUE(outcome) << why(outcome);
    expect_recorded(reason, outcome.value(), received);
    EXPECT_EQ(ledger().batches().size(), held);
  }
  /// A document that is refused before it is a submission.
  void expect_unreadable(const std::string& reason, std::string received) {
    SCOPED_TRACE(reason);
    build(testing::init_request());
    const auto read = read_signed_batch(received);
    const auto* refused = std::get_if<Refused>(&read);
    ASSERT_NE(refused, nullptr);
    const auto outcome = ingestor_->refuse(source_.submitter(), *refused, received);
    ASSERT_TRUE(outcome) << why(outcome);
    expect_recorded(reason, outcome.value(), received);
  }
  /// A vault without test keys does not enroll one either, so this is the second line of defence.
  void expect_test_key_rejected() {
    build(testing::init_request());
    const auto validator = EventValidator::create();
    ASSERT_TRUE(validator);
    auto submission = source_.batch(1, 3, 1);
    const auto received = submission.received;
    const auto checked =
        check_submission(vault_->registry().state(), validator.value(),
                         {.accept_unsigned = true, .allow_test_keys = false}, source_.submitter(),
                         submission, sources_->clock.now_utc());
    ASSERT_TRUE(checked) << why(checked);
    const auto* refused = std::get_if<Refused>(&checked.value());
    ASSERT_NE(refused, nullptr);
    const auto outcome = ingestor_->refuse(source_.submitter(), *refused, received);
    ASSERT_TRUE(outcome) << why(outcome);
    expect_recorded("test_key_rejected", outcome.value(), received);
  }
  [[nodiscard]] Submitted by_source(Submission submission) const {
    return {source_.submitter(), std::move(submission)};
  }
  void set_status(EnrollmentStatus status) {
    ASSERT_TRUE(set_enrollment_status(*vault_, SubmitterType::collector, "col-1", status, actor(),
                                      because("a test")));
  }
  /// The key that col-1 signs with.
  [[nodiscard]] static std::string key_id(std::string_view label = "key-1") {
    const auto key = evidence::testing::test_key(label).public_key().value();
    return evidence::derive_key_id("ed25519", key).value();
  }
  /// A batch whose manifest was changed before it was signed.
  [[nodiscard]] Submission signed_with(
      const std::function<void(evidence::BatchManifest&)>& change) const {
    auto manifest = source_.sign(source_.part(1, 3), 1).manifest;
    change(manifest);
    const auto key = evidence::testing::test_key("key-1");
    const auto signed_again = evidence::sign_manifest(std::move(manifest), key);
    EXPECT_TRUE(signed_again);
    return source_.submit(signed_again.value(), source_.part(1, 3));
  }

  SimulatedSource source_;
  std::set<std::string> shown_;

 private:
  void expect_recorded(const std::string& reason, const IngestOutcome& outcome,
                       const std::string& received) {
    EXPECT_EQ(outcome.status, IngestStatus::refused);
    ASSERT_EQ(outcome.reason, reason) << outcome.detail;
    const auto directory = outcome.tenant_id.empty() ? vault_->layout().unattributed_rejections()
                                                     : layout(outcome.tenant_id).rejections;
    const auto log = bodies(directory);
    ASSERT_FALSE(log.empty());
    const auto& record = log.back();
    EXPECT_EQ(text(record, "reason"), reason);
    EXPECT_EQ(text(record, "received_hash"),
              object_hash(evidence::as_bytes(received)).value().to_string());
    EXPECT_EQ(text(record, "received_bytes"), std::to_string(received.size()));
    const auto* registered = find_rejection_reason(reason);
    ASSERT_NE(registered, nullptr);
    EXPECT_EQ(*record.find("quarantined"), JsonValue(registered->quarantine));
    if (registered->quarantine) {
      const auto copies = files_->files_under(layout().quarantine);
      ASSERT_EQ(copies.size(), 1U);
      EXPECT_EQ(files_->content(copies.front()), received);
    }
    shown_.insert(reason);
  }
};

TEST_F(ReasonsTest, EveryOneIsGivenAndRecorded) {
  const auto good = [this] { return by_source(source_.batch(1, 3, 1)); };

  // Who submits.
  expect_reason("unknown_collector", [&] {
    auto [submitter, submission] = good();
    submitter.collector_id = "col-9";
    return Submitted{submitter, std::move(submission)};
  });
  expect_reason("collector_suspended", [&] {
    set_status(EnrollmentStatus::suspended);
    return good();
  });
  expect_reason("collector_revoked", [&] {
    set_status(EnrollmentStatus::revoked);
    return good();
  });
  SimulatedSource other({.collector_id = "col-2", .key_label = "key-2"});
  other.produce(1);
  expect_reason("collector_id_mismatch", [&] { return by_source(other.batch(1, 1, 1)); });
  SimulatedSource foreign_source({.source_id = "src-z"});
  foreign_source.produce(1);
  expect_reason("source_not_owned", [&] { return by_source(foreign_source.batch(1, 1, 1)); });

  // The key.
  SimulatedSource unknown_key({.key_label = "key-9"});
  unknown_key.produce(1);
  expect_reason("key_unknown", [&] { return by_source(unknown_key.batch(1, 1, 1)); });
  SimulatedSource foreign_key({.key_label = "key-2"});
  foreign_key.produce(1);
  expect_reason("key_not_owned", [&] { return by_source(foreign_key.batch(1, 1, 1)); });
  expect_reason("key_wrong_purpose", [&] {
    const auto& keys = vault_->registry().state().keys();
    const auto own = std::ranges::find_if(keys, [](const auto& key) {
      return key.second.purpose == evidence::KeyPurpose::checkpoint_signing;
    });
    EXPECT_NE(own, keys.end());
    auto manifest = source_.sign(source_.part(1, 3), 1);
    manifest.manifest.key_id = own->first;
    return by_source(source_.submit(manifest, source_.part(1, 3)));
  });
  expect_reason("key_retired_after_grace", [&] {
    EXPECT_TRUE(change_key(
        *vault_, {.key_id = key_id(), .retire_with_grace_seconds = 60, .revoke_reason = ""},
        actor(), because("a test")));
    sources_->advance(61);
    return good();
  });
  expect_reason("key_revoked", [&] {
    EXPECT_TRUE(change_key(*vault_,
                           {.key_id = key_id(),
                            .retire_with_grace_seconds = std::nullopt,
                            .revoke_reason = "key_compromise"},
                           actor(), because("a test")));
    return good();
  });

  // The batch.
  expect_reason("signature_invalid", [&] {
    auto manifest = source_.sign(source_.part(1, 3), 1);
    manifest.manifest.config_version = "another";
    return by_source(source_.submit(manifest, source_.part(1, 3)));
  });
  expect_reason("merkle_mismatch", [&] {
    return by_source(source_.submit(source_.sign(source_.part(1, 3), 1), source_.part(1, 2)));
  });
  expect_reason("content_hash_mismatch", [&] {
    return by_source(signed_with([this](auto& manifest) {
      manifest.last_record_hash = evidence::source_record_hash(source_.records()[1]).value();
    }));
  });
  expect_reason("sequence_range_mismatch", [&] {
    expect_accepted(source_, source_.batch(1, 3, 1));
    return by_source(source_.batch(3, 6, 2));
  });
  expect_reason("chain_break_in_batch", [&] {
    auto unchained = source_.part(1, 3);
    unchained[1].predecessor_hash = evidence::source_record_hash(unchained[1]).value();
    return by_source(source_.batch(unchained, 1));
  });
  expect_reason("equivocation", [&] {
    expect_accepted(source_, source_.batch(1, 3, 1));
    auto changed = source_.part(1, 3);
    changed[2].event.set("monotonic_ns", "1999999999");
    return by_source(source_.batch(changed, 2));
  });
  expect_reason("batch_conflict", [&] {
    expect_accepted(source_, source_.batch(1, 3, 1));
    return by_source(source_.batch(4, 6, 1));
  });
  expect_reason("schema_invalid", [&] {
    auto wrong = source_.part(1, 1);
    wrong[0].event.set("sequence", "2");
    return by_source(source_.batch(wrong, 1));
  });
  expect_unreadable("schema_invalid", "no batch\n");
  const auto document = source_.batch(1, 1, 1).received;
  expect_unreadable("tenant_field_in_payload",
                    std::string(document).replace(document.find(R"("event":{)") + 9, 0,
                                                  R"("a":{"tenant_id":"x"},)"));

  // The vault.
  expect_test_key_rejected();
  expect_reason("unsigned_batch_rejected", [&] {
    auto strict = testing::init_request();
    strict.config.accept_unsigned = false;
    build(std::move(strict));
    SimulatedSource plain({.source_id = "col-1"});
    plain.produce(1);
    return by_source(plain.unsigned_batch(1, 1, 1));
  });
  expect_reason("vault_full", [&] {
    auto policy = default_tenant_policy(kTenantA);
    policy.tenant_bytes = 1'000;
    EXPECT_TRUE(vault_->set_policy(policy, actor(), because("a small quota", "CHG-1")));
    return good();
  });
  expect_reason("internal_error", [&] {
    sources_->random.fail_at_call(1);
    return good();
  });

  // The transport refuses a frame before the vault sees it:
  // IngestServiceTest.AFrameThatIsTooLargeEndsTheSession.
  shown_.insert("frame_too_large");
  std::set<std::string> registered;
  for (const auto& reason : kRejectionReasons) {
    registered.emplace(reason.name);
  }
  EXPECT_EQ(shown_, registered);
}

/// The random numbers and the identifiers of an ingestion fail one after the other. The batch is
/// refused as this program's mistake, or the tenant is closed until recovery; it is never half
/// stored, and a resend ends well.
TEST_F(ReasonsTest, AnOwnMistakeNeverLeavesHalfABatch) {
  std::size_t refused = 0;
  std::size_t closed = 0;
  // false: this call was not needed any more, and the batch was accepted.
  const auto fails_well = [&](testing::FailingCall& source, std::size_t call) {
    build(testing::init_request());
    source.fail_at_call(call);
    const auto outcome = ingestor_->ingest(source_.submitter(), source_.batch(1, 3, 1));
    source.fail_at_call(0);
    if (outcome && outcome.value().status == IngestStatus::accepted) {
      return false;
    }
    if (outcome) {
      ++refused;
      EXPECT_EQ(outcome.value().reason, "internal_error");
      EXPECT_TRUE(ledger().batches().empty());
      expect_accepted(source_, source_.batch(1, 3, 1));
    } else {
      ++closed;
      EXPECT_TRUE(ingestor_->blocked().contains(kTenantA)) << why(outcome);
      restart_on(files_->after_process_death());
      EXPECT_EQ(ingest(source_, source_.batch(1, 3, 1)).status, IngestStatus::duplicate);
    }
    EXPECT_EQ(ledger().batches().size(), 1U);
    EXPECT_EQ(acquisitions().size(), 1U);
    return !HasFailure();
  };
  for (testing::FailingCall* source :
       std::initializer_list<testing::FailingCall*>{&sources_->random, &sources_->ids}) {
    std::size_t call = 1;
    while (call < 100 && fails_well(*source, call)) {
      ++call;
    }
    EXPECT_GT(call, 1U);
    EXPECT_LT(call, 100U);
  }
  EXPECT_GT(refused, 0U);
  EXPECT_GT(closed, 0U) << "the custody record of a batch in the ledger";
}

// ---- Floods and quotas ----------------------------------------------------------------------

TEST_F(IngestorTest, AFloodOfRefusalsIsCountedAndSummarized) {
  SimulatedSource source;
  source.produce(1);
  auto forged = source.sign(source.part(1, 1), 1);
  forged.manifest.config_version = "another";
  for (int count = 0; count < 25; ++count) {
    expect_refused(source, source.submit(forged, source.part(1, 1)), "signature_invalid");
  }
  EXPECT_EQ(bodies(layout().rejections).size(), 10U);
  EXPECT_EQ(store().rejections().waiting(), 15U);
  sources_->advance(61);
  ASSERT_TRUE(ingestor_->summarize(false));
  const auto records = bodies(layout().rejections);
  ASSERT_EQ(records.size(), 11U);
  EXPECT_EQ(text(records.back(), "record_type"), "summary");
  EXPECT_EQ(text(records.back().find("counts")->if_array()->front(), "count"), "15");
  EXPECT_EQ(store().rejections().waiting(), 0U);
}

TEST_F(IngestorTest, AFullTenantIsRefusedAndTheOtherGoesOn) {
  auto policy = default_tenant_policy(kTenantA);
  policy.tenant_bytes = 150'000;
  ASSERT_TRUE(vault_->set_policy(policy, actor(), because("a small quota", "CHG-1")));
  SimulatedSource source;
  source.produce(40);
  std::uint32_t number = 1;
  IngestOutcome outcome;
  for (; number <= 40; ++number) {
    outcome = ingest(source, source.batch(number, number, number));
    if (outcome.status == IngestStatus::refused) {
      break;
    }
  }
  EXPECT_EQ(outcome.reason, "vault_full");
  EXPECT_LE(store().evidence_bytes(), 150'000U);
  EXPECT_GT(number, 2U);
  std::vector<std::string> levels;
  for (const auto& entry : entries("capacity_crossed")) {
    EXPECT_EQ(text(entry, "quota"), "tenant");
    levels.push_back(text(entry, "level"));
  }
  EXPECT_FALSE(levels.empty());
  // Nothing was removed, what is held is still answered, and the other tenant has room.
  EXPECT_EQ(ledger().batches().size(), number - 1);
  EXPECT_EQ(ingest(source, source.batch(1, 1, 1)).status, IngestStatus::duplicate);
  SimulatedSource other({.collector_id = "col-2", .key_label = "key-2"});
  other.produce(1);
  expect_accepted(other, other.batch(1, 1, 1));
  // More room: the same batch is taken.
  policy.tenant_bytes = 4'000'000;
  ASSERT_TRUE(vault_->set_policy(policy, actor(), because("more room", "CHG-2")));
  expect_accepted(source, source.batch(number, number, number));
}

/// The quota of the whole vault counts every tenant together. A tenant without a quota of its own
/// is refused when the vault is full, and so is every other tenant.
TEST_F(IngestorTest, AFullVaultIsRefusedForEveryTenantAndNothingIsRemoved) {
  auto policy = default_vault_policy();
  policy.vault_bytes = 150'000;
  ASSERT_TRUE(vault_->set_policy(policy, actor(), because("a small vault", "CHG-1")));
  SimulatedSource source;
  source.produce(40);
  std::uint32_t number = 1;
  IngestOutcome outcome;
  for (; number <= 40; ++number) {
    outcome = ingest(source, source.batch(number, number, number));
    if (outcome.status == IngestStatus::refused) {
      break;
    }
  }
  ASSERT_EQ(outcome.status, IngestStatus::refused);
  EXPECT_EQ(outcome.reason, "vault_full");
  EXPECT_LE(store().evidence_bytes(), 150'000U);
  EXPECT_GT(number, 2U);
  bool vault_named = false;
  for (const auto& entry : entries("capacity_crossed")) {
    vault_named = vault_named || text(entry, "quota") == "vault";
  }
  EXPECT_TRUE(vault_named);
  // Nothing was removed, and what is held is still answered.
  EXPECT_EQ(ledger().batches().size(), number - 1);
  EXPECT_EQ(ingest(source, source.batch(1, 1, 1)).status, IngestStatus::duplicate);
  // The other tenant has no room either: its batch is larger than the one that did not fit.
  SimulatedSource other({.collector_id = "col-2", .key_label = "key-2"});
  other.produce(3);
  expect_refused(other, other.batch(1, 1, 3), "vault_full");
  EXPECT_TRUE(ledger(kTenantB).batches().empty());
  // More room: both batches are taken.
  policy.vault_bytes = 4'000'000;
  ASSERT_TRUE(vault_->set_policy(policy, actor(), because("more room", "CHG-2")));
  expect_accepted(source, source.batch(number, number, number));
  expect_accepted(other, other.batch(1, 1, 3));
}

TEST_F(IngestorTest, ARefusalStandsWhenItCannotBeWritten) {
  SimulatedSource source;
  source.produce(2);
  auto forged = source.sign(source.part(1, 1), 1);
  forged.manifest.config_version = "another";
  const auto rejections = layout().rejections;
  files_->set_fault_plan([&](std::size_t, const Operation& operation) {
    const bool hit =
        operation.kind == OperationKind::append && operation.path.starts_with(rejections);
    return Fault{.kind = hit ? Fault::Kind::fail : Fault::Kind::none};
  });
  expect_refused(source, source.submit(forged, source.part(1, 1)), "signature_invalid");
  EXPECT_EQ(store().rejections().unrecorded(), 1U);
  EXPECT_TRUE(store().rejections_problem().has_value());
  // Ingestion goes on.
  expect_accepted(source, source.batch(1, 2, 2));
}

TEST_F(IngestorTest, AnotherProcessCanWriteBetweenTwoSubmissions) {
  SimulatedSource source;
  source.produce(4);
  expect_accepted(source, source.batch(1, 2, 1));
  TestSources tool_sources("the tool");
  auto tool_vault = Vault::open(*files_, kRoot, tool_sources.get(), testing::test_tool());
  ASSERT_TRUE(tool_vault) << why(tool_vault);
  auto tool = Ingestor::open(*tool_vault.value());
  ASSERT_TRUE(tool) << why(tool);
  const auto by_tool = tool.value()->ingest(source.submitter(), source.batch(3, 4, 2));
  ASSERT_TRUE(by_tool) << why(by_tool);
  EXPECT_EQ(by_tool.value().status, IngestStatus::accepted);
  EXPECT_EQ(ingest(source, source.batch(3, 4, 2)).status, IngestStatus::duplicate);
  const auto coverage = ingestor_->coverage(source.submitter(), source.stream(), source.nonce());
  ASSERT_TRUE(coverage);
  EXPECT_EQ(coverage.value(), 4U);
}

TEST_F(IngestorTest, ATenantEnrolledLaterIsServed) {
  enroll("tnt_01j0000000e008000000000003", "col-3", "key-3");
  SimulatedSource source({.collector_id = "col-3", .key_label = "key-3"});
  source.produce(1);
  expect_accepted(source, source.batch(1, 1, 1));
}

/// The registry is read again at every batch: a collector that another process enrolled after
/// this one opened is served at its first batch, with nothing asked before.
TEST_F(IngestorTest, ACollectorEnrolledByAnotherProcessIsServedAtItsFirstBatch) {
  {
    TestSources tool_sources("the tool");
    auto tool_vault = Vault::open(*files_, kRoot, tool_sources.get(), testing::test_tool());
    ASSERT_TRUE(tool_vault) << why(tool_vault);
    auto request = enrollment_request("tnt_01j0000000e008000000000003", "col-3", "key-3");
    request.source_ids.emplace_back("col-3");
    const auto enrolled = enroll_collector(*tool_vault.value(), request,
                                           tool_vault.value()->tool_user(), because("a test"));
    ASSERT_TRUE(enrolled) << why(enrolled);
  }
  SimulatedSource source({.collector_id = "col-3", .key_label = "key-3"});
  source.produce(1);
  expect_accepted(source, source.batch(1, 1, 1));
}

/// A run moves an object into place and stops before it flushes the directory. Another run stores
/// the same bytes, finds the object, and makes its name durable before the ledger names the
/// batch: a loss of power after the answer takes no object.
TEST_F(IngestorTest, AnObjectLeftWithoutItsDirectoryFlushIsDurableOnceItsBatchIsAccepted) {
  SimulatedSource source;
  source.produce(2);
  const auto tenant = layout();
  {
    TestSources tool_sources("the tool");
    auto tool_vault = Vault::open(*files_, kRoot, tool_sources.get(), testing::test_tool());
    ASSERT_TRUE(tool_vault) << why(tool_vault);
    auto tool = Ingestor::open(*tool_vault.value());
    ASSERT_TRUE(tool) << why(tool);
    bool moved = false;
    files_->set_fault_plan([&](std::size_t, const Operation& operation) {
      if (!operation.path.starts_with(tenant.acquired)) {
        return Fault{};
      }
      if (operation.kind == OperationKind::publish) {
        moved = true;
      }
      const bool hit = moved && operation.kind == OperationKind::sync_directory;
      return Fault{.kind = hit ? Fault::Kind::crash : Fault::Kind::none};
    });
    EXPECT_THROW(static_cast<void>(tool.value()->ingest(source.submitter(), source.batch(1, 2, 1))),
                 SimulatedCrash);
    files_->set_fault_plan({});
    ASSERT_TRUE(moved);
  }
  const auto missing_after_power_loss = [&] {
    const auto left = files_->after_power_loss();
    std::vector<std::string> missing;
    for (const auto& directory : {tenant.acquired, tenant.derived}) {
      for (const auto& path : files_->files_under(directory)) {
        const auto status = left->status(path);
        if (!status || !status.value().exists || left->content(path) != files_->content(path)) {
          missing.push_back(path);
        }
      }
    }
    return missing;
  };
  // The object is in place, and a loss of power now would take it.
  ASSERT_FALSE(missing_after_power_loss().empty());

  expect_accepted(source, source.batch(1, 2, 1));
  EXPECT_TRUE(missing_after_power_loss().empty());
}

/// Record 5 of the held chain names record 2 as the one before it: the source lost 3 and 4, and
/// says so in record 5. A batch with a record 3 that also follows record 2 has no place between
/// those two links, though its number does not touch the batch above it.
TEST_F(IngestorTest, ARecordBetweenTwoRecordsThatTheChainLinksIsRefused) {
  SimulatedSource source;
  source.produce(2);
  source.lose(2);
  source.state_loss(SequenceRange{.first = 3, .last = 4}, 2);
  source.produce(1);
  ASSERT_EQ(source.last_sequence(), 6U);
  expect_accepted(source, source.batch(1, 2, 1));
  expect_accepted(source, source.batch(5, 6, 2));
  // The same collector, key and stream, and the same first two records.
  SimulatedSource other;
  other.produce(3);
  expect_refused(other, other.batch(3, 3, 3), "chain_break_in_batch");
  EXPECT_EQ(ledger().batches().size(), 2U);
}

/// A second run under one epoch whose records do not touch the first run's is taken, and the
/// ledger says once that the epoch was used again, and by which runs.
TEST_F(IngestorTest, AnAcceptedBatchOfASecondRunUnderOneEpochIsNamedInTheLedger) {
  SimulatedSource first;
  first.produce(2);
  expect_accepted(first, first.batch(1, 2, 1));
  SimulatedSource second({.nonce_digit = 'b'});
  second.produce(5);
  expect_accepted(second, second.batch(4, 4, 2));
  const auto reused = entries("epoch_reused");
  ASSERT_EQ(reused.size(), 1U);
  EXPECT_EQ(text(reused.front(), "held_stream_nonce"), first.nonce());
  EXPECT_EQ(text(reused.front(), "offered_stream_nonce"), second.nonce());
  // The run is known now.
  expect_accepted(second, second.batch(5, 5, 3));
  EXPECT_EQ(entries("epoch_reused").size(), 1U);
}

/// The HELLO twin of ADuplicateOfABatchThatItsWriterNeverFlushedSurvivesALossOfPower. A HELLO
/// answer says how far a run is held, and the collector deletes its copies up to there. Another
/// process stores a batch and dies at its last flush. This process was running all the while, so
/// it goes through no recovery, and is then asked as a HELLO asks. It flushes both logs of the
/// tenant before it answers. For the custody record that is the only flush by a living process.
TEST_F(IngestorTest, WhatAHelloCallsHeldWasFlushedAlthoughItsWriterNeverFlushedIt) {
  SimulatedSource source;
  source.produce(2);
  const auto tenant = layout();
  {
    TestSources tool_sources("the tool");
    auto tool_vault = Vault::open(*files_, kRoot, tool_sources.get(), testing::test_tool());
    ASSERT_TRUE(tool_vault) << why(tool_vault);
    auto tool = Ingestor::open(*tool_vault.value());
    ASSERT_TRUE(tool) << why(tool);
    bool recorded = false;
    files_->set_fault_plan([&](std::size_t, const Operation& operation) {
      if (!operation.path.starts_with(tenant.custody)) {
        return Fault{};
      }
      if (operation.kind == OperationKind::append) {
        recorded = true;
      }
      const bool hit = recorded && operation.kind == OperationKind::sync_file;
      return Fault{.kind = hit ? Fault::Kind::crash : Fault::Kind::none};
    });
    EXPECT_THROW(static_cast<void>(tool.value()->ingest(source.submitter(), source.batch(1, 2, 1))),
                 SimulatedCrash);
    files_->set_fault_plan({});
    ASSERT_TRUE(recorded);
  }
  // What the dead process wrote last is not durable yet.
  bool at_risk = false;
  for (const auto& path : files_->files_under(tenant.custody)) {
    at_risk = at_risk || files_->after_power_loss()->content(path) != files_->content(path);
  }
  ASSERT_TRUE(at_risk);

  files_->clear_operations();
  const auto said = ingestor_->coverage(source.submitter(), source.stream(), source.nonce());
  ASSERT_TRUE(said) << why(said);
  EXPECT_EQ(said.value(), 2U);
  const auto flushed = [&](const std::string& directory) {
    return std::ranges::any_of(files_->operations(), [&](const Operation& operation) {
      return operation.kind == OperationKind::sync_file && operation.path.starts_with(directory);
    });
  };
  EXPECT_TRUE(flushed(tenant.ledger)) << "an answer without a flush of the ledger before it";
  EXPECT_TRUE(flushed(tenant.custody)) << "an answer without a flush of custody before it";
  // The answer has left. A loss of power takes nothing of what it rested on.
  const auto left = files_->after_power_loss();
  for (const auto& directory : {tenant.ledger, tenant.custody}) {
    for (const auto& path : files_->files_under(directory)) {
      EXPECT_EQ(left->content(path), files_->content(path)) << path;
    }
  }
}

// ---- A tenant whose lock another program holds ----------------------------------------------
// One thread stores for every tenant: the service's writer. An export or a long query of another
// program holds its tenant's lock for as long as it runs, and the vault's usual wait for a lock is
// five seconds. The writer does not wait that long, so the other tenants are served.

TEST_F(IngestorTest, AHeldLockOfOneTenantDoesNotKeepAnotherWaiting) {
  using namespace std::chrono_literals;
  SimulatedSource one;
  one.produce(2);
  SimulatedSource two({.collector_id = "col-2", .key_label = "key-2"});
  two.produce(2);
  expect_accepted(one, one.batch(1, 1, 1));
  ingestor_->store_for_many_tenants();
  auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);

  std::string of_the_held_tenant;
  std::string of_the_other;
  const auto took = on_another_thread([&] {
    of_the_held_tenant = code_of(ingestor_->ingest(one.submitter(), one.batch(2, 2, 2)));
    const auto stored = ingestor_->ingest(two.submitter(), two.batch(1, 2, 1));
    of_the_other = stored ? std::string(to_string(stored.value().status)) : code_of(stored);
  });
  // "Not now": the collector keeps its batch and sends it again.
  EXPECT_EQ(of_the_held_tenant, "lock_timeout");
  EXPECT_EQ(of_the_other, "accepted");
  EXPECT_GE(took, 200ms) << "a lock that is free again in a moment is waited for";
  EXPECT_LT(took, 3'000ms) << "the vault's usual wait for a lock is five seconds";
  // Nothing was touched, and the tenant is not closed.
  EXPECT_TRUE(ingestor_->blocked().empty());
  EXPECT_EQ(ledger(kTenantA).batches().size(), 1U);
  EXPECT_EQ(ledger(kTenantB).batches().size(), 1U);

  held.value().reset();
  std::this_thread::sleep_for(800ms);  // The tenant is left alone for three quarters of a second.
  expect_accepted(one, one.batch(2, 2, 2));
  EXPECT_EQ(ledger(kTenantA).batches().size(), 2U);
}

TEST_F(IngestorTest, AfterAWaitInVainATenantIsLeftAloneForAWhile) {
  SimulatedSource one;
  one.produce(3);
  ingestor_->store_for_many_tenants();
  const auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  // How often the tenant's lock is asked for.
  const auto tries = std::make_shared<std::size_t>(0);
  files_->set_fault_plan(
      [tries, lock = layout().lock_file](std::size_t, const Operation& operation) {
        if (operation.kind == OperationKind::lock && operation.path == lock) {
          ++*tries;
        }
        return Fault{};
      });
  std::vector<std::string> answers;
  static_cast<void>(on_another_thread([&] {
    for (std::uint32_t number = 1; number <= 3; ++number) {
      answers.push_back(
          code_of(ingestor_->ingest(one.submitter(), one.batch(number, number, number))));
    }
    // What the writer does between two batches honours it too.
    answers.push_back(code_of(ingestor_->close_releases()));
  }));
  EXPECT_EQ(answers, (std::vector<std::string>{"lock_timeout", "lock_timeout", "lock_timeout",
                                               "lock_timeout"}));
  EXPECT_EQ(*tries, 1U) << "only the first batch waited: the others were answered at once";
  EXPECT_TRUE(ingestor_->blocked().empty());
}

TEST_F(IngestorTest, UpkeepLeavesATenantThatIsNotFreeForTheNextRound) {
  using namespace std::chrono_literals;
  SimulatedSource one;
  one.produce(2);
  SimulatedSource two({.collector_id = "col-2", .key_label = "key-2"});
  two.produce(1);
  expect_accepted(one, one.batch(1, 1, 1));
  expect_accepted(two, two.batch(1, 1, 1));
  sources_->advance(60);  // Both ledgers are due for a checkpoint.
  ingestor_->store_for_many_tenants();
  auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);

  std::vector<std::string> rounds;
  const auto took = on_another_thread([&] {
    for (int round = 0; round < 3; ++round) {
      rounds.push_back(
          code_of(ingestor_->check_heartbeats()) + " " + code_of(ingestor_->close_releases()) +
          " " + code_of(ingestor_->summarize(false)) + " " + code_of(ingestor_->checkpoint(false)));
    }
  });
  // Each round says which step could not reach a tenant, and none of them waited.
  const std::string skipped = "ok lock_timeout ok lock_timeout";
  EXPECT_EQ(rounds, (std::vector<std::string>{skipped, skipped, skipped}));
  EXPECT_LT(took, 3'000ms) << "before, each of the six steps waited five seconds";
  // The other tenant had its checkpoint in the first round.
  EXPECT_EQ(entries("checkpoint_written", kTenantB).size(), 1U);
  EXPECT_TRUE(entries("checkpoint_written", kTenantA).empty());
  EXPECT_TRUE(ingestor_->blocked().empty());

  // Upkeep sets no tenant aside: once the lock is free, the next round and the next batch find it.
  held.value().reset();
  EXPECT_EQ(code_of(ingestor_->close_releases()), "ok");
  EXPECT_EQ(code_of(ingestor_->checkpoint(false)), "ok");
  EXPECT_EQ(entries("checkpoint_written", kTenantA).size(), 1U);
  expect_accepted(one, one.batch(2, 2, 2));
}

// A program that stores for itself, as `forge-evidence ingest` does, keeps nobody else waiting.
// It waits for a lock as long as the vault always did, and sets no tenant aside.
TEST_F(IngestorTest, AProgramThatStoresForItselfWaitsAsLongAsItAlwaysDid) {
  using namespace std::chrono_literals;
  SimulatedSource one;
  one.produce(1);
  auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  std::string answer;
  const auto took = on_another_thread(
      [&] { answer = code_of(ingestor_->ingest(one.submitter(), one.batch(1, 1, 1))); });
  EXPECT_EQ(answer, "lock_timeout");
  EXPECT_GE(took, 4'500ms) << "the vault's usual wait for a lock is five seconds";
  held.value().reset();
  expect_accepted(one, one.batch(1, 1, 1));
}

// ---- A tenant whose lock another program holds while this one starts -------------------------
// Nothing of the tenant was read, so nothing is known to be wrong with it. It is not closed until
// the next start: its next batch or the next round of upkeep opens it, and then it has what a
// tenant opened at the start has. (The test's file system tells the thread that holds a lock at
// once that it would wait in vain, so the start here does not take five seconds.)

TEST_F(IngestorTest, ATenantWhoseLockWasHeldAtTheStartIsOpenedByTheNextRoundOfUpkeep) {
  SimulatedSource one;
  one.produce(4);
  SimulatedSource two({.collector_id = "col-2", .key_label = "key-2"});
  two.produce(2);
  expect_accepted(one, one.batch(1, 2, 1));
  sources_->advance(600);
  const auto checkpoints = entries("checkpoint_written", kTenantA).size();

  auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  ingestor_.reset();
  ASSERT_NO_FATAL_FAILURE(open_ingestor());
  EXPECT_TRUE(ingestor_->blocked().empty()) << "a held lock says nothing about the tenant";
  EXPECT_TRUE(ingestor_->not_yet_opened().contains(kTenantA));
  EXPECT_EQ(ingestor_->not_yet_opened().size(), 1U);
  EXPECT_EQ(ingestor_->store(kTenantA), nullptr);

  // The other tenant is served. The held one is told "not now", by a batch and by upkeep, and
  // neither closes it.
  expect_accepted(two, two.batch(1, 2, 1));
  EXPECT_EQ(code_of(ingestor_->ingest(one.submitter(), one.batch(3, 4, 2))), "lock_timeout");
  EXPECT_EQ(code_of(ingestor_->close_releases()), "lock_timeout");
  EXPECT_TRUE(ingestor_->blocked().empty());
  EXPECT_EQ(ingestor_->not_yet_opened().size(), 1U);

  // The lock is free. The next round of upkeep opens the tenant: no batch is needed for that.
  held.value().reset();
  EXPECT_EQ(code_of(ingestor_->close_releases()), "ok");
  EXPECT_TRUE(ingestor_->not_yet_opened().empty());
  ASSERT_NE(ingestor_->store(kTenantA), nullptr);
  // It has its next checkpoint,
  EXPECT_EQ(code_of(ingestor_->checkpoint(false)), "ok");
  EXPECT_EQ(entries("checkpoint_written", kTenantA).size(), checkpoints + 1);
  // and the stream it holds is watched: a silence is recorded.
  EXPECT_EQ(code_of(ingestor_->check_heartbeats()), "ok");
  EXPECT_TRUE(entries("heartbeat_missing", kTenantA).empty());
  sources_->advance(181);
  EXPECT_EQ(code_of(ingestor_->check_heartbeats()), "ok");
  EXPECT_EQ(entries("heartbeat_missing", kTenantA).size(), 1U);
  // Its batches are taken without another start.
  expect_accepted(one, one.batch(3, 4, 2));
  EXPECT_EQ(ledger(kTenantA).batches().size(), 2U);
  EXPECT_TRUE(ingestor_->blocked().empty());
}

TEST_F(IngestorTest, ATenantWhoseLockWasHeldAtTheStartIsOpenedByItsNextBatch) {
  SimulatedSource one;
  one.produce(4);
  expect_accepted(one, one.batch(1, 2, 1));
  auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  ingestor_.reset();
  ASSERT_NO_FATAL_FAILURE(open_ingestor());
  ASSERT_TRUE(ingestor_->not_yet_opened().contains(kTenantA));
  held.value().reset();

  expect_accepted(one, one.batch(3, 4, 2));
  EXPECT_TRUE(ingestor_->not_yet_opened().empty());
  EXPECT_TRUE(ingestor_->blocked().empty());
  EXPECT_EQ(ledger(kTenantA).batches().size(), 2U);
}

/// A program that starts reads the log of refusals without a tenant under its lock and gives the
/// lock back before it opens the tenants, however long that takes. Another program can write there
/// meanwhile, and this one then finds what was written.
TEST_F(IngestorTest, AStartDoesNotKeepTheLogWithoutATenantWhileItOpensTheTenants) {
  ingestor_.reset();
  const auto was_free = std::make_shared<std::vector<bool>>();
  files_->set_fault_plan([files = files_.get(), was_free,
                          unattributed = vault_->layout().unattributed_lock_file(),
                          tenant = layout().lock_file](std::size_t, const Operation& operation) {
    if (operation.kind == OperationKind::lock && operation.path == tenant) {
      std::thread([&] {
        const auto lock =
            files->lock(unattributed, std::chrono::milliseconds(0), "another program");
        was_free->push_back(static_cast<bool>(lock));
      }).join();
    }
    return Fault{};
  });
  ASSERT_NO_FATAL_FAILURE(open_ingestor());
  files_->set_fault_plan({});
  ASSERT_FALSE(was_free->empty());
  EXPECT_TRUE(std::ranges::all_of(*was_free, [](bool is_free) { return is_free; }));

  SimulatedSource stranger({.collector_id = "col-9", .key_label = "key-9"});
  stranger.produce(1);
  {
    TestSources other_sources("another program");
    auto other_vault = Vault::open(*files_, kRoot, other_sources.get(), testing::test_tool());
    ASSERT_TRUE(other_vault) << why(other_vault);
    auto other = Ingestor::open(*other_vault.value());
    ASSERT_TRUE(other) << why(other);
    const auto refused = other.value()->ingest(stranger.submitter(), stranger.batch(1, 1, 1));
    ASSERT_TRUE(refused) << why(refused);
  }
  expect_refused(stranger, stranger.batch(1, 1, 2), "unknown_collector");
  EXPECT_FALSE(ingestor_->unattributed_problem().has_value());
  EXPECT_EQ(bodies(vault_->layout().unattributed_rejections()).size(), 2U);
}

/// Another program may be writing the log of refusals without a tenant while this one starts. What
/// is read without the log's lock may be half a line.
TEST_F(IngestorTest, AStartReadsTheLogWithoutATenantOnlyUnderItsLock) {
  ingestor_.reset();
  auto held = vault_->lock_unattributed();
  ASSERT_TRUE(held);
  // The thread that asks holds the lock itself, so the answer comes at once.
  EXPECT_EQ(code_of(recover_vault(*files_, kRoot, sources_->get(), testing::test_tool())),
            "lock_timeout");
  EXPECT_EQ(code_of(Ingestor::open(*vault_)), "lock_timeout");
  held.value().reset();
  EXPECT_EQ(code_of(recover_vault(*files_, kRoot, sources_->get(), testing::test_tool())), "ok");
  EXPECT_EQ(code_of(Ingestor::open(*vault_)), "ok");
}

/// What a held lock hides at the start is found when the tenant is opened later. The tenant is
/// closed then as it would have been at the start, and nothing is written to it.
TEST_F(IngestorTest, DamageBehindALockThatWasHeldAtTheStartClosesTheTenantWhenItIsOpened) {
  SimulatedSource one;
  one.produce(4);
  expect_accepted(one, one.batch(1, 2, 1));
  auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  ingestor_.reset();
  ASSERT_NO_FATAL_FAILURE(open_ingestor());
  ingestor_->store_for_many_tenants();
  ASSERT_TRUE(ingestor_->not_yet_opened().contains(kTenantA));
  const auto path = files_->files_under(layout().ledger).front();
  auto damaged = files_->content(path);
  damaged[damaged.size() / 2] = damaged[damaged.size() / 2] == 'a' ? 'b' : 'a';
  files_->overwrite(path, damaged);
  held.value().reset();

  EXPECT_EQ(code_of(ingestor_->close_releases()), "log_corrupt");
  EXPECT_TRUE(ingestor_->blocked().contains(kTenantA));
  EXPECT_TRUE(ingestor_->not_yet_opened().empty());
  EXPECT_EQ(code_of(ingestor_->ingest(one.submitter(), one.batch(3, 4, 2))), "log_corrupt");
  EXPECT_EQ(code_of(ingestor_->coverage(one.submitter(), one.stream(), one.nonce())),
            "log_corrupt");
  EXPECT_EQ(files_->content(path), damaged) << "a closed tenant was written to";
}

/// A collector whose tenant is not free is told "not now" and never "nothing of yours is held".
TEST_F(IngestorTest, AHelloForATenantThatIsNotFreeIsAnErrorAndNeverNothingHeld) {
  using namespace std::chrono_literals;
  SimulatedSource one;
  one.produce(2);
  expect_accepted(one, one.batch(1, 2, 1));
  ingestor_->store_for_many_tenants();
  auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  const auto contents = [this] {
    std::map<std::string, std::string> found;
    for (const auto& path : files_->files_under(layout().directory)) {
      found.emplace(path, files_->content(path));
    }
    return found;
  };
  const auto before = contents();
  for (int round = 0; round < 3; ++round) {
    EXPECT_EQ(code_of(ingestor_->coverage(one.submitter(), one.stream(), one.nonce())),
              "lock_timeout");
    EXPECT_EQ(code_of(ingestor_->admit(one.submitter(), one.stream(), one.nonce(), "HELLO")),
              "lock_timeout");
  }
  EXPECT_EQ(contents(), before) << "a tenant was written to while another program held its lock";
  EXPECT_FALSE(vault_->locks_waited_for_until().has_value())
      << "the short wait is over with the call that asked for it";

  held.value().reset();
  std::this_thread::sleep_for(800ms);  // The tenant is left alone for three quarters of a second.
  const auto said = ingestor_->coverage(one.submitter(), one.stream(), one.nonce());
  ASSERT_TRUE(said) << why(said);
  EXPECT_EQ(said.value(), 2U);
  EXPECT_FALSE(vault_->locks_waited_for_until().has_value());
}

/// A silence is recorded once its tenant is free, and the check does not wait for that.
TEST_F(IngestorTest, TheCheckForSilentStreamsDoesNotWaitForATenantThatIsNotFree) {
  using namespace std::chrono_literals;
  SimulatedSource one;
  one.produce(1);
  expect_accepted(one, one.batch(1, 1, 1));
  ingestor_->store_for_many_tenants();
  ASSERT_TRUE(ingestor_->heard(one.submitter(), one.stream(), 1'000));
  sources_->advance(4);
  auto held = vault_->lock_tenant(kTenantA);
  ASSERT_TRUE(held);
  std::string answer;
  const auto took = on_another_thread([&] { answer = code_of(ingestor_->check_heartbeats()); });
  EXPECT_EQ(answer, "lock_timeout");
  EXPECT_LT(took, 3'000ms) << "the vault's usual wait for a lock is five seconds";
  held.value().reset();
  EXPECT_EQ(code_of(ingestor_->check_heartbeats()), "ok");
  EXPECT_EQ(entries("heartbeat_missing", kTenantA).size(), 1U);
}

/// The last upkeep before the service ends has no next round, so it waits for a lock as the vault
/// always does. Otherwise a query that is about to end would cost the tenant its last checkpoint
/// and the summary of its refusals.
TEST_F(IngestorTest, TheLastUpkeepWaitsForATenantThatIsNotFree) {
  using namespace std::chrono_literals;
  SimulatedSource one;
  one.produce(1);
  expect_accepted(one, one.batch(1, 1, 1));
  auto forged = one.sign(one.part(1, 1), 1);
  forged.manifest.config_version = "another";
  for (int count = 0; count < 12; ++count) {
    expect_refused(one, one.submit(forged, one.part(1, 1)), "signature_invalid");
  }
  ASSERT_EQ(store().rejections().waiting(), 2U);
  ingestor_->store_for_many_tenants();
  // Another program holds the lock when the step begins and gives it back a little later.
  const auto step = [&](const std::function<VaultResult<void>()>& run) {
    auto held = vault_->lock_tenant(kTenantA);
    EXPECT_TRUE(held);
    std::string answer;
    std::thread writer([&] { answer = code_of(run()); });
    std::this_thread::sleep_for(400ms);
    held.value().reset();
    writer.join();
    return answer;
  };
  EXPECT_EQ(step([this] { return ingestor_->summarize(true); }), "ok");
  EXPECT_EQ(store().rejections().waiting(), 0U);
  EXPECT_EQ(step([this] { return ingestor_->checkpoint(true); }), "ok");
  EXPECT_EQ(entries("checkpoint_written", kTenantA).size(), 1U);
}

// ---- A refusal without a tenant whose log another program holds -----------------------------
// The same one thread writes this log, so a stranger's submission must not make it wait either. The
// refusal waits in memory, and the next round of upkeep writes it.

class RefusalWithoutATenant : public IngestorTest {
 protected:
  void SetUp() override {
    IngestorTest::SetUp();
    stranger_.produce(1);
    ingestor_->store_for_many_tenants();
  }
  void refuse(int times = 1) {
    for (int count = 0; count < times; ++count) {
      expect_refused(stranger_, stranger_.batch(1, 1, 1), "unknown_collector");
    }
  }
  [[nodiscard]] std::vector<JsonValue> recorded() const {
    return bodies(vault_->layout().unattributed_rejections());
  }
  [[nodiscard]] std::string now() const { return evidence::format_utc(sources_->clock.now_utc()); }

  SimulatedSource stranger_{{.collector_id = "col-9", .key_label = "key-9"}};
};

TEST_F(RefusalWithoutATenant, WaitsInMemoryAndKeepsNobodyWaiting) {
  using namespace std::chrono_literals;
  SimulatedSource one;
  one.produce(1);
  auto held = vault_->lock_unattributed();
  ASSERT_TRUE(held);
  std::vector<std::string> times;
  std::string round;
  const auto took = on_another_thread([&] {
    for (int count = 0; count < 3; ++count) {
      times.push_back(now());
      refuse();
      sources_->advance(1);
    }
    expect_accepted(one, one.batch(1, 1, 1));
    round = code_of(ingestor_->summarize(false));
  });
  EXPECT_LT(took, 3'000ms) << "the vault's usual wait for a lock is five seconds";
  EXPECT_EQ(round, "lock_timeout") << "upkeep says that it could not write them";
  EXPECT_EQ(ingestor_->refusals_waiting(), 3U);
  EXPECT_TRUE(recorded().empty());
  EXPECT_FALSE(ingestor_->unattributed_problem().has_value()) << "nothing is lost";
  EXPECT_FALSE(vault_->locks_waited_for_until().has_value());

  held.value().reset();
  EXPECT_EQ(code_of(ingestor_->summarize(false)), "ok");
  EXPECT_EQ(ingestor_->refusals_waiting(), 0U);
  // One that finds the log free is written before it is answered, and says nothing of a wait.
  times.push_back(now());
  refuse();
  const auto records = recorded();
  ASSERT_EQ(records.size(), 4U);
  for (std::size_t index = 0; index < records.size(); ++index) {
    EXPECT_EQ(text(records[index], "recorded_at_utc"), times[index]);
    EXPECT_EQ(text(records[index], "reason"), "unknown_collector");
    EXPECT_EQ(text(records[index], "detail").starts_with("written later than this time"),
              index < 3);
  }
  EXPECT_EQ(ingestor_->refusals_left_out(), 0U);
  EXPECT_FALSE(ingestor_->unattributed_problem().has_value());
}

/// The next refusal that finds the log free writes those that wait before itself.
TEST_F(RefusalWithoutATenant, IsWrittenInTheOrderOfTheRefusals) {
  auto held = vault_->lock_unattributed();
  ASSERT_TRUE(held);
  const auto first = now();
  refuse();
  sources_->advance(5);
  held.value().reset();
  const auto second = now();
  refuse();
  const auto records = recorded();
  ASSERT_EQ(records.size(), 2U);
  EXPECT_EQ(text(records[0], "recorded_at_utc"), first);
  EXPECT_EQ(text(records[1], "recorded_at_utc"), second);
}

/// Memory is bounded. What no longer finds a place is counted and said, and never silently lost.
TEST_F(RefusalWithoutATenant, IsCountedWhenTooManyWait) {
  auto held = vault_->lock_unattributed();
  ASSERT_TRUE(held);
  refuse(300);
  EXPECT_EQ(ingestor_->refusals_waiting(), 256U);
  EXPECT_EQ(ingestor_->refusals_left_out(), 44U);
  ASSERT_TRUE(ingestor_->unattributed_problem().has_value());
  EXPECT_EQ(ingestor_->unattributed_problem()->code, VaultErrorCode::lock_timeout);
  EXPECT_EQ(ingestor_->unattributed_problem()->detail,
            "too many refusals without a tenant wait for their log");
  held.value().reset();

  // Each round writes a part of them, so that a long list keeps nobody waiting either.
  std::vector<std::size_t> waiting;
  while (ingestor_->refusals_waiting() > 0 && waiting.size() < 20) {
    EXPECT_EQ(code_of(ingestor_->summarize(false)), "ok");
    waiting.push_back(ingestor_->refusals_waiting());
  }
  EXPECT_EQ(waiting, (std::vector<std::size_t>{224, 192, 160, 128, 96, 64, 32, 0}));
  EXPECT_EQ(ingestor_->unattributed_problem()->detail,
            "44 refusals without a tenant are not recorded");
  // The usual limit applies to them: ten of a kind one by one, the others in a summary.
  EXPECT_EQ(recorded().size(), 10U);
  EXPECT_EQ(ingestor_->unattributed().waiting(), 246U);
  EXPECT_EQ(code_of(ingestor_->summarize(true)), "ok");
  EXPECT_EQ(ingestor_->unattributed().counts().summarized.at("unknown_collector"), 246U);
}

/// The last upkeep has no next round. It waits for the lock as the vault always does.
TEST_F(RefusalWithoutATenant, IsWrittenByTheLastUpkeep) {
  using namespace std::chrono_literals;
  auto held = vault_->lock_unattributed();
  ASSERT_TRUE(held);
  refuse(40);
  std::string answer;
  std::thread writer([&] { answer = code_of(ingestor_->summarize(true)); });
  std::this_thread::sleep_for(400ms);
  held.value().reset();
  writer.join();
  EXPECT_EQ(answer, "ok");
  EXPECT_EQ(ingestor_->refusals_waiting(), 0U);
  EXPECT_EQ(ingestor_->refusals_left_out(), 0U);
  EXPECT_EQ(ingestor_->unattributed().counts().listed.at("unknown_collector"), 10U);
  EXPECT_EQ(ingestor_->unattributed().counts().summarized.at("unknown_collector"), 30U);
}

TEST_F(RefusalWithoutATenant, IsSaidToBeLostWhenTheLastUpkeepCannotWriteIt) {
  const auto held = vault_->lock_unattributed();
  ASSERT_TRUE(held);
  refuse(2);
  // This thread holds the lock itself, so the wait ends at once.
  EXPECT_EQ(code_of(ingestor_->summarize(true)), "lock_timeout");
  EXPECT_EQ(ingestor_->refusals_waiting(), 0U);
  EXPECT_EQ(ingestor_->refusals_left_out(), 2U);
  ASSERT_TRUE(ingestor_->unattributed_problem().has_value());
  EXPECT_EQ(ingestor_->unattributed_problem()->detail,
            "2 refusals without a tenant are not recorded");
}

/// To note the end of this log takes its lock and the registry's. Neither is waited for between two
/// calls, and the first is not kept while the second is not free.
TEST_F(RefusalWithoutATenant, TheEndOfTheirLogIsNotedWithoutAWait) {
  using namespace std::chrono_literals;
  refuse();
  sources_->advance(60);  // The end of the log is due to be noted.
  const auto noted = [this] { return vault_->registry().state().unattributed_head().has_value(); };
  std::vector<std::string> answers;
  const auto round = [&] { answers.push_back(code_of(ingestor_->checkpoint(false))); };
  auto held = vault_->lock_unattributed();
  ASSERT_TRUE(held);
  EXPECT_LT(on_another_thread(round), 3'000ms);
  held.value().reset();
  auto registry = files_->lock(vault_->layout().registry_lock_file(), {}, "another program");
  ASSERT_TRUE(registry);
  EXPECT_LT(on_another_thread(round), 3'000ms);
  EXPECT_EQ(answers, (std::vector<std::string>{"lock_timeout", "lock_timeout"}));
  EXPECT_FALSE(noted());
  EXPECT_TRUE(vault_->lock_unattributed()) << "its lock is given back";
  registry.value().reset();
  round();
  EXPECT_EQ(answers.back(), "ok");
  EXPECT_TRUE(noted());
}

}  // namespace
}  // namespace agentforge::forensics
