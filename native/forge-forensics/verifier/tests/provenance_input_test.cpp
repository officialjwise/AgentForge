#include "provenance_input.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/provenance/graph.hpp"
#include "agentforge/provenance/timeline.hpp"
#include "alteration/bundle_editor.hpp"
#include "contract_schemas.hpp"
#include "examine.hpp"
#include "verifier_fixture.hpp"

/// From a bundle to the records of the graph and the timeline: how far each record can be relied
/// on, and what is known about the ones that are not there (ADR-0055).
namespace agentforge::forensics::verifier {
namespace {

using forensics::testing::schema_problem;
using provenance::Standing;
using testing::BundleEditor;
using testing::ExportMode;
using testing::JsonValue;
using testing::SimulatedSource;
using testing::Verdict;
using testing::VerificationStatus;
using Lines = BundleEditor::Lines;

class ProvenanceInputTest : public testing::VerifierFixture {
 protected:
  [[nodiscard]] static Examined examined(const bundle::Bundle& bundle, const TrustFile& trust,
                                         const Options& options) {
    auto result = examine_bundle(bundle, trust, options, Purpose::reconstruction);
    EXPECT_TRUE(result) << (result ? "" : result.error().detail);
    return std::move(result).value();
  }
  /// The input of a bundle that has one, after both documents were held against their contracts.
  [[nodiscard]] static provenance::Input input_of(const bundle::Bundle& bundle,
                                                  const TrustFile& trust, const Options& options) {
    auto found = examined(bundle, trust, options);
    EXPECT_TRUE(found.input.has_value());
    auto input = std::move(found.input).value_or(provenance::Input{});
    const auto graph = provenance::build_graph(input);
    EXPECT_TRUE(graph);
    EXPECT_EQ(schema_problem(provenance::graph_to_json(graph.value(), input),
                             "schemas/evidence/provenance-graph.v1.schema.json"),
              "");
    const auto timeline = provenance::build_timeline(input);
    EXPECT_TRUE(timeline);
    EXPECT_EQ(schema_problem(provenance::timeline_to_json(timeline.value(), input),
                             "schemas/evidence/timeline.v1.schema.json"),
              "");
    return input;
  }
  [[nodiscard]] static std::size_t count(const provenance::Input& input, Standing standing) {
    return static_cast<std::size_t>(
        std::ranges::count(input.records, standing, &provenance::Record::standing));
  }
  /// The details of the only annotation of this type.
  [[nodiscard]] static std::string only(const provenance::Input& input, std::string_view type) {
    const auto all = provenance::describe_coverage(input);
    EXPECT_EQ(std::ranges::count(all, type, &provenance::Annotation::type), 1) << type;
    const auto found = std::ranges::find(all, type, &provenance::Annotation::type);
    return found == all.end() ? "" : evidence::canonicalize(found->details).value();
  }

  [[nodiscard]] static Standing standing_of(const provenance::Input& input,
                                            const std::string& evidence_id) {
    const auto found =
        std::ranges::find(input.records, evidence_id, &provenance::Record::evidence_id);
    EXPECT_NE(found, input.records.end()) << evidence_id;
    return found == input.records.end() ? Standing::excluded : found->standing;
  }
  /// The bundle of fill(), with something added that no key was needed for. The report blames
  /// something good for it, and all ten records are what they were.
  void expect_all_verified(const BundleEditor& editor, const std::string& blamed,
                           ReasonCode reason) {
    const auto report = verify(editor.bundle(), trust(), lenient());
    EXPECT_EQ(report.verdict, Verdict::fail);
    EXPECT_TRUE(std::ranges::any_of(with(report, reason),
                                    [&blamed](const auto& item) {
                                      return item.subject == blamed &&
                                             item.status == VerificationStatus::failed;
                                    }))
        << blamed << " is not blamed\n"
        << problems(report);
    const auto input = input_of(editor.bundle(), trust(), lenient());
    EXPECT_EQ(input.verdict, "fail");
    EXPECT_EQ(count(input, Standing::verified), 10U);
    for (const std::uint32_t batch : {1U, 2U, 3U}) {
      for (const auto& evidence_id : ids_of(batch)) {
        EXPECT_EQ(standing_of(input, evidence_id), Standing::verified) << evidence_id;
      }
    }
  }
  [[nodiscard]] static evidence::SignedManifest manifest_at(const Lines& lines, std::size_t index) {
    return evidence::decode_signed_manifest(lines.at(index)).value();
  }
  [[nodiscard]] static std::string subject_of(const evidence::SignedManifest& manifest) {
    return "manifest:" + evidence::manifest_hash(manifest.manifest).value().to_string();
  }
  /// Another batch of the same collector for the numbers of the one that begins at `first`.
  static void sign_another(Lines& lines, std::uint64_t first, std::int64_t loss_markers) {
    const auto good = std::ranges::find(lines, first, [](const JsonValue& line) {
      return evidence::decode_signed_manifest(line).value().manifest.first_sequence;
    });
    ASSERT_NE(good, lines.end());
    auto other = evidence::decode_signed_manifest(*good).value().manifest;
    other.batch_id = SimulatedSource::batch_id(99);
    other.loss_marker_count = loss_markers;
    const auto key = evidence::testing::test_key("key-1");
    lines.push_back(
        evidence::signed_manifest_to_json(evidence::sign_manifest(std::move(other), key).value()));
  }
  static constexpr const char* kReceipts = "anchor-receipts.jsonl";
  static void date_all(Lines& receipts, std::string_view time) {
    for (auto& receipt : receipts) {
      receipt.set("anchored_utc", std::string(time));
    }
  }
  /// The vault's own word about when something existed is enough.
  [[nodiscard]] static Options with_anchors() {
    auto options = lenient();
    options.policy.allow_non_independent_anchors = true;
    return options;
  }
  /// A vault is usually older than its collectors. Here both begin at the same time.
  [[nodiscard]] std::vector<evidence::KeyRecord> with_older_vault() const {
    auto known = keys();
    for (auto& key : known) {
      if (key.owner_type == evidence::KeyOwnerType::vault) {
        key.valid_from_utc = evidence::testing::utc("2026-01-01T00:00:00Z");
      }
    }
    return known;
  }
  /// Does the report give this reason for the signature of a batch?
  [[nodiscard]] static bool reaches_a_batch(const evidence::VerificationReport& report,
                                            ReasonCode reason) {
    return std::ranges::any_of(with(report, reason), [](const auto& item) {
      return item.subject.starts_with("manifest:");
    });
  }
  [[nodiscard]] TrustFile revoked_from(std::string_view from) const {
    auto known = with_older_vault();
    auto& key = key_for(known, evidence::KeyPurpose::batch_signing, "col-1");
    key.valid_from_utc = evidence::testing::utc("2026-01-01T00:00:00Z");
    key = evidence::revoke_key(key, evidence::testing::utc("2026-06-01T00:00:00Z"),
                               evidence::testing::utc(from), "stolen")
              .value();
    return trust_in(known);
  }
  /// Before everything that is there, because many checks believe the first of two.
  static void put_first(Lines& lines, JsonValue line) {
    lines.insert(lines.begin(), std::move(line));
  }
};

TEST_F(ProvenanceInputTest, RecordsOfAGoodBundleAreVerified) {
  fill();
  const auto bundle = exported();
  const auto input = input_of(bundle, trust(), lenient());
  EXPECT_EQ(input.verdict, "pass");
  EXPECT_EQ(input.export_manifest_hash, manifest_hash_of(bundle).to_string());
  EXPECT_FALSE(input.is_redacted);
  EXPECT_FALSE(input.findings.empty()) << "a pass has its caveats, and the documents repeat them";
  ASSERT_EQ(input.records.size(), 10U);
  EXPECT_EQ(count(input, Standing::verified), 10U);

  const auto graph = provenance::build_graph(input).value();
  EXPECT_EQ(graph.nodes.size(), 16U) << "ten records, three batches, process, user and collector";
  EXPECT_EQ(graph.edges.size(), 12U);
  EXPECT_TRUE(std::ranges::all_of(graph.edges, [](const auto& edge) {
    return edge.judgement.relation == provenance::Relation::observed;
  }));
  const auto timeline = provenance::build_timeline(input).value();
  EXPECT_EQ(timeline.lanes.size(), 1U);
  EXPECT_EQ(timeline.entries.size(), 10U);
}

TEST_F(ProvenanceInputTest, RedactedRecordsAreNeverVerified) {
  fill();
  const auto input = input_of(exported(ExportMode::redacted), trust(), lenient());
  EXPECT_TRUE(input.is_redacted);
  EXPECT_EQ(count(input, Standing::unverifiable), 10U);
  const auto graph = provenance::build_graph(input).value();
  EXPECT_FALSE(graph.edges.empty());
  EXPECT_TRUE(std::ranges::none_of(graph.edges, [](const auto& edge) {
    return edge.judgement.relation == provenance::Relation::observed;
  }));
}

/// The holder of the export key changes one record. It supports nothing, and the others do.
TEST_F(ProvenanceInputTest, AChangedRecordIsExcludedAlone) {
  fill();
  BundleEditor editor(exported(), vault_->keys());
  std::string changed;
  editor.edit("envelopes.jsonl", [&changed](Lines& lines) {
    auto event = *lines.at(5).find("metadata");
    auto process = *event.find("process");
    process.set("pid", 4999);
    event.set("process", process);
    lines.at(5).set("metadata", event);
    changed = testing::text_in(lines.at(5), "evidence_id");
  });
  editor.sign();
  const auto input = input_of(editor.bundle(), trust(), lenient());
  EXPECT_EQ(input.verdict, "fail");
  EXPECT_EQ(count(input, Standing::verified), 9U);
  EXPECT_EQ(provenance::build_graph(input).value().excluded_ids, std::vector<std::string>{changed});
  // Its place in the stream is then a hole that nothing explains.
  EXPECT_NE(only(input, "gap").find(R"("unexplained":"1")"), std::string::npos);
}

/// One line for all numbers of the stream, which sorts before the good ones.
TEST_F(ProvenanceInputTest, AnAddedManifestTakesNothingAway) {
  fill();
  BundleEditor editor(exported(), vault_->keys());
  std::string blamed;
  editor.edit("batch-manifests.jsonl", [&blamed](Lines& lines) {
    std::ranges::sort(lines, {}, [](const JsonValue& line) {
      return evidence::decode_signed_manifest(line).value().manifest.first_sequence;
    });
    const auto good = manifest_at(lines, 0);
    blamed = subject_of(good);
    auto added = good;
    added.manifest.batch_id = SimulatedSource::batch_id(99);
    added.manifest.last_sequence = 1'000'000;
    while (evidence::manifest_hash(added.manifest).value() >=
           evidence::manifest_hash(good.manifest).value()) {
      ++added.manifest.last_sequence;
    }
    lines.push_back(evidence::signed_manifest_to_json(added));
  });
  expect_all_verified(editor, blamed, ReasonCode::equivocation);
}

TEST_F(ProvenanceInputTest, AnAddedManifestUnderAGoodNameTakesNothingAway) {
  fill();
  BundleEditor editor(exported(), vault_->keys());
  editor.edit("batch-manifests.jsonl", [](Lines& lines) {
    auto added = manifest_at(lines, 0);
    ++added.manifest.last_sequence;
    added.manifest.batch_id = SimulatedSource::batch_id(1);
    put_first(lines, evidence::signed_manifest_to_json(added));
  });
  expect_all_verified(editor, "batch:" + SimulatedSource::batch_id(1), ReasonCode::equivocation);
}

/// Another record with a number that a good one has. It goes under the name of a third.
TEST_F(ProvenanceInputTest, AnAddedRecordWithTheSameNumberTakesNothingAway) {
  fill();
  const auto ids = ids_of(1);
  SimulatedSource other({.nonce_digit = 'b'});
  other.produce(2);
  const auto& added = other.records().back();
  BundleEditor editor(exported(), vault_->keys());
  editor.edit("envelopes.jsonl", [&](Lines& lines) {
    auto line = *std::ranges::find(lines, ids[1], [](const JsonValue& envelope) {
      return testing::text_in(envelope, "evidence_id");
    });
    line.set("evidence_id", ids[2]);
    line.set("content_hash", evidence::source_record_hash(added).value().to_string());
    put_first(lines, std::move(line));
  });
  editor.set_lines("source-records.jsonl", {evidence::source_record_to_json(added)});
  editor.sign();
  expect_all_verified(editor, "record:src-a/1/2", ReasonCode::equivocation);
}

TEST_F(ProvenanceInputTest, AnAddedEnvelopeTakesNothingAway) {
  fill();
  const auto bundle = exported();
  const auto good = ids_of(2).front();
  const auto add = [&](const std::function<void(JsonValue&)>& change) {
    BundleEditor editor(bundle, vault_->keys());
    editor.edit("envelopes.jsonl", [&](Lines& lines) {
      auto line = *std::ranges::find(lines, good, [](const JsonValue& envelope) {
        return testing::text_in(envelope, "evidence_id");
      });
      change(line);
      put_first(lines, std::move(line));
    });
    expect_all_verified(editor, "envelope:" + good, ReasonCode::replay_detected);
  };
  add([](JsonValue& line) {  // The content of a good record under another name.
    line.set("evidence_id", evidence::format_id(evidence::kEvidenceIdPrefix,
                                                evidence::Uuid{0x01, 0x90, 0, 0, 0, 0, 0x70, 0,
                                                               0x80, 0, 0, 0, 0, 0, 0, 0x99}));
  });
  add([](JsonValue& line) {  // The name of a good record over other content.
    auto event = *line.find("metadata");
    auto process = *event.find("process");
    process.set("pid", 4999);
    event.set("process", process);
    line.set("metadata", event);
  });
  add([](JsonValue& /*line*/) {});  // The same line twice.
}

TEST_F(ProvenanceInputTest, AnAddedProofTakesNothingAway) {
  fill();
  BundleEditor editor(exported(), vault_->keys());
  std::string good;
  editor.edit("inclusion-proofs.jsonl", [&good](Lines& lines) {
    good = testing::text_in(lines.at(0), "evidence_id");
    auto added = lines.at(1);
    added.set("evidence_id", good);
    put_first(lines, std::move(added));
  });
  expect_all_verified(editor, "envelope:" + good, ReasonCode::field_mismatch);
}

/// The holder of a collector's key signed two batches for the same numbers. Nobody can tell which
/// one is right, whatever their order is.
TEST_F(ProvenanceInputTest, TwoSignedBatchesForTheSameNumbersExcludeTheRecords) {
  fill();
  const auto bundle = exported();
  for (const std::int64_t losses : {1, 2, 3, 4}) {
    BundleEditor editor(bundle, vault_->keys());
    editor.edit("batch-manifests.jsonl",
                [losses](Lines& lines) { sign_another(lines, 5, losses); });
    editor.sign();
    const auto input = input_of(editor.bundle(), trust(), lenient());
    for (const auto& evidence_id : ids_of(1)) {
      EXPECT_EQ(standing_of(input, evidence_id), Standing::verified);
    }
    for (const auto& evidence_id : ids_of(2)) {
      EXPECT_EQ(standing_of(input, evidence_id), Standing::excluded) << losses;
    }
    for (const auto& evidence_id : ids_of(3)) {
      EXPECT_EQ(standing_of(input, evidence_id), Standing::verified) << losses;
    }
  }
}

/// A receipt from before the key began, for every checkpoint. Nobody signs a receipt, so its time
/// counts only from the time in the signed checkpoint on.
TEST_F(ProvenanceInputTest, AnAddedReceiptTakesNothingAway) {
  fill();
  BundleEditor editor(exported(), vault_->keys());
  editor.edit(kReceipts, [](Lines& lines) {
    auto added = lines;
    date_all(added, "2026-01-15T00:00:00Z");
    lines.insert(lines.end(), added.begin(), added.end());
  });
  const auto known = trust_in(with_older_vault());
  const auto report = verify(editor.bundle(), known, with_anchors());
  EXPECT_EQ(report.verdict, Verdict::fail);
  EXPECT_FALSE(reaches_a_batch(report, ReasonCode::key_not_yet_valid)) << problems(report);
  EXPECT_EQ(count(input_of(editor.bundle(), known, with_anchors()), Standing::verified), 10U);
}

/// A key that was revoked before the evidence was anchored. An older time in the receipts makes no
/// signature good, neither in the report nor for the standing of a record.
TEST_F(ProvenanceInputTest, AChangedReceiptGivesNothingBack) {
  fill();
  const auto known = revoked_from("2026-02-01T00:00:00Z");
  BundleEditor editor(exported(), vault_->keys());
  EXPECT_EQ(count(input_of(editor.bundle(), known, with_anchors()), Standing::verified), 0U);
  editor.edit(kReceipts, [](Lines& lines) { date_all(lines, "2026-01-15T00:00:00Z"); });
  const auto report = verify(editor.bundle(), known, with_anchors());
  EXPECT_EQ(report.verdict, Verdict::fail);
  EXPECT_TRUE(reaches_a_batch(report, ReasonCode::key_revoked)) << problems(report);
  EXPECT_FALSE(reaches_a_batch(report, ReasonCode::key_revoked_later)) << problems(report);
  EXPECT_EQ(count(input_of(editor.bundle(), known, with_anchors()), Standing::verified), 0U);
}

/// The same with the export key. The files are then the ones the manifest names, so only the time
/// in the signed checkpoint is left to say that the receipt cannot be right.
TEST_F(ProvenanceInputTest, AReceiptSignedAgainGivesNothingBack) {
  fill();
  const auto known = revoked_from("2026-02-01T00:00:00Z");
  BundleEditor editor(exported(), vault_->keys());
  editor.edit(kReceipts, [](Lines& lines) { date_all(lines, "2026-01-15T00:00:00Z"); });
  editor.sign();
  const auto report = verify(editor.bundle(), known, with_anchors());
  EXPECT_EQ(report.verdict, Verdict::fail);
  EXPECT_TRUE(reaches_a_batch(report, ReasonCode::key_revoked)) << problems(report);
  EXPECT_FALSE(reaches_a_batch(report, ReasonCode::key_revoked_later)) << problems(report);
  EXPECT_EQ(count(input_of(editor.bundle(), known, with_anchors()), Standing::verified), 0U);
}

/// The oldest receipt counts. A later one beside it takes the proof from no record.
TEST_F(ProvenanceInputTest, ALaterReceiptTakesNoProofAway) {
  fill();
  const auto ended = revoked_from("2026-05-01T00:00:00Z");
  BundleEditor editor(exported(), vault_->keys());
  editor.edit(kReceipts, [](Lines& lines) {
    auto added = lines;
    date_all(added, "2026-05-15T00:00:00Z");
    lines.insert(lines.end(), added.begin(), added.end());
  });
  editor.sign();
  const auto report = verify(editor.bundle(), ended, with_anchors());
  EXPECT_TRUE(reaches_a_batch(report, ReasonCode::key_revoked_later)) << problems(report);
  EXPECT_EQ(count(input_of(editor.bundle(), ended, with_anchors()), Standing::verified), 10U);
}

/// The time of a key that ended is proven through the ledger. A break in it takes only that away.
TEST_F(ProvenanceInputTest, ABrokenLedgerProvesNoTime) {
  fill();
  const auto ended = revoked_from("2026-05-01T00:00:00Z");
  BundleEditor editor(exported(), vault_->keys());
  EXPECT_EQ(count(input_of(editor.bundle(), ended, with_anchors()), Standing::verified), 10U);
  editor.edit("evidence-ledger.jsonl", [](Lines& lines) {
    const auto shown = std::ranges::find_if(lines, [](const JsonValue& line) {
      const auto* body = line.find("body");
      return body != nullptr && body->find("recorded_at_utc") != nullptr;
    });
    auto body = *shown->find("body");
    body.set("recorded_at_utc", "2026-03-01T00:00:00Z");
    shown->set("body", body);
  });
  const auto report = verify(editor.bundle(), ended, with_anchors());
  EXPECT_TRUE(reaches_a_batch(report, ReasonCode::key_revoked_later)) << problems(report);
  EXPECT_TRUE(std::ranges::any_of(report.items, [](const auto& item) {
    return item.check == "ledger_chain" && item.status == VerificationStatus::failed;
  })) << problems(report);
  EXPECT_EQ(count(input_of(editor.bundle(), ended, with_anchors()), Standing::verified), 0U);
  EXPECT_EQ(count(input_of(editor.bundle(), trust(), with_anchors()), Standing::verified), 10U);
}

/// In an export of whole batches only the original has what the source signed. Without it nothing
/// shows that the records of that batch say the same. The other batches stay what they are.
TEST_F(ProvenanceInputTest, WithoutTheirOriginalRecordsAreNotProven) {
  fill();
  BundleEditor editor(exported(), vault_->keys());
  editor.remove(editor.original_with(SimulatedSource::batch_id(2)));
  editor.sign();
  const auto input = input_of(editor.bundle(), trust(), lenient());
  EXPECT_EQ(input.verdict, "fail");
  for (const std::uint32_t batch : {1U, 2U, 3U}) {
    for (const auto& evidence_id : ids_of(batch)) {
      EXPECT_EQ(standing_of(input, evidence_id),
                batch == 2 ? Standing::excluded : Standing::verified)
          << evidence_id;
    }
  }
}

/// An export of a part of a batch has the source records themselves. A wrong statement about the
/// original makes it fail, and those records are proven all the same.
TEST_F(ProvenanceInputTest, AWrongWordAboutAnOriginalDoesNotSpeakAgainstItsRecords) {
  fill();
  const auto ids = ids_of(1);
  BundleEditor editor(exported(ExportMode::full, {ids[0], ids[2]}), vault_->keys());
  editor.sign([](auto& manifest) {
    ASSERT_EQ(manifest.withheld.size(), 1U);
    manifest.withheld.front().reason = "original_disposed";
    manifest.batch_count = 1;
  });
  const auto report = verify(editor.bundle(), trust(), lenient());
  EXPECT_TRUE(std::ranges::any_of(report.items, [](const auto& item) {
    return item.check == "batch_original" && item.status == VerificationStatus::failed;
  })) << problems(report);
  const auto input = input_of(editor.bundle(), trust(), lenient());
  EXPECT_EQ(input.verdict, "fail");
  EXPECT_EQ(count(input, Standing::verified), 2U);
}

TEST_F(ProvenanceInputTest, WhatNoTrustedKeySignedIsNotVerified) {
  fill();
  const auto bundle = exported();
  auto known = keys();
  std::erase_if(known,
                [](const auto& key) { return key.purpose == evidence::KeyPurpose::batch_signing; });
  EXPECT_EQ(count(input_of(bundle, trust_in(known), lenient()), Standing::excluded), 10U);
  auto options = lenient();
  options.policy.unknown_key = evidence::UnknownKeyOutcome::unverifiable;
  EXPECT_EQ(count(input_of(bundle, trust_in(known), options), Standing::unverifiable), 10U);

  SimulatedSource plain({.source_id = "col-1", .epoch = 3});
  plain.produce(3);
  expect_accepted(plain, plain.unsigned_batch(1, 3, 20));
  register_scope(scope_of(forensics::testing::kCaseB, 1, {"col-1"}));
  const auto unsigned_one =
      input_of(exported(ExportMode::full, {}, forensics::testing::kCaseB), trust(), lenient());
  EXPECT_EQ(count(unsigned_one, Standing::unverifiable), 3U);
}

/// Two of four records of a batch are chosen, with a hole between them.
TEST_F(ProvenanceInputTest, WhatWasNotChosenIsNoUnexplainedGap) {
  fill();
  const auto ids = ids_of(1);
  const auto input = input_of(exported(ExportMode::full, {ids[0], ids[2]}), trust(), lenient());
  const auto gap = only(input, "gap");
  EXPECT_NE(gap.find(R"("outside_export":"1")"), std::string::npos) << gap;
  EXPECT_NE(gap.find(R"("unexplained":"0")"), std::string::npos) << gap;
}

/// The ledger names a record that was chosen. That it is gone is no choice of the vault.
TEST_F(ProvenanceInputTest, ARemovedRecordIsNotOutsideTheExport) {
  fill();
  const auto ids = ids_of(1);
  BundleEditor editor(exported(ExportMode::full, {ids[0], ids[2], ids[3]}), vault_->keys());
  editor.edit("envelopes.jsonl", [&ids](Lines& lines) {
    std::erase_if(lines, [&ids](const JsonValue& line) {
      return testing::text_in(line, "evidence_id") == ids[2];
    });
  });
  ASSERT_TRUE(editor.list_and_sign());
  const auto gap = only(input_of(editor.bundle(), trust(), lenient()), "gap");
  EXPECT_NE(gap.find(R"("outside_export":"1")"), std::string::npos) << gap;
  EXPECT_NE(gap.find(R"("unexplained":"1")"), std::string::npos) << gap;
}

TEST_F(ProvenanceInputTest, ALossThatTheSourceStatedExplainsAGap) {
  first_.source().produce(3);
  first_.source().lose(2);
  first_.source().state_loss(SequenceRange{.first = 4, .last = 5}, 2);
  take(first_, first_.batch(1, 6, 1));
  register_scope(scope_of());
  const auto input = input_of(exported(), trust(), lenient());
  const auto gap = only(input, "gap");
  EXPECT_NE(gap.find(R"("declared_lost":"2")"), std::string::npos) << gap;
  EXPECT_NE(gap.find(R"("unexplained":"0")"), std::string::npos) << gap;
  EXPECT_FALSE(only(input, "loss_declared").empty());
}

/// The statement stands in a batch that is excluded, because its collector signed another one for
/// the same numbers.
TEST_F(ProvenanceInputTest, AnExcludedStatementOfALossExplainsNothing) {
  first_.source().produce(3);
  first_.source().lose(2);
  first_.source().add("sensor.process", first_.source().process_event(6));
  first_.source().state_loss(SequenceRange{.first = 4, .last = 5}, 2);
  take(first_, first_.batch(1, 6, 1));
  take(first_, first_.batch(7, 7, 2));
  register_scope(scope_of());
  BundleEditor editor(exported(), vault_->keys());
  const auto before = only(input_of(editor.bundle(), trust(), lenient()), "gap");
  EXPECT_NE(before.find(R"("declared_lost":"2")"), std::string::npos) << before;
  editor.edit("batch-manifests.jsonl", [](Lines& lines) { sign_another(lines, 7, 0); });
  editor.sign();
  const auto after = only(input_of(editor.bundle(), trust(), lenient()), "gap");
  EXPECT_NE(after.find(R"("declared_lost":"0")"), std::string::npos) << after;
  EXPECT_NE(after.find(R"("unexplained":"2")"), std::string::npos) << after;
}

TEST_F(ProvenanceInputTest, WithoutAManifestThereIsNothingToShow) {
  fill();
  auto bundle = exported();
  bundle.files.erase("export-manifest.json");
  const auto found = examined(bundle, trust(), lenient());
  EXPECT_EQ(found.report.verdict, Verdict::fail);
  EXPECT_FALSE(found.input.has_value());
}

/// A verdict is the same with and without a graph.
TEST_F(ProvenanceInputTest, TheReportDoesNotDependOnThePurpose) {
  fill();
  const auto bundle = exported();
  const auto alone = verify(bundle, trust(), strict());
  const auto both = examined(bundle, trust(), strict());
  EXPECT_EQ(evidence::canonical_report(alone).value(),
            evidence::canonical_report(both.report).value());
  EXPECT_FALSE(
      examine_bundle(bundle, trust(), strict(), Purpose::verdict).value().input.has_value());
}

}  // namespace
}  // namespace agentforge::forensics::verifier
