#include "provenance_input.hpp"

#include <algorithm>
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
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

/// That the bytes as received are missing makes the bundle fail. The records of that batch are
/// signed and proven all the same.
TEST_F(ProvenanceInputTest, AMissingOriginalDoesNotSpeakAgainstItsRecords) {
  fill();
  BundleEditor editor(exported(), vault_->keys());
  editor.remove(editor.original_with(SimulatedSource::batch_id(2)));
  editor.sign();
  const auto input = input_of(editor.bundle(), trust(), lenient());
  EXPECT_EQ(input.verdict, "fail");
  EXPECT_EQ(count(input, Standing::verified), 10U);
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
