#include "agentforge/forensics/verifier/verifier.hpp"

#include <algorithm>
#include <functional>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/testing.hpp"
#include "contract_schemas.hpp"
#include "derivation.hpp"
#include "verifier_fixture.hpp"

namespace agentforge::forensics::verifier {
namespace {

using evidence::KeyPurpose;
using evidence::ReasonCode;
using evidence::VerificationStatus;
using evidence::testing::utc;
using forensics::testing::contract_lines;
using forensics::testing::kCaseB;
using forensics::testing::kTenantB;
using testing::ChainedSource;
using testing::ExportMode;
using testing::SimulatedSource;
using testing::Verdict;

class VerifierTest : public testing::VerifierFixture {
 protected:
  /// Signs a changed manifest again, as somebody could who holds the vault's export key.
  void change_manifest(bundle::Bundle& bundle,
                       const std::function<void(evidence::exports::ExportManifest&)>& change) {
    auto& text = bundle.files.at("export-manifest.json");
    auto decoded = evidence::exports::decode_signed_export_manifest(
        evidence::parse_json(text.substr(0, text.size() - 1)).value());
    ASSERT_TRUE(decoded);
    auto manifest = std::move(decoded).value().manifest;
    change(manifest);
    const auto signed_again =
        evidence::exports::sign_export_manifest(manifest, vault_->keys().exports.private_key);
    ASSERT_TRUE(signed_again) << signed_again.error().detail;
    text = evidence::canonicalize(
               evidence::exports::signed_export_manifest_to_json(signed_again.value()))
               .value() +
           "\n";
  }
  /// The report repeats something that the vault wrote down, with this reason and these words.
  [[nodiscard]] static bool is_noted(const evidence::VerificationReport& report, ReasonCode reason,
                                     std::string_view words) {
    return std::ranges::any_of(with(report, reason), [words](const auto& item) {
      return item.check == "annotation" && item.detail.find(words) != std::string::npos;
    });
  }
  /// Replaces one file and its line in the signed list.
  void change_file(bundle::Bundle& bundle, const std::string& path, std::string content) {
    bundle.files.at(path) = std::move(content);
    change_manifest(bundle, [&](evidence::exports::ExportManifest& manifest) {
      for (auto& file : manifest.files) {
        if (file.path == path) {
          file.bytes = bundle.files.at(path).size();
          file.file_hash =
              evidence::tagged_hash(evidence::HashTag::raw_object, bundle.files.at(path)).value();
        }
      }
    });
  }
};

// ---- Honest bundles --------------------------------------------------------------------------

TEST_F(VerifierTest, AWholeBundlePassesOnlyWhenItsCaveatsAreAccepted) {
  fill();
  const auto bundle = exported();
  const auto strict_report = verify(bundle, trust(), strict());
  EXPECT_EQ(strict_report.verdict, Verdict::incomplete) << problems(strict_report);

  const auto report = verify(bundle, trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::pass) << problems(report);
  std::set<ReasonCode> caveats;
  for (const auto& item : report.items) {
    if (item.status != VerificationStatus::verified) {
      EXPECT_EQ(item.status, VerificationStatus::warning) << item.subject << " " << item.check;
      caveats.insert(item.reason);
    }
  }
  // Nothing in a bundle shows an independent anchor or the end of a stream. What is left out here
  // are the custody records of the collectors' enrollment, which belong to no case. And the end of
  // the custody ledger is always newer than the last checkpoint.
  EXPECT_TRUE(caveats.contains(ReasonCode::anchor_not_independent));
  EXPECT_TRUE(caveats.contains(ReasonCode::stream_end_not_reported));
  EXPECT_TRUE(caveats.contains(ReasonCode::checkpoint_missing));
  EXPECT_TRUE(caveats.contains(ReasonCode::entries_elided));
  EXPECT_EQ(caveats.size(), 4U) << problems(report);
}

/// What the export printed is the one thing that a holder of the export key cannot change.
TEST_F(VerifierTest, OnlyTheExportThatTheReaderExpectsPasses) {
  fill();
  auto bundle = exported();
  const auto checks = [](const evidence::VerificationReport& report, std::string_view check) {
    std::vector<evidence::VerificationItem> found;
    std::ranges::copy_if(report.items, std::back_inserter(found),
                         [check](const auto& item) { return item.check == check; });
    return found;
  };

  auto reader = trust();
  const auto unsaid = verify(bundle, reader, lenient());
  EXPECT_EQ(unsaid.verdict, Verdict::pass) << problems(unsaid);
  EXPECT_TRUE(checks(unsaid, "expected_export").empty());
  ASSERT_EQ(checks(unsaid, "trust_file").size(), 1U);
  EXPECT_NE(checks(unsaid, "trust_file").front().detail.find("does not say which export"),
            std::string::npos);

  reader.expected_export_manifest_hash = manifest_hash_of(bundle);
  const auto same = verify(bundle, reader, lenient());
  EXPECT_EQ(same.verdict, Verdict::pass) << problems(same);
  ASSERT_EQ(checks(same, "expected_export").size(), 1U);
  EXPECT_EQ(checks(same, "expected_export").front().reason, ReasonCode::hash_matches);

  // Nothing is wrong with this one but that it was signed again.
  change_manifest(bundle, [](evidence::exports::ExportManifest& manifest) {
    manifest.reason = "for somebody else";
  });
  EXPECT_EQ(verify(bundle, trust(), lenient()).verdict, Verdict::pass);
  const auto other = verify(bundle, reader, lenient());
  EXPECT_EQ(other.verdict, Verdict::fail);
  ASSERT_EQ(checks(other, "expected_export").size(), 1U);
  EXPECT_EQ(checks(other, "expected_export").front().status, VerificationStatus::failed);
  EXPECT_EQ(checks(other, "expected_export").front().reason, ReasonCode::hash_mismatch);
}

TEST_F(VerifierTest, EveryCheckOfARecordIsInTheReport) {
  fill();
  const auto report = verify(exported(), trust(), strict());
  std::map<std::string, std::size_t> per_check;
  for (const auto& item : report.items) {
    if (item.subject.starts_with("envelope:")) {
      EXPECT_EQ(item.status, VerificationStatus::verified);
      ++per_check[item.check];
    }
  }
  for (const auto* check :
       {"content_hash", "source_fields", "tenant", "source_times", "ledger_reference",
        "batch_inclusion", "batch_fields", "derived_fields"}) {
    EXPECT_EQ(per_check[check], 10U) << check;
  }
}

TEST_F(VerifierTest, TheSameInputGivesTheSameBytes) {
  fill();
  const auto bundle = exported();
  const auto once = evidence::canonical_report(verify(bundle, trust(), strict())).value();
  EXPECT_EQ(evidence::canonical_report(verify(bundle, trust(), strict())).value(), once);
  auto reversed = keys();
  std::ranges::reverse(reversed);
  EXPECT_EQ(evidence::canonical_report(verify(bundle, trust_in(reversed), strict())).value(), once);
}

TEST_F(VerifierTest, TheReportFitsItsContract) {
  fill();
  for (const auto mode : {ExportMode::full, ExportMode::redacted}) {
    const auto report = verify(exported(mode), trust(), strict());
    ASSERT_TRUE(report.scopes.has_value());
    EXPECT_FALSE(report.scopes->empty());
    EXPECT_EQ(
        forensics::testing::schema_problem(evidence::report_to_json(report),
                                           "schemas/evidence/verification-report.v1.schema.json"),
        "");
  }
}

TEST_F(VerifierTest, ARedactedBundleNeverPasses) {
  fill();
  const auto report = verify(exported(ExportMode::redacted), trust(), lenient());
  expect_verdict(report, Verdict::incomplete, VerificationStatus::unverifiable,
                 ReasonCode::derived_fields_unverifiable);
  EXPECT_NE(with(report, ReasonCode::derived_fields_unverifiable)
                .front()
                .detail.find("custody records are not redacted"),
            std::string::npos);
  EXPECT_EQ(with(report, ReasonCode::inclusion_valid).size(), 10U)
      << "that the originals were in the signed batches is still proven";
}

TEST_F(VerifierTest, ChosenRecordsSayWhatIsLeftOut) {
  fill();
  const auto ids = ids_of(1);
  // The first two of four: what is chosen verifies, and the report says that there is more.
  expect_verdict(verify(exported(ExportMode::full, {ids[0], ids[1]}), trust(), lenient()),
                 Verdict::pass, VerificationStatus::warning, ReasonCode::records_outside_export);
  // With a hole between them the chain cannot be followed.
  expect_verdict(verify(exported(ExportMode::full, {ids[0], ids[2]}), trust(), lenient()),
                 Verdict::incomplete, VerificationStatus::unverifiable,
                 ReasonCode::sequence_gap_undeclared);
}

/// A batch can lie partly outside only when the scope has ranges of evidence IDs.
TEST_F(VerifierTest, ARangeInTheScopeExplainsAPartOfABatch) {
  fill();
  auto narrower = scope_of(forensics::testing::kCaseA, 2);
  narrower.evidence_ranges = {
      {.first_evidence_id = ids_of(1).front(), .last_evidence_id = ids_of(2)[1]}};
  register_scope(narrower);
  for (const auto mode : {ExportMode::full, ExportMode::redacted}) {
    const auto report = verify(exported(mode), trust(), lenient());
    EXPECT_NE(report.verdict, Verdict::fail) << problems(report);
    EXPECT_EQ(with(report, ReasonCode::records_outside_export).size(), 1U) << problems(report);
  }
}

TEST_F(VerifierTest, ADisposedOriginalIsNeitherAGapNorTampering) {
  fill();
  auto policy = default_tenant_policy(forensics::testing::kTenantA);
  policy.retain_for_seconds = 1;
  ASSERT_TRUE(vault_->set_policy(policy, actor(), forensics::testing::because("a test", "CHG-1")));
  ASSERT_TRUE(store().refresh());
  sources_->advance(60);
  const auto disposed =
      dispose_original(store(),
                       {.batch_id = SimulatedSource::batch_id(2),
                        .reason = "its period has ended",
                        .approval_id = std::string(forensics::testing::kApproval)},
                       actor());
  ASSERT_TRUE(disposed) << forensics::testing::why(disposed);
  const auto report = verify(exported(), trust(), lenient());
  expect_verdict(report, Verdict::incomplete, VerificationStatus::unverifiable,
                 ReasonCode::original_disposed);
  EXPECT_TRUE(with(report, ReasonCode::sequence_gap_undeclared).empty());
}

TEST_F(VerifierTest, AGapIsNeverAPass) {
  first_.source().produce(7);
  take(first_, first_.batch(1, 3, 1));
  static_cast<void>(first_.batch(4, 5, 2));  // Signed, and it never arrives.
  take(first_, first_.batch(6, 7, 3));
  register_scope(scope_of());
  expect_verdict(verify(exported(), trust(), lenient()), Verdict::incomplete,
                 VerificationStatus::unverifiable, ReasonCode::sequence_gap_undeclared);
}

/// Two signed statements that cannot both be true are no gap.
TEST_F(VerifierTest, ACollectorThatContradictsItselfFails) {
  first_.source().produce(7);
  take(first_, first_.batch(1, 3, 1));
  // It names batch 1 as the one before, and a record that batch 1 does not have.
  take(first_, first_.batch(6, 7, 2));
  register_scope(scope_of());
  expect_verdict(verify(exported(), trust(), lenient()), Verdict::fail, VerificationStatus::failed,
                 ReasonCode::chain_break);
}

TEST_F(VerifierTest, ADeclaredLossIsStillIncomplete) {
  first_.source().produce(3);
  first_.source().lose(2);
  first_.source().state_loss(SequenceRange{.first = 4, .last = 5}, 2);
  take(first_, first_.batch(1, 6, 1));
  register_scope(scope_of());
  const auto report = verify(exported(), trust(), lenient());
  expect_verdict(report, Verdict::incomplete, VerificationStatus::warning,
                 ReasonCode::sequence_gap_declared);
  EXPECT_TRUE(with(report, ReasonCode::sequence_gap_undeclared).empty()) << problems(report);
  EXPECT_TRUE(is_noted(report, ReasonCode::vault_notice, "reported a loss of 2 events"));
}

// ---- What the vault noticed ------------------------------------------------------------------

TEST_F(VerifierTest, AGapIsReportedAlsoWhenItsNeighboursAreNotChosen) {
  first_.source().produce(7);
  take(first_, first_.batch(1, 3, 1));
  static_cast<void>(first_.batch(4, 5, 2));  // Signed, and it never arrives.
  take(first_, first_.batch(6, 7, 3));
  register_scope(scope_of());
  const auto report = verify(exported(ExportMode::full, ids_of(1)), trust(), lenient());
  expect_verdict(report, Verdict::incomplete, VerificationStatus::unverifiable,
                 ReasonCode::sequence_gap_undeclared);
  EXPECT_TRUE(is_noted(report, ReasonCode::sequence_gap_undeclared, "the records 4 to 5 of src-a"));
}

TEST_F(VerifierTest, AGapThatWasFilledLaterIsNone) {
  first_.source().produce(9);
  const auto one = first_.batch(1, 3, 1);
  const auto two = first_.batch(4, 6, 2);
  const auto three = first_.batch(7, 9, 3);
  for (const auto* batch : {&one, &three, &two}) {
    take(first_, *batch);
  }
  register_scope(scope_of());
  ASSERT_EQ(entries("gap_detected").size(), 1U);
  ASSERT_EQ(entries("gap_filled").size(), 1U);
  const auto report = verify(exported(), trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::pass) << problems(report);
  EXPECT_TRUE(with(report, ReasonCode::sequence_gap_undeclared).empty());
}

TEST_F(VerifierTest, WhatIsLeftOfAGapIsReported) {
  first_.source().produce(12);
  const auto one = first_.batch(1, 3, 1);
  static_cast<void>(first_.batch(4, 5, 2));  // Signed, and it never arrives.
  const auto three = first_.batch(6, 7, 3);
  static_cast<void>(first_.batch(8, 9, 4));  // Neither does this one.
  const auto five = first_.batch(10, 12, 5);
  for (const auto* batch : {&one, &five, &three}) {
    take(first_, *batch);
  }
  register_scope(scope_of());
  ASSERT_EQ(entries("gap_filled").size(), 1U);
  const auto report = verify(exported(), trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::incomplete) << problems(report);
  EXPECT_TRUE(is_noted(report, ReasonCode::sequence_gap_undeclared, "the records 4 to 5 of src-a"));
  EXPECT_TRUE(is_noted(report, ReasonCode::sequence_gap_undeclared, "the records 8 to 9 of src-a"));
  EXPECT_FALSE(is_noted(report, ReasonCode::sequence_gap_undeclared, "the records 4 to 9"));
}

/// A collector whose clock is ahead is wrong for every record. One finding says it for the batch.
TEST_F(VerifierTest, RecordsObservedAfterTheyArrivedAreOneFinding) {
  for (std::uint64_t sequence = 1; sequence <= 3; ++sequence) {
    auto event = first_.source().process_event(sequence);
    event.set("observed_time_utc", "2026-03-01T12:00:0" + std::to_string(4 + sequence) + "Z");
    first_.source().add("sensor.process", std::move(event));
  }
  take(first_, first_.batch(1, 3, 1));
  register_scope(scope_of());
  const auto report = verify(exported(), trust(), lenient());
  const auto found = with(report, ReasonCode::ordering_inconsistent);
  ASSERT_EQ(found.size(), 1U) << problems(report);
  EXPECT_EQ(found.front().check, "arrival_times");
  EXPECT_NE(found.front().detail.find("3 records"), std::string::npos) << found.front().detail;
  EXPECT_NE(found.front().detail.find("2026-03-01T12:00:07Z"), std::string::npos)
      << found.front().detail;
}

TEST_F(VerifierTest, ASilentCollectorIsReported) {
  fill();
  const auto& source = first_.source();
  ASSERT_TRUE(ingestor_->heard(source.submitter(), source.stream(), 10'000));
  sources_->advance(31);
  ASSERT_TRUE(ingestor_->check_heartbeats());
  ASSERT_FALSE(entries("heartbeat_missing").empty());
  const auto report = verify(exported(), trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::pass) << problems(report);
  EXPECT_TRUE(is_noted(report, ReasonCode::vault_notice, "no heartbeat of src-a in epoch 1"));
}

TEST_F(VerifierTest, AnEpochWithoutItsEarlierEndIsReported) {
  first_.source().produce(3);
  take(first_, first_.batch(1, 3, 1));
  ChainedSource lost({.epoch = 2, .nonce_digit = 'b'});
  lost.source().lost_its_state();
  lost.source().produce(1);
  take(lost, lost.batch(1, 1, 2));
  register_scope(scope_of());
  ASSERT_EQ(entries("epoch_link_missing").size(), 1U);
  EXPECT_TRUE(is_noted(verify(exported(), trust(), lenient()), ReasonCode::epoch_link_missing,
                       "src-a in epoch 2"));
}

TEST_F(VerifierTest, AnEpochWhoseEarlierEndCameLateIsLinked) {
  first_.source().produce(3);
  const auto late = first_.batch(1, 3, 1);
  ChainedSource second({.epoch = 2, .nonce_digit = 'b'});
  second.source().follows(first_.source().end());
  second.source().produce(1);
  take(second, second.batch(1, 1, 2));
  take(first_, late);
  register_scope(scope_of());
  ASSERT_EQ(entries("epoch_link_missing").size(), 1U);
  ASSERT_EQ(entries("epoch_linked").size(), 1U);
  const auto report = verify(exported(), trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::pass) << problems(report);
  EXPECT_FALSE(is_noted(report, ReasonCode::epoch_link_missing, "src-a"));
}

TEST_F(VerifierTest, AStatementWithoutItsRecordsIsReported) {
  SimulatedSource plain({.source_id = "col-1"});
  plain.produce(1);
  expect_accepted(plain, plain.unsigned_batch(9, 9, 1, SequenceRange{.first = 1, .last = 4}));
  register_scope(scope_of(kCaseB, 1, {"col-1"}));
  ASSERT_EQ(entries("batch_without_records").size(), 1U);
  EXPECT_TRUE(is_noted(verify(exported(ExportMode::full, {}, kCaseB), trust(), lenient()),
                       ReasonCode::vault_notice, "no record with it"));
}

TEST_F(VerifierTest, ARangeThatCameAgainIsReported) {
  fill();
  const auto again = ingest(first_.source(), first_.source().batch(3, 6, 9));
  ASSERT_EQ(again.status, IngestStatus::restated) << again.reason;
  const auto report = verify(exported(), trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::pass) << problems(report);
  EXPECT_TRUE(is_noted(report, ReasonCode::vault_notice, "sent a range again"));
}

TEST_F(VerifierTest, AScopeThatWasOfferedTwiceIsReported) {
  fill();
  auto other = registration(scope_of(forensics::testing::kCaseA, 1, {"src-a", "src-b"}));
  ASSERT_EQ(ask(other).code(), "scope_conflict");
  auto custody = bodies(layout().custody);
  std::erase_if(custody,
                [](const auto& body) { return text(body, "action") != "case_scope_conflict"; });
  ASSERT_EQ(custody.size(), 1U);
  const auto resolved =
      ask(registration(scope_of(forensics::testing::kCaseA, 2),
                       evidence::JsonValue::object(
                           {{"conflict_id", text(*custody.front().find("details"), "conflict_id")},
                            {"superseded", nullptr},
                            {"decision_id", forensics::testing::kDecision}})));
  ASSERT_EQ(resolved.code(), "") << resolved.answer.refusal->detail;
  const auto report = verify(exported(), trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::pass) << problems(report);
  EXPECT_TRUE(is_noted(report, ReasonCode::vault_notice, "was offered with two contents"));
}

// ---- Interrupted and unsigned batches ---------------------------------------------------------

/// The vault dies while it writes the entries of a batch, starts again and gets the batch again.
/// The entries of the first attempt stay in the ledger, and they are no missing evidence.
TEST_F(VerifierTest, AnInterruptedBatchThatCameAgainIsWhole) {
  first_.source().produce(6);
  take(first_, first_.batch(1, 3, 1));
  const auto second = first_.batch(4, 6, 2);
  const auto ledger_directory = layout().ledger;
  files_->set_fault_plan([&](std::size_t, const forensics::testing::Operation& operation) {
    const bool is_ledger = operation.kind == forensics::testing::OperationKind::append &&
                           operation.path.starts_with(ledger_directory);
    return forensics::testing::Fault{
        .kind = is_ledger ? forensics::testing::Fault::Kind::crash
                          : forensics::testing::Fault::Kind::none,
        .partial_bytes = operation.bytes - 100};  // The commit is the last line.
  });
  EXPECT_THROW(static_cast<void>(ingestor_->ingest(first_.source().submitter(), second)),
               forensics::testing::SimulatedCrash);
  restart_on(files_->after_process_death());
  take(first_, second);
  register_scope(scope_of());
  ASSERT_EQ(entries("batch_aborted").size(), 1U) << "the test shows nothing otherwise";
  ASSERT_EQ(entries("envelope_ref").size(), 9U);
  const auto report = verify(exported(), trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::pass) << problems(report);
}

TEST_F(VerifierTest, ABatchThatNobodySignedIsNotVerified) {
  SimulatedSource plain({.source_id = "col-1", .epoch = 3});
  plain.produce(3);
  expect_accepted(plain, plain.unsigned_batch(1, 3, 20));
  register_scope(scope_of(kCaseB, 1, {"col-1"}));
  for (const auto mode : {ExportMode::full, ExportMode::redacted}) {
    expect_verdict(verify(exported(mode, {}, kCaseB), trust(), lenient()), Verdict::incomplete,
                   VerificationStatus::unverifiable, ReasonCode::batch_unsigned);
  }
}

TEST_F(VerifierTest, ACaseWithoutRecordsIsNoPassByItself) {
  fill();
  register_scope(scope_of(kCaseB, 1, {"src-nobody"}));
  const auto report = verify(exported(ExportMode::full, {}, kCaseB), trust(), strict());
  EXPECT_EQ(report.verdict, Verdict::incomplete) << problems(report);
  EXPECT_FALSE(with(report, ReasonCode::entries_elided).empty());
}

TEST_F(VerifierTest, EntriesOfOtherCasesAreCounted) {
  ChainedSource second({.source_id = "src-b"});
  second.source().produce(2);
  take(second, second.batch(1, 2, 50));
  fill();
  const auto report = verify(exported(), trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::pass) << problems(report);
  EXPECT_FALSE(with(report, ReasonCode::entries_elided).empty());
}

/// The vault and the verifier have the rules of the envelope written down apart from each other.
TEST_F(VerifierTest, BothSidesDeriveTheSameEnvelopes) {
  const std::vector<std::pair<std::string, std::string>> examples{
      {"sensor.process", "process-exec-exit.synthetic.v1.jsonl"},
      {"sensor.file", "file-net/file-events.synthetic.v1.jsonl"},
      {"sensor.network", "file-net/network-events.synthetic.v1.jsonl"},
      {"sensor.lifecycle", "lifecycle/lifecycle-events.synthetic.v1.jsonl"}};
  std::size_t seen = 0;
  for (const auto& [type, file] : examples) {
    for (auto event : contract_lines("fixtures/sensor/" + file)) {
      for (const auto* kind : {"synthetic_fixture", "live_kernel"}) {
        event.set("source_kind", kind);
        evidence::SourceRecord record;
        record.ordering = {.source_id = "src-a",
                           .stream_epoch = 1,
                           .source_sequence = ++seen,
                           .boot_id = std::nullopt};
        record.salt = std::string(32, '1');
        record.event_type = type;
        record.event = event;
        const auto envelope =
            build_envelope({.tenant_id = std::string(forensics::testing::kTenantA),
                            .collector_id = "col-1",
                            .manifest = std::nullopt,
                            .batch_id = SimulatedSource::batch_id(1),
                            .ingest_time = utc("2026-03-01T12:00:00Z")},
                           record, evidence::source_record_hash(record).value(),
                           forensics::testing::numbered("evd", 1), 0);
        ASSERT_TRUE(envelope) << forensics::testing::why(envelope);
        EXPECT_EQ(derive_problem(envelope.value(), record), "") << type << " " << kind;
        auto changed = envelope.value();
        changed.set("clock_source", "ntp");
        EXPECT_EQ(derive_problem(changed, record), "clock_source");
        changed = envelope.value();
        changed.set("run_id", "run-1");
        EXPECT_EQ(derive_problem(changed, record), "run_id");
      }
    }
  }
  EXPECT_GE(seen, 20U);
}

/// Every statement about time follows from the signed event, whatever kind of event it is. The
/// envelope says nothing more, and nothing less.
TEST_F(VerifierTest, NoStatementAboutTimeCanBeAddedOrLeftOut) {
  const auto observed = evidence::JsonValue("2026-03-01T11:59:00Z");
  for (const auto* type : {"sensor.process", "sensor.lifecycle", "agent.tool_call"}) {
    for (const evidence::JsonValue& bound :
         {evidence::JsonValue(), evidence::JsonValue("0"), evidence::JsonValue("1"),
          evidence::JsonValue("1000000"), evidence::JsonValue("1000001")}) {
      evidence::SourceRecord record;
      record.ordering = {
          .source_id = "src-a", .stream_epoch = 1, .source_sequence = 1, .boot_id = std::nullopt};
      record.salt = std::string(32, '1');
      record.event_type = type;
      record.event = evidence::JsonValue::object({{"source_kind", "synthetic_fixture"},
                                                  {"observed_time_utc", observed},
                                                  {"monotonic_ns", "5"},
                                                  {"time_uncertainty_ns", bound}});
      const auto built = build_envelope({.tenant_id = std::string(forensics::testing::kTenantA),
                                         .collector_id = "col-1",
                                         .manifest = std::nullopt,
                                         .batch_id = SimulatedSource::batch_id(1),
                                         .ingest_time = utc("2026-03-01T12:00:00Z")},
                                        record, evidence::source_record_hash(record).value(),
                                        forensics::testing::numbered("evd", 1), 0);
      ASSERT_TRUE(built) << forensics::testing::why(built);
      const auto& envelope = built.value();
      ASSERT_EQ(derive_problem(envelope, record), "") << type;
      const bool is_bounded = !envelope.find("observed_time_uncertainty_ms")->is_null();
      EXPECT_EQ(is_bounded, !bound.is_null() && bound != evidence::JsonValue("0")) << type;
      const std::vector<std::pair<std::string, evidence::JsonValue>> lies{
          {"event_time_utc", observed},
          {"time_uncertainty_ms", 1},
          {"time_uncertainty_reason", "source_states_no_uncertainty"},
          {"observed_time_utc", "2026-03-01T11:58:00Z"},
          {"observed_time_uncertainty_ms",
           is_bounded ? evidence::JsonValue() : evidence::JsonValue(1)},
          {"observed_time_uncertainty_reason", "source_clock_unsynchronized"},
          {"monotonic_time_ns", "6"}};
      for (const auto& [member, value] : lies) {
        auto changed = envelope;
        changed.set(member, value);
        EXPECT_EQ(derive_problem(changed, record), member) << type;
      }
    }
  }
}

// ---- Whom the reader trusts --------------------------------------------------------------------

TEST_F(VerifierTest, AKeyOnlyTheBundleNamesIsNotTrusted) {
  fill();
  const auto bundle = exported();
  for (const auto purpose : {KeyPurpose::batch_signing, KeyPurpose::checkpoint_signing,
                             KeyPurpose::custody_signing, KeyPurpose::export_signing}) {
    auto known = keys();
    std::erase_if(known, [purpose](const auto& key) { return key.purpose == purpose; });
    expect_verdict(verify(bundle, trust_in(known), lenient()), Verdict::fail,
                   VerificationStatus::failed, ReasonCode::key_untrusted);
    auto options = lenient();
    options.policy.unknown_key = evidence::UnknownKeyOutcome::unverifiable;
    expect_verdict(verify(bundle, trust_in(known), options), Verdict::incomplete,
                   VerificationStatus::unverifiable, ReasonCode::key_untrusted);
  }
}

/// Policy v1 looks at the purpose of a key. Whose key it is, is this verifier's question.
TEST_F(VerifierTest, AKeyOfSomebodyElseDoesNotCount) {
  fill();
  const auto bundle = exported();
  for (const auto purpose : {KeyPurpose::batch_signing, KeyPurpose::checkpoint_signing,
                             KeyPurpose::custody_signing, KeyPurpose::export_signing}) {
    auto known = keys();
    auto& key = key_for(known, purpose, purpose == KeyPurpose::batch_signing ? "col-1" : "");
    key.owner_id = "somebody-else";
    const auto report = verify(bundle, trust_in(known), lenient());
    EXPECT_EQ(report.verdict, Verdict::fail) << evidence::to_string(purpose);
    EXPECT_TRUE(std::ranges::any_of(report.items, [](const auto& item) {
      return item.check == "key_owner" && item.status == VerificationStatus::failed;
    }));
  }
}

/// Policy v1 has only times it is given. Without one it cannot say that a retired key signed in
/// time.
TEST_F(VerifierTest, ARetiredKeyNeedsATimeThatNobodyGives) {
  fill();
  const auto bundle = exported();
  auto known = keys();
  auto& key = key_for(known, KeyPurpose::batch_signing, "col-1");
  key = evidence::retire_key(key, utc("2026-06-01T00:00:00Z"), 0).value();
  expect_verdict(verify(bundle, trust_in(known), lenient()), Verdict::incomplete,
                 VerificationStatus::unverifiable, ReasonCode::key_validity_unproven);
  auto options = lenient();
  options.policy.allow_non_independent_anchors = true;
  EXPECT_EQ(verify(bundle, trust_in(known), options).verdict, Verdict::pass);
}

TEST_F(VerifierTest, TheReportSaysWhatItIsAbout) {
  fill();
  const auto bundle = exported();
  const auto trusted = trust();
  const auto report = verify(bundle, trusted, strict());
  const auto has = [&report](std::string_view check, std::string_view text) {
    return std::ranges::any_of(report.items, [&](const auto& item) {
      return item.check == check &&
             (item.subject + " " + item.detail).find(text) != std::string::npos;
    });
  };
  EXPECT_TRUE(has("trust_file", trusted.file_hash.to_string()));
  EXPECT_TRUE(has("export_manifest", "export_manifest_hash sha256:"));
  EXPECT_TRUE(has("export_manifest", "the whole case by the vault's statement, with full records"));
  EXPECT_TRUE(has("program", "version "));
  EXPECT_TRUE(has("pins", "0 pinned checkpoints for this ledger"));
  EXPECT_TRUE(has("elided_entries", " at "));
}

TEST_F(VerifierTest, TestKeysNeedTheirOwnPermission) {
  fill();
  auto options = lenient();
  options.policy.allow_test_keys = false;
  expect_verdict(verify(exported(), trust(), options), Verdict::fail, VerificationStatus::failed,
                 ReasonCode::test_key_rejected);
}

TEST_F(VerifierTest, TheTenantIsTheOneTheReaderExpects) {
  fill();
  const auto bundle = exported();
  auto other = trust();
  other.expected_tenant_id = std::string(kTenantB);
  expect_verdict(verify(bundle, other, lenient()), Verdict::fail, VerificationStatus::failed,
                 ReasonCode::tenant_mismatch);
  other.expected_tenant_id.reset();
  expect_verdict(verify(bundle, other, lenient()), Verdict::incomplete,
                 VerificationStatus::unverifiable, ReasonCode::tenant_unchecked);
}

TEST_F(VerifierTest, ARevokedKeyFailsUnlessTheEvidenceIsProvenOlder) {
  fill();  // From 12:00:00Z on.
  const auto bundle = exported();
  const auto revoked_from = [&](std::string_view from) {
    auto known = keys();
    auto& key = key_for(known, KeyPurpose::batch_signing, "col-1");
    key = evidence::revoke_key(key, utc("2026-06-01T00:00:00Z"), utc(from), "suspected").value();
    return trust_in(known);
  };
  expect_verdict(verify(bundle, revoked_from("2026-01-02T00:00:00Z"), lenient()), Verdict::fail,
                 VerificationStatus::failed, ReasonCode::key_revoked);
  // The checkpoint is older than the revocation, but only the vault itself says so.
  const auto later = revoked_from("2026-05-01T00:00:00Z");
  expect_verdict(verify(bundle, later, lenient()), Verdict::fail, VerificationStatus::failed,
                 ReasonCode::key_revoked);
  auto options = lenient();
  options.policy.allow_non_independent_anchors = true;
  expect_verdict(verify(bundle, later, options), Verdict::pass, VerificationStatus::warning,
                 ReasonCode::key_revoked_later);
}

TEST_F(VerifierTest, WhatTheBundleSaysAboutAKeyIsComparedAndNotBelieved) {
  fill();
  const auto bundle = exported();
  auto known = keys();
  auto& key = key_for(known, KeyPurpose::batch_signing, "col-1");
  key = evidence::retire_key(key, utc("2026-06-01T00:00:00Z"), 0).value();
  expect_verdict(verify(bundle, trust_in(known), lenient()), Verdict::incomplete,
                 VerificationStatus::warning, ReasonCode::key_record_differs);
}

TEST_F(VerifierTest, ThePartOfACaseIsNamedAsOne) {
  fill();
  const auto report =
      verify(exported(ExportMode::redacted, {ids_of(1).front()}), trust(), lenient());
  EXPECT_TRUE(std::ranges::any_of(report.items, [](const auto& item) {
    return item.check == "export_manifest" &&
           item.detail.find(
               "selected records of the case by the vault's statement, with redacted "
               "records") != std::string::npos;
  })) << problems(report);
}

TEST_F(VerifierTest, AKeyWithoutItsRecordIsReported) {
  fill();
  const auto honest = exported();
  EXPECT_TRUE(with(verify(honest, trust(), lenient()), ReasonCode::key_record_differs).empty());
  const auto lines = bundle::lines_of(honest.files.at("key-records.jsonl")).value();
  ASSERT_GE(lines.size(), 2U);
  for (const auto left_out : lines) {
    auto bundle = honest;
    std::string text;
    for (const auto line : lines) {
      text += line == left_out ? "" : std::string(line) + "\n";
    }
    change_file(bundle, "key-records.jsonl", text);
    expect_verdict(verify(bundle, trust(), lenient()), Verdict::pass, VerificationStatus::warning,
                   ReasonCode::key_record_differs);
  }
}

/// An original stays out when some records of its batch do. With all of them there, nothing
/// explains why it is missing.
TEST_F(VerifierTest, AnOriginalIsNotWithheldForNothing) {
  fill();
  auto bundle = exported();
  const auto original = std::ranges::find_if(bundle.files, [](const auto& file) {
    return file.first.starts_with("acquired/") &&
           file.second.find(SimulatedSource::batch_id(1)) != std::string::npos;
  });
  ASSERT_NE(original, bundle.files.end());
  const auto path = original->first;
  bundle.files.erase(original);
  change_manifest(bundle, [&path](evidence::exports::ExportManifest& manifest) {
    std::erase_if(manifest.files, [&path](const auto& file) { return file.path == path; });
    manifest.withheld = {{.reason = "partly_outside_export",
                          .batch_count = 1,
                          .batch_ids = {SimulatedSource::batch_id(1)}}};
  });
  const auto report = verify(bundle, trust(), lenient());
  EXPECT_EQ(report.verdict, Verdict::fail) << problems(report);
  EXPECT_TRUE(std::ranges::any_of(report.items, [](const auto& item) {
    return item.check == "record_in_export" && item.status == VerificationStatus::failed;
  })) << problems(report);
}

/// The exporter writes the present records of its keys. A reader with an older trust file learns of
/// a revocation from the bundle, and an end of trust can be believed.
TEST_F(VerifierTest, ARevocationOnlyTheBundleKnowsIsNoMereWarning) {
  fill();
  const auto honest = exported();
  auto all_keys = keys();
  const auto key_now = key_for(all_keys, KeyPurpose::batch_signing, "col-1");
  const auto told = [&](const evidence::KeyRecord& record) {
    auto bundle = honest;
    auto text = std::string();
    const auto lines = bundle::lines_of(honest.files.at("key-records.jsonl")).value();
    for (const auto line : lines) {
      const auto held = evidence::decode_key_record(evidence::parse_json(line).value()).value();
      text += evidence::canonicalize(
                  evidence::key_record_to_json(held.key_id == record.key_id ? record : held))
                  .value() +
              "\n";
    }
    change_file(bundle, "key-records.jsonl", text);
    return verify(bundle, trust(), lenient());
  };
  const auto june = utc("2026-06-01T00:00:00Z");
  for (const auto& ended : {evidence::revoke_key(key_now, june, june, "stolen").value(),
                            evidence::retire_key(key_now, june, 0).value()}) {
    expect_verdict(told(ended), Verdict::incomplete, VerificationStatus::unverifiable,
                   ReasonCode::key_record_differs);
  }
  auto with_end = key_now;
  with_end.valid_until_utc = june;
  expect_verdict(told(with_end), Verdict::incomplete, VerificationStatus::unverifiable,
                 ReasonCode::key_record_differs);
  auto began_earlier = key_now;
  began_earlier.valid_from_utc = utc("2025-01-01T00:00:00Z");
  expect_verdict(told(began_earlier), Verdict::pass, VerificationStatus::warning,
                 ReasonCode::key_record_differs);
}

/// Receipts are not signed. Whoever writes the bundle can write "independent" into one.
TEST_F(VerifierTest, AReceiptCannotMakeItselfIndependent) {
  fill();
  auto bundle = exported();
  auto receipts = bundle.files.at("anchor-receipts.jsonl");
  const std::string said = R"("independent":false)";
  const auto place = receipts.find(said);
  ASSERT_NE(place, std::string::npos);
  receipts.replace(place, said.size(), R"("independent":true)");
  change_file(bundle, "anchor-receipts.jsonl", receipts);
  const auto report = verify(bundle, trust(), lenient());
  EXPECT_TRUE(with(report, ReasonCode::anchor_matches).empty());
  EXPECT_FALSE(with(report, ReasonCode::anchor_not_independent).empty());

  auto known = keys();
  auto& key = key_for(known, KeyPurpose::batch_signing, "col-1");
  key = evidence::revoke_key(key, utc("2026-06-01T00:00:00Z"), utc("2026-05-01T00:00:00Z"), "lost")
            .value();
  expect_verdict(verify(bundle, trust_in(known), lenient()), Verdict::fail,
                 VerificationStatus::failed, ReasonCode::key_revoked);
}

TEST_F(VerifierTest, APinnedCheckpointIsComparedWithTheHistory) {
  fill();
  const auto bundle = exported();
  const auto& line = bundle.files.at("checkpoints.jsonl");
  const auto checkpoint = evidence::decode_signed_checkpoint(
                              evidence::parse_json(line.substr(0, line.find('\n'))).value())
                              .value()
                              .checkpoint;
  const auto hash = evidence::checkpoint_hash(checkpoint).value();
  auto pinned = trust();
  pinned.pinned_checkpoints = {{.ledger_id = checkpoint.ledger_id,
                                .position = checkpoint.position,
                                .checkpoint_hash = hash}};
  EXPECT_EQ(verify(bundle, pinned, lenient()).verdict, Verdict::pass);

  auto other = pinned;
  other.pinned_checkpoints.front().checkpoint_hash =
      evidence::tagged_hash(evidence::HashTag::raw_object, "another").value();
  expect_verdict(verify(bundle, other, lenient()), Verdict::fail, VerificationStatus::failed,
                 ReasonCode::pinned_checkpoint_mismatch);
  other.pinned_checkpoints.front().position = checkpoint.position + 100;
  expect_verdict(verify(bundle, other, lenient()), Verdict::incomplete,
                 VerificationStatus::unverifiable, ReasonCode::checkpoint_missing);
  other.pinned_checkpoints.front().ledger_id = "evidence:another-vault:" + std::string(kTenantB);
  EXPECT_EQ(verify(bundle, other, lenient()).verdict, Verdict::pass);
}

// ---- Bundles that are none ---------------------------------------------------------------------

TEST_F(VerifierTest, WithoutAManifestNothingIsVerified) {
  fill();
  auto bundle = exported();
  const auto manifest = bundle.files.at("export-manifest.json");
  for (const auto& text : {std::string(), std::string("{}\n"), manifest + manifest, "x" + manifest,
                           manifest.substr(0, manifest.size() - 1)}) {
    bundle.files["export-manifest.json"] = text;
    expect_verdict(verify(bundle, trust(), lenient()), Verdict::fail, VerificationStatus::failed,
                   ReasonCode::malformed);
  }
  bundle.files.at("export-manifest.json") = manifest;
  change_file(bundle, "key-records.jsonl", "");  // The vault leaves a file without lines out.
  expect_verdict(verify(bundle, trust(), lenient()), Verdict::fail, VerificationStatus::failed,
                 ReasonCode::malformed);
  bundle.files.erase("export-manifest.json");
  expect_verdict(verify(bundle, trust(), lenient()), Verdict::fail, VerificationStatus::failed,
                 ReasonCode::malformed);
}

/// Manifests 1.0 and 1.1 have neither member, and 1.2 can leave one out (DC-EVD-030, DC-EVD-034).
TEST_F(VerifierTest, OlderManifestsAreReadAndLaterOnesAreNot) {
  fill();
  const auto bundle = exported();
  for (const bool names_minor : {false, true}) {
    auto older = bundle;
    change_manifest(older, [names_minor](evidence::exports::ExportManifest& manifest) {
      manifest.not_redacted.clear();
      if (!names_minor) {
        manifest.schema_minor.reset();
      }
    });
    expect_verdict(verify(older, trust(), lenient()), Verdict::pass, VerificationStatus::warning,
                   ReasonCode::not_understood);
  }
  auto later = bundle;
  auto& text = later.files.at("export-manifest.json");
  const std::string minor = R"("schema_minor":2)";
  const auto place = text.find(minor);
  ASSERT_NE(place, std::string::npos);
  text.replace(place, minor.size(), R"("schema_minor":3)");
  expect_verdict(verify(later, trust(), lenient()), Verdict::incomplete,
                 VerificationStatus::unverifiable, ReasonCode::not_understood);

  // What the reader expects is not dropped without a word when it cannot be compared.
  auto reader = trust();
  reader.expected_export_manifest_hash = manifest_hash_of(bundle);
  const auto report = verify(later, reader, lenient());
  EXPECT_EQ(report.verdict, Verdict::incomplete) << problems(report);
  EXPECT_TRUE(std::ranges::any_of(report.items, [](const auto& item) {
    return item.check == "expected_export" && item.status == VerificationStatus::unverifiable;
  })) << problems(report);
}

TEST_F(VerifierTest, AnythingUnlistedFails) {
  fill();
  auto bundle = exported();
  bundle.files.emplace("notes.txt", "hello");
  EXPECT_EQ(verify(bundle, trust(), lenient()).verdict, Verdict::fail);
  bundle.files.erase("notes.txt");
  EXPECT_EQ(verify(bundle, trust(), lenient()).verdict, Verdict::pass);
  bundle.strangers.push_back({.path = "", .what = "a symbolic link"});
  EXPECT_EQ(verify(bundle, trust(), lenient()).verdict, Verdict::fail);
}

TEST_F(VerifierTest, EveryFileThatIsCutShortFails) {
  fill();
  const auto whole = exported();
  for (const auto& [path, content] : whole.files) {
    for (const auto size : {std::size_t{0}, content.size() / 2, content.size() - 1}) {
      auto bundle = whole;
      bundle.files.at(path) = content.substr(0, size);
      EXPECT_EQ(verify(bundle, trust(), lenient()).verdict, Verdict::fail) << path << " " << size;
    }
    auto bundle = whole;
    bundle.files.erase(path);
    EXPECT_EQ(verify(bundle, trust(), lenient()).verdict, Verdict::fail) << path;
  }
}

}  // namespace
}  // namespace agentforge::forensics::verifier
