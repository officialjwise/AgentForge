// Source records, record and manifest chains, batch manifests, checkpoints and envelope checks.

#include <algorithm>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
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
                      std::optional<PreviousEpoch> previous_epoch = std::nullopt,
                      std::string_view no_link_reason = kFirstEpochOfSource) {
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
        parameters.previous_epoch_reason = std::string(no_link_reason);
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

// Owner decision 1 (2026-12-21): absent data is never reported as an integrity failure. When the
// last manifest of the linked epoch has not arrived, the link names a record beyond the manifests
// supplied; that is a missing range, not a contradiction.
TEST(ManifestChain, AMissingTailOfTheLinkedEpochIsAbsentDataNotAMismatch) {
  const auto first = batched_stream(1, 6, 2);  // manifests over 1-2, 3-4 and 5-6
  const auto& end = first.manifests.back().manifest;
  const auto second =
      batched_stream(2, 2, 2, PreviousEpoch{1, end.last_sequence, end.last_record_hash});

  std::vector<SignedManifest> manifests(first.manifests.begin(), first.manifests.end() - 1);
  manifests.insert(manifests.end(), second.manifests.begin(), second.manifests.end());
  const auto items = verify_manifest_chains(manifests, {}).value();
  EXPECT_FALSE(has_item(items, Status::failed, ReasonCode::epoch_link_mismatch))
      << test::dump(items);
  EXPECT_TRUE(has_item(items, Status::unverifiable, ReasonCode::sequence_gap_undeclared))
      << test::dump(items);
  EXPECT_EQ(decide_verdict(items, true), Verdict::incomplete);

  // A loss the earlier stream declared for exactly that range is a declared gap: still incomplete.
  const DeclaredLosses declared{{StreamKey{"sensor-1", 1}, {LossRange{5, 6}}}};
  const auto declared_items = verify_manifest_chains(manifests, declared).value();
  EXPECT_TRUE(has_item(declared_items, Status::warning, ReasonCode::sequence_gap_declared))
      << test::dump(declared_items);
  EXPECT_EQ(decide_verdict(declared_items, true), Verdict::incomplete);

  // Once the tail arrives the same link verifies, and nothing signed was rewritten.
  manifests.push_back(first.manifests.back());
  const auto whole = verify_manifest_chains(manifests, {}).value();
  EXPECT_TRUE(has_item(whole, Status::verified, ReasonCode::epoch_link_verified))
      << test::dump(whole);
  EXPECT_EQ(decide_verdict(whole, false), Verdict::pass);

  // The opposite case stays a failure: the link calls sequence 4 the last record of an epoch whose
  // signed manifests reach sequence 6.
  const auto contradicted =
      batched_stream(2, 2, 2, PreviousEpoch{1, 4, first.manifests[1].manifest.last_record_hash});
  auto all = first.manifests;
  all.insert(all.end(), contradicted.manifests.begin(), contradicted.manifests.end());
  EXPECT_TRUE(has_item(verify_manifest_chains(all, {}).value(), Status::failed,
                       ReasonCode::epoch_link_mismatch));
}

// ---- Stream ends and scoped verdicts (owner decision 1, 2026-12-21) ---------------------------

StreamKey stream_key(std::uint64_t epoch) { return StreamKey{"sensor-1", epoch}; }

FinalRecord final_record_of(const Stream& stream) {
  return FinalRecord{stream.records.back().ordering.source_sequence,
                     source_record_hash(stream.records.back()).value()};
}

Verdict scope_of(const StreamVerification& result, std::string_view scope) {
  const auto found = std::ranges::find_if(
      result.scopes, [&](const ScopeVerdict& entry) { return entry.scope == scope; });
  EXPECT_NE(found, result.scopes.end()) << "no scope " << scope;
  return found == result.scopes.end() ? Verdict::fail : found->verdict;
}

TEST(StreamEnd, ACleanEndWithItsFinalRecordVerifies) {
  const auto stream = batched_stream(1, 4, 2);
  const DeclaredStreamEnds ends{
      {stream_key(1), StreamEnd{StreamEndState::clean, final_record_of(stream)}}};
  const auto items = verify_stream_ends(stream.records, stream.manifests, ends, {}).value();
  ASSERT_EQ(items.size(), 1U) << test::dump(items);
  EXPECT_EQ(items[0].subject, "stream:sensor-1/1");
  EXPECT_EQ(items[0].check, "stream_end");
  EXPECT_TRUE(has_item(items, Status::verified, ReasonCode::stream_end_verified));
  EXPECT_EQ(decide_verdict(items, false), Verdict::pass);

  // Manifests alone can hold the end: the last one names the final record.
  const auto from_manifests = verify_stream_ends({}, stream.manifests, ends, {}).value();
  EXPECT_TRUE(has_item(from_manifests, Status::verified, ReasonCode::stream_end_verified))
      << test::dump(from_manifests);
}

TEST(StreamEnd, AnUncleanEndIsIncompleteWhateverThePolicyAllows) {
  const auto stream = batched_stream(1, 4, 2);
  const DeclaredStreamEnds ends{{stream_key(1), StreamEnd{StreamEndState::unclean, std::nullopt}}};
  const auto items = verify_stream_ends(stream.records, stream.manifests, ends, {}).value();
  ASSERT_EQ(items.size(), 1U) << test::dump(items);
  EXPECT_TRUE(has_item(items, Status::warning, ReasonCode::stream_end_unclean));
  // Every sequence is present and nothing failed, and still it is not a pass.
  EXPECT_EQ(decide_verdict(items, false), Verdict::incomplete);
  EXPECT_EQ(decide_verdict(items, true), Verdict::incomplete);
  // An unclean end is never turned into a range: no gap item appears.
  EXPECT_FALSE(has_item(items, Status::unverifiable, ReasonCode::sequence_gap_undeclared));
  EXPECT_FALSE(has_item(items, Status::warning, ReasonCode::sequence_gap_declared));
}

TEST(StreamEnd, UnknownLegacyAndOpenStreamsAreDistinct) {
  const auto stream = batched_stream(1, 4, 2);
  const auto with = [&](const DeclaredStreamEnds& ends) {
    return verify_stream_ends(stream.records, stream.manifests, ends, {}).value();
  };
  const auto unknown = with({{stream_key(1), StreamEnd{StreamEndState::unknown, std::nullopt}}});
  EXPECT_TRUE(has_item(unknown, Status::unverifiable, ReasonCode::stream_end_unknown));
  EXPECT_EQ(decide_verdict(unknown, true), Verdict::incomplete);

  // No statement at all: the stream may still be running. A caveat, and never proof of a loss.
  const auto open = with({});
  ASSERT_EQ(open.size(), 1U);
  EXPECT_TRUE(has_item(open, Status::warning, ReasonCode::stream_end_not_reported));
  EXPECT_EQ(decide_verdict(open, false), Verdict::incomplete);
  EXPECT_EQ(decide_verdict(open, true), Verdict::pass);

  // A legacy source, and a clean shutdown that names no final record, are the same caveat with
  // their own detail.
  const auto legacy =
      with({{stream_key(1), StreamEnd{StreamEndState::not_reported, std::nullopt}}});
  const auto clean = with({{stream_key(1), StreamEnd{StreamEndState::clean, std::nullopt}}});
  EXPECT_TRUE(has_item(legacy, Status::warning, ReasonCode::stream_end_not_reported));
  EXPECT_TRUE(has_item(clean, Status::warning, ReasonCode::stream_end_not_reported));
  EXPECT_NE(open[0].detail, legacy[0].detail);
  EXPECT_NE(legacy[0].detail, clean[0].detail);
  EXPECT_EQ(decide_verdict(clean, true), Verdict::pass);
}

TEST(StreamEnd, RecordsMissingBelowTheFinalRecordAreAGap) {
  const auto stream = batched_stream(1, 6, 2);
  const DeclaredStreamEnds ends{
      {stream_key(1), StreamEnd{StreamEndState::clean, final_record_of(stream)}}};
  // Records 5 and 6 and their manifest have not arrived (for example a drain that timed out).
  const std::span held_records(stream.records.data(), 4);
  const std::span held_manifests(stream.manifests.data(), 2);
  const auto items = verify_stream_ends(held_records, held_manifests, ends, {}).value();
  ASSERT_EQ(items.size(), 1U) << test::dump(items);
  EXPECT_TRUE(has_item(items, Status::unverifiable, ReasonCode::sequence_gap_undeclared));
  EXPECT_NE(items[0].detail.find("sequences 5 to 6 absent"), std::string::npos) << items[0].detail;
  EXPECT_EQ(decide_verdict(items, true), Verdict::incomplete);

  const DeclaredLosses declared{{stream_key(1), {LossRange{5, 6}}}};
  const auto covered = verify_stream_ends(held_records, held_manifests, ends, declared).value();
  EXPECT_TRUE(has_item(covered, Status::warning, ReasonCode::sequence_gap_declared));
  EXPECT_EQ(decide_verdict(covered, true), Verdict::incomplete);

  // An unclean run that still named its final record is bounded by it in the same way.
  const DeclaredStreamEnds unclean{
      {stream_key(1), StreamEnd{StreamEndState::unclean, final_record_of(stream)}}};
  EXPECT_TRUE(has_item(verify_stream_ends(held_records, held_manifests, unclean, {}).value(),
                       Status::unverifiable, ReasonCode::sequence_gap_undeclared));
  const auto whole = verify_stream_ends(stream.records, stream.manifests, unclean, {}).value();
  EXPECT_TRUE(has_item(whole, Status::verified, ReasonCode::stream_end_verified))
      << test::dump(whole);
  EXPECT_FALSE(whole[0].detail.empty());
}

TEST(StreamEnd, ContradictingTheFinalRecordFails) {
  const auto stream = batched_stream(1, 6, 2);
  // The source named record 4 as final; records and a manifest above it are held.
  const FinalRecord fourth{4, source_record_hash(stream.records[3]).value()};
  const DeclaredStreamEnds early{{stream_key(1), StreamEnd{StreamEndState::clean, fourth}}};
  const auto above = verify_stream_ends(stream.records, stream.manifests, early, {}).value();
  EXPECT_TRUE(has_item(above, Status::failed, ReasonCode::record_after_stream_end))
      << test::dump(above);
  EXPECT_FALSE(has_item(above, Status::verified, ReasonCode::stream_end_verified));
  EXPECT_EQ(decide_verdict(above, true), Verdict::fail);

  // Another record at the final sequence.
  const FinalRecord other{6, source_record_hash(stream.records[0]).value()};
  const DeclaredStreamEnds wrong{{stream_key(1), StreamEnd{StreamEndState::clean, other}}};
  const auto mismatch = verify_stream_ends(stream.records, stream.manifests, wrong, {}).value();
  EXPECT_TRUE(has_item(mismatch, Status::failed, ReasonCode::stream_end_mismatch))
      << test::dump(mismatch);
  EXPECT_EQ(decide_verdict(mismatch, true), Verdict::fail);

  // A failure is never downgraded: an unclean statement next to a contradiction is still a fail.
  const DeclaredStreamEnds unclean{{stream_key(1), StreamEnd{StreamEndState::unclean, fourth}}};
  EXPECT_EQ(decide_verdict(
                verify_stream_ends(stream.records, stream.manifests, unclean, {}).value(), true),
            Verdict::fail);
}

TEST(StreamEnd, RejectsStatementsThatCannotBeRead) {
  const auto stream = batched_stream(1, 2, 2);
  const DeclaredStreamEnds zero{
      {stream_key(1), StreamEnd{StreamEndState::clean, FinalRecord{0, Sha256Digest{}}}}};
  const auto rejected = verify_stream_ends(stream.records, stream.manifests, zero, {});
  ASSERT_FALSE(rejected.has_value());
  EXPECT_EQ(rejected.error().code, ErrorCode::invalid_argument);

  const DeclaredStreamEnds legacy_with_record{
      {stream_key(1), StreamEnd{StreamEndState::not_reported, final_record_of(stream)}}};
  const auto scoped =
      verify_streams(stream.records, stream.manifests, {}, legacy_with_record, true);
  ASSERT_FALSE(scoped.has_value());
  EXPECT_EQ(scoped.error().code, ErrorCode::invalid_argument);
}

// Two epochs of one source; the first crashed, the second closed in order and links to the first.
struct TwoEpochs {
  Stream first;
  Stream second;
  std::vector<SourceRecord> records;
  std::vector<SignedManifest> manifests;
  DeclaredStreamEnds ends;
};

TwoEpochs crashed_then_healthy() {
  TwoEpochs two;
  two.first = batched_stream(1, 6, 2);
  const auto& end = two.first.manifests.back().manifest;
  two.second = batched_stream(2, 4, 2, PreviousEpoch{1, end.last_sequence, end.last_record_hash});
  two.records = two.first.records;
  two.records.insert(two.records.end(), two.second.records.begin(), two.second.records.end());
  two.manifests = two.first.manifests;
  two.manifests.insert(two.manifests.end(), two.second.manifests.begin(),
                       two.second.manifests.end());
  two.ends = {{stream_key(1), StreamEnd{StreamEndState::unclean, std::nullopt}},
              {stream_key(2), StreamEnd{StreamEndState::clean, final_record_of(two.second)}}};
  return two;
}

TEST(Scopes, AnIncompleteEpochDoesNotLowerALaterHealthyEpoch) {
  const auto two = crashed_then_healthy();
  const auto result = verify_streams(two.records, two.manifests, {}, two.ends, true).value();
  EXPECT_EQ(scope_of(result, "stream:sensor-1/1"), Verdict::incomplete) << test::dump(result.items);
  EXPECT_EQ(scope_of(result, "stream:sensor-1/2"), Verdict::pass) << test::dump(result.items);
  EXPECT_EQ(scope_of(result, "continuity:sensor-1/1"), Verdict::pass);
  EXPECT_EQ(scope_of(result, "continuity:sensor-1/2"), Verdict::pass);
  ASSERT_EQ(result.scopes.size(), 4U);
  EXPECT_TRUE(std::ranges::is_sorted(result.scopes, {}, &ScopeVerdict::scope));
  // The set as a whole holds an epoch with an unknown tail.
  EXPECT_EQ(decide_verdict(result.items, true), Verdict::incomplete);

  // Strict policy: the later epoch still passes, because it has no caveat of its own.
  const auto strict = verify_streams(two.records, two.manifests, {}, two.ends, false).value();
  EXPECT_EQ(scope_of(strict, "stream:sensor-1/2"), Verdict::pass);
  EXPECT_EQ(scope_of(strict, "stream:sensor-1/1"), Verdict::incomplete);
}

TEST(Scopes, LostStateLeavesTheLaterEpochAssessable) {
  auto two = crashed_then_healthy();
  two.second = batched_stream(2, 4, 2, std::nullopt, kSourceStateLost);
  two.records = two.first.records;
  two.records.insert(two.records.end(), two.second.records.begin(), two.second.records.end());
  two.manifests = two.first.manifests;
  two.manifests.insert(two.manifests.end(), two.second.manifests.begin(),
                       two.second.manifests.end());
  two.ends[stream_key(1)] = StreamEnd{StreamEndState::unknown, std::nullopt};
  two.ends[stream_key(2)] = StreamEnd{StreamEndState::clean, final_record_of(two.second)};
  const auto result = verify_streams(two.records, two.manifests, {}, two.ends, true).value();
  EXPECT_TRUE(has_item(result.items, Status::unverifiable, ReasonCode::epoch_link_missing));
  EXPECT_EQ(scope_of(result, "continuity:sensor-1/2"), Verdict::incomplete);
  EXPECT_EQ(scope_of(result, "stream:sensor-1/1"), Verdict::incomplete);
  EXPECT_EQ(scope_of(result, "stream:sensor-1/2"), Verdict::pass) << test::dump(result.items);
  EXPECT_EQ(decide_verdict(result.items, true), Verdict::incomplete);
}

TEST(Scopes, AKnownFailureIsNeverDowngraded) {
  // A broken chain in the later epoch, next to an unclean earlier epoch.
  auto broken = crashed_then_healthy();
  const std::size_t altered = broken.first.records.size() + 1;  // epoch 2, sequence 2
  broken.records[altered].predecessor_hash = source_record_hash(broken.records[0]).value();
  const auto result =
      verify_streams(broken.records, broken.manifests, {}, broken.ends, true).value();
  EXPECT_EQ(scope_of(result, "stream:sensor-1/2"), Verdict::fail) << test::dump(result.items);
  EXPECT_EQ(scope_of(result, "stream:sensor-1/1"), Verdict::incomplete);
  EXPECT_EQ(decide_verdict(result.items, true), Verdict::fail);

  // A contradicted epoch link is a failure of the epoch whose manifest makes the claim, and of
  // the continuity; the earlier epoch keeps the verdict of its own evidence.
  auto two = crashed_then_healthy();
  two.second = batched_stream(
      2, 4, 2, PreviousEpoch{1, 4, two.first.manifests[1].manifest.last_record_hash});
  two.records = two.first.records;
  two.records.insert(two.records.end(), two.second.records.begin(), two.second.records.end());
  two.manifests = two.first.manifests;
  two.manifests.insert(two.manifests.end(), two.second.manifests.begin(),
                       two.second.manifests.end());
  two.ends[stream_key(1)] = StreamEnd{StreamEndState::clean, final_record_of(two.first)};
  two.ends[stream_key(2)] = StreamEnd{StreamEndState::clean, final_record_of(two.second)};
  const auto linked = verify_streams(two.records, two.manifests, {}, two.ends, true).value();
  EXPECT_TRUE(has_item(linked.items, Status::failed, ReasonCode::epoch_link_mismatch));
  EXPECT_EQ(scope_of(linked, "continuity:sensor-1/2"), Verdict::fail);
  EXPECT_EQ(scope_of(linked, "stream:sensor-1/2"), Verdict::fail);
  EXPECT_EQ(scope_of(linked, "stream:sensor-1/1"), Verdict::pass) << test::dump(linked.items);
  EXPECT_EQ(decide_verdict(linked.items, true), Verdict::fail);
}

TEST(Scopes, ATailShownAbsentByTheNextEpochBelongsToTheEarlierEpoch) {
  auto two = crashed_then_healthy();
  // The last manifest and the last two records of epoch 1 have not arrived.
  std::vector<SourceRecord> records(two.first.records.begin(), two.first.records.end() - 2);
  records.insert(records.end(), two.second.records.begin(), two.second.records.end());
  std::vector<SignedManifest> manifests(two.first.manifests.begin(), two.first.manifests.end() - 1);
  manifests.insert(manifests.end(), two.second.manifests.begin(), two.second.manifests.end());
  // Legacy statement for epoch 1: only the link of epoch 2 bounds it.
  two.ends.erase(stream_key(1));
  const auto result = verify_streams(records, manifests, {}, two.ends, true).value();
  EXPECT_FALSE(has_item(result.items, Status::failed, ReasonCode::epoch_link_mismatch))
      << test::dump(result.items);
  EXPECT_EQ(scope_of(result, "stream:sensor-1/1"), Verdict::incomplete);
  EXPECT_EQ(scope_of(result, "continuity:sensor-1/2"), Verdict::incomplete);
  EXPECT_EQ(scope_of(result, "stream:sensor-1/2"), Verdict::pass) << test::dump(result.items);
  // The gap is reported once, though it counts in two scopes.
  EXPECT_EQ(std::ranges::count_if(result.items,
                                  [](const VerificationItem& item) {
                                    return item.reason == ReasonCode::sequence_gap_undeclared;
                                  }),
            1);
}

TEST(Scopes, TheReportCarriesScopesOnlyWhenTheVerificationWasScoped) {
  const auto two = crashed_then_healthy();
  ReportContext context;
  context.policy_version = "1";
  context.unknown_key_outcome = "failed";
  context.allow_warnings = true;
  context.mode = "historical";
  auto result = verify_streams(two.records, two.manifests, {}, two.ends, true).value();
  const auto items = result.items;
  const auto scoped = make_report(context, std::move(result.items), std::move(result.scopes));
  EXPECT_EQ(scoped.verdict, Verdict::incomplete);
  const auto json = report_to_json(scoped);
  const auto* scopes = json.find("scopes");
  ASSERT_NE(scopes, nullptr);
  ASSERT_NE(scopes->if_array(), nullptr);
  ASSERT_EQ(scopes->if_array()->size(), 4U);
  const auto& first = scopes->if_array()->front();
  EXPECT_EQ(*first.find("scope")->if_string(), "continuity:sensor-1/1");
  EXPECT_EQ(*first.find("verdict")->if_string(), "pass");
  EXPECT_NE(first.find("summary"), nullptr);

  EXPECT_EQ(report_to_json(make_report(context, items)).find("scopes"), nullptr);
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

// ---- Envelope time fields (owner decision 2, 2026-12-21) ---------------------------------------

TEST(Envelope, ASourceBoundIsNeverNarrowed) {
  EXPECT_EQ(uncertainty_ms_from_ns(0), std::nullopt);  // zero is not a bound
  EXPECT_EQ(uncertainty_ms_from_ns(1), 1U);            // at least 1
  EXPECT_EQ(uncertainty_ms_from_ns(999'999), 1U);
  EXPECT_EQ(uncertainty_ms_from_ns(1'000'000), 1U);
  EXPECT_EQ(uncertainty_ms_from_ns(1'000'001), 2U);  // rounded up, never down
  EXPECT_EQ(uncertainty_ms_from_ns(2'500'000), 3U);
  EXPECT_EQ(uncertainty_ms_from_ns(UINT64_MAX), 18'446'744'073'710U);
}

// A sensor.process record whose event states the given times; nullptr leaves a member null.
SourceRecord sensor_record(const JsonValue& observed, const JsonValue& bound_ns) {
  testing::DeterministicRandom random("times");
  RecordChainBuilder builder("sensor-1", 1, std::string(test::kBootId));
  JsonValue event = test::process_event(1);
  event.set("observed_time_utc", observed);
  event.set("monotonic_ns", "1000050000");
  event.set("time_uncertainty_ns", bound_ns);
  return builder.append(1, "sensor.process", std::move(event), random).value();
}

JsonValue timed_envelope(const SourceRecord& record, const JsonValue& observed,
                         const JsonValue& observed_bound) {
  JsonValue envelope = envelope_for(record);
  envelope.set("event_time_utc", nullptr);
  envelope.set("observed_time_utc", observed);
  envelope.set("ingest_time_utc", "2026-01-01T00:00:05Z");
  envelope.set("monotonic_time_ns", "1000050000");
  envelope.set("time_uncertainty_ms", nullptr);
  envelope.set("observed_time_uncertainty_ms", observed_bound);
  return envelope;
}

bool times_verify(const JsonValue& envelope, const SourceRecord& record) {
  const auto items = check_envelope_times(envelope, record).value();
  EXPECT_EQ(items.size(), 1U);
  return has_item(items, Status::verified, ReasonCode::fields_match);
}

TEST(Envelope, TimeFieldsRepeatTheSignedEventAndNothingMore) {
  const auto record = sensor_record("2026-01-01T00:00:01.000050000Z", "1500000");
  const auto envelope = timed_envelope(record, "2026-01-01T00:00:01.00005Z", 2);
  EXPECT_TRUE(times_verify(envelope, record));

  // Ingestion may withdraw a bound (null with its own reason); it never narrows or widens one.
  EXPECT_TRUE(times_verify(timed_envelope(record, "2026-01-01T00:00:01.00005Z", nullptr), record));
  EXPECT_FALSE(times_verify(timed_envelope(record, "2026-01-01T00:00:01.00005Z", 1), record));
  EXPECT_FALSE(times_verify(timed_envelope(record, "2026-01-01T00:00:01.00005Z", 3), record));

  // Another observed time, for example the ingestion time, is not the source's statement.
  EXPECT_FALSE(times_verify(timed_envelope(record, "2026-01-01T00:00:05Z", 2), record));
  auto other_monotonic = envelope;
  other_monotonic.set("monotonic_time_ns", "1");
  EXPECT_FALSE(times_verify(other_monotonic, record));

  // Sensor events state no separate event time: it is null, or the observed time itself, and a
  // bound on it is the observed bound or nothing.
  auto hook_time = envelope;
  hook_time.set("event_time_utc", "2026-01-01T00:00:01.00005Z");
  EXPECT_TRUE(times_verify(hook_time, record));
  hook_time.set("time_uncertainty_ms", 2);
  EXPECT_TRUE(times_verify(hook_time, record));
  hook_time.set("time_uncertainty_ms", 1);
  EXPECT_FALSE(times_verify(hook_time, record));
  auto invented = envelope;
  invented.set("event_time_utc", "2026-01-01T00:00:05Z");
  EXPECT_FALSE(times_verify(invented, record));
  auto bound_without_time = envelope;
  bound_without_time.set("time_uncertainty_ms", 2);  // a bound on an event time that is null
  EXPECT_FALSE(times_verify(bound_without_time, record));
}

TEST(Envelope, AnUnknownObservedTimeStaysUnknown) {
  // The source could not establish UTC: the monotonic value is all it states.
  const auto record = sensor_record(nullptr, nullptr);
  EXPECT_TRUE(times_verify(timed_envelope(record, nullptr, nullptr), record));
  // Filling the gap with the ingestion time, or with any time, fails.
  const auto substituted = timed_envelope(record, "2026-01-01T00:00:05Z", nullptr);
  const auto items = check_envelope_times(substituted, record).value();
  EXPECT_TRUE(has_item(items, Status::failed, ReasonCode::field_mismatch)) << test::dump(items);
  EXPECT_NE(items[0].detail.find("observed_time_utc"), std::string::npos);
  // A bound without a time to bound fails as well.
  EXPECT_FALSE(times_verify(timed_envelope(record, nullptr, 5), record));

  // A source that states no bound, or a zero bound, gives no bound: missing information is never
  // read as zero uncertainty, and zero is never rounded up to 1 ms.
  for (const JsonValue& bound : {JsonValue(nullptr), JsonValue("0")}) {
    const auto unbounded = sensor_record("2026-01-01T00:00:01Z", bound);
    EXPECT_TRUE(
        times_verify(timed_envelope(unbounded, "2026-01-01T00:00:01Z", nullptr), unbounded));
    EXPECT_FALSE(times_verify(timed_envelope(unbounded, "2026-01-01T00:00:01Z", 1), unbounded));
  }
  // A bound stated for an unknown observed time bounds nothing.
  const auto orphan = sensor_record(nullptr, "1500000");
  EXPECT_FALSE(times_verify(timed_envelope(orphan, nullptr, 2), orphan));
  EXPECT_TRUE(times_verify(timed_envelope(orphan, nullptr, nullptr), orphan));
}

TEST(Envelope, TimeChecksReadOnlyWhatTheyKnow) {
  // Another event type: the layout of its event is not known here, so nothing is claimed.
  SourceRecord synthetic = test::make_chain("source-1", 1, 1)[0];
  synthetic.event_type = "synthetic.counter";
  const auto envelope = timed_envelope(synthetic, "2026-01-01T00:00:05Z", nullptr);
  EXPECT_TRUE(check_envelope_times(envelope, synthetic).value().empty());

  // An unreadable time member of a sensor event is a failure, never a guess.
  const auto unreadable = sensor_record("yesterday", nullptr);
  EXPECT_TRUE(has_item(
      check_envelope_times(timed_envelope(unreadable, nullptr, nullptr), unreadable).value(),
      Status::failed, ReasonCode::malformed));

  // An envelope without the time members cannot be checked.
  const auto record = sensor_record("2026-01-01T00:00:01Z", nullptr);
  EXPECT_EQ(check_envelope_times(envelope_for(record), record).error().code,
            ErrorCode::invalid_record);
}

// ---- Envelope values a receiver refuses (ADR-0026 section 1A)
// ------------------------------------

// Every member the value checks read, unknown where the contract allows null. The value cases in
// fixtures/evidence/envelope/value-cases.json cover the values; these tests cover the interface.
JsonValue envelope_with_all_members() {
  JsonValue envelope = JsonValue::object({
      {"evidence_id", "evd_01h455vb4pex5vsknk084sn02q"},
      {"tenant_id", "tnt_01h455vb4pex5vsknk084sn02q"},
      {"source_id", "sensor-1"},
      {"source_type", "synthetic_fixture"},
      {"ingest_time_utc", "2026-01-01T00:00:05Z"},
      {"redaction_policy_version", "synthetic-policy-1"},
  });
  for (const std::string_view name : {"collector_id",
                                      "collector_version",
                                      "collector_binary_digest",
                                      "boot_id",
                                      "event_time_utc",
                                      "observed_time_utc",
                                      "actor",
                                      "workload",
                                      "session_id",
                                      "task_id",
                                      "run_id",
                                      "step_id",
                                      "attempt_id",
                                      "tool_call_id",
                                      "policy_decision_id",
                                      "approval_id",
                                      "resource_refs",
                                      "raw_object_ref",
                                      "derived_from",
                                      "transformation",
                                      "signed_batch_ref",
                                      "coverage"}) {
    envelope.set(name, nullptr);
  }
  return envelope;
}

const VerificationItem& item_of(const std::vector<VerificationItem>& items,
                                std::string_view check) {
  const auto found = std::ranges::find(items, check, &VerificationItem::check);
  EXPECT_NE(found, items.end()) << check;
  return found == items.end() ? items.front() : *found;
}

TEST(EnvelopeValues, UnknownIsNullAndNeverAWord) {
  const auto envelope = envelope_with_all_members();
  EXPECT_EQ(decide_verdict(check_envelope_values(envelope).value(), false), Verdict::pass);

  auto guessed = envelope;
  guessed.set("run_id", "Unknown");
  guessed.set("approval_id", "none");
  const auto items = check_envelope_values(guessed).value();
  EXPECT_EQ(decide_verdict(items, false), Verdict::fail);
  const auto& item = item_of(items, "placeholders");
  EXPECT_EQ(item.reason, ReasonCode::malformed);
  // The first field is named; the value itself is never repeated.
  EXPECT_NE(item.detail.find("run_id"), std::string::npos) << item.detail;
  EXPECT_EQ(item.detail.find("Unknown"), std::string::npos) << item.detail;
}

TEST(EnvelopeValues, ARawReferenceNeedsAuthorization) {
  auto envelope = envelope_with_all_members();
  envelope.set("raw_object_ref", "synthetic-raw-object-0001");
  // The default is the strict answer: a caller that says nothing has not authorized anything.
  const auto refused = check_envelope_values(envelope).value();
  EXPECT_EQ(item_of(refused, "raw_reference").status, Status::failed);
  EXPECT_EQ(item_of(refused, "placeholders").status, Status::verified);
  const auto allowed =
      check_envelope_values(envelope, EnvelopeValuePolicy{.raw_capture_authorized = true}).value();
  EXPECT_EQ(decide_verdict(allowed, false), Verdict::pass) << test::dump(allowed);
}

TEST(EnvelopeValues, AMissingMemberIsNotReadAsUnknown) {
  const auto complete = envelope_with_all_members();
  for (const auto& member : *complete.if_object()) {
    JsonObject members = *complete.if_object();
    std::erase_if(members, [&member](const JsonMember& m) { return m.name == member.name; });
    const auto checked = check_envelope_values(JsonValue(std::move(members)));
    ASSERT_FALSE(checked.has_value()) << member.name;
    EXPECT_EQ(checked.error().code, ErrorCode::invalid_record) << member.name;
  }
  auto nested = complete;
  nested.set("actor", JsonValue::object({{"type", "agent"}, {"id", "synthetic-agent-0001"}}));
  EXPECT_FALSE(check_envelope_values(nested).has_value());  // display_ref is absent
}

// The checks decide what is accepted from now on, never what can be read: a record signed earlier
// with such a value still decodes, keeps its hash and verifies in its chain.
TEST(EnvelopeValues, ARecordSignedEarlierStaysReadable) {
  testing::DeterministicRandom random("historical");
  RecordChainBuilder builder("sensor-1", 1, std::string("00000000-0000-0000-0000-000000000000"));
  const auto record = builder.append(1, "sensor.process", test::process_event(1), random).value();
  const auto decoded = decode_source_record(source_record_to_json(record));
  ASSERT_TRUE(decoded.has_value());
  EXPECT_EQ(source_record_hash(decoded.value()).value(), source_record_hash(record).value());

  auto envelope = envelope_with_all_members();
  envelope.set("boot_id", *record.ordering.boot_id);
  EXPECT_EQ(item_of(check_envelope_values(envelope).value(), "placeholders").status,
            Status::failed);
}

}  // namespace
}  // namespace agentforge::evidence
