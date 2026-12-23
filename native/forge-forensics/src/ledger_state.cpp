#include "agentforge/forensics/ledger_state.hpp"

#include <algorithm>
#include <array>
#include <iterator>
#include <string>
#include <utility>

#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "agentforge/forensics/custody.hpp"
#include "agentforge/forensics/ids.hpp"
#include "agentforge/forensics/layout.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using detail::StrictObject;
using evidence::JsonValue;
using evidence::Sha256Digest;
using evidence::StreamKey;

constexpr VaultErrorCode kCorrupt = VaultErrorCode::log_corrupt;
constexpr std::int64_t kMaxBatchRecords = 100'000;
constexpr std::int64_t kMaxHeartbeatIntervalMs = 86'400'000;

// The members of one entry type, with the three every body has.
class Body : public StrictObject {
 public:
  Body(const JsonValue& value, std::initializer_list<std::string_view> names)
      : StrictObject(value, "ledger entry", kCorrupt, names) {
    recorded_at_ = time("recorded_at_utc");
    if (!evidence::ledger::has_blinding_value(LogKind::evidence, value)) {
      problem("salt is not 16 bytes in hexadecimal");
    }
  }
  [[nodiscard]] const evidence::UtcTime& recorded_at() const noexcept { return recorded_at_; }

  [[nodiscard]] std::uint64_t positive(std::string_view name) {
    const auto number = decimal(name);
    if (number == 0) {
      problem(std::string(name) + " is zero");
    }
    return number;
  }
  [[nodiscard]] std::string id(std::string_view name, std::string_view prefix) {
    auto text = string(name);
    if (!evidence::parse_id(prefix, text)) {
      problem(std::string(name) + " is not an identifier of its kind");
    }
    return text;
  }
  [[nodiscard]] StreamKey stream() {
    return StreamKey{.source_id = string("source_id"), .stream_epoch = decimal("stream_epoch")};
  }
  [[nodiscard]] SequenceRange range(std::string_view first = "first_sequence",
                                    std::string_view last = "last_sequence") {
    const SequenceRange range{.first = positive(first), .last = positive(last)};
    if (range.last < range.first) {
      problem("the range ends before it starts");
    }
    return range;
  }
  [[nodiscard]] LogHead log_head(std::string_view name) {
    StrictObject head(member(name), "log head", kCorrupt, {"log_id", "position", "entry_hash"});
    static_cast<void>(head.string("log_id"));
    const LogHead result{.position = head.decimal("position"),
                         .entry_hash = head.digest("entry_hash")};
    if (!head.ok()) {
      problem(head.error().detail);
    }
    return result;
  }

 private:
  evidence::UtcTime recorded_at_;
};

template <typename T>
[[nodiscard]] VaultResult<T> contradiction(std::string_view what) {
  return vault_fail<T>(kCorrupt, std::string(what));
}

[[nodiscard]] std::optional<OpenGap> gap_around(const StreamState& stream,
                                                const SequenceRange& range) {
  auto next = stream.open_gaps.upper_bound(range.first);
  if (next == stream.open_gaps.begin()) {
    return std::nullopt;
  }
  const auto& gap = std::prev(next)->second;
  return gap.range.contains(range) ? std::optional(gap) : std::nullopt;
}

[[nodiscard]] bool overlaps_gap(const StreamState& stream, const SequenceRange& range) {
  return std::ranges::any_of(
      stream.open_gaps, [&range](const auto& entry) { return entry.second.range.overlaps(range); });
}

}  // namespace

EpochLink judge_epoch_link(const evidence::PreviousEpoch& stated,
                           const std::optional<StreamTail>& held) {
  EpochLink link{.linked = false, .reason = "", .stated = stated};
  if (!held.has_value() || held->sequence < stated.last_sequence) {
    link.reason = kLinkNotHeld;
  } else if (held->sequence == stated.last_sequence &&
             held->record_hash == stated.last_record_hash) {
    link.linked = true;
  } else {
    link.reason = kLinkEndDiffers;
  }
  return link;
}

const HeldBatch* LedgerState::batch(std::string_view batch_id) const {
  const auto found = by_id_.find(batch_id);
  return found == by_id_.end() ? nullptr : &batches_[found->second];
}

const BatchWithoutRecords* LedgerState::batch_without_records(std::string_view batch_id) const {
  const auto found = without_records_.find(batch_id);
  return found == without_records_.end() ? nullptr : &found->second;
}

const HeldBatch* LedgerState::batch_of_evidence(std::string_view evidence_id) const {
  // The suffix alphabet is in ASCII order, so identifiers compare like the numbers they encode.
  const auto after =
      std::ranges::upper_bound(batches_, evidence_id, std::less<>{}, &HeldBatch::first_evidence_id);
  if (after == batches_.begin()) {
    return nullptr;
  }
  const auto& candidate = *std::prev(after);
  return evidence_id <= candidate.last_evidence_id ? &candidate : nullptr;
}

const StreamState* LedgerState::stream(const StreamKey& key) const {
  const auto found = streams_.find(key);
  return found == streams_.end() ? nullptr : &found->second;
}

std::optional<StreamTail> LedgerState::tail(const StreamKey& key) const {
  const auto* found = stream(key);
  if (found == nullptr || found->batches.empty()) {
    return std::nullopt;
  }
  const auto& last = batches_[found->batches.rbegin()->second];
  return StreamTail{.sequence = last.range.last, .record_hash = last.last_record_hash};
}

std::optional<std::uint64_t> LedgerState::coverage(const StreamKey& key,
                                                   const std::string& collector_id,
                                                   const std::string& nonce) const {
  const auto* found = stream(key);
  if (found == nullptr || found->nonces.empty() || found->nonces.front() != nonce) {
    return std::nullopt;
  }
  const auto run = found->coverage.find({collector_id, nonce});
  return run == found->coverage.end() || run->second.contiguous == 0
             ? std::nullopt
             : std::optional(run->second.contiguous);
}

std::optional<LedgerState::Unfinished> LedgerState::unfinished() const {
  if (!pending_.has_value()) {
    return std::nullopt;
  }
  return Unfinished{.batch_id = pending_->batch.batch_id,
                    .accepted_position = pending_->batch.accepted_position};
}

std::string_view LedgerState::capacity_level(std::string_view quota) const {
  const auto found = capacity_.find(quota);
  return found == capacity_.end() ? std::string_view{} : std::string_view(found->second);
}

VaultResult<void> LedgerState::apply(const StoredEntry& stored) {
  const bool was_pending = pending_.has_value();
  auto change = check(Entry{.position = stored.entry.position,
                            .previous = stored.entry.prev_entry_hash,
                            .location = stored.location,
                            .body = &stored.entry.body},
                      pending_);
  if (!change) {
    return vault_fail<void>(change.error().code, log_id_ + ": entry " +
                                                     std::to_string(stored.entry.position) + ": " +
                                                     change.error().detail);
  }
  if (change.value()) {
    if (was_pending && pending_.has_value() && !pending_->interrupted) {
      pending_->changes.push_back(std::move(change).value());
    } else {
      change.value()(*this);
    }
  }
  note_coverage(stored);
  locations_.push_back(stored.location);
  return VaultResult<void>::success();
}

void LedgerState::note_coverage(const StoredEntry& stored) {
  const auto position = stored.entry.position;
  if (checkpoint_.has_value() && checkpoint_->entry_position == position &&
      checkpoint_->position + 1 == position) {
    uncovered_since_.reset();  // Everything before the checkpoint's own entry.
    return;
  }
  if (uncovered_since_.has_value()) {
    return;
  }
  const auto* recorded = stored.entry.body.find("recorded_at_utc");
  const auto* text = recorded == nullptr ? nullptr : recorded->if_string();
  if (text == nullptr) {
    return;
  }
  if (const auto time = evidence::parse_utc(*text)) {
    uncovered_since_ = time.value();
  }
}

VaultResult<void> LedgerState::preview(const LogHead& head,
                                       std::span<const JsonValue> bodies) const {
  auto pending = pending_;
  std::uint64_t position = head.position;
  for (const auto& body : bodies) {
    position += 1;
    // The predecessor and the place are not known before the append; only the first entry's
    // predecessor is, and a checkpoint is always appended alone.
    auto change = check(
        Entry{.position = position, .previous = head.entry_hash, .location = {}, .body = &body},
        pending);
    if (!change) {
      return vault_fail<void>(
          VaultErrorCode::internal_error,
          log_id_ + ": refused to write a contradicting entry: " + change.error().detail);
    }
  }
  return VaultResult<void>::success();
}

VaultResult<LedgerState::Change> LedgerState::check(const Entry& entry,
                                                    std::optional<Pending>& pending) const {
  // Where an entry may stand: between batches, or also between batch_accepted and batch_commit.
  struct Rule {
    std::string_view type;
    VaultResult<Change> (*check)(const LedgerState&, const Entry&, std::optional<Pending>&);
    bool inside_batch;
  };
  static constexpr std::array<Rule, 20> kRules{{
      {"batch_accepted", &LedgerState::check_accepted, true},
      {"envelope_ref", &LedgerState::check_ref, true},
      {"batch_commit", &LedgerState::check_commit, true},
      {"batch_aborted", &LedgerState::check_aborted, true},
      {"gap_detected", &LedgerState::check_gap, true},
      {"gap_filled", &LedgerState::check_gap_filled, true},
      {"epoch_linked", &LedgerState::check_linked, true},
      {"epoch_link_missing", &LedgerState::check_link_missing, true},
      {"epoch_reused", &LedgerState::check_epoch_reused, true},
      {"loss_declared", &LedgerState::check_loss, true},
      {"recovery", &LedgerState::check_recovery, true},
      {"batch_without_records", &LedgerState::check_without_records, false},
      {"duplicate_received", &LedgerState::check_duplicate, false},
      {"range_restated", &LedgerState::check_restated, false},
      {"conflict_detected", &LedgerState::check_conflict, false},
      {"heartbeat_missing", &LedgerState::check_heartbeat_missing, false},
      {"heartbeat_resumed", &LedgerState::check_heartbeat_resumed, false},
      {"capacity_crossed", &LedgerState::check_capacity, false},
      {"checkpoint_written", &LedgerState::check_checkpoint, false},
      {"disposition_tombstone", &LedgerState::check_tombstone, false},
  }};
  const auto* type_member = entry.body->find("entry_type");
  const auto* type = type_member == nullptr ? nullptr : type_member->if_string();
  if (type == nullptr) {
    return contradiction<Change>("no entry_type");
  }
  if (pending.has_value() && pending->interrupted && *type != "recovery" &&
      *type != "batch_aborted") {
    return contradiction<Change>("a batch goes on after a recovery");
  }
  const auto* rule = std::ranges::find(kRules, std::string_view(*type), &Rule::type);
  if (pending.has_value() && (rule == kRules.end() || !rule->inside_batch)) {
    return contradiction<Change>("an entry of another kind inside a batch");
  }
  if (rule == kRules.end()) {
    return VaultResult<Change>::success([](LedgerState& state) { ++state.unknown_entries_; });
  }
  return rule->check(*this, entry, pending);
}

VaultResult<LedgerState::Change> LedgerState::check_accepted(const LedgerState& ledger,
                                                             const Entry& entry,
                                                             std::optional<Pending>& pending) {
  Body body(*entry.body, {"entry_type",
                          "recorded_at_utc",
                          "salt",
                          "batch_id",
                          "manifest_hash",
                          "collector_id",
                          "source_id",
                          "stream_epoch",
                          "stream_nonce",
                          "session_id",
                          "first_sequence",
                          "last_sequence",
                          "covered_first_sequence",
                          "covered_last_sequence",
                          "record_count",
                          "acquired_object_hash",
                          "acquired_object_bytes",
                          "signing_key_id",
                          "source_authenticity",
                          "verification_policy_version",
                          "retention_policy_version",
                          "retention_basis_utc",
                          "sync_mode"});
  Pending next;
  auto& batch = next.batch;
  batch.batch_id = body.id("batch_id", evidence::kBatchIdPrefix);
  batch.manifest_hash = body.nullable_digest("manifest_hash");
  batch.collector_id = body.string("collector_id");
  batch.stream = body.stream();
  batch.stream_nonce = body.string("stream_nonce");
  static_cast<void>(body.string("session_id"));
  batch.range = body.range();
  batch.covered = body.range("covered_first_sequence", "covered_last_sequence");
  batch.record_count =
      static_cast<std::uint32_t>(body.integer("record_count", 1, kMaxBatchRecords));
  batch.acquired = StoredObject{.hash = body.digest("acquired_object_hash"),
                                .bytes = body.positive("acquired_object_bytes")};
  const auto key = body.nullable_string("signing_key_id");
  const auto authenticity = body.string("source_authenticity");
  batch.verification_policy_version = body.string("verification_policy_version");
  batch.retention_policy_version = body.positive("retention_policy_version");
  batch.retention_basis_utc = body.time("retention_basis_utc");
  const auto sync_mode = body.string("sync_mode");
  batch.accepted_at_utc = body.recorded_at();
  batch.accepted_position = entry.position;
  batch.signature_verified = authenticity == "batch_signature_verified";
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (pending.has_value()) {
    return contradiction<Change>("a batch begins inside another");
  }
  if (ledger.batch(batch.batch_id) != nullptr || ledger.without_records_.contains(batch.batch_id)) {
    return contradiction<Change>("the batch is already committed");
  }
  if ((!batch.signature_verified && authenticity != "unverified") ||
      batch.signature_verified != batch.manifest_hash.has_value() ||
      batch.signature_verified != key.has_value()) {
    return contradiction<Change>("signature facts disagree");
  }
  if (sync_mode != to_string(SyncMode::full) &&
      sync_mode != to_string(SyncMode::process_crash_only)) {
    return contradiction<Change>("sync_mode");
  }
  if (batch.record_count > batch.range.last - batch.range.first + 1) {
    return contradiction<Change>("more records than sequence numbers");
  }
  if (!batch.covered.contains(batch.range) ||
      (batch.signature_verified && batch.covered != batch.range)) {
    return contradiction<Change>("the batch does not account for its own records");
  }
  if (const auto* held = ledger.stream(batch.stream); held != nullptr) {
    auto after = held->batches.upper_bound(batch.range.last);
    if (after != held->batches.begin() &&
        ledger.batches_[std::prev(after)->second].range.last >= batch.range.first) {
      return contradiction<Change>("the range is already held");
    }
  }
  next.last_evidence_id = ledger.last_evidence_id_;
  const auto acquired = batch.acquired;
  pending = std::move(next);
  // Named at once: the object belongs to an entry even if the batch is aborted. A set insert that
  // counts only at the commit would list it as an orphan.
  return VaultResult<Change>::success(
      [acquired](LedgerState& state) { state.name_object(acquired); });
}

VaultResult<LedgerState::Change> LedgerState::check_ref(const LedgerState& /*ledger*/,
                                                        const Entry& entry,
                                                        std::optional<Pending>& pending) {
  Body body(*entry.body, {"entry_type", "recorded_at_utc", "salt", "batch_id", "leaf_index",
                          "evidence_id", "source_sequence", "content_hash", "envelope_hash"});
  const auto batch_id = body.string("batch_id");
  const auto leaf = body.integer("leaf_index", 0, kMaxBatchRecords - 1);
  auto evidence_id = body.id("evidence_id", evidence::kEvidenceIdPrefix);
  const auto sequence = body.positive("source_sequence");
  const auto content = body.digest("content_hash");
  static_cast<void>(body.digest("envelope_hash"));
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (!pending.has_value()) {
    return contradiction<Change>("envelope_ref outside a batch");
  }
  auto& batch = pending->batch;
  if (batch_id != batch.batch_id || leaf != pending->refs || pending->refs >= batch.record_count) {
    return contradiction<Change>("envelope_ref does not continue its batch");
  }
  if (evidence_id <= pending->last_evidence_id) {
    return contradiction<Change>("evidence IDs do not increase");
  }
  if (pending->refs == 0 ? sequence != batch.range.first
                         : (sequence <= pending->last_sequence || sequence > batch.range.last)) {
    return contradiction<Change>("envelope_ref outside the batch's range");
  }
  if (pending->refs == 0) {
    batch.first_evidence_id = evidence_id;
    batch.first_record_hash = content;
    batch.first_ref = entry.location;
  }
  batch.last_evidence_id = evidence_id;
  batch.last_record_hash = content;
  batch.last_ref = entry.location;
  pending->last_evidence_id = std::move(evidence_id);
  pending->last_sequence = sequence;
  pending->refs += 1;
  return VaultResult<Change>::success({});
}

VaultResult<LedgerState::Change> LedgerState::check_commit(const LedgerState& /*ledger*/,
                                                           const Entry& entry,
                                                           std::optional<Pending>& pending) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "batch_id", "accepted_position",
             "first_evidence_id", "last_evidence_id", "envelope_count", "derived_object_hash",
             "derived_object_bytes", "envelope_builder_version"});
  const auto batch_id = body.string("batch_id");
  const auto accepted = body.positive("accepted_position");
  const auto first = body.string("first_evidence_id");
  const auto last = body.string("last_evidence_id");
  const auto count = body.integer("envelope_count", 1, kMaxBatchRecords);
  const StoredObject envelopes{.hash = body.digest("derived_object_hash"),
                               .bytes = body.positive("derived_object_bytes")};
  static_cast<void>(body.positive("envelope_builder_version"));
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (!pending.has_value()) {
    return contradiction<Change>("batch_commit outside a batch");
  }
  auto& batch = pending->batch;
  if (batch_id != batch.batch_id || accepted != batch.accepted_position || count != pending->refs ||
      pending->refs != batch.record_count || first != batch.first_evidence_id ||
      last != batch.last_evidence_id || pending->last_sequence != batch.range.last) {
    return contradiction<Change>("batch_commit does not describe its batch");
  }
  batch.commit_position = entry.position;
  batch.envelopes = envelopes;
  Change change = [done = std::move(*pending)](LedgerState& state) {
    state.name_object(done.batch.envelopes);
    state.last_evidence_id_ = done.batch.last_evidence_id;
    state.insert(done.batch);
    for (const auto& annotation : done.changes) {
      annotation(state);
    }
  };
  pending.reset();
  return VaultResult<Change>::success(std::move(change));
}

VaultResult<LedgerState::Change> LedgerState::check_aborted(const LedgerState& /*ledger*/,
                                                            const Entry& entry,
                                                            std::optional<Pending>& pending) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "batch_id", "accepted_position", "reason"});
  const auto batch_id = body.string("batch_id");
  const auto accepted = body.positive("accepted_position");
  static_cast<void>(body.string("reason"));
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (!pending.has_value() || batch_id != pending->batch.batch_id ||
      accepted != pending->batch.accepted_position) {
    return contradiction<Change>("batch_aborted does not name the unfinished batch");
  }
  // Its annotations never count. Its evidence IDs are not used again.
  auto last_id = pending->last_evidence_id;
  pending.reset();
  return VaultResult<Change>::success(
      [last_id = std::move(last_id)](LedgerState& state) { state.last_evidence_id_ = last_id; });
}

VaultResult<LedgerState::Change> LedgerState::check_without_records(
    const LedgerState& ledger, const Entry& entry, std::optional<Pending>& /*pending*/) {
  Body body(*entry.body, {"entry_type", "recorded_at_utc", "salt", "batch_id", "collector_id",
                          "source_id", "stream_epoch", "stream_nonce", "session_id",
                          "covered_first_sequence", "covered_last_sequence", "acquired_object_hash",
                          "acquired_object_bytes", "sync_mode"});
  auto batch_id = body.id("batch_id", evidence::kBatchIdPrefix);
  BatchWithoutRecords batch;
  batch.collector_id = body.string("collector_id");
  batch.stream = body.stream();
  batch.stream_nonce = body.string("stream_nonce");
  static_cast<void>(body.string("session_id"));
  batch.covered = body.range("covered_first_sequence", "covered_last_sequence");
  batch.acquired = StoredObject{.hash = body.digest("acquired_object_hash"),
                                .bytes = body.positive("acquired_object_bytes")};
  batch.position = entry.position;
  static_cast<void>(body.string("sync_mode"));
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (ledger.batch(batch_id) != nullptr || ledger.without_records_.contains(batch_id)) {
    return contradiction<Change>("the batch is already held");
  }
  return VaultResult<Change>::success([batch_id = std::move(batch_id), batch](LedgerState& state) {
    state.name_object(batch.acquired);
    state.cover(batch.stream, {batch.collector_id, batch.stream_nonce}, batch.covered);
    state.add_acquisition(batch_id, batch.collector_id, batch.stream, batch.covered, batch.position,
                          batch.acquired.hash, 0);
    state.without_records_.emplace(batch_id, batch);
  });
}

VaultResult<LedgerState::Change> LedgerState::check_duplicate(const LedgerState& ledger,
                                                              const Entry& entry,
                                                              std::optional<Pending>& /*pending*/) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "batch_id", "commit_position", "session_id"});
  const auto batch_id = body.string("batch_id");
  const auto commit = body.positive("commit_position");
  static_cast<void>(body.string("session_id"));
  if (!body.ok()) {
    return body.failure<Change>();
  }
  const auto* held = ledger.batch(batch_id);
  const auto* empty = ledger.batch_without_records(batch_id);
  if ((held == nullptr || held->commit_position != commit) &&
      (empty == nullptr || empty->position != commit)) {
    return contradiction<Change>("duplicate_received names no batch the ledger holds");
  }
  return VaultResult<Change>::success({});
}

VaultResult<LedgerState::Change> LedgerState::check_restated(const LedgerState& ledger,
                                                             const Entry& entry,
                                                             std::optional<Pending>& /*pending*/) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "batch_id", "collector_id", "source_id",
             "stream_epoch", "first_sequence", "last_sequence", "session_id",
             "acquired_object_hash", "acquired_object_bytes", "held_commit_positions"});
  auto batch_id = body.id("batch_id", evidence::kBatchIdPrefix);
  auto collector_id = body.string("collector_id");
  auto key = body.stream();
  const auto range = body.range();
  static_cast<void>(body.string("session_id"));
  const StoredObject acquired{.hash = body.digest("acquired_object_hash"),
                              .bytes = body.positive("acquired_object_bytes")};
  const auto* positions = body.member("held_commit_positions").if_array();
  if (!body.ok()) {
    return body.failure<Change>();
  }
  const auto* held = ledger.stream(key);
  if (positions == nullptr || positions->empty() || held == nullptr) {
    return contradiction<Change>("range_restated names no held batch");
  }
  // The batches that overlap the range, in order: exactly those, and together they cover it.
  std::uint64_t covered = range.first - 1;
  std::size_t index = 0;
  for (const auto& [first, number] : held->batches) {
    const auto& batch = ledger.batches_[number];
    if (!batch.range.overlaps(range)) {
      continue;
    }
    const auto* named = index < positions->size() ? (*positions)[index].if_string() : nullptr;
    if (named == nullptr || *named != evidence::to_decimal(batch.commit_position) ||
        first > covered + 1) {
      return contradiction<Change>("range_restated does not name the batches that hold the range");
    }
    covered = std::max(covered, batch.range.last);
    ++index;
  }
  if (index != positions->size() || covered < range.last) {
    return contradiction<Change>("range_restated names a range that is not held");
  }
  return VaultResult<Change>::success(
      [batch_id = std::move(batch_id), collector_id = std::move(collector_id), key = std::move(key),
       range, acquired, position = entry.position](LedgerState& state) {
        state.name_object(acquired);
        state.add_acquisition(batch_id, collector_id, key, range, position, acquired.hash, 0);
      });
}

VaultResult<LedgerState::Change> LedgerState::check_conflict(const LedgerState& /*ledger*/,
                                                             const Entry& entry,
                                                             std::optional<Pending>& /*pending*/) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "kind", "source_id", "stream_epoch",
             "batch_id", "sequence", "held_hash", "offered_hash", "rejection_position"});
  const auto kind = body.string("kind");
  static_cast<void>(body.stream());
  const auto batch_id = body.nullable_string("batch_id");
  const auto sequence = body.nullable_decimal("sequence");
  const auto held = body.digest("held_hash");
  const auto offered = body.digest("offered_hash");
  const auto rejection = body.positive("rejection_position");
  if (!body.ok()) {
    return body.failure<Change>();
  }
  const bool batch_conflict = kind == "batch_conflict";
  if ((!batch_conflict && kind != "equivocation") || batch_conflict == sequence.has_value() ||
      (batch_conflict && !batch_id.has_value()) || held == offered) {
    return contradiction<Change>("conflict_detected states no conflict");
  }
  return VaultResult<Change>::success([rejection](LedgerState& state) {
    ++state.conflicts_;
    state.last_rejection_position_ = std::max(state.last_rejection_position_, rejection);
  });
}

VaultResult<LedgerState::Change> LedgerState::check_gap(const LedgerState& ledger,
                                                        const Entry& entry,
                                                        std::optional<Pending>& /*pending*/) {
  Body body(*entry.body, {"entry_type", "recorded_at_utc", "salt", "source_id", "stream_epoch",
                          "first_sequence", "last_sequence", "declared"});
  auto key = body.stream();
  OpenGap gap{.range = body.range(), .position = entry.position, .declared = false};
  gap.declared = body.boolean("declared");
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (const auto* held = ledger.stream(key); held != nullptr) {
    const bool inside = std::ranges::any_of(held->batches, [&](const auto& item) {
      return ledger.batches_[item.second].range.overlaps(gap.range);
    });
    if (inside || overlaps_gap(*held, gap.range)) {
      return contradiction<Change>("gap_detected names sequences already accounted for");
    }
  }
  return VaultResult<Change>::success([key = std::move(key), gap](LedgerState& state) {
    state.streams_[key].open_gaps.emplace(gap.range.first, gap);
  });
}

VaultResult<LedgerState::Change> LedgerState::check_gap_filled(const LedgerState& ledger,
                                                               const Entry& entry,
                                                               std::optional<Pending>& pending) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "gap_position", "source_id", "stream_epoch",
             "first_sequence", "last_sequence", "batch_id", "links_verified"});
  const auto position = body.positive("gap_position");
  auto key = body.stream();
  const auto range = body.range();
  const auto batch_id = body.string("batch_id");
  static_cast<void>(body.boolean("links_verified"));
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (!pending.has_value() || pending->batch.batch_id != batch_id || pending->batch.stream != key ||
      !pending->batch.range.contains(range)) {
    return contradiction<Change>("gap_filled does not belong to its batch");
  }
  const auto* held = ledger.stream(key);
  const auto gap = held == nullptr ? std::nullopt : gap_around(*held, range);
  if (!gap.has_value() || gap->position != position) {
    return contradiction<Change>("gap_filled names no open gap");
  }
  return VaultResult<Change>::success(
      [key = std::move(key), range](LedgerState& state) { state.fill_gap(key, range); });
}

VaultResult<LedgerState::Change> LedgerState::check_linked(const LedgerState& /*ledger*/,
                                                           const Entry& entry,
                                                           std::optional<Pending>& /*pending*/) {
  Body body(*entry.body, {"entry_type", "recorded_at_utc", "salt", "source_id", "stream_epoch",
                          "previous_epoch", "previous_last_sequence", "previous_last_record_hash"});
  auto key = body.stream();
  EpochLink link{.linked = true, .reason = "", .stated = evidence::PreviousEpoch{}};
  link.stated->stream_epoch = body.decimal("previous_epoch");
  link.stated->last_sequence = body.positive("previous_last_sequence");
  link.stated->last_record_hash = body.digest("previous_last_record_hash");
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (link.stated->stream_epoch >= key.stream_epoch) {
    return contradiction<Change>("epoch_linked does not name an earlier epoch");
  }
  return VaultResult<Change>::success(
      [key = std::move(key), link](LedgerState& state) { state.streams_[key].link = link; });
}

VaultResult<LedgerState::Change> LedgerState::check_link_missing(
    const LedgerState& /*ledger*/, const Entry& entry, std::optional<Pending>& /*pending*/) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "source_id", "stream_epoch", "reason",
             "stated_previous_epoch", "stated_last_sequence", "stated_last_record_hash",
             "held_last_sequence", "held_last_record_hash"});
  auto key = body.stream();
  EpochLink link{.linked = false, .reason = body.string("reason"), .stated = std::nullopt};
  const auto epoch = body.nullable_decimal("stated_previous_epoch");
  const auto last = body.nullable_decimal("stated_last_sequence");
  const auto hash = body.nullable_digest("stated_last_record_hash");
  const auto held_last = body.nullable_decimal("held_last_sequence");
  const auto held_hash = body.nullable_digest("held_last_record_hash");
  if (!body.ok()) {
    return body.failure<Change>();
  }
  const bool stated = epoch.has_value();
  const bool needs_statement = link.reason == kLinkNotHeld || link.reason == kLinkEndDiffers;
  const bool known = needs_statement || link.reason == kLinkStateLost ||
                     link.reason == kLinkEarlierEpochHeld || link.reason == kLinkNotStated;
  if (!known || stated != last.has_value() || stated != hash.has_value() ||
      stated != needs_statement || held_last.has_value() != held_hash.has_value()) {
    return contradiction<Change>("epoch_link_missing");
  }
  if (stated) {
    link.stated = evidence::PreviousEpoch{
        .stream_epoch = *epoch, .last_sequence = *last, .last_record_hash = *hash};
  }
  return VaultResult<Change>::success(
      [key = std::move(key), link](LedgerState& state) { state.streams_[key].link = link; });
}

VaultResult<LedgerState::Change> LedgerState::check_epoch_reused(
    const LedgerState& ledger, const Entry& entry, std::optional<Pending>& /*pending*/) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "source_id", "stream_epoch", "collector_id",
             "held_stream_nonce", "offered_stream_nonce", "session_id"});
  auto key = body.stream();
  static_cast<void>(body.string("collector_id"));
  const auto held_nonce = body.string("held_stream_nonce");
  auto offered = body.string("offered_stream_nonce");
  static_cast<void>(body.string("session_id"));
  if (!body.ok()) {
    return body.failure<Change>();
  }
  const auto* held = ledger.stream(key);
  if (held == nullptr || held->nonces.empty() || held->nonces.front() != held_nonce ||
      std::ranges::find(held->nonces, offered) != held->nonces.end()) {
    return contradiction<Change>("epoch_reused does not name a new run");
  }
  return VaultResult<Change>::success(
      [key = std::move(key), offered = std::move(offered)](LedgerState& state) {
        // With a batch of the new run, the batch has named the nonce already.
        auto& nonces = state.streams_[key].nonces;
        if (std::ranges::find(nonces, offered) == nonces.end()) {
          nonces.push_back(offered);
        }
      });
}

VaultResult<LedgerState::Change> LedgerState::check_heartbeat_missing(
    const LedgerState& ledger, const Entry& entry, std::optional<Pending>& /*pending*/) {
  Body body(*entry.body, {"entry_type", "recorded_at_utc", "salt", "source_id", "stream_epoch",
                          "last_heartbeat_utc", "interval_ms"});
  auto key = body.stream();
  static_cast<void>(body.time("last_heartbeat_utc"));
  static_cast<void>(body.integer("interval_ms", 1, kMaxHeartbeatIntervalMs));
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (const auto* held = ledger.stream(key);
      held != nullptr && held->heartbeat_missing.has_value()) {
    return contradiction<Change>("the heartbeat is already recorded as missing");
  }
  return VaultResult<Change>::success(
      [key = std::move(key), position = entry.position](LedgerState& state) {
        state.streams_[key].heartbeat_missing = position;
      });
}

VaultResult<LedgerState::Change> LedgerState::check_heartbeat_resumed(
    const LedgerState& ledger, const Entry& entry, std::optional<Pending>& /*pending*/) {
  Body body(*entry.body, {"entry_type", "recorded_at_utc", "salt", "source_id", "stream_epoch",
                          "missing_position"});
  auto key = body.stream();
  const auto position = body.positive("missing_position");
  if (!body.ok()) {
    return body.failure<Change>();
  }
  const auto* held = ledger.stream(key);
  if (held == nullptr || held->heartbeat_missing != position) {
    return contradiction<Change>("heartbeat_resumed names no open heartbeat_missing");
  }
  return VaultResult<Change>::success([key = std::move(key)](LedgerState& state) {
    state.streams_[key].heartbeat_missing.reset();
  });
}

VaultResult<LedgerState::Change> LedgerState::check_loss(const LedgerState& /*ledger*/,
                                                         const Entry& entry,
                                                         std::optional<Pending>& pending) {
  Body body(*entry.body, {"entry_type", "recorded_at_utc", "salt", "source_id", "stream_epoch",
                          "marker_evidence_id", "stage", "reason", "from_sequence", "to_sequence",
                          "count", "source_authenticity"});
  auto key = body.stream();
  const auto marker = body.id("marker_evidence_id", evidence::kEvidenceIdPrefix);
  static_cast<void>(body.string("stage"));
  static_cast<void>(body.string("reason"));
  const auto from = body.nullable_decimal("from_sequence");
  const auto to = body.nullable_decimal("to_sequence");
  static_cast<void>(body.nullable_decimal("count"));
  const auto authenticity = body.string("source_authenticity");
  if (!body.ok()) {
    return body.failure<Change>();
  }
  if (!pending.has_value() || pending->batch.stream != key ||
      marker < pending->batch.first_evidence_id || marker > pending->batch.last_evidence_id ||
      (authenticity == "batch_signature_verified") != pending->batch.signature_verified) {
    return contradiction<Change>("loss_declared does not belong to its batch");
  }
  if (from.has_value() != to.has_value() || (from.has_value() && (*from == 0 || *to < *from))) {
    return contradiction<Change>("loss_declared states no range");
  }
  // Only a signed statement explains a gap; an unsigned one is recorded and changes nothing.
  if (!from.has_value() || !pending->batch.signature_verified) {
    return VaultResult<Change>::success({});
  }
  return VaultResult<Change>::success(
      [key = std::move(key), range = SequenceRange{.first = *from, .last = *to}](
          LedgerState& state) { state.streams_[key].declared_losses.push_back(range); });
}

VaultResult<LedgerState::Change> LedgerState::check_capacity(const LedgerState& /*ledger*/,
                                                             const Entry& entry,
                                                             std::optional<Pending>& /*pending*/) {
  Body body(*entry.body, {"entry_type", "recorded_at_utc", "salt", "quota", "level", "used_bytes",
                          "quota_bytes"});
  auto quota = body.string("quota");
  auto level = body.string("level");
  static_cast<void>(body.decimal("used_bytes"));
  static_cast<void>(body.positive("quota_bytes"));
  if (!body.ok()) {
    return body.failure<Change>();
  }
  return VaultResult<Change>::success([quota = std::move(quota), level = std::move(level)](
                                          LedgerState& state) { state.capacity_[quota] = level; });
}

VaultResult<LedgerState::Change> LedgerState::check_checkpoint(
    const LedgerState& ledger, const Entry& entry, std::optional<Pending>& /*pending*/) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "checkpoint_hash", "signed_checkpoint",
             "anchor_receipts", "custody_head", "rejections_head"});
  CheckpointMark mark;
  mark.hash = body.digest("checkpoint_hash");
  mark.entry_position = entry.position;
  mark.recorded_at_utc = body.recorded_at();
  mark.custody_head = body.log_head("custody_head");
  mark.rejections_head = body.log_head("rejections_head");
  if (body.member("anchor_receipts").if_array() == nullptr) {
    body.problem("anchor_receipts is not an array");
  }
  if (!body.ok()) {
    return body.failure<Change>();
  }
  const auto signed_checkpoint =
      evidence::decode_signed_checkpoint(body.member("signed_checkpoint"));
  if (!signed_checkpoint) {
    return contradiction<Change>("signed_checkpoint is not a checkpoint");
  }
  const auto& checkpoint = signed_checkpoint.value().checkpoint;
  const auto hash = evidence::checkpoint_hash(checkpoint);
  if (!hash || hash.value() != mark.hash || checkpoint.ledger_id != ledger.log_id_ ||
      checkpoint.position >= entry.position) {
    return contradiction<Change>("checkpoint_written does not describe its checkpoint");
  }
  mark.position = checkpoint.position;
  const auto previous =
      ledger.checkpoint_.has_value() ? std::optional(ledger.checkpoint_->hash) : std::nullopt;
  if (checkpoint.prev_checkpoint_hash != previous ||
      (ledger.checkpoint_.has_value() && checkpoint.position <= ledger.checkpoint_->position)) {
    return contradiction<Change>("the checkpoint does not continue the one before it");
  }
  if (checkpoint.position + 1 == entry.position && checkpoint.head_hash != entry.previous) {
    return contradiction<Change>("the checkpoint names another end of the log");
  }
  return VaultResult<Change>::success([mark](LedgerState& state) {
    state.checkpoint_ = mark;
    state.checkpoints_.push_back(mark);
  });
}

VaultResult<LedgerState::Change> LedgerState::check_recovery(const LedgerState& /*ledger*/,
                                                             const Entry& entry,
                                                             std::optional<Pending>& pending) {
  Body body(*entry.body, {"entry_type", "recorded_at_utc", "salt", "kind", "log_id",
                          "moved_bytes_hash", "moved_bytes", "orphan_object_hashes"});
  static_cast<void>(body.string("kind"));
  auto log_id = body.nullable_string("log_id");
  const auto moved = body.nullable_digest("moved_bytes_hash");
  const auto bytes = body.nullable_decimal("moved_bytes");
  const auto* listed = body.member("orphan_object_hashes").if_array();
  if (!body.ok() || listed == nullptr || log_id.has_value() != moved.has_value() ||
      bytes.has_value() != moved.has_value()) {
    return contradiction<Change>("recovery");
  }
  if (pending.has_value()) {
    // It counts at once, also after an unfinished batch: that batch is then aborted.
    pending->interrupted = true;
  }
  std::vector<Sha256Digest> orphans;
  orphans.reserve(listed->size());
  for (const auto& item : *listed) {
    const auto* text = item.if_string();
    const auto hash = text == nullptr ? evidence::Result<Sha256Digest>::failure(evidence::Error{})
                                      : evidence::parse_hash_string(*text);
    if (!hash) {
      return contradiction<Change>("recovery lists something that is not a hash");
    }
    orphans.push_back(hash.value());
  }
  std::optional<MovedEndKey> end;
  if (log_id.has_value() && moved.has_value()) {
    end.emplace(*std::move(log_id), *moved);
  }
  return VaultResult<Change>::success(
      [end = std::move(end), orphans = std::move(orphans)](LedgerState& state) {
        if (end.has_value()) {
          ++state.moved_ends_[*end];
        }
        for (const auto& orphan : orphans) {
          state.named_objects_.emplace(orphan, 0);
        }
      });
}

VaultResult<LedgerState::Change> LedgerState::check_tombstone(const LedgerState& ledger,
                                                              const Entry& entry,
                                                              std::optional<Pending>& /*pending*/) {
  Body body(*entry.body,
            {"entry_type", "recorded_at_utc", "salt", "batch_id", "disposed_object_hash",
             "disposed_object_bytes", "custody_id", "retention_policy_version_at_ingest",
             "retention_policy_version_applied", "erasure", "remaining"});
  const auto batch_id = body.string("batch_id");
  const StoredObject object{.hash = body.digest("disposed_object_hash"),
                            .bytes = body.positive("disposed_object_bytes")};
  static_cast<void>(body.id("custody_id", kCustodyIdPrefix));
  static_cast<void>(body.positive("retention_policy_version_at_ingest"));
  static_cast<void>(body.positive("retention_policy_version_applied"));
  if (body.boolean("erasure")) {
    body.problem("a disposition is not erasure");
  }
  if (!body.ok()) {
    return body.failure<Change>();
  }
  const auto found = ledger.by_id_.find(batch_id);
  if (found == ledger.by_id_.end() || ledger.batches_[found->second].disposed() ||
      ledger.batches_[found->second].acquired != object) {
    return contradiction<Change>("disposition_tombstone names no stored original");
  }
  return VaultResult<Change>::success(
      [index = found->second, position = entry.position](LedgerState& state) {
        auto& batch = state.batches_[index];
        batch.tombstone_position = position;
        auto& bytes = state.named_objects_[batch.acquired.hash];
        state.object_bytes_ -= bytes;
        bytes = 0;
      });
}

void LedgerState::name_object(const StoredObject& object) {
  auto& bytes = named_objects_[object.hash];
  object_bytes_ += object.bytes - bytes;
  bytes = object.bytes;
}

void LedgerState::add_acquisition(const std::string& batch_id, const std::string& collector_id,
                                  const StreamKey& stream, const SequenceRange& range,
                                  std::uint64_t position, const Sha256Digest& object,
                                  std::uint64_t evidence_count) {
  acquisitions_.push_back({.batch_id = batch_id,
                           .collector_id = collector_id,
                           .source_id = stream.source_id,
                           .stream_epoch = stream.stream_epoch,
                           .first_sequence = range.first,
                           .last_sequence = range.last,
                           .commit_position = position,
                           .basis = "",
                           .object = object,
                           .evidence_count = evidence_count});
}

void LedgerState::insert(HeldBatch batch) {
  const auto index = batches_.size();
  streams_[batch.stream].batches.emplace(batch.range.first, index);
  by_id_.emplace(batch.batch_id, index);
  cover(batch.stream, {batch.collector_id, batch.stream_nonce}, batch.covered);
  add_acquisition(batch.batch_id, batch.collector_id, batch.stream, batch.range,
                  batch.commit_position, batch.acquired.hash, batch.record_count);
  batches_.push_back(std::move(batch));
}

void LedgerState::cover(const StreamKey& stream, const StreamRun& run, const SequenceRange& range) {
  auto& state = streams_[stream];
  if (std::ranges::find(state.nonces, run.second) == state.nonces.end()) {
    state.nonces.push_back(run.second);
  }
  auto& coverage = state.coverage[run];
  auto& end = coverage.ahead[range.first];
  end = std::max(end, range.last);
  while (!coverage.ahead.empty() && coverage.ahead.begin()->first <= coverage.contiguous + 1) {
    coverage.contiguous = std::max(coverage.contiguous, coverage.ahead.begin()->second);
    coverage.ahead.erase(coverage.ahead.begin());
  }
}

void LedgerState::fill_gap(const StreamKey& stream, const SequenceRange& range) {
  auto& gaps = streams_[stream].open_gaps;
  const auto found = std::ranges::find_if(
      gaps, [&range](const auto& entry) { return entry.second.range.contains(range); });
  if (found == gaps.end()) {
    return;
  }
  const OpenGap gap = found->second;
  gaps.erase(found);
  if (gap.range.first < range.first) {
    OpenGap before = gap;
    before.range.last = range.first - 1;
    gaps.emplace(before.range.first, before);
  }
  if (range.last < gap.range.last) {
    OpenGap after = gap;
    after.range.first = range.last + 1;
    gaps.emplace(after.range.first, after);
  }
}

}  // namespace agentforge::forensics
