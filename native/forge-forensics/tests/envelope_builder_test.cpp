#include "agentforge/forensics/envelope_builder.hpp"

#include <array>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>

#include <gtest/gtest.h>

#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "contract_files.hpp"
#include "simulated_source.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::contract;
using testing::SimulatedSource;
using testing::why;

[[nodiscard]] std::string text(const JsonValue& object, std::string_view name) {
  const auto* member = object.find(name);
  const auto* value = member == nullptr ? nullptr : member->if_string();
  return value == nullptr ? "" : *value;
}

[[nodiscard]] JsonValue build(const evidence::SourceRecord& record,
                              const std::optional<evidence::SignedManifest>& manifest) {
  const BatchFacts facts{.tenant_id = std::string(testing::kTenantA),
                         .collector_id = "col-1",
                         .manifest = manifest,
                         .batch_id = SimulatedSource::batch_id(1),
                         .ingest_authentication = std::string(kAuthenticatedByMtls),
                         .ingest_time = evidence::testing::utc("2026-03-01T12:00:00Z")};
  const auto built = build_envelope(facts, record, evidence::source_record_hash(record).value(),
                                    "evd_01j0000000e008000000000001", 0);
  EXPECT_TRUE(built) << why(built);
  return built ? built.value() : JsonValue();
}

// The envelopes of the evidence contract were made by another program from the same records. This
// builder must agree with them wherever both say something about the record.
TEST(EnvelopeBuilderTest, AgreesWithTheContractsEnvelopes) {
  // The contract's examples state a lower class for synthetic data and leave out what the event
  // says about its workload. The vault puts everything in the class of evidence and maps it.
  // They also name a redaction policy of the vault that made them; this vault has none and passes
  // on what the event itself states.
  const std::set<std::string, std::less<>> mapped_differently{"payload_classification", "workload",
                                                              "identity_resolution_method",
                                                              "redaction_policy_version"};
  for (const std::string name : {"process", "process-unknown-time", "process-bounded-time", "file",
                                 "network", "lifecycle"}) {
    const std::string path = "fixtures/evidence/envelope/valid/" + name;
    const auto golden = contract(path + ".envelope.json");
    const auto record = evidence::decode_source_record(contract(path + ".record.json"));
    const auto manifest = evidence::decode_signed_manifest(contract(path + ".manifest.json"));
    ASSERT_TRUE(record) << name;
    ASSERT_TRUE(manifest) << name;
    const BatchFacts facts{
        .tenant_id = text(golden, "tenant_id"),
        .collector_id = text(golden, "collector_id"),
        .manifest = manifest.value(),
        .batch_id = manifest.value().manifest.batch_id,
        .ingest_authentication = text(golden, "ingest_authentication"),
        .ingest_time = evidence::parse_utc(text(golden, "ingest_time_utc")).value()};
    const auto built =
        build_envelope(facts, record.value(), evidence::source_record_hash(record.value()).value(),
                       text(golden, "evidence_id"), 0);
    ASSERT_TRUE(built) << name << ": " << why(built);
    ASSERT_EQ(built.value().if_object()->size(), golden.if_object()->size()) << name;
    for (const auto& member : *golden.if_object()) {
      const auto* mine = built.value().find(member.name);
      ASSERT_NE(mine, nullptr) << name << ": " << member.name;
      if (!mapped_differently.contains(member.name)) {
        EXPECT_EQ(*mine, member.value) << name << ": " << member.name;
      }
    }
  }
}

TEST(EnvelopeBuilderTest, TheWorkloadIsWhatTheEventStates) {
  const auto golden = contract("fixtures/evidence/envelope/valid/process.record.json");
  const auto record = evidence::decode_source_record(golden).value();
  const auto envelope = build(record, std::nullopt);
  const auto* workload = envelope.find("workload");
  ASSERT_NE(workload->if_object(), nullptr);
  EXPECT_EQ(text(*workload, "type"), "synthetic_test");
  EXPECT_EQ(text(*workload, "id"), "wl-synthetic-0001");
  EXPECT_EQ(text(*workload, "cgroup_id"), "4242");
  EXPECT_EQ(*workload->find("container_id"), JsonValue());
  EXPECT_EQ(*workload->find("pid"), JsonValue(4100));
  EXPECT_EQ(text(*workload, "process_start_time"), "1000000000");
  EXPECT_EQ(text(envelope, "identity_resolution_method"), "static_cgroup_map");
}

TEST(EnvelopeBuilderTest, WithoutASignatureNothingIsCalledVerified) {
  SimulatedSource source;
  source.produce(2);
  auto record = source.records().back();
  record.predecessor_hash.reset();
  const auto envelope = build(record, std::nullopt);
  EXPECT_EQ(text(envelope, "source_authenticity"), "unverified");
  EXPECT_EQ(text(envelope, "provenance_confidence"), "unknown");
  EXPECT_EQ(text(envelope, "source_type"), "synthetic_fixture");
  for (const std::string_view name : {"signed_batch_ref", "signed_batch_leaf_index", "signature",
                                      "collector_version", "predecessor_hash"}) {
    EXPECT_EQ(*envelope.find(name), JsonValue()) << name;
  }
}

TEST(EnvelopeBuilderTest, AnUnreadableTimeIsRefusedAndNeverReplaced) {
  SimulatedSource source;
  source.produce(1);
  auto record = source.records().front();
  record.event.set("observed_time_utc", "yesterday");
  const BatchFacts facts{.tenant_id = std::string(testing::kTenantA),
                         .collector_id = "col-1",
                         .manifest = std::nullopt,
                         .batch_id = SimulatedSource::batch_id(1),
                         .ingest_time = evidence::testing::utc("2026-03-01T12:00:00Z")};
  const auto refused =
      build_envelope(facts, record, evidence::source_record_hash(record).value(), "evd_", 0);
  ASSERT_FALSE(refused);
  EXPECT_EQ(refused.error().code, VaultErrorCode::invalid_argument);
  record.event.set("observed_time_utc", nullptr);
  const auto unknown = build(record, std::nullopt);
  EXPECT_EQ(*unknown.find("observed_time_utc"), JsonValue());
  EXPECT_EQ(text(unknown, "observed_time_uncertainty_reason"), "observed_time_unknown");
}

TEST(EnvelopeBuilderTest, AnotherSourceStatesItsIdentityMembersByName) {
  evidence::SourceRecord record;
  record.ordering = {
      .source_id = "agent-a", .stream_epoch = 1, .source_sequence = 1, .boot_id = std::nullopt};
  record.salt = std::string(32, '3');
  record.event_type = "agent.tool_call";
  record.event =
      evidence::parse_json(
          R"({"run_id":"run-7","trace_id":"4bf92f3577b34da6a3ce929d0e0e4736","tool":"x"})")
          .value();
  const auto envelope = build(record, std::nullopt);
  EXPECT_EQ(text(envelope, "run_id"), "run-7");
  EXPECT_EQ(text(envelope, "trace_id"), "4bf92f3577b34da6a3ce929d0e0e4736");
  EXPECT_EQ(*envelope.find("task_id"), JsonValue());
  EXPECT_EQ(text(envelope, "clock_source"), "unknown");
  EXPECT_EQ(*envelope.find("metadata"), record.event);
}

// ---- The derived object ---------------------------------------------------------------------

class DerivedBatchTest : public ::testing::Test {
 protected:
  void SetUp() override {
    source_.produce(3);
    const auto manifest = source_.sign(source_.records(), 1);
    batch_ = {.batch_id = SimulatedSource::batch_id(1), .manifest = manifest, .records = {}};
    for (const auto& record : source_.records()) {
      batch_.records.push_back({.envelope = build(record, manifest), .record_salt = record.salt});
    }
    encoded_ = encode_derived_batch(batch_).value();
  }
  static void expect_corrupt(const std::string& bytes, std::string_view what) {
    const auto decoded = decode_derived_batch(bytes);
    ASSERT_FALSE(decoded) << what;
    EXPECT_EQ(decoded.error().code, VaultErrorCode::log_corrupt) << what;
  }

  SimulatedSource source_;
  DerivedBatch batch_;
  std::string encoded_;
};

TEST_F(DerivedBatchTest, GivesBackEveryRecordWithItsHash) {
  const auto decoded = decode_derived_batch(encoded_);
  ASSERT_TRUE(decoded) << why(decoded);
  EXPECT_EQ(decoded.value().batch_id, batch_.batch_id);
  ASSERT_TRUE(decoded.value().manifest.has_value());
  EXPECT_EQ(evidence::manifest_hash(decoded.value().manifest->manifest).value(),
            evidence::manifest_hash(batch_.manifest->manifest).value());
  ASSERT_EQ(decoded.value().records.size(), 3U);
  for (std::size_t index = 0; index < 3; ++index) {
    const auto record = source_record_of(decoded.value().records[index]);
    ASSERT_TRUE(record) << why(record);
    EXPECT_EQ(evidence::source_record_hash(record.value()).value(),
              evidence::source_record_hash(source_.records()[index]).value());
  }
}

TEST_F(DerivedBatchTest, AnythingElseIsCorrupt) {
  const auto last_line = encoded_.rfind('\n', encoded_.size() - 2) + 1;
  expect_corrupt("", "empty");
  expect_corrupt(encoded_.substr(0, encoded_.size() - 1), "no line feed at the end");
  expect_corrupt(encoded_.substr(0, last_line), "without its last line");
  expect_corrupt(encoded_ + encoded_.substr(last_line), "two last lines");
  expect_corrupt(encoded_ + "\n", "an empty line");
  expect_corrupt("{\"envelope\":{}}\n" + encoded_.substr(last_line), "a record without a salt");
  expect_corrupt("nonsense\n" + encoded_, "a line that is not JSON");
}

TEST_F(DerivedBatchTest, AnEnvelopeWithoutWhatARecordNeedsIsCorrupt) {
  auto stored = batch_.records.front();
  for (const std::string_view name :
       {"source_id", "stream_epoch", "source_sequence", "event_type", "metadata"}) {
    auto changed = stored;
    changed.envelope.set(name, nullptr);
    const auto record = source_record_of(changed);
    ASSERT_FALSE(record) << name;
    EXPECT_EQ(record.error().code, VaultErrorCode::log_corrupt) << name;
  }
}

}  // namespace
}  // namespace agentforge::forensics
