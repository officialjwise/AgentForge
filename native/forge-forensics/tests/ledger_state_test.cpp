#include "agentforge/forensics/ledger_state.hpp"

#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/testing.hpp"
#include "contract_files.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::StreamKey;
using testing::why;

using Bodies = std::vector<JsonValue>;

constexpr std::string_view kLogId = "evidence:test-vault:tnt_01j0000000e008000000000001";
constexpr std::string_view kTime = "2026-03-01T12:00:00Z";

[[nodiscard]] std::string hash_of(char digit) { return "sha256:" + std::string(64, digit); }
[[nodiscard]] std::string id(std::string_view prefix, std::uint32_t number) {
  evidence::Uuid uuid{0x01, 0x90, 0, 0, 0, 0, 0x70, 0, 0x80};
  uuid[14] = static_cast<std::uint8_t>((number >> 8U) & 0xFFU);
  uuid[15] = static_cast<std::uint8_t>(number & 0xFFU);
  return evidence::format_id(prefix, uuid);
}
[[nodiscard]] std::string batch_id(std::uint32_t number) {
  return id(evidence::kBatchIdPrefix, number);
}
[[nodiscard]] std::string evidence_id(std::uint32_t number) {
  return id(evidence::kEvidenceIdPrefix, number);
}

[[nodiscard]] JsonValue entry(std::string_view type, evidence::JsonObject members) {
  evidence::JsonObject body{{.name = "entry_type", .value = type},
                            {.name = "recorded_at_utc", .value = kTime},
                            {.name = "salt", .value = std::string(32, '7')}};
  for (auto& member : members) {
    body.push_back(std::move(member));
  }
  return {std::move(body)};
}

// A batch as its writer describes it. Its records take every number from first to last.
struct Batch {
  std::uint32_t number = 1;
  std::uint64_t first = 1;
  std::uint64_t last = 1;
  /// The number of its first evidence ID.
  std::uint32_t evidence = 1;
  std::uint64_t epoch = 1;
  char nonce = 'a';
  char record_hash = '4';
  bool is_signed = true;
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  std::optional<SequenceRange> covered{};
  // NOLINTEND(readability-redundant-member-init)
  std::string collector = "col-1";
};

[[nodiscard]] JsonValue accepted(const Batch& batch) {
  const auto covered =
      batch.covered.value_or(SequenceRange{.first = batch.first, .last = batch.last});
  return entry(
      "batch_accepted",
      {{.name = "batch_id", .value = batch_id(batch.number)},
       {.name = "manifest_hash", .value = batch.is_signed ? JsonValue(hash_of('2')) : JsonValue()},
       {.name = "collector_id", .value = batch.collector},
       {.name = "source_id", .value = "src-a"},
       {.name = "stream_epoch", .value = evidence::to_decimal(batch.epoch)},
       {.name = "stream_nonce", .value = std::string(32, batch.nonce)},
       {.name = "session_id", .value = std::string(32, 'c')},
       {.name = "first_sequence", .value = evidence::to_decimal(batch.first)},
       {.name = "last_sequence", .value = evidence::to_decimal(batch.last)},
       {.name = "covered_first_sequence", .value = evidence::to_decimal(covered.first)},
       {.name = "covered_last_sequence", .value = evidence::to_decimal(covered.last)},
       {.name = "record_count", .value = static_cast<std::int64_t>(batch.last - batch.first + 1)},
       {.name = "acquired_object_hash",
        .value = "sha256:" + std::string(60, 'a') + std::to_string(1000 + batch.number)},
       {.name = "acquired_object_bytes", .value = "1000"},
       {.name = "signing_key_id", .value = batch.is_signed ? JsonValue("key-1") : JsonValue()},
       {.name = "source_authenticity",
        .value = batch.is_signed ? "batch_signature_verified" : "unverified"},
       {.name = "verification_policy_version", .value = "1"},
       {.name = "retention_policy_version", .value = "1"},
       {.name = "retention_basis_utc", .value = kTime},
       {.name = "sync_mode", .value = "full"}});
}
[[nodiscard]] JsonValue reference(const Batch& batch, std::uint32_t leaf) {
  return entry("envelope_ref",
               {{.name = "batch_id", .value = batch_id(batch.number)},
                {.name = "leaf_index", .value = static_cast<std::int64_t>(leaf)},
                {.name = "evidence_id", .value = evidence_id(batch.evidence + leaf)},
                {.name = "source_sequence", .value = evidence::to_decimal(batch.first + leaf)},
                {.name = "content_hash", .value = hash_of(batch.record_hash)},
                {.name = "envelope_hash", .value = hash_of('5')}});
}
[[nodiscard]] JsonValue commit(const Batch& batch, std::uint64_t accepted_position) {
  const auto count = static_cast<std::uint32_t>(batch.last - batch.first + 1);
  return entry("batch_commit",
               {{.name = "batch_id", .value = batch_id(batch.number)},
                {.name = "accepted_position", .value = evidence::to_decimal(accepted_position)},
                {.name = "first_evidence_id", .value = evidence_id(batch.evidence)},
                {.name = "last_evidence_id", .value = evidence_id(batch.evidence + count - 1)},
                {.name = "envelope_count", .value = static_cast<std::int64_t>(count)},
                {.name = "derived_object_hash",
                 .value = "sha256:" + std::string(60, 'd') + std::to_string(1000 + batch.number)},
                {.name = "derived_object_bytes", .value = "500"},
                {.name = "envelope_builder_version", .value = "1"}});
}
[[nodiscard]] JsonValue gap(std::uint64_t first, std::uint64_t last, bool declared = false) {
  return entry("gap_detected", {{.name = "source_id", .value = "src-a"},
                                {.name = "stream_epoch", .value = "1"},
                                {.name = "first_sequence", .value = evidence::to_decimal(first)},
                                {.name = "last_sequence", .value = evidence::to_decimal(last)},
                                {.name = "declared", .value = declared}});
}
[[nodiscard]] JsonValue filled(std::uint32_t batch, std::uint64_t position, std::uint64_t first,
                               std::uint64_t last) {
  return entry("gap_filled", {{.name = "gap_position", .value = evidence::to_decimal(position)},
                              {.name = "source_id", .value = "src-a"},
                              {.name = "stream_epoch", .value = "1"},
                              {.name = "first_sequence", .value = evidence::to_decimal(first)},
                              {.name = "last_sequence", .value = evidence::to_decimal(last)},
                              {.name = "batch_id", .value = batch_id(batch)},
                              {.name = "links_verified", .value = true}});
}
[[nodiscard]] JsonValue loss(std::uint32_t marker, const JsonValue& from, const JsonValue& to,
                             bool is_signed = true) {
  return entry("loss_declared", {{.name = "source_id", .value = "src-a"},
                                 {.name = "stream_epoch", .value = "1"},
                                 {.name = "marker_evidence_id", .value = evidence_id(marker)},
                                 {.name = "stage", .value = "kernel"},
                                 {.name = "reason", .value = "ring_buffer_full"},
                                 {.name = "from_sequence", .value = from},
                                 {.name = "to_sequence", .value = to},
                                 {.name = "count", .value = nullptr},
                                 {.name = "source_authenticity",
                                  .value = is_signed ? "batch_signature_verified" : "unverified"}});
}
[[nodiscard]] JsonValue aborted(std::uint32_t batch, std::uint64_t accepted_position) {
  return entry("batch_aborted",
               {{.name = "batch_id", .value = batch_id(batch)},
                {.name = "accepted_position", .value = evidence::to_decimal(accepted_position)},
                {.name = "reason", .value = "commit_missing_at_recovery"}});
}
[[nodiscard]] JsonValue recovery() {
  return entry("recovery", {{.name = "kind", .value = "partial_line_moved"},
                            {.name = "log_id", .value = kLogId},
                            {.name = "moved_bytes_hash", .value = hash_of('8')},
                            {.name = "moved_bytes", .value = "20"},
                            {.name = "orphan_object_hashes",
                             .value = evidence::JsonArray{JsonValue(hash_of('9'))}}});
}
[[nodiscard]] JsonValue changed(JsonValue body, std::string_view name, JsonValue value) {
  body.set(name, std::move(value));
  return body;
}

class LedgerStateTest : public ::testing::Test {
 protected:
  void SetUp() override { head_ = evidence::ledger::empty_log(kLogId).value(); }

  // Appends the entries together, as the writer does: first asked for, then written and applied.
  void append(const Bodies& bodies) {
    const auto fits = state_.preview(head_, bodies);
    ASSERT_TRUE(fits) << why(fits);
    for (const auto& body : bodies) {
      const auto applied = apply(body);
      ASSERT_TRUE(applied) << why(applied);
    }
  }
  [[nodiscard]] VaultResult<void> apply(JsonValue body) {
    auto next = evidence::ledger::next_entry(LogKind::evidence, kLogId, head_, std::move(body));
    EXPECT_TRUE(next);
    head_ = next.value().head();
    return state_.apply(
        StoredEntry{.entry = std::move(next).value(),
                    .location = {.segment = 1, .offset = head_.position * 100, .length = 99}});
  }
  // A whole batch, with what else its append records before the commit.
  void add(const Batch& batch, const Bodies& annotations = {}) {
    append(group(batch, annotations));
  }
  [[nodiscard]] Bodies group(const Batch& batch, const Bodies& annotations = {}) const {
    Bodies bodies{accepted(batch)};
    for (std::uint32_t leaf = 0; leaf <= batch.last - batch.first; ++leaf) {
      bodies.push_back(reference(batch, leaf));
    }
    bodies.insert(bodies.end(), annotations.begin(), annotations.end());
    bodies.push_back(commit(batch, head_.position + 1));
    return bodies;
  }
  // The writer would refuse these entries, and a reader calls a log that has them corrupt.
  void expect_contradiction(const Bodies& bodies, std::string_view what) {
    const auto fits = state_.preview(head_, bodies);
    ASSERT_FALSE(fits) << what;
    EXPECT_EQ(fits.error().code, VaultErrorCode::internal_error);
    EXPECT_NE(fits.error().detail.find(what), std::string::npos) << fits.error().detail;
    auto copy = state_;
    auto head = head_;
    VaultResult<void> applied = VaultResult<void>::success();
    for (const auto& body : bodies) {
      auto next = evidence::ledger::next_entry(LogKind::evidence, kLogId, head, body);
      ASSERT_TRUE(next);
      head = next.value().head();
      applied = copy.apply(StoredEntry{.entry = std::move(next).value(), .location = {}});
      if (!applied) {
        break;
      }
    }
    ASSERT_FALSE(applied) << what;
    EXPECT_EQ(applied.error().code, VaultErrorCode::log_corrupt);
    EXPECT_NE(applied.error().detail.find(what), std::string::npos) << applied.error().detail;
  }

  const StreamKey stream_{.source_id = "src-a", .stream_epoch = 1};
  const std::string nonce_ = std::string(32, 'a');
  LedgerState state_{std::string(kLogId)};
  LogHead head_;
};

// ---- The contract's own example -------------------------------------------------------------

TEST_F(LedgerStateTest, TheContractsExampleIsALogThisVaultCouldHaveWritten) {
  const auto golden = testing::contract("fixtures/evidence-log/bodies/evidence.json");
  const auto& log_id = *golden.find("ledger_id")->if_string();
  LedgerState state(log_id);
  auto head = evidence::ledger::empty_log(log_id).value();
  for (const auto& body : *golden.find("bodies")->if_array()) {
    auto next = evidence::ledger::next_entry(LogKind::evidence, log_id, head, body);
    ASSERT_TRUE(next);
    head = next.value().head();
    const auto applied = state.apply(StoredEntry{.entry = std::move(next).value(), .location = {}});
    ASSERT_TRUE(applied) << why(applied);
  }
  EXPECT_EQ(state.unknown_entries(), 0U);
  EXPECT_EQ(state.batches().size(), 3U);
}

// ---- What a committed batch means -----------------------------------------------------------

TEST_F(LedgerStateTest, AnEntryWithoutAUsableSaltIsRefused) {
  for (const auto& salt : {JsonValue(nullptr), JsonValue(7), JsonValue("77"),
                           JsonValue(std::string(32, 'G')), JsonValue(std::string(33, '7'))}) {
    const auto body = changed(accepted({.last = 2}), "salt", salt);
    EXPECT_FALSE(state_.preview(head_, Bodies{body}));
    // A log with such a body does not come from this program, so the entry is made around it.
    auto stored =
        evidence::ledger::next_entry(LogKind::evidence, kLogId, head_, accepted({.last = 2}));
    ASSERT_TRUE(stored);
    stored.value().body = body;
    const auto applied =
        state_.apply(StoredEntry{.entry = std::move(stored).value(), .location = {}});
    ASSERT_FALSE(applied);
    EXPECT_NE(applied.error().detail.find("salt"), std::string::npos) << applied.error().detail;
  }
}

TEST_F(LedgerStateTest, ABatchCountsOnlyWithItsCommit) {
  const auto bodies = group({.last = 2}, {loss(2, "1", "1")});
  for (std::size_t index = 0; index + 1 < bodies.size(); ++index) {
    ASSERT_TRUE(apply(bodies[index]));
    EXPECT_TRUE(state_.batches().empty());
    EXPECT_EQ(state_.stream(stream_), nullptr);
    EXPECT_TRUE(state_.last_evidence_id().empty());
    ASSERT_TRUE(state_.unfinished().has_value());
    EXPECT_EQ(state_.unfinished()->accepted_position, 1U);
  }
  ASSERT_TRUE(apply(bodies.back()));
  EXPECT_FALSE(state_.unfinished().has_value());
  ASSERT_EQ(state_.batches().size(), 1U);
  const auto& batch = state_.batches().front();
  EXPECT_EQ(batch.commit_position, 5U);
  EXPECT_EQ(batch.first_ref.offset, 200U);
  EXPECT_EQ(batch.last_ref.offset, 300U);
  EXPECT_EQ(state_.last_evidence_id(), evidence_id(2));
  EXPECT_EQ(state_.stream(stream_)->declared_losses.size(), 1U);
  EXPECT_EQ(state_.object_bytes(), 1500U);
}

TEST_F(LedgerStateTest, EvidenceIsFoundByItsIdentifier) {
  add({.number = 1, .last = 2, .evidence = 5});
  add({.number = 2, .first = 3, .last = 5, .evidence = 10});
  EXPECT_EQ(state_.batch_of_evidence(evidence_id(4)), nullptr);
  EXPECT_EQ(state_.batch_of_evidence(evidence_id(5))->batch_id, batch_id(1));
  EXPECT_EQ(state_.batch_of_evidence(evidence_id(6))->batch_id, batch_id(1));
  EXPECT_EQ(state_.batch_of_evidence(evidence_id(7)), nullptr);
  EXPECT_EQ(state_.batch_of_evidence(evidence_id(12))->batch_id, batch_id(2));
  EXPECT_EQ(state_.batch_of_evidence(evidence_id(13)), nullptr);
}

TEST_F(LedgerStateTest, EveryArrivalNeedsOneCustodyRecord) {
  add({.last = 2});
  append({entry("batch_without_records", {{.name = "batch_id", .value = batch_id(9)},
                                          {.name = "collector_id", .value = "col-1"},
                                          {.name = "source_id", .value = "src-a"},
                                          {.name = "stream_epoch", .value = "1"},
                                          {.name = "stream_nonce", .value = nonce_},
                                          {.name = "session_id", .value = std::string(32, 'c')},
                                          {.name = "covered_first_sequence", .value = "3"},
                                          {.name = "covered_last_sequence", .value = "6"},
                                          {.name = "acquired_object_hash", .value = hash_of('b')},
                                          {.name = "acquired_object_bytes", .value = "70"},
                                          {.name = "sync_mode", .value = "full"}})});
  append({entry("range_restated",
                {{.name = "batch_id", .value = batch_id(3)},
                 {.name = "collector_id", .value = "col-1"},
                 {.name = "source_id", .value = "src-a"},
                 {.name = "stream_epoch", .value = "1"},
                 {.name = "first_sequence", .value = "1"},
                 {.name = "last_sequence", .value = "2"},
                 {.name = "session_id", .value = std::string(32, 'c')},
                 {.name = "acquired_object_hash", .value = hash_of('e')},
                 {.name = "acquired_object_bytes", .value = "80"},
                 {.name = "held_commit_positions", .value = evidence::JsonArray{"4"}}})});
  ASSERT_EQ(state_.acquisitions().size(), 3U);
  EXPECT_EQ(state_.acquisitions()[0].evidence_count, 2U);
  EXPECT_EQ(state_.acquisitions()[1].evidence_count, 0U);
  EXPECT_EQ(state_.acquisitions()[1].commit_position, 5U);
  EXPECT_EQ(state_.acquisitions()[2].batch_id, batch_id(3));
  // Neither of the two is evidence. The one without records answers the collector.
  EXPECT_EQ(state_.batches().size(), 1U);
  EXPECT_EQ(state_.batch(batch_id(3)), nullptr);
  EXPECT_EQ(state_.coverage(stream_, "col-1", nonce_), 6U);
  EXPECT_EQ(state_.object_bytes(), 1500U + 70U + 80U);
}

// ---- What the collector may delete ----------------------------------------------------------

TEST_F(LedgerStateTest, CoverageEndsAtTheFirstHole) {
  add({.number = 1, .last = 2, .evidence = 1});
  EXPECT_EQ(state_.coverage(stream_, "col-1", nonce_), 2U);
  add({.number = 2, .first = 5, .last = 6, .evidence = 3}, {gap(3, 4)});
  EXPECT_EQ(state_.coverage(stream_, "col-1", nonce_), 2U);
  add({.number = 3, .first = 3, .last = 4, .evidence = 5}, {filled(3, 8, 3, 4)});
  EXPECT_EQ(state_.coverage(stream_, "col-1", nonce_), 6U);
}

TEST_F(LedgerStateTest, CoverageIsNotAnsweredWithoutTheBeginning) {
  add({.first = 2, .last = 3}, {gap(1, 1)});
  EXPECT_EQ(state_.coverage(stream_, "col-1", nonce_), std::nullopt);
}

TEST_F(LedgerStateTest, CoverageBelongsToOneRunOfOneCollector) {
  add({.last = 2});
  EXPECT_EQ(state_.coverage(stream_, "col-2", nonce_), std::nullopt);
  EXPECT_EQ(state_.coverage(stream_, "col-1", std::string(32, 'b')), std::nullopt);
  // Another run under the same epoch: it never gets an answer, and the first keeps its own.
  const auto reused =
      entry("epoch_reused", {{.name = "source_id", .value = "src-a"},
                             {.name = "stream_epoch", .value = "1"},
                             {.name = "collector_id", .value = "col-1"},
                             {.name = "held_stream_nonce", .value = nonce_},
                             {.name = "offered_stream_nonce", .value = std::string(32, 'b')},
                             {.name = "session_id", .value = std::string(32, 'c')}});
  add({.number = 2, .first = 3, .last = 3, .evidence = 3, .nonce = 'b'}, {reused});
  EXPECT_EQ(state_.coverage(stream_, "col-1", std::string(32, 'b')), std::nullopt);
  EXPECT_EQ(state_.coverage(stream_, "col-1", nonce_), 2U);
  EXPECT_EQ(state_.stream(stream_)->nonces.size(), 2U);
  expect_contradiction({reused}, "epoch_reused does not name a new run");
}

// ---- Gaps and losses ------------------------------------------------------------------------

TEST_F(LedgerStateTest, AFillLeavesWhatItDoesNotCover) {
  add({.number = 1, .first = 1, .last = 1, .evidence = 1});
  add({.number = 2, .first = 10, .last = 10, .evidence = 2}, {gap(2, 9)});
  const std::uint64_t position = 6;
  add({.number = 3, .first = 4, .last = 5, .evidence = 3}, {filled(3, position, 4, 5)});
  const auto& gaps = state_.stream(stream_)->open_gaps;
  ASSERT_EQ(gaps.size(), 2U);
  EXPECT_EQ(gaps.at(2).range, (SequenceRange{.first = 2, .last = 3}));
  EXPECT_EQ(gaps.at(6).range, (SequenceRange{.first = 6, .last = 9}));
  EXPECT_EQ(gaps.at(6).position, position);
  // Both pieces can be filled later, under the position of the one gap.
  add({.number = 4, .first = 2, .last = 3, .evidence = 5}, {filled(4, position, 2, 3)});
  add({.number = 5, .first = 6, .last = 9, .evidence = 7}, {filled(5, position, 6, 9)});
  EXPECT_TRUE(state_.stream(stream_)->open_gaps.empty());
  EXPECT_EQ(state_.coverage(stream_, "col-1", nonce_), 10U);
}

TEST_F(LedgerStateTest, OnlyASignedLossIsKeptAndNoLossClosesAGap) {
  add({.number = 1, .first = 1, .last = 1, .evidence = 1});
  add({.number = 2, .first = 4, .last = 4, .evidence = 2, .is_signed = false},
      {gap(2, 3), loss(2, "2", "3", false)});
  EXPECT_TRUE(state_.stream(stream_)->declared_losses.empty());
  add({.number = 3, .first = 7, .last = 7, .evidence = 3}, {gap(5, 6, true), loss(3, "5", "6")});
  EXPECT_EQ(state_.stream(stream_)->declared_losses,
            (std::vector<SequenceRange>{{.first = 5, .last = 6}}));
  EXPECT_EQ(state_.stream(stream_)->open_gaps.size(), 2U);
  EXPECT_EQ(state_.coverage(stream_, "col-1", nonce_), 1U);
}

// ---- Interrupted batches --------------------------------------------------------------------

TEST_F(LedgerStateTest, AnAbortedBatchLeavesOnlyItsUsedIdentifiers) {
  const auto bodies = group({.last = 3}, {gap(8, 9)});
  for (std::size_t index = 0; index < 3; ++index) {
    ASSERT_TRUE(apply(bodies[index]));
  }
  ASSERT_TRUE(apply(recovery()));
  expect_contradiction({bodies[3]}, "a batch goes on after a recovery");
  ASSERT_TRUE(apply(aborted(1, 1)));
  EXPECT_FALSE(state_.unfinished().has_value());
  EXPECT_TRUE(state_.batches().empty());
  EXPECT_EQ(state_.stream(stream_), nullptr);
  EXPECT_EQ(state_.last_evidence_id(), evidence_id(2));
  EXPECT_TRUE(state_.names_object(evidence::parse_hash_string(hash_of('9')).value()));
  ASSERT_EQ(state_.moved_ends().size(), 1U);
  EXPECT_EQ(state_.moved_ends().begin()->first.second,
            evidence::parse_hash_string(hash_of('8')).value());
  EXPECT_EQ(state_.moved_ends().begin()->second, 1U);
  // The same batch can come again, with new identifiers.
  expect_contradiction(group({.last = 3}), "evidence IDs do not increase");
  add({.last = 3, .evidence = 3});
}

// ---- One contradiction per rule -------------------------------------------------------------

TEST_F(LedgerStateTest, EveryContradictionIsRefusedAndRecognized) {
  add({.number = 1, .last = 2, .evidence = 1});
  add({.number = 2, .first = 5, .last = 5, .evidence = 3}, {gap(3, 4)});
  const Batch next{.number = 3, .first = 6, .last = 7, .evidence = 4};
  const auto accept = accepted(next);
  const auto with_accept = [&](std::string_view name, JsonValue value) {
    return Bodies{changed(accept, name, std::move(value))};
  };
  const auto with_second_ref = [&](std::string_view name, JsonValue value) {
    return Bodies{accept, reference(next, 0), changed(reference(next, 1), name, std::move(value))};
  };
  const auto with_commit = [&](std::string_view name, JsonValue value) {
    auto bodies = group(next);
    bodies.back().set(name, std::move(value));
    return bodies;
  };
  const auto inside = [&](JsonValue body) { return group(next, {std::move(body)}); };

  expect_contradiction({accept, accepted({.number = 4, .first = 9, .last = 9})},
                       "a batch begins inside another");
  expect_contradiction(with_accept("batch_id", batch_id(1)), "already committed");
  expect_contradiction(with_accept("signing_key_id", nullptr), "signature facts disagree");
  expect_contradiction(with_accept("manifest_hash", nullptr), "signature facts disagree");
  expect_contradiction(with_accept("source_authenticity", "unverified"),
                       "signature facts disagree");
  expect_contradiction(with_accept("sync_mode", "none"), "sync_mode");
  expect_contradiction(with_accept("record_count", 3), "more records than sequence numbers");
  expect_contradiction(with_accept("covered_last_sequence", "9"),
                       "does not account for its own records");
  expect_contradiction({accepted({.number = 3,
                                  .first = 6,
                                  .last = 7,
                                  .is_signed = false,
                                  .covered = SequenceRange{.first = 7, .last = 7}})},
                       "does not account for its own records");
  expect_contradiction({accepted({.number = 3, .first = 2, .last = 3})}, "already held");
  expect_contradiction({accepted({.number = 3, .first = 4, .last = 6})}, "already held");
  expect_contradiction(with_accept("last_sequence", "5"), "ends before it starts");

  expect_contradiction({reference(next, 0)}, "envelope_ref outside a batch");
  expect_contradiction({accept, reference(next, 1)}, "does not continue its batch");
  expect_contradiction(with_second_ref("batch_id", batch_id(1)), "does not continue its batch");
  expect_contradiction(with_second_ref("evidence_id", evidence_id(4)), "do not increase");
  expect_contradiction({accept, changed(reference(next, 0), "evidence_id", evidence_id(3))},
                       "do not increase");
  expect_contradiction({accept, changed(reference(next, 0), "source_sequence", "7")},
                       "outside the batch's range");
  expect_contradiction(with_second_ref("source_sequence", "6"), "outside the batch's range");
  expect_contradiction(with_second_ref("source_sequence", "8"), "outside the batch's range");

  expect_contradiction({commit(next, 1)}, "batch_commit outside a batch");
  expect_contradiction({accept, reference(next, 0), commit(next, head_.position + 1)},
                       "does not describe its batch");
  expect_contradiction(with_commit("accepted_position", "1"), "does not describe its batch");
  expect_contradiction(with_commit("first_evidence_id", evidence_id(5)),
                       "does not describe its batch");
  expect_contradiction(with_commit("last_evidence_id", evidence_id(6)),
                       "does not describe its batch");
  expect_contradiction(with_commit("envelope_count", 1), "does not describe its batch");
  expect_contradiction(with_commit("batch_id", batch_id(1)), "does not describe its batch");

  expect_contradiction({aborted(1, 1)}, "does not name the unfinished batch");
  expect_contradiction({accept, aborted(3, 1)}, "does not name the unfinished batch");

  expect_contradiction(inside(gap(4, 4)), "already accounted for");
  expect_contradiction(inside(gap(2, 2)), "already accounted for");
  expect_contradiction({filled(3, 7, 3, 4)}, "does not belong to its batch");
  expect_contradiction(inside(filled(3, 7, 3, 4)), "does not belong to its batch");
  const Batch late{.number = 3, .first = 3, .last = 4, .evidence = 4};
  expect_contradiction(group(late, {filled(3, 1, 3, 4)}), "names no open gap");

  expect_contradiction({loss(4, "3", "4")}, "does not belong to its batch");
  expect_contradiction(inside(loss(3, "3", "4")), "does not belong to its batch");
  expect_contradiction(inside(loss(6, "3", "4")), "does not belong to its batch");
  expect_contradiction(inside(loss(4, "3", "4", false)), "does not belong to its batch");
  expect_contradiction(inside(loss(4, "3", nullptr)), "states no range");
  expect_contradiction(inside(loss(4, "4", "3")), "states no range");
  expect_contradiction(inside(loss(4, "0", "3")), "states no range");
}

TEST_F(LedgerStateTest, EntriesThatNameNothingAreContradictions) {
  add({.last = 2});
  const auto duplicate = [](std::uint32_t batch, std::string_view position) {
    return entry("duplicate_received", {{.name = "batch_id", .value = batch_id(batch)},
                                        {.name = "commit_position", .value = position},
                                        {.name = "session_id", .value = std::string(32, 'c')}});
  };
  append({duplicate(1, "4")});
  expect_contradiction({duplicate(1, "1")}, "names no batch the ledger holds");
  expect_contradiction({duplicate(2, "4")}, "names no batch the ledger holds");
  expect_contradiction({accepted({.number = 2, .first = 3, .last = 3}), duplicate(1, "4")},
                       "an entry of another kind inside a batch");

  const auto conflict = [](std::string_view kind, JsonValue sequence, char offered) {
    return entry("conflict_detected", {{.name = "kind", .value = kind},
                                       {.name = "source_id", .value = "src-a"},
                                       {.name = "stream_epoch", .value = "1"},
                                       {.name = "batch_id", .value = batch_id(1)},
                                       {.name = "sequence", .value = std::move(sequence)},
                                       {.name = "held_hash", .value = hash_of('4')},
                                       {.name = "offered_hash", .value = hash_of(offered)},
                                       {.name = "rejection_position", .value = "1"}});
  };
  append({conflict("equivocation", "2", '6'), conflict("batch_conflict", nullptr, '6')});
  EXPECT_EQ(state_.conflicts(), 2U);
  expect_contradiction({conflict("equivocation", "2", '4')}, "states no conflict");
  expect_contradiction({conflict("equivocation", nullptr, '6')}, "states no conflict");
  expect_contradiction({conflict("batch_conflict", "2", '6')}, "states no conflict");
  expect_contradiction({conflict("disagreement", "2", '6')}, "states no conflict");

  const auto heartbeat = [](std::string_view type, std::string_view name, JsonValue value) {
    evidence::JsonObject members{{.name = "source_id", .value = "src-a"},
                                 {.name = "stream_epoch", .value = "1"}};
    members.push_back({.name = std::string(name), .value = std::move(value)});
    if (type == "heartbeat_missing") {
      members.push_back({.name = "interval_ms", .value = 5000});
    }
    return entry(type, std::move(members));
  };
  const auto missing = heartbeat("heartbeat_missing", "last_heartbeat_utc", kTime);
  expect_contradiction({heartbeat("heartbeat_resumed", "missing_position", "5")},
                       "names no open heartbeat_missing");
  append({missing});
  const auto position = evidence::to_decimal(head_.position);
  EXPECT_EQ(state_.stream(stream_)->heartbeat_missing, head_.position);
  expect_contradiction({missing}, "already recorded as missing");
  append({heartbeat("heartbeat_resumed", "missing_position", position)});
  EXPECT_FALSE(state_.stream(stream_)->heartbeat_missing.has_value());

  const auto tombstone = [](std::uint32_t batch, std::string_view bytes, bool erasure) {
    return entry("disposition_tombstone",
                 {{.name = "batch_id", .value = batch_id(batch)},
                  {.name = "disposed_object_hash",
                   .value = "sha256:" + std::string(60, 'a') + std::to_string(1000 + batch)},
                  {.name = "disposed_object_bytes", .value = bytes},
                  {.name = "custody_id", .value = id(kCustodyIdPrefix, 1)},
                  {.name = "retention_policy_version_at_ingest", .value = "1"},
                  {.name = "retention_policy_version_applied", .value = "1"},
                  {.name = "erasure", .value = erasure},
                  {.name = "remaining", .value = evidence::JsonArray{"envelopes"}}});
  };
  expect_contradiction({tombstone(1, "1000", true)}, "a disposition is not erasure");
  expect_contradiction({tombstone(1, "999", false)}, "names no stored original");
  expect_contradiction({tombstone(2, "1000", false)}, "names no stored original");
  append({tombstone(1, "1000", false)});
  EXPECT_TRUE(state_.batch(batch_id(1))->disposed());
  EXPECT_EQ(state_.object_bytes(), 500U);
  expect_contradiction({tombstone(1, "1000", false)}, "names no stored original");
}

// ---- Epoch links ----------------------------------------------------------------------------

TEST_F(LedgerStateTest, ALinkNeedsTheEndThatTheVaultHolds) {
  const auto hash = evidence::parse_hash_string(hash_of('4')).value();
  const auto other = evidence::parse_hash_string(hash_of('6')).value();
  const evidence::PreviousEpoch stated{
      .stream_epoch = 1, .last_sequence = 5, .last_record_hash = hash};
  EXPECT_TRUE(judge_epoch_link(stated, StreamTail{.sequence = 5, .record_hash = hash}).linked);
  EXPECT_EQ(judge_epoch_link(stated, std::nullopt).reason, kLinkNotHeld);
  EXPECT_EQ(judge_epoch_link(stated, StreamTail{.sequence = 4, .record_hash = hash}).reason,
            kLinkNotHeld);
  EXPECT_EQ(judge_epoch_link(stated, StreamTail{.sequence = 5, .record_hash = other}).reason,
            kLinkEndDiffers);
  EXPECT_EQ(judge_epoch_link(stated, StreamTail{.sequence = 6, .record_hash = hash}).reason,
            kLinkEndDiffers);
}

TEST_F(LedgerStateTest, AMissingLinkSaysWhyWithoutContradictingItself) {
  const auto missing = [](std::string_view reason, bool stated) {
    return entry("epoch_link_missing",
                 {{.name = "source_id", .value = "src-a"},
                  {.name = "stream_epoch", .value = "2"},
                  {.name = "reason", .value = reason},
                  {.name = "stated_previous_epoch", .value = stated ? JsonValue("1") : JsonValue()},
                  {.name = "stated_last_sequence", .value = stated ? JsonValue("5") : JsonValue()},
                  {.name = "stated_last_record_hash",
                   .value = stated ? JsonValue(hash_of('4')) : JsonValue()},
                  {.name = "held_last_sequence", .value = nullptr},
                  {.name = "held_last_record_hash", .value = nullptr}});
  };
  append({missing(kLinkNotHeld, true)});
  const auto& link = state_.stream({.source_id = "src-a", .stream_epoch = 2})->link;
  ASSERT_TRUE(link.has_value());
  EXPECT_FALSE(link->linked);
  EXPECT_EQ(link->reason, kLinkNotHeld);
  append({missing(kLinkStateLost, false)});
  expect_contradiction({missing(kLinkNotHeld, false)}, "epoch_link_missing");
  expect_contradiction({missing(kLinkStateLost, true)}, "epoch_link_missing");
  expect_contradiction({missing("unknown_reason", false)}, "epoch_link_missing");

  const auto linked = [](std::string_view previous) {
    return entry("epoch_linked", {{.name = "source_id", .value = "src-a"},
                                  {.name = "stream_epoch", .value = "2"},
                                  {.name = "previous_epoch", .value = previous},
                                  {.name = "previous_last_sequence", .value = "5"},
                                  {.name = "previous_last_record_hash", .value = hash_of('4')}});
  };
  append({linked("1")});
  EXPECT_TRUE(state_.stream({.source_id = "src-a", .stream_epoch = 2})->link->linked);
  expect_contradiction({linked("2")}, "does not name an earlier epoch");
}

TEST_F(LedgerStateTest, AnEntryOfALaterProgramIsCountedAndNotUnderstood) {
  append({entry("something_new", {{.name = "anything", .value = "at all"}})});
  EXPECT_EQ(state_.unknown_entries(), 1U);
  expect_contradiction({accepted({}), entry("something_new", {})},
                       "an entry of another kind inside a batch");
}

}  // namespace
}  // namespace agentforge::forensics
