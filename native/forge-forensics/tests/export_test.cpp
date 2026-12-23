#include "agentforge/forensics/export.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "access_fixture.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/forensics/disposition.hpp"
#include "bundle_reader.hpp"
#include "export_redaction.hpp"
#include "merkle_paths.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::exports::ExportMode;
using testing::because;
using testing::BundleReader;
using testing::contract;
using testing::contract_lines;
using testing::Fault;
using testing::kApproval;
using testing::kCaseA;
using testing::kCaseB;
using testing::kPurpose;
using testing::kTenantA;
using testing::kTenantB;
using testing::MemoryFileSystem;
using testing::numbered;
using testing::Operation;
using testing::OperationKind;
using testing::SimulatedCrash;
using testing::SimulatedSource;
using testing::why;

/// Two tenants, two sources, two cases. Case A has the batches 1, 3 and 5; case B has 2 and 4.
/// Batch 6 belongs to the other tenant.
class ExportTest : public testing::AccessFixture {
 protected:
  void SetUp() override {
    AccessFixture::SetUp();
    first_.produce(20);
    second_.produce(20);
    other_.produce(5);
    expect_accepted(first_, first_.batch(1, 3, 1));
    sources_->advance(100);
    expect_accepted(second_, second_.batch(1, 2, 2));
    sources_->advance(100);
    expect_accepted(first_, first_.batch(4, 5, 3));
    sources_->advance(100);
    expect_accepted(second_, second_.batch(4, 5, 4));  // Number 3 is missing.
    sources_->advance(100);
    expect_accepted(first_, first_.batch(7, 8, 5));  // Number 6 is missing.
    skip_ids();
    expect_accepted(other_, other_.batch(1, 3, 6));
    skip_ids();
    register_scope(scope_of());
    register_scope(scope_of(kCaseB, 1, {"src-b"}));
    const auto other_case = scope_of(kOtherCase, 1, {"src-a"}, kTenantB);
    register_scope(other_case);
  }

  /// The identifiers of a test follow each other. Real ones are far apart.
  void skip_ids() {
    for (int id = 0; id < 100; ++id) {
      ASSERT_TRUE(sources_->ids.next());
    }
  }
  [[nodiscard]] ExportRequest request(ExportMode mode = ExportMode::full,
                                      std::vector<std::string> evidence_ids = {}) {
    return {.case_id = std::string(kCaseA),
            .mode = mode,
            .evidence_ids = std::move(evidence_ids),
            .reason = "for the analyst",
            .approval_id = "",
            .directory = "/lab/bundle-" + std::to_string(++bundles_)};
  }
  [[nodiscard]] VaultResult<ExportOutcome> run(const ExportRequest& wanted) {
    return export_case(store(), wanted, actor(), limits_);
  }
  [[nodiscard]] ExportOutcome expect_exported(const ExportRequest& wanted) {
    const auto outcome = run(wanted);
    EXPECT_TRUE(outcome) << why(outcome);
    if (!outcome) {
      return {};
    }
    EXPECT_EQ(outcome.value().refusal, "");
    EXPECT_EQ(outcome.value().directory, wanted.directory);
    return outcome.value();
  }
  /// The keys an investigator got from somewhere else than the bundle.
  [[nodiscard]] evidence::KeyRegistry trust() const {
    evidence::KeyRegistry keys;
    for (const auto& [key_id, record] : vault_->registry().state().keys()) {
      EXPECT_TRUE(keys.add(record));
    }
    return keys;
  }
  [[nodiscard]] BundleReader read(const std::string& directory) const {
    BundleReader reader(*files_, directory, trust());
    reader.read();
    return reader;
  }
  [[nodiscard]] BundleReader read(const ExportOutcome& outcome) const {
    auto reader = read(outcome.directory);
    if (!::testing::Test::HasFatalFailure()) {
      EXPECT_EQ(evidence::exports::export_manifest_hash(reader.manifest()).value(),
                outcome.manifest_hash);
      EXPECT_EQ(reader.manifest().export_id, outcome.export_id);
      EXPECT_EQ(reader.manifest().evidence_count, outcome.evidence_count);
      EXPECT_EQ(reader.manifest().batch_count, outcome.batch_count);
    }
    return reader;
  }
  [[nodiscard]] std::vector<JsonValue> stored_envelopes(const std::vector<std::uint32_t>& batches) {
    std::vector<JsonValue> found;
    for (const auto number : batches) {
      const auto held =
          read_held(store().derived(), *ledger().batch(SimulatedSource::batch_id(number)));
      for (const auto& record : held.value().records) {
        found.push_back(record.envelope);
      }
    }
    return found;
  }
  [[nodiscard]] static std::set<std::string> as_set(const std::vector<std::string>& items) {
    return {items.begin(), items.end()};
  }
  [[nodiscard]] std::set<std::string> ids_of_all(const std::vector<std::uint32_t>& batches) {
    std::set<std::string> all;
    for (const auto number : batches) {
      all.merge(as_set(ids_of(number)));
    }
    return all;
  }
  [[nodiscard]] static std::vector<std::string> withheld_batches(
      const std::vector<std::uint32_t>& numbers) {
    std::vector<std::string> ids;
    ids.reserve(numbers.size());
    for (const auto number : numbers) {
      ids.push_back(SimulatedSource::batch_id(number));
    }
    return ids;
  }
  /// Nothing that belongs to these batches is anywhere in the bundle.
  void expect_no_trace(const BundleReader& bundle, const std::vector<std::uint32_t>& batches,
                       std::string_view tenant = kTenantA) {
    for (const auto number : batches) {
      const auto& batch = *ledger(tenant).batch(SimulatedSource::batch_id(number));
      for (const auto& text :
           {batch.batch_id, batch.acquired.hash.to_string(), batch.envelopes.hash.to_string(),
            batch.manifest_hash->to_string(), batch.first_record_hash.to_string()}) {
        EXPECT_FALSE(bundle.mentions(text)) << number << " " << text;
      }
      for (const auto& evidence_id : ids_of(number, tenant)) {
        EXPECT_FALSE(bundle.mentions(evidence_id)) << number;
      }
    }
  }
  [[nodiscard]] std::vector<JsonValue> outcomes_of(std::string_view export_id) const {
    auto all = custody("export");
    std::erase_if(all, [export_id](const JsonValue& body) {
      return text(*body.find("details"), "export_id") != export_id;
    });
    return all;
  }
  void set_period(std::uint64_t seconds) {
    auto policy = default_tenant_policy(kTenantA);
    policy.retain_for_seconds = seconds;
    ASSERT_TRUE(vault_->set_policy(policy, actor(), because("a test", "CHG-1")));
    ASSERT_TRUE(store().refresh());
    sources_->advance(static_cast<std::int64_t>(seconds));
  }
  void dispose(std::uint32_t number) {
    const auto outcome = dispose_original(store(),
                                          {.batch_id = SimulatedSource::batch_id(number),
                                           .reason = "its period has ended",
                                           .approval_id = std::string(kApproval)},
                                          actor());
    ASSERT_TRUE(outcome) << why(outcome);
    ASSERT_EQ(outcome.value().refusal, "");
  }

  static constexpr std::string_view kOtherCase = "case_01j0000000e008000000000009";
  SimulatedSource first_;
  SimulatedSource second_{{.source_id = "src-b"}};
  SimulatedSource other_{{.collector_id = "col-2", .source_id = "src-a", .key_label = "key-2"}};
  ExportLimits limits_;
  std::uint32_t bundles_ = 0;
};

// ---- What a bundle holds ---------------------------------------------------------------------

TEST_F(ExportTest, AFullBundleIsTheCaseAndNothingElse) {
  const auto outcome = expect_exported(request());
  EXPECT_EQ(outcome.evidence_count, 7U);
  EXPECT_EQ(outcome.batch_count, 3U);
  const auto bundle = read(outcome);
  EXPECT_EQ(bundle.envelopes(), stored_envelopes({1, 3, 5})) << "as stored, in their order";
  EXPECT_TRUE(bundle.unproven().empty());
  EXPECT_TRUE(bundle.manifest().withheld.empty());
  EXPECT_EQ(bundle.manifest().selection, evidence::exports::ExportSelection::whole_case);
  EXPECT_EQ(bundle.manifest().redaction_policy, std::nullopt);
  EXPECT_EQ(bundle.manifest().purpose, kPurpose);
  EXPECT_EQ(bundle.manifest().reason, "for the analyst");
  EXPECT_EQ(bundle.manifest().approval_id, std::nullopt);
  EXPECT_EQ(bundle.manifest().actor.authentication, kDevLocalUnauthenticated);
  EXPECT_EQ(bundle.lines("batch-manifests.jsonl").size(), 3U);
  EXPECT_EQ(bundle.lines("inclusion-proofs.jsonl").size(), 7U);
  EXPECT_FALSE(bundle.has("source-records.jsonl"));
  for (const std::uint32_t number : {1U, 3U, 5U}) {
    const auto& original = ledger().batch(SimulatedSource::batch_id(number))->acquired;
    const auto path = "acquired/" + evidence::to_hex(original.hash.bytes);
    ASSERT_TRUE(bundle.has(path));
    const auto stored = store().acquired().get(original.hash, original.bytes).value();
    EXPECT_EQ(bundle.contents().at(path), std::string(stored.begin(), stored.end()));
  }
  expect_no_trace(bundle, {2, 4});
  expect_no_trace(bundle, {6}, kTenantB);
  EXPECT_FALSE(bundle.mentions("src-b"));
  EXPECT_FALSE(bundle.mentions(kCaseB));
}

TEST_F(ExportTest, TheExcerptsShowWhatConcernsTheCase) {
  static_cast<void>(ask({.operation = "evidence.list", .query = testing::list_query()}));
  static_cast<void>(ask({.operation = "evidence.list",
                         .query = testing::list_query(),
                         .case_id = std::string(kCaseB)}));
  const auto bundle = read(expect_exported(request()));
  const std::string ledger = "evidence-ledger.jsonl";
  EXPECT_EQ(bundle.shown_as(ledger, "batch_accepted").size(), 3U);
  EXPECT_EQ(bundle.shown_as(ledger, "envelope_ref").size(), 7U);
  EXPECT_EQ(bundle.shown_as(ledger, "batch_commit").size(), 3U);
  const auto gaps = bundle.shown_as(ledger, "gap_detected");
  ASSERT_EQ(gaps.size(), 1U) << "of its own source and not of the other one";
  EXPECT_EQ(text(gaps.front(), "first_sequence"), "6");
  EXPECT_GT(bundle.manifest().evidence_excerpt.elided_count, 0U);

  const std::string custody = "custody-ledger.jsonl";
  EXPECT_EQ(bundle.shown_as(custody, "acquisition").size(), 3U);
  EXPECT_EQ(bundle.shown_as(custody, "case_scope_registered").size(), 1U);
  EXPECT_EQ(bundle.shown_as(custody, "access").size(), 1U);
  EXPECT_TRUE(bundle.shown_as(custody, "export").empty()) << "its own record comes after the end";
}

TEST_F(ExportTest, ARedactedBundleHoldsNoneOfTheRemovedValues) {
  const auto outcome = expect_exported(request(ExportMode::redacted));
  const auto bundle = read(outcome);
  EXPECT_EQ(outcome.evidence_count, 7U);
  EXPECT_EQ(bundle.evidence_ids(), ids_of_all({1, 3, 5}));
  for (const auto* removed : {"syn-shell", "4242", "wl-synthetic-0001"}) {
    EXPECT_TRUE(read(expect_exported(request())).mentions(removed)) << "the test looks for nothing";
    EXPECT_FALSE(bundle.mentions(removed)) << removed;
  }
  EXPECT_TRUE(bundle.shown_as("evidence-ledger.jsonl", "envelope_ref").empty());
  for (const auto& ref : entries("envelope_ref")) {
    EXPECT_FALSE(bundle.mentions(text(ref, "envelope_hash")))
        << "the hash of an original envelope lets a reader try what was removed";
  }
  for (const auto& file : bundle.manifest().files) {
    EXPECT_NE(file.role, "acquired_object");
    EXPECT_NE(file.role, "source_records");
  }
  EXPECT_TRUE(bundle.manifest().withheld.empty());
  EXPECT_EQ(bundle.lines("batch-manifests.jsonl").size(), 3U);
  EXPECT_EQ(bundle.lines("inclusion-proofs.jsonl").size(), 7U);

  // Every derived envelope is one of its own, and says from what and how it was made.
  std::set<std::string> derived_ids;
  const auto originals = stored_envelopes({1, 3, 5});
  const auto derived = bundle.envelopes();
  ASSERT_EQ(derived.size(), originals.size());
  for (std::size_t index = 0; index < derived.size(); ++index) {
    EXPECT_TRUE(derived_ids.insert(text(derived[index], "evidence_id")).second);
    EXPECT_EQ(text(derived[index], "content_hash"), text(originals[index], "content_hash"));
    EXPECT_EQ(text(*derived[index].find("transformation"), "name"), "export_redaction");
    EXPECT_EQ(text(*derived[index].find("transformation"), "version"), "development-default:1");
    EXPECT_FALSE(store().ledger().state().batch_of_evidence(text(derived[index], "evidence_id")) !=
                 nullptr);
  }

  // The policy is the published one.
  const auto policies =
      *contract("schemas/evidence/export-redaction.json").find("policies")->if_array();
  const auto& policy = *bundle.manifest().redaction_policy;
  EXPECT_EQ(policy.policy_id, text(policies.back(), "policy_id"));
  EXPECT_EQ(std::to_string(policy.policy_version), text(policies.back(), "policy_version"));
  EXPECT_EQ(policy.policy_hash,
            evidence::tagged_hash(evidence::HashTag::raw_object,
                                  evidence::canonicalize(policies.back()).value())
                .value());

  // What was derived has a custody record.
  const auto records = custody("derivative_creation");
  ASSERT_EQ(records.size(), 1U);
  EXPECT_EQ(text(*records.front().find("details"), "export_id"), outcome.export_id);
  EXPECT_EQ(*records.front().find("details")->find("transformation"),
            *derived.front().find("transformation"));
  const auto& hashes = *records.front().find("object_hashes")->if_array();
  ASSERT_EQ(hashes.size(), 1U);
  EXPECT_EQ(*hashes.front().if_string(),
            evidence::tagged_hash(evidence::HashTag::raw_object,
                                  bundle.contents().at("redacted-envelopes.jsonl"))
                .value()
                .to_string());
}

/// Every kind of event a sensor can send, as the contract's own examples show it.
TEST_F(ExportTest, EveryKindOfEventCanBeRedacted) {
  SimulatedSource source({.source_id = "src-b", .epoch = 2});
  std::set<std::string> kinds;
  const std::vector<std::pair<std::string, std::string>> examples{
      {"sensor.process", "process-exec-exit.synthetic.v1.jsonl"},
      {"sensor.file", "file-net/file-events.synthetic.v1.jsonl"},
      {"sensor.network", "file-net/network-events.synthetic.v1.jsonl"},
      {"sensor.lifecycle", "lifecycle/lifecycle-events.synthetic.v1.jsonl"}};
  for (const auto& [type, file] : examples) {
    for (auto event : contract_lines("fixtures/sensor/" + file)) {
      event.set("collector_id", "col-1");
      event.set("stream_epoch", "2");
      event.set("sequence", std::to_string(source.last_sequence() + 1));
      event.set("boot_id", "00000000-0000-4000-8000-000000000001");
      kinds.insert(text(event, "event_type") + text(event, "lifecycle_type"));
      source.add(type, std::move(event));
    }
  }
  EXPECT_GE(kinds.size(), 5U);
  expect_accepted(source, source.batch(1, source.last_sequence(), 9));
  auto wanted = request(ExportMode::redacted);
  wanted.case_id = kCaseB;
  const auto bundle = read(expect_exported(wanted));
  const auto derived = bundle.envelopes();
  ASSERT_EQ(derived.size(), 4 + source.records().size());
  for (std::size_t index = 0; index < source.records().size(); ++index) {
    const auto& event = source.records()[index].event;
    const auto& kept = *derived[4 + index].find("metadata");
    if (const auto* loss = event.find("loss_marker"); loss != nullptr) {
      EXPECT_EQ(evidence::canonicalize(*kept.find("loss_marker")).value(),
                evidence::canonicalize(*loss).value())
          << "what a source says it lost is never left out";
    }
    if (const auto* path = event.find("path"); path != nullptr && !path->is_null()) {
      EXPECT_EQ(text(kept, "path"), "<redacted>");
      EXPECT_EQ(text(kept, "path_redaction"), "redacted");
    }
  }
}

TEST_F(ExportTest, ChosenRecordsShowNothingOfTheirNeighbours) {
  const auto ids = ids_of(1);
  static_cast<void>(ask({.operation = "evidence.get", .query = testing::get_query(ids[1])}));
  static_cast<void>(ask({.operation = "evidence.get", .query = testing::get_query(ids[2])}));
  static_cast<void>(ask({.operation = "evidence.list", .query = testing::list_query()}));
  const auto bundle = read(expect_exported(request(ExportMode::full, {ids[1]})));
  EXPECT_EQ(bundle.manifest().selection, evidence::exports::ExportSelection::selected_records);
  EXPECT_EQ(bundle.evidence_ids(), (std::set<std::string>{ids[1]}));
  EXPECT_EQ(bundle.withheld("partly_outside_export"), withheld_batches({1}));
  EXPECT_EQ(bundle.lines("source-records.jsonl").size(), 1U);
  EXPECT_TRUE(bundle.unproven().empty()) << "its source record stands in for the batch";
  EXPECT_FALSE(bundle.has(
      "acquired/" +
      evidence::to_hex(ledger().batch(SimulatedSource::batch_id(1))->acquired.hash.bytes)));
  for (const auto& neighbour : {ids[0], ids[2]}) {
    // The range of the batch is in its entries, so its ends are known. Their records are not.
    for (const auto& [path, content] : bundle.contents()) {
      EXPECT_TRUE(path.ends_with("ledger.jsonl") || content.find(neighbour) == std::string::npos)
          << path;
    }
  }
  EXPECT_EQ(bundle.shown_as("evidence-ledger.jsonl", "envelope_ref").size(), 1U);
  EXPECT_EQ(bundle.shown_as("evidence-ledger.jsonl", "batch_commit").size(), 1U);
  EXPECT_EQ(bundle.shown_as("custody-ledger.jsonl", "acquisition").size(), 1U);
  const auto accesses = bundle.shown_as("custody-ledger.jsonl", "access");
  ASSERT_EQ(accesses.size(), 1U) << "the one to this record alone";
  EXPECT_EQ(accesses.front().find("details")->find("evidence_ids")->if_array()->size(), 1U);
  expect_no_trace(bundle, {2, 3, 4, 5});
}

TEST_F(ExportTest, ABatchThatIsPartlyInTheScopeIsWithheld) {
  auto narrower = scope_of(kCaseA, 2);
  narrower.evidence_ranges = {
      {.first_evidence_id = ids_of(1)[2], .last_evidence_id = ids_of(3).back()}};
  register_scope(narrower);
  const auto bundle = read(expect_exported(request()));
  auto expected = as_set(ids_of(3));
  expected.insert(ids_of(1)[2]);
  EXPECT_EQ(bundle.evidence_ids(), expected);
  EXPECT_EQ(bundle.withheld("partly_outside_export"), withheld_batches({1}));
  EXPECT_EQ(bundle.lines("source-records.jsonl").size(), 1U);
  EXPECT_EQ(bundle.shown_as("evidence-ledger.jsonl", "gap_detected").size(), 1U)
      << "the source of an exported record has a gap";
  expect_no_trace(bundle, {5});
}

TEST_F(ExportTest, ADisposedOriginalIsWithheldAndItsTombstoneShown) {
  set_period(1);
  dispose(3);
  const auto bundle = read(expect_exported(request()));
  EXPECT_EQ(bundle.withheld("original_disposed"), withheld_batches({3}));
  EXPECT_EQ(bundle.evidence_ids(), ids_of_all({1, 3, 5}));
  EXPECT_EQ(bundle.lines("source-records.jsonl").size(), 2U);
  EXPECT_TRUE(bundle.unproven().empty());
  const auto tombstones = bundle.shown_as("evidence-ledger.jsonl", "disposition_tombstone");
  ASSERT_EQ(tombstones.size(), 1U);
  EXPECT_EQ(text(tombstones.front(), "batch_id"), SimulatedSource::batch_id(3));
  EXPECT_EQ(bundle.shown_as("custody-ledger.jsonl", "disposition").size(), 1U);
}

/// The reason of a disposition can speak of the whole batch, and a part of it is not in the case.
TEST_F(ExportTest, TheDispositionOfABatchThatIsPartlyOutsideIsNotShown) {
  auto narrower = scope_of(kCaseA, 2);
  narrower.evidence_ranges = {
      {.first_evidence_id = ids_of(1)[2], .last_evidence_id = ids_of(3).back()}};
  register_scope(narrower);
  set_period(1);
  dispose(1);
  dispose(3);
  const auto bundle = read(expect_exported(request()));
  EXPECT_EQ(bundle.withheld("original_disposed"), withheld_batches({1, 3}));
  const auto shown = bundle.shown_as("custody-ledger.jsonl", "disposition");
  ASSERT_EQ(shown.size(), 1U);
  EXPECT_EQ(*shown.front().find("object_hashes")->if_array()->front().if_string(),
            ledger().batch(SimulatedSource::batch_id(3))->acquired.hash.to_string());
}

TEST_F(ExportTest, ADispositionNamesTheBundlesThatHaveTheOriginal) {
  const auto full = expect_exported(request());
  static_cast<void>(expect_exported(request(ExportMode::redacted)));
  set_period(1);
  dispose(1);
  const auto tombstones = entries("disposition_tombstone");
  ASSERT_EQ(tombstones.size(), 1U);
  const auto& exports = *tombstones.front().find("remaining")->find("export_ids")->if_array();
  ASSERT_EQ(exports.size(), 1U) << "the redacted one has no original";
  EXPECT_EQ(*exports.front().if_string(), full.export_id);
}

/// Nothing random is in the bytes of an unsigned batch, so their hash would let a reader confirm a
/// guess of what they said.
TEST_F(ExportTest, TheHashOfAnUnsignedBatchIsShownOnlyWithItsBytes) {
  SimulatedSource plain({.source_id = "col-1", .epoch = 3});
  plain.produce(4);
  expect_accepted(plain, plain.unsigned_batch(1, 3, 20));
  register_scope(scope_of("case_01j0000000e008000000000020", 1, {"col-1"}));
  const auto& batch = *ledger().batch(SimulatedSource::batch_id(20));
  const auto hash = batch.acquired.hash.to_string();
  auto wanted = request();
  wanted.case_id = "case_01j0000000e008000000000020";

  const auto full = read(expect_exported(wanted));
  EXPECT_TRUE(full.mentions(hash));
  EXPECT_EQ(full.shown_as("evidence-ledger.jsonl", "batch_accepted").size(), 1U);
  EXPECT_EQ(full.shown_as("custody-ledger.jsonl", "acquisition").size(), 1U);
  EXPECT_FALSE(full.has("batch-manifests.jsonl"));
  EXPECT_FALSE(full.has("inclusion-proofs.jsonl"));

  auto redacted = request(ExportMode::redacted);
  redacted.case_id = wanted.case_id;
  auto one = request(ExportMode::full, {ids_of(20)[1]});
  one.case_id = wanted.case_id;
  for (const auto& careful : {redacted, one}) {
    const auto bundle = read(expect_exported(careful));
    EXPECT_FALSE(bundle.mentions(hash));
    EXPECT_FALSE(bundle.mentions(evidence::to_hex(batch.acquired.hash.bytes)));
    EXPECT_TRUE(bundle.shown_as("evidence-ledger.jsonl", "batch_accepted").empty());
    EXPECT_TRUE(bundle.shown_as("custody-ledger.jsonl", "acquisition").empty());
    EXPECT_EQ(bundle.shown_as("evidence-ledger.jsonl", "batch_commit").size(), 1U);
  }
}

TEST_F(ExportTest, ACaseWithoutRecordsHasABundleToo) {
  register_scope(scope_of("case_01j0000000e008000000000021", 1, {"src-unknown"}));
  auto wanted = request();
  wanted.case_id = "case_01j0000000e008000000000021";
  const auto outcome = expect_exported(wanted);
  EXPECT_EQ(outcome.evidence_count, 0U);
  const auto bundle = read(outcome);
  EXPECT_TRUE(bundle.envelopes().empty());
  EXPECT_FALSE(bundle.has("envelopes.jsonl"));
  expect_no_trace(bundle, {1, 2, 3, 4, 5});
  wanted = request(ExportMode::redacted);
  wanted.case_id = "case_01j0000000e008000000000021";
  static_cast<void>(read(expect_exported(wanted)));
  EXPECT_TRUE(custody("derivative_creation").empty()) << "nothing was derived";
}

TEST_F(ExportTest, AVaultWithoutEvidenceHasNothingToExport) {
  build(testing::init_request());
  scopes_.clear();
  register_scope(scope_of());
  const auto outcome = run(request());
  ASSERT_TRUE(outcome) << why(outcome);
  EXPECT_EQ(outcome.value().refusal, "not_found");
}

// ---- Checkpoints -----------------------------------------------------------------------------

TEST_F(ExportTest, WhatNoCheckpointCoversGetsOneFirst) {
  EXPECT_TRUE(entries("checkpoint_written").empty());
  static_cast<void>(read(expect_exported(request())));
  EXPECT_EQ(entries("checkpoint_written").size(), 1U);
  const auto second = read(expect_exported(request()));
  EXPECT_EQ(entries("checkpoint_written").size(), 1U) << "nothing was added since";
  EXPECT_EQ(second.shown_as("custody-ledger.jsonl", "export").size(), 2U) << "the first export";

  sources_->advance(10);
  expect_accepted(first_, first_.batch(9, 10, 7));
  auto late = scope_of("case_01j0000000e008000000000022");
  late.ingest_from_utc = sources_->clock.now_utc();
  register_scope(late);
  auto of_late_case = request();
  of_late_case.case_id = late.case_id;
  const auto third = read(expect_exported(of_late_case));
  EXPECT_EQ(entries("checkpoint_written").size(), 2U);
  EXPECT_EQ(third.evidence_ids(), ids_of_all({7}));
  EXPECT_GT(third.manifest().evidence_excerpt.after.position, 0U) << "from the first checkpoint";
  EXPECT_GT(third.manifest().custody_excerpt.after.position, 0U);
  EXPECT_EQ(third.lines("checkpoints.jsonl").size(), 2U);
  expect_no_trace(third, {1, 2, 3, 4, 5});
}

/// Checkpoints that came after the first record of the case do not shorten its excerpts.
TEST_F(ExportTest, TheExcerptsBeginBeforeTheFirstRecordOfTheCase) {
  for (std::uint32_t round = 0; round < 3; ++round) {
    ASSERT_TRUE(ingestor_->checkpoint(true));
    sources_->advance(10);
    const auto first = std::uint64_t{9} + (std::uint64_t{round} * 2);
    expect_accepted(first_, first_.batch(first, first + 1, 7 + round));
  }
  const auto bundle = read(expect_exported(request()));
  ASSERT_EQ(bundle.lines("checkpoints.jsonl").size(), 4U);
  EXPECT_EQ(bundle.manifest().evidence_excerpt.after.position, 0U);
  EXPECT_EQ(bundle.manifest().custody_excerpt.after.position, 0U);
  EXPECT_EQ(bundle.shown_as("evidence-ledger.jsonl", "batch_commit").size(), 6U);
  EXPECT_EQ(bundle.shown_as("custody-ledger.jsonl", "acquisition").size(), 6U);
}

/// For information: whoever checks the bundle takes the keys they trust from somewhere else.
TEST_F(ExportTest, TheKeysOfTheCollectorsAreNamed) {
  std::set<std::string> named;
  for (const auto& key : read(expect_exported(request())).lines("key-records.jsonl")) {
    named.insert(text(key, "key_id"));
  }
  const auto id_of = [](std::string_view label) {
    const auto key = evidence::testing::test_key(label).public_key().value();
    return evidence::derive_key_id("ed25519", key).value();
  };
  EXPECT_TRUE(named.contains(id_of("key-1")));
  EXPECT_FALSE(named.contains(id_of("key-2"))) << "it signed nothing in this case";
}

/// A member that a later contract adds never leaves the vault by accident.
TEST_F(ExportTest, WhatThePolicyDoesNotNameIsLeftOut) {
  const auto redaction = ExportRedaction::create();
  ASSERT_TRUE(redaction) << why(redaction);
  auto envelope = stored_envelopes({1}).front();
  auto metadata = *envelope.find("metadata");
  metadata.set("later_member", "192.0.2.7");
  metadata.set("later_object", JsonValue::object({{"address", "192.0.2.8"}}));
  envelope.set("metadata", std::move(metadata));
  const auto derived = redaction.value().derive(envelope, ids_of(1).front());
  ASSERT_TRUE(derived) << why(derived);
  EXPECT_EQ(evidence::canonicalize(derived.value()).value().find("192.0.2."), std::string::npos);
}

TEST_F(ExportTest, WithoutAnAnchorNothingLeaves) {
  files_->set_fault_plan([](std::size_t, const Operation& operation) {
    return Fault{.kind = operation.path.starts_with("/lab/anchors") ? Fault::Kind::fail
                                                                    : Fault::Kind::none};
  });
  const auto wanted = request();
  const auto outcome = run(wanted);
  files_->set_fault_plan(nullptr);
  ASSERT_FALSE(outcome);
  EXPECT_EQ(outcome.error().code, VaultErrorCode::anchor_failed);
  EXPECT_TRUE(files_->files_under(wanted.directory).empty());
  EXPECT_TRUE(custody("export").empty());
}

// ---- Refusals --------------------------------------------------------------------------------

struct RefusedExport {
  std::string name;
  std::string code;
};

class RefusedExportTest : public ExportTest, public ::testing::WithParamInterface<RefusedExport> {
 protected:
  [[nodiscard]] ExportRequest prepare(std::string_view name) {
    auto wanted = request();
    if (name == "UnknownCase") {
      wanted.case_id = "case_01j0000000e008000000000077";
    } else if (name == "CaseOfAnotherTenant") {
      wanted.case_id = kOtherCase;
    } else if (name == "RecordOfAnotherCase") {
      wanted.evidence_ids = {ids_of(1)[0], ids_of(2)[0]};
    } else if (name == "RecordOfAnotherTenant") {
      wanted.evidence_ids = {ids_of(6, kTenantB)[0]};
    } else if (name == "UnknownRecord") {
      wanted.evidence_ids = {"evd_7zzzzzzzzzzzzzzzzzzzzzzzzz"};
    } else if (name == "RevokedCase") {
      auto revoked = scope_of(kCaseA, 2);
      revoked.status = evidence::access::CaseStatus::revoked;
      register_scope(revoked);
    } else if (name == "CaseWithAConflict") {
      const auto other = scope_of(kCaseA, 1, {"src-a", "src-b"});
      EXPECT_EQ(ask(registration(other)).code(), "scope_conflict");
    } else if (name == "TooLarge") {
      limits_.bundle_bytes = 20'000;
    }
    return wanted;
  }
};

TEST_P(RefusedExportTest, IsRecordedAndReleasesNothing) {
  const auto wanted = prepare(GetParam().name);
  const auto before = custody("export").size();
  const auto outcome = run(wanted);
  ASSERT_TRUE(outcome) << why(outcome);
  EXPECT_EQ(outcome.value().refusal, GetParam().code);
  EXPECT_FALSE(files_->status(wanted.directory).value().exists);
  EXPECT_TRUE(custody("derivative_creation").empty());
  if (GetParam().code == "case_not_registered") {
    EXPECT_EQ(outcome.value().custody_id, "");
    EXPECT_EQ(custody("export").size(), before);
    const auto refused = rejected("access");
    ASSERT_EQ(refused.size(), 1U);
    EXPECT_EQ(text(refused.front(), "reason"), "case_not_registered");
    EXPECT_TRUE(rejected("access", kTenantB).empty()) << "the other tenant learns nothing";
    return;
  }
  const auto records = custody("export");
  ASSERT_EQ(records.size(), before + 1);
  const auto& record = records.back();
  EXPECT_EQ(text(record, "custody_id"), outcome.value().custody_id);
  EXPECT_EQ(text(record, "phase"), "release_refused");
  EXPECT_EQ(text(record, "outcome_code"), GetParam().code);
  EXPECT_TRUE(record.find("details")->find("manifest_hash")->is_null());
  EXPECT_TRUE(record.find("evidence_count")->is_null());
  EXPECT_TRUE(record.find("object_hashes")->if_array()->empty());
}

INSTANTIATE_TEST_SUITE_P(
    Every, RefusedExportTest,
    ::testing::Values(RefusedExport{.name = "UnknownCase", .code = "case_not_registered"},
                      RefusedExport{.name = "CaseOfAnotherTenant", .code = "case_not_registered"},
                      RefusedExport{.name = "RecordOfAnotherCase", .code = "not_found"},
                      RefusedExport{.name = "RecordOfAnotherTenant", .code = "not_found"},
                      RefusedExport{.name = "UnknownRecord", .code = "not_found"},
                      RefusedExport{.name = "RevokedCase", .code = "scope_revoked"},
                      RefusedExport{.name = "CaseWithAConflict", .code = "scope_conflict"},
                      RefusedExport{.name = "TooLarge", .code = "limit_exceeded"}),
    [](const auto& parameter) { return parameter.param.name; });

TEST_F(ExportTest, TheLimitIsTheSizeOfTheBundle) {
  const auto bundle = read(expect_exported(request()));
  std::uint64_t bytes = 0;
  for (const auto& file : bundle.manifest().files) {
    bytes += file.bytes;
  }
  // The next bundle holds the records of this export and of the one it is.
  limits_.bundle_bytes = 2 * bytes;
  static_cast<void>(read(expect_exported(request())));
  for (const auto part : {1U, 2U, 3U, 4U, 5U, 6U, 7U}) {
    limits_.bundle_bytes = bytes * part / 8;
    EXPECT_EQ(run(request()).value().refusal, "limit_exceeded") << part;
  }
}

TEST_F(ExportTest, AnIncompleteRequestIsNoExport) {
  const auto records = custody().size();
  auto no_reason = request();
  no_reason.reason = "";
  auto bad_reason = request();
  bad_reason.reason = "two\nlines";
  auto bad_case = request();
  bad_case.case_id = "case-1";
  auto bad_approval = request();
  bad_approval.approval_id = "yes";
  auto bad_record = request(ExportMode::full, {"evd_1"});
  for (const auto& wrong : {no_reason, bad_reason, bad_case, bad_approval, bad_record}) {
    const auto outcome = run(wrong);
    ASSERT_FALSE(outcome);
    EXPECT_EQ(outcome.error().code, VaultErrorCode::invalid_argument);
    EXPECT_FALSE(files_->status(wrong.directory).value().exists);
  }
  EXPECT_EQ(custody().size(), records);
}

TEST_F(ExportTest, SomePlacesAreNotForBundles) {
  ASSERT_TRUE(files_->create_directory("/lab/repository"));
  ASSERT_TRUE(files_->create_directory("/lab/repository/.git"));
  ASSERT_TRUE(files_->create_directory("/lab/repository/build"));
  ASSERT_TRUE(files_->create_directory("/lab/there"));
  const std::vector<std::pair<std::string, VaultErrorCode>> places{
      {"bundle", VaultErrorCode::invalid_argument},
      {"/lab/none/bundle", VaultErrorCode::not_found},
      {"/lab/there", VaultErrorCode::already_exists},
      {"/lab/repository/bundle", VaultErrorCode::unsafe_path},
      {"/lab/repository/build/bundle", VaultErrorCode::unsafe_path},
      {testing::kRoot + "/bundle", VaultErrorCode::unsafe_path},
      {testing::kRoot + "/tenants/bundle", VaultErrorCode::unsafe_path},
      {"/lab/keys/bundle", VaultErrorCode::unsafe_path},
      {"/lab/anchors/bundle", VaultErrorCode::unsafe_path}};
  const auto records = custody().size();
  for (const auto& [place, code] : places) {
    auto wanted = request();
    wanted.directory = place;
    const auto outcome = run(wanted);
    ASSERT_FALSE(outcome) << place;
    EXPECT_EQ(outcome.error().code, code) << place;
  }
  EXPECT_EQ(custody().size(), records);
}

// ---- The release -----------------------------------------------------------------------------

TEST_F(ExportTest, TheRecordComesBeforeTheBundle) {
  files_->clear_operations();
  auto wanted = request();
  wanted.approval_id = kApproval;
  const auto outcome = expect_exported(wanted);
  std::optional<std::size_t> custody_synced;
  std::optional<std::size_t> first_write;
  std::optional<std::size_t> manifest_published;
  std::size_t last_other_write = 0;
  std::vector<std::string> durable_names;
  const auto& operations = files_->operations();
  for (std::size_t index = 0; index < operations.size(); ++index) {
    const auto& [kind, path, bytes] = operations[index];
    if (path.starts_with(wanted.directory)) {
      first_write = first_write.value_or(index);
      if (kind == OperationKind::publish) {
        manifest_published = index;
      } else if (kind == OperationKind::append && !manifest_published.has_value()) {
        last_other_write = index;
      } else if (kind == OperationKind::sync_directory && !manifest_published.has_value() &&
                 last_other_write > 0) {
        durable_names.push_back(path);
      }
    } else if (!first_write.has_value() && kind == OperationKind::sync_file &&
               path.starts_with(layout().custody)) {
      custody_synced = index;
    }
  }
  ASSERT_TRUE(custody_synced.has_value());
  ASSERT_TRUE(first_write.has_value());
  ASSERT_TRUE(manifest_published.has_value());
  EXPECT_LT(*custody_synced, *first_write);
  EXPECT_LT(last_other_write, *manifest_published);
  EXPECT_TRUE(std::ranges::find(durable_names, wanted.directory) != durable_names.end())
      << "whoever sees a manifest sees every file it names";

  const auto records = outcomes_of(outcome.export_id);
  ASSERT_EQ(records.size(), 2U);
  EXPECT_EQ(text(records[0], "custody_id"), outcome.custody_id);
  EXPECT_EQ(text(records[0], "phase"), "release_attempted");
  EXPECT_EQ(text(records[0], "reason"), "for the analyst");
  EXPECT_EQ(text(records[0], "approval_id"), kApproval);
  EXPECT_EQ(*records[0].find("evidence_count")->if_integer(), 7);
  EXPECT_EQ(records[0].find("object_hashes")->if_array()->size(), 3U);
  EXPECT_EQ(text(*records[0].find("details"), "manifest_hash"), outcome.manifest_hash.to_string());
  EXPECT_EQ(text(records[1], "phase"), "release_completed");
  EXPECT_EQ(text(records[1], "outcome_code"), "ok");
  EXPECT_EQ(read(outcome).manifest().approval_id, kApproval);

  // When it returns, a loss of power takes nothing of it.
  restart_on(files_->after_power_loss());
  static_cast<void>(read(outcome));
}

TEST_F(ExportTest, AFailedWriteIsRecordedAsOne) {
  const auto operations_of = [&](const std::string& directory) {
    return static_cast<std::size_t>(
        std::ranges::count_if(files_->operations(), [&directory](const Operation& operation) {
          return operation.path.starts_with(directory);
        }));
  };
  files_->clear_operations();
  const auto complete = expect_exported(request());
  const auto writes = operations_of(complete.directory);
  ASSERT_GE(writes, 20U);
  for (std::size_t stop = 0; stop < writes; ++stop) {
    SCOPED_TRACE("write " + std::to_string(stop));
    const auto wanted = request();
    std::size_t number = 0;
    files_->set_fault_plan([&](std::size_t, const Operation& operation) {
      const bool here =
          operation.path.starts_with(wanted.directory + "/") || operation.path == wanted.directory;
      return Fault{.kind = here && number++ == stop ? Fault::Kind::fail : Fault::Kind::none,
                   .error = VaultErrorCode::out_of_space,
                   .partial_bytes = operation.bytes / 2};
    });
    const auto outcome = run(wanted);
    files_->set_fault_plan(nullptr);
    ASSERT_FALSE(outcome);
    EXPECT_EQ(outcome.error().code, VaultErrorCode::out_of_space);
    EXPECT_NE(outcome.error().detail.find(wanted.directory), std::string::npos);
    const auto last = custody("export").back();
    EXPECT_EQ(text(last, "phase"), "release_failed");
    EXPECT_EQ(text(last, "outcome_code"), "out_of_space");
    EXPECT_TRUE(store().custody().state().open_releases().empty());
    if (HasFailure()) {
      return;
    }
  }
  static_cast<void>(read(expect_exported(request())));
}

struct StoppedExport {
  std::string name;
  /// Unset: the process died. Otherwise the power failed, with this many unflushed bytes left.
  std::optional<std::size_t> torn;
};
class StoppedExportTest : public ExportTest, public ::testing::WithParamInterface<StoppedExport> {};

/// A stop at any operation leaves a bundle only after its record, and a bundle with a manifest is
/// whole. What nobody can say any more is recorded as that.
TEST_P(StoppedExportTest, LeavesNoBundleWithoutItsRecord) {
  static_cast<void>(expect_exported(request(ExportMode::redacted)));  // Writes the checkpoint.
  const auto base = files_->after_process_death();
  const auto wanted = request();
  restart_on(base->after_process_death());
  files_->clear_operations();
  static_cast<void>(expect_exported(wanted));
  const auto operations = files_->operations().size();
  std::set<std::string> ends;
  for (std::size_t stop = 0; stop <= operations; ++stop) {
    SCOPED_TRACE("operation " + std::to_string(stop));
    restart_on(base->after_process_death());
    std::size_t number = 0;
    files_->set_fault_plan([&](std::size_t, const Operation& operation) {
      return Fault{.kind = number++ == stop ? Fault::Kind::crash : Fault::Kind::none,
                   .partial_bytes = operation.bytes / 2};
    });
    bool answered = false;
    try {
      answered = static_cast<bool>(run(wanted));
    } catch (const SimulatedCrash&) {
      answered = false;
    }
    restart_on(GetParam().torn.has_value() ? files_->after_power_loss(*GetParam().torn)
                                           : files_->after_process_death());
    ASSERT_TRUE(ingestor_->blocked().empty());
    const auto& exports = store().custody().state().exports();
    const auto left = files_->files_under(wanted.directory);
    EXPECT_TRUE(exports.size() == 2 || (left.empty() && !answered));
    const bool complete =
        std::ranges::find(left, wanted.directory + "/export-manifest.json") != left.end();
    EXPECT_TRUE(complete || !answered);
    if (complete) {
      static_cast<void>(read(wanted.directory));
    }
    sources_->advance(kReleaseDeadlineSeconds + 1);
    ASSERT_TRUE(ingestor_->close_releases());
    EXPECT_TRUE(store().custody().state().open_releases().empty());
    const auto last = custody("export").back();
    ends.insert(exports.size() == 2 ? text(last, "phase") : "no record");
    if (HasFailure()) {
      return;
    }
  }
  EXPECT_EQ(ends,
            (std::set<std::string>{"no record", "outcome_indeterminate", "release_completed"}));
}

INSTANTIATE_TEST_SUITE_P(Recovery, StoppedExportTest,
                         ::testing::Values(StoppedExport{.name = "Process", .torn = std::nullopt},
                                           StoppedExport{.name = "Power", .torn = 0},
                                           StoppedExport{.name = "PowerWithSomeBytes",
                                                         .torn = 300}),
                         [](const auto& parameter) { return parameter.param.name; });

// ---- Parts -----------------------------------------------------------------------------------

TEST(MerklePathsTest, AreTheProofsOfTheBatch) {
  std::vector<evidence::Sha256Digest> hashes;
  for (std::uint64_t size = 1; size <= 40; ++size) {
    hashes.push_back(
        evidence::tagged_hash(evidence::HashTag::raw_object, std::to_string(size)).value());
    const auto paths = MerklePaths::build(hashes);
    ASSERT_TRUE(paths);
    const auto root = evidence::merkle_root(hashes).value();
    for (std::uint64_t leaf = 0; leaf < size; ++leaf) {
      const auto proof = paths.value().proof(leaf);
      EXPECT_EQ(proof, evidence::inclusion_proof(hashes, leaf).value()) << leaf << " of " << size;
      EXPECT_TRUE(evidence::verify_inclusion(hashes[leaf], proof, root).value());
    }
  }
}

}  // namespace
}  // namespace agentforge::forensics
