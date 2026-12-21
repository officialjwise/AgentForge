// Source records, record and manifest chains, batch manifests, checkpoints and envelope checks.

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/chain.hpp"
#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/testing.hpp"
#include "test_support.hpp"

namespace agentforge::evidence {
namespace {

using Status = VerificationStatus;
using test::has_item;

constexpr std::string_view kKey = "collector-a";
constexpr std::string_view kCheckpointKey = "vault-a";
constexpr std::string_view kNow = "2026-06-01T00:00:00Z";

KeyRegistry batch_trust() {
  return test::registry_of({test::test_key_record(kKey, KeyPurpose::batch_signing)});
}

// ---- Source records -------------------------------------------------------------------------

TEST(SourceRecord, ChainLinksEachRecordToThePreviousHash) {
  const auto records = test::make_chain("sensor-1", 1, 3);
  EXPECT_FALSE(records[0].predecessor_hash.has_value());
  EXPECT_EQ(*records[1].predecessor_hash, source_record_hash(records[0]).value());
  EXPECT_EQ(*records[2].predecessor_hash, source_record_hash(records[1]).value());
  EXPECT_NE(records[0].salt, records[1].salt);
}

TEST(SourceRecord, JsonRoundTripPreservesTheHash) {
  const auto record = test::make_chain("sensor-1", 1, 2)[1];
  const auto text = canonical_source_record(record).value();
  const auto decoded = decode_source_record(parse_json(text).value()).value();
  EXPECT_EQ(source_record_hash(decoded).value(), source_record_hash(record).value());
  EXPECT_EQ(canonical_source_record(decoded).value(), text);
}

TEST(SourceRecord, HashCoversEveryField) {
  const auto base = test::make_chain("sensor-1", 1, 2)[1];
  const auto original = source_record_hash(base).value();
  auto changed = base;
  changed.salt[0] = changed.salt[0] == '0' ? '1' : '0';
  EXPECT_NE(source_record_hash(changed).value(), original);
  changed = base;
  changed.ordering.source_sequence = 3;
  EXPECT_NE(source_record_hash(changed).value(), original);
  changed = base;
  changed.ordering.stream_epoch = 2;
  EXPECT_NE(source_record_hash(changed).value(), original);
  changed = base;
  changed.event.set("lifecycle", "exit");
  EXPECT_NE(source_record_hash(changed).value(), original);
  changed = base;
  changed.ordering.boot_id = std::nullopt;
  EXPECT_NE(source_record_hash(changed).value(), original);
}

TEST(SourceRecord, RejectsInvalidRecords) {
  const auto base = test::make_chain("sensor-1", 1, 1)[0];
  const auto code = [](const SourceRecord& record) {
    return source_record_hash(record).error().code;
  };
  auto bad = base;
  bad.ordering.source_sequence = 0;
  EXPECT_EQ(code(bad), ErrorCode::invalid_record);
  bad = base;
  bad.ordering.source_id = "has space";
  EXPECT_EQ(code(bad), ErrorCode::invalid_record);
  bad = base;
  bad.ordering.boot_id = "6F1C3C2E-1D2B-4C47-9A39-0D6B8F0C2A11";
  EXPECT_EQ(code(bad), ErrorCode::invalid_record);
  bad = base;
  bad.salt = "abc";
  EXPECT_EQ(code(bad), ErrorCode::invalid_record);
  bad = base;
  bad.event_type = "process";  // needs at least two dotted parts
  EXPECT_EQ(code(bad), ErrorCode::invalid_record);
  bad = base;
  bad.event = JsonValue::array({});
  EXPECT_EQ(code(bad), ErrorCode::invalid_record);
}

TEST(SourceRecord, ATenantMemberAtAnyDepthIsForbidden) {
  const auto base = test::make_chain("sensor-1", 1, 1)[0];
  auto top = base;
  top.event.set("tenant_id", "tnt_x");
  EXPECT_EQ(source_record_hash(top).error().code, ErrorCode::tenant_field_forbidden);
  auto nested = base;
  nested.event.set(
      "list",
      JsonValue::array({JsonValue::object({{"inner", JsonValue::object({{"tenant", 1}})}})}));
  EXPECT_EQ(source_record_hash(nested).error().code, ErrorCode::tenant_field_forbidden);
  auto similar = base;
  similar.event.set("tenant_hint", "allowed: only tenant and tenant_id are reserved");
  EXPECT_TRUE(source_record_hash(similar).has_value());
}

TEST(SourceRecord, EventTypes) {
  EXPECT_TRUE(is_valid_event_type("sensor.process"));
  EXPECT_TRUE(is_valid_event_type("sensor.file_open.v2"));
  EXPECT_FALSE(is_valid_event_type("sensor"));
  EXPECT_FALSE(is_valid_event_type("Sensor.process"));
  EXPECT_FALSE(is_valid_event_type("sensor..process"));
  EXPECT_FALSE(is_valid_event_type("sensor.process."));
  EXPECT_FALSE(is_valid_event_type(""));
}

TEST(SourceRecord, BuilderRejectsNonIncreasingSequencesAndFailedRandomness) {
  testing::DeterministicRandom random("builder");
  RecordChainBuilder builder("sensor-1", 1, std::nullopt);
  ASSERT_TRUE(builder.append(5, "sensor.process", test::process_event(5), random).has_value());
  EXPECT_FALSE(builder.append(5, "sensor.process", test::process_event(5), random).has_value());
  testing::FailingRandom failing;
  EXPECT_EQ(builder.append(6, "sensor.process", test::process_event(6), failing).error().code,
            ErrorCode::randomness_unavailable);
}

// ---- Record chains ---------------------------------------------------------------------------

TEST(RecordChain, IntactChainVerifies) {
  const auto records = test::make_chain("sensor-1", 1, 5);
  const auto items = verify_record_chains(records, {}).value();
  EXPECT_EQ(decide_verdict(items, false), Verdict::pass) << test::dump(items);
  EXPECT_TRUE(has_item(items, Status::verified, ReasonCode::first_record_of_epoch));
}

TEST(RecordChain, DetectsAlterationDeletionInsertionAndReordering) {
  const auto records = test::make_chain("sensor-1", 1, 5);

  auto altered = records;
  altered[2].event.set("lifecycle", "exit");  // record 3 changes; record 4 no longer links to it
  EXPECT_TRUE(
      has_item(verify_record_chains(altered, {}).value(), Status::failed, ReasonCode::chain_break));

  auto deleted = records;
  deleted.erase(deleted.begin() + 2);
  const auto gap = verify_record_chains(deleted, {}).value();
  EXPECT_TRUE(has_item(gap, Status::unverifiable, ReasonCode::sequence_gap_undeclared))
      << test::dump(gap);
  EXPECT_EQ(decide_verdict(gap, false), Verdict::incomplete);

  auto inserted = records;
  auto extra = records[2];
  extra.salt = std::string(32, 'a');  // a second, different record 3
  inserted.push_back(extra);
  EXPECT_TRUE(has_item(verify_record_chains(inserted, {}).value(), Status::failed,
                       ReasonCode::equivocation));

  auto reordered = records;
  std::swap(reordered[1], reordered[3]);  // order of supply does not matter: sequences do
  EXPECT_EQ(decide_verdict(verify_record_chains(reordered, {}).value(), false), Verdict::pass);

  auto renumbered = records;
  renumbered[3].ordering.source_sequence = 3;  // two claim sequence 3, nothing claims 4
  const auto renumbered_items = verify_record_chains(renumbered, {}).value();
  EXPECT_EQ(decide_verdict(renumbered_items, false), Verdict::fail);
}

TEST(RecordChain, DuplicatesAreWarningsNotFailures) {
  auto records = test::make_chain("sensor-1", 1, 3);
  records.push_back(records[1]);
  const auto items = verify_record_chains(records, {}).value();
  EXPECT_TRUE(has_item(items, Status::warning, ReasonCode::duplicate));
  EXPECT_EQ(decide_verdict(items, false), Verdict::incomplete);
  EXPECT_EQ(decide_verdict(items, true), Verdict::pass);
}

TEST(RecordChain, DeclaredLossesTurnGapsIntoWarnings) {
  // Sequence 3 is a loss marker declaring 4 to 5 lost; 6 follows and chains to 3.
  testing::DeterministicRandom random("loss");
  RecordChainBuilder builder("sensor-1", 1, std::string(test::kBootId));
  std::vector<SourceRecord> records;
  for (std::uint64_t sequence = 1; sequence <= 2; ++sequence) {
    records.push_back(
        builder.append(sequence, "sensor.process", test::process_event(sequence), random).value());
  }
  records.push_back(
      builder
          .append(3, "sensor.lifecycle",
                  JsonValue::object({{"lifecycle_type", "loss_marker"},
                                     {"loss_marker", JsonValue::object({{"from_sequence", "4"},
                                                                        {"to_sequence", "5"}})}}),
                  random)
          .value());
  records.push_back(builder.append(6, "sensor.process", test::process_event(6), random).value());

  const auto declared = sensor_loss_ranges(records);
  ASSERT_EQ(declared.size(), 1U);
  const auto items = verify_record_chains(records, declared).value();
  EXPECT_TRUE(has_item(items, Status::warning, ReasonCode::sequence_gap_declared))
      << test::dump(items);
  EXPECT_FALSE(has_item(items, Status::unverifiable, ReasonCode::sequence_gap_undeclared));
  // Without the declaration the same gap is undeclared.
  EXPECT_TRUE(has_item(verify_record_chains(records, {}).value(), Status::unverifiable,
                       ReasonCode::sequence_gap_undeclared));
}

TEST(RecordChain, StreamsAreIndependent) {
  auto records = test::make_chain("sensor-1", 1, 3, "a");
  const auto other = test::make_chain("sensor-2", 1, 3, "b");
  const auto epoch2 = test::make_chain("sensor-1", 2, 2, "c");
  records.insert(records.end(), other.begin(), other.end());
  records.insert(records.end(), epoch2.begin(), epoch2.end());
  EXPECT_EQ(decide_verdict(verify_record_chains(records, {}).value(), false), Verdict::pass);
}

// ---- Batches -----------------------------------------------------------------------------------

TEST(Batch, SignedManifestVerifies) {
  const auto records = test::make_chain("sensor-1", 1, 4);
  const auto batch = test::signed_batch(records, kKey, 1);
  const auto items =
      verify_batch(batch, records, test::test_policy(), batch_trust(), test::submission_at(kNow))
          .value();
  EXPECT_EQ(decide_verdict(items, false), Verdict::pass) << test::dump(items);
  EXPECT_EQ(batch.manifest.record_count, 4);
  EXPECT_EQ(batch.manifest.last_record_hash, source_record_hash(records.back()).value());
}

TEST(Batch, DetectsChangedRecordsAndManifests) {
  const auto records = test::make_chain("sensor-1", 1, 4);
  const auto batch = test::signed_batch(records, kKey, 1);
  const auto run = [&](const SignedManifest& m, const std::vector<SourceRecord>& r) {
    return verify_batch(m, r, test::test_policy(), batch_trust(), test::submission_at(kNow))
        .value();
  };

  auto changed_record = records;
  changed_record[1].event.set("lifecycle", "exit");
  EXPECT_TRUE(has_item(run(batch, changed_record), Status::failed, ReasonCode::root_mismatch));

  auto missing = records;
  missing.pop_back();
  EXPECT_TRUE(has_item(run(batch, missing), Status::failed, ReasonCode::field_mismatch));

  auto changed_manifest = batch;
  changed_manifest.manifest.loss_marker_count = 1;
  EXPECT_TRUE(
      has_item(run(changed_manifest, records), Status::failed, ReasonCode::signature_invalid));

  auto swapped_key = batch;
  swapped_key.signature.key_id = "kid_" + std::string(64, '1');
  EXPECT_TRUE(has_item(run(swapped_key, records), Status::failed, ReasonCode::field_mismatch));
}

TEST(Batch, ManifestJsonRoundTrips) {
  const auto records = test::make_chain("sensor-1", 1, 2);
  const auto batch = test::signed_batch(records, kKey, 7);
  const auto json = signed_manifest_to_json(batch);
  const auto decoded = decode_signed_manifest(json).value();
  EXPECT_EQ(canonicalize(signed_manifest_to_json(decoded)).value(), canonicalize(json).value());
  EXPECT_EQ(manifest_hash(decoded.manifest).value(), manifest_hash(batch.manifest).value());
}

TEST(Batch, FirstManifestOfAnEpochMustSayWhereItComesFrom) {
  const auto records = test::make_chain("sensor-1", 2, 2);
  ManifestParameters parameters;
  parameters.batch_id = format_id(kBatchIdPrefix, Uuid{0x01, 0x90, 0, 0, 0, 0, 0x70, 0, 0x80, 0});
  parameters.source_type = "forge_sensor";
  parameters.key_id = "kid_" + std::string(64, 'a');
  EXPECT_EQ(build_manifest(records, parameters).error().code, ErrorCode::invalid_argument);
  parameters.previous_epoch = PreviousEpoch{2, 5, Sha256Digest{}};  // not an earlier epoch
  EXPECT_FALSE(build_manifest(records, parameters).has_value());
  parameters.previous_epoch = PreviousEpoch{1, 5, Sha256Digest{}};
  EXPECT_TRUE(build_manifest(records, parameters).has_value());
  parameters.previous_epoch_reason = std::string(kSourceStateLost);  // not both
  EXPECT_FALSE(build_manifest(records, parameters).has_value());
}

TEST(Batch, RecordInclusionIsBoundToTheSignedRecordCount) {
  const auto records = test::make_chain("sensor-1", 1, 7);
  const auto batch = test::signed_batch(records, kKey, 1);
  std::vector<Sha256Digest> hashes;
  hashes.reserve(records.size());
  for (const auto& record : records) {
    hashes.push_back(source_record_hash(record).value());
  }
  auto proof = inclusion_proof(hashes, 3).value();
  EXPECT_EQ(verify_record_in_batch(batch.manifest, hashes[3], proof, "envelope:x").value().status,
            Status::verified);
  EXPECT_EQ(verify_record_in_batch(batch.manifest, hashes[4], proof, "envelope:x").value().reason,
            ReasonCode::inclusion_invalid);
  proof.tree_size = 8;  // the shape still fits, the signed count does not
  EXPECT_EQ(verify_record_in_batch(batch.manifest, hashes[3], proof, "envelope:x").value().reason,
            ReasonCode::inclusion_invalid);
}

// ---- Manifest chains and epochs ------------------------------------------------------------

struct Stream {
  std::vector<SourceRecord> records;
  std::vector<SignedManifest> manifests;
};

// Records 1..total of one epoch in batches of `size`, chained.
Stream batched_stream(std::uint64_t epoch, std::uint64_t total, std::uint64_t size,
                      std::optional<PreviousEpoch> previous_epoch = std::nullopt) {
  Stream stream;
  stream.records = test::make_chain("sensor-1", epoch, total, "epoch" + std::to_string(epoch));
  std::optional<Sha256Digest> previous;
  for (std::uint64_t start = 0; start < total; start += size) {
    const auto count = std::min(size, total - start);
    auto key = testing::test_key(kKey);
    ManifestParameters parameters;
    Uuid uuid{0x01, 0x90, 0, 0, 0, 0, 0x70, 0, 0x80, 0};
    uuid[14] = static_cast<std::uint8_t>(epoch);
    uuid[15] = static_cast<std::uint8_t>(start);
    parameters.batch_id = format_id(kBatchIdPrefix, uuid);
    parameters.source_type = "forge_sensor";
    parameters.prev_manifest_hash = previous;
    if (!previous.has_value()) {
      if (previous_epoch.has_value()) {
        parameters.previous_epoch = previous_epoch;
      } else {
        parameters.previous_epoch_reason = std::string(kFirstEpochOfSource);
      }
    }
    parameters.key_id = derive_key_id(kAlgEd25519, key.public_key().value()).value();
    auto manifest =
        build_manifest(std::span(stream.records).subspan(start, count), std::move(parameters))
            .value();
    previous = manifest_hash(manifest).value();
    stream.manifests.push_back(sign_manifest(std::move(manifest), key).value());
  }
  return stream;
}

TEST(ManifestChain, IntactChainAndEpochLinkVerify) {
  const auto first = batched_stream(1, 9, 3);
  const auto& end = first.manifests.back().manifest;
  const auto second =
      batched_stream(2, 4, 2, PreviousEpoch{1, end.last_sequence, end.last_record_hash});
  auto manifests = first.manifests;
  manifests.insert(manifests.end(), second.manifests.begin(), second.manifests.end());
  const auto items = verify_manifest_chains(manifests, {}).value();
  EXPECT_EQ(decide_verdict(items, false), Verdict::pass) << test::dump(items);
  EXPECT_TRUE(has_item(items, Status::verified, ReasonCode::epoch_link_verified));
  EXPECT_TRUE(has_item(items, Status::verified, ReasonCode::first_epoch_declared));
}

TEST(ManifestChain, MissingMiddleBatchIsAnUndeclaredGap) {
  auto stream = batched_stream(1, 9, 3);
  stream.manifests.erase(stream.manifests.begin() + 1);
  const auto items = verify_manifest_chains(stream.manifests, {}).value();
  EXPECT_TRUE(has_item(items, Status::unverifiable, ReasonCode::sequence_gap_undeclared))
      << test::dump(items);
  EXPECT_EQ(decide_verdict(items, false), Verdict::incomplete);
}

TEST(ManifestChain, ConflictingManifestsAreEquivocation) {
  auto stream = batched_stream(1, 6, 3);
  auto other = batched_stream(1, 6, 2);  // the same range, batched differently, other salts
  auto manifests = stream.manifests;
  manifests.push_back(other.manifests[0]);
  const auto items = verify_manifest_chains(manifests, {}).value();
  EXPECT_TRUE(has_item(items, Status::failed, ReasonCode::equivocation)) << test::dump(items);
}

TEST(ManifestChain, EpochLinkMismatchAndLostState) {
  const auto first = batched_stream(1, 4, 2);
  const auto wrong = batched_stream(
      2, 2, 2, PreviousEpoch{1, 3, first.manifests.back().manifest.last_record_hash});
  auto manifests = first.manifests;
  manifests.insert(manifests.end(), wrong.manifests.begin(), wrong.manifests.end());
  EXPECT_TRUE(has_item(verify_manifest_chains(manifests, {}).value(), Status::failed,
                       ReasonCode::epoch_link_mismatch));

  const auto missing = batched_stream(3, 2, 2, PreviousEpoch{2, 9, Sha256Digest{}});
  EXPECT_TRUE(has_item(verify_manifest_chains(missing.manifests, {}).value(), Status::unverifiable,
                       ReasonCode::epoch_link_missing));
}

// ---- Checkpoints and anchors ----------------------------------------------------------------

SignedCheckpoint make_checkpoint(std::uint64_t position, std::optional<Sha256Digest> previous,
                                 std::string_view head_label) {
  auto key = testing::test_key(kCheckpointKey);
  Checkpoint checkpoint;
  checkpoint.ledger_id = "ledger-dev";
  checkpoint.position = position;
  checkpoint.head_hash = tagged_hash(HashTag::ledger_entry, head_label).value();
  checkpoint.prev_checkpoint_hash = previous;
  checkpoint.key_id = derive_key_id(kAlgEd25519, key.public_key().value()).value();
  checkpoint.alg = std::string(kAlgEd25519);
  return sign_checkpoint(std::move(checkpoint), key).value();
}

TEST(Checkpoint, ChainVerifiesAndDetectsForksAndOmissions) {
  const auto trust =
      test::registry_of({test::test_key_record(kCheckpointKey, KeyPurpose::checkpoint_signing)});
  const auto c1 = make_checkpoint(10, std::nullopt, "h10");
  const auto c2 = make_checkpoint(20, checkpoint_hash(c1.checkpoint).value(), "h20");
  const auto c3 = make_checkpoint(30, checkpoint_hash(c2.checkpoint).value(), "h30");
  const auto context = test::submission_at(kNow);

  const std::vector<SignedCheckpoint> all{c3, c1, c2};
  const auto items = verify_checkpoints(all, test::test_policy(), trust, context).value();
  EXPECT_EQ(decide_verdict(items, false), Verdict::pass) << test::dump(items);

  const std::vector<SignedCheckpoint> omitted{c1, c3};
  const auto gap = verify_checkpoints(omitted, test::test_policy(), trust, context).value();
  EXPECT_TRUE(has_item(gap, Status::unverifiable, ReasonCode::checkpoint_inconsistent))
      << test::dump(gap);
  EXPECT_FALSE(has_item(gap, Status::failed, ReasonCode::checkpoint_inconsistent));

  const auto fork = make_checkpoint(20, checkpoint_hash(c1.checkpoint).value(), "other-h20");
  const std::vector<SignedCheckpoint> forked{c1, c2, fork};
  EXPECT_TRUE(has_item(verify_checkpoints(forked, test::test_policy(), trust, context).value(),
                       Status::failed, ReasonCode::checkpoint_inconsistent));

  // A batch key cannot sign checkpoints.
  const auto batch_only =
      test::registry_of({test::test_key_record(kCheckpointKey, KeyPurpose::batch_signing)});
  const std::vector<SignedCheckpoint> one{c1};
  EXPECT_TRUE(has_item(verify_checkpoints(one, test::test_policy(), batch_only, context).value(),
                       Status::failed, ReasonCode::key_purpose_mismatch));
}

TEST(Checkpoint, JsonRoundTripsAndAnchorReceiptsAreChecked) {
  const auto c1 = make_checkpoint(10, std::nullopt, "h10");
  const auto decoded = decode_signed_checkpoint(signed_checkpoint_to_json(c1)).value();
  EXPECT_EQ(checkpoint_hash(decoded.checkpoint).value(), checkpoint_hash(c1.checkpoint).value());

  AnchorReceipt receipt{checkpoint_hash(c1.checkpoint).value(), "local_file", "x.checkpoint.json",
                        testing::utc(kNow), false};
  EXPECT_EQ(verify_anchor_receipt(receipt, c1).value().reason, ReasonCode::anchor_not_independent);
  receipt.independent = true;
  EXPECT_EQ(verify_anchor_receipt(receipt, c1).value().status, Status::verified);
  const auto other = make_checkpoint(11, std::nullopt, "h11");
  EXPECT_EQ(verify_anchor_receipt(receipt, other).value().reason, ReasonCode::anchor_mismatch);
  EXPECT_EQ(decode_anchor_receipt(anchor_receipt_to_json(receipt)).value().checkpoint_hash,
            receipt.checkpoint_hash);
  const auto proof = existence_from_receipt(receipt);
  EXPECT_TRUE(proof.independent);
  EXPECT_EQ(proof.anchored_utc, testing::utc(kNow));
}

// ---- Envelope against its source record ----------------------------------------------------

JsonValue envelope_for(const SourceRecord& record) {
  return JsonValue::object({
      {"evidence_id", "evd_01h455vb4pex5vsknk084sn02q"},
      {"content_hash", source_record_hash(record).value().to_string()},
      {"source_id", record.ordering.source_id},
      {"stream_epoch", to_decimal(record.ordering.stream_epoch)},
      {"source_sequence", to_decimal(record.ordering.source_sequence)},
      {"boot_id",
       record.ordering.boot_id.has_value() ? JsonValue(*record.ordering.boot_id) : JsonValue()},
      {"predecessor_hash", record.predecessor_hash.has_value()
                               ? JsonValue(record.predecessor_hash->to_string())
                               : JsonValue()},
      {"event_type", record.event_type},
      {"metadata", record.event},
  });
}

TEST(Envelope, ChecksAgainstItsSourceRecord) {
  const auto record = test::make_chain("sensor-1", 1, 2)[1];
  const auto envelope = envelope_for(record);
  const auto items = check_envelope_against_record(envelope, record).value();
  EXPECT_EQ(decide_verdict(items, false), Verdict::pass) << test::dump(items);

  auto wrong_sequence = envelope;
  wrong_sequence.set("source_sequence", "9");
  EXPECT_TRUE(has_item(check_envelope_against_record(wrong_sequence, record).value(),
                       Status::failed, ReasonCode::field_mismatch));
  auto wrong_hash = envelope;
  wrong_hash.set("content_hash", tagged_hash(HashTag::source_record, "x").value().to_string());
  EXPECT_TRUE(has_item(check_envelope_against_record(wrong_hash, record).value(), Status::failed,
                       ReasonCode::hash_mismatch));
  auto tenant = envelope;
  auto metadata = record.event;
  metadata.set("tenant_id", "tnt_x");
  tenant.set("metadata", metadata);
  EXPECT_TRUE(has_item(check_envelope_against_record(tenant, record).value(), Status::failed,
                       ReasonCode::malformed));
  auto incomplete = JsonValue::object({{"evidence_id", "evd_x"}});
  EXPECT_EQ(check_envelope_against_record(incomplete, record).error().code,
            ErrorCode::invalid_record);
  EXPECT_TRUE(envelope_hash(envelope).has_value());
}

// metadata is source-asserted: it must be the signed record's event, member order aside.
TEST(Envelope, MetadataMustEqualTheSignedEvent) {
  const auto record = test::make_chain("sensor-1", 1, 2)[1];
  const auto envelope = envelope_for(record);

  auto altered = envelope;
  auto metadata = record.event;
  ASSERT_TRUE(metadata.set("lifecycle", "exit"));
  ASSERT_TRUE(altered.set("metadata", metadata));
  const auto items = check_envelope_against_record(altered, record).value();
  EXPECT_TRUE(has_item(items, Status::failed, ReasonCode::field_mismatch)) << test::dump(items);
  EXPECT_EQ(decide_verdict(items, false), Verdict::fail);

  // The same members in another order are the same canonical value.
  auto reordered = envelope;
  ASSERT_TRUE(
      reordered.set("metadata", JsonValue::object({{"lifecycle", *record.event.find("lifecycle")},
                                                   {"process", *record.event.find("process")}})));
  EXPECT_EQ(decide_verdict(check_envelope_against_record(reordered, record).value(), false),
            Verdict::pass);
}

}  // namespace
}  // namespace agentforge::evidence
