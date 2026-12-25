#include "agentforge/forensics/placement.hpp"

#include <algorithm>
#include <iterator>
#include <map>
#include <string_view>
#include <utility>

#include "agentforge/evidence/encoding.hpp"

namespace agentforge::forensics {
namespace {

using evidence::Sha256Digest;
using evidence::SourceRecord;
using evidence::StreamKey;

/// A restated range names every commit that holds it. More of them are refused.
constexpr std::size_t kMaxHeldPositions = 256;

[[nodiscard]] Placement refusal(std::string_view reason, std::string_view detail,
                                std::optional<Conflict> conflict = std::nullopt) {
  Placement placement;
  placement.kind = Placement::Kind::refused;
  placement.refused = {
      .reason = std::string(reason), .detail = std::string(detail), .tenant_id = ""};
  placement.conflict = conflict;
  return placement;
}

[[nodiscard]] Placement duplicate(std::uint64_t position) {
  Placement placement;
  placement.kind = Placement::Kind::duplicate;
  placement.held_positions = {position};
  return placement;
}

[[nodiscard]] std::string at_sequence(std::uint64_t sequence) {
  return "sequence " + evidence::to_decimal(sequence);
}

// The end of an epoch as its source signed it. An unsigned batch has no hash the source knows, so
// its end cannot confirm or contradict what a later epoch states.
[[nodiscard]] std::optional<StreamTail> signed_tail(const LedgerState& ledger,
                                                    const StreamKey& key) {
  const auto* stream = ledger.stream(key);
  if (stream == nullptr || stream->batches.empty() ||
      !ledger.batches()[stream->batches.rbegin()->second].signature_verified) {
    return std::nullopt;
  }
  return ledger.tail(key);
}

// Do the ranges together contain every number of `wanted`?
[[nodiscard]] bool covers(std::vector<SequenceRange> ranges, const SequenceRange& wanted) {
  std::ranges::sort(ranges, std::less<>{}, &SequenceRange::first);
  std::uint64_t next = wanted.first;
  for (const auto& range : ranges) {
    if (range.first > next) {
      return false;
    }
    if (range.last >= wanted.last) {
      return true;
    }
    next = std::max(next, range.last + 1);
  }
  return false;
}

class Placer {
 public:
  Placer(const CheckedBatch& batch, const Sha256Digest& received, const LedgerState& ledger,
         const ObjectStore& derived)
      : batch_(&batch),
        received_(received),
        ledger_(&ledger),
        derived_(&derived),
        stream_(ledger.stream(batch.submission.stream)) {}

  [[nodiscard]] VaultResult<Placement> run() {
    using Outcome = VaultResult<Placement>;
    if (auto known = by_identifier(); known.has_value()) {
      return Outcome::success(std::move(*known));
    }
    const auto range = batch_->range();
    if (!range.has_value()) {
      Placement placement;
      placement.kind = Placement::Kind::without_records;
      placement.reused_nonce = other_run();
      return Outcome::success(std::move(placement));
    }
    range_ = *range;
    if (const auto held = overlapping(); !held.empty()) {
      return overlap(held);
    }
    auto refused = check_neighbours();
    if (!refused) {
      return Outcome::failure(std::move(refused).error());
    }
    if (auto& found = refused.value(); found.has_value()) {
      return Outcome::success(std::move(*found));
    }
    Placement placement;
    placement.reused_nonce = other_run();
    find_gaps(placement);
    if (auto linked = find_links(placement); !linked) {
      return Outcome::failure(std::move(linked).error());
    }
    return Outcome::success(std::move(placement));
  }

 private:
  [[nodiscard]] const std::vector<SourceRecord>& records() const {
    return batch_->submission.records;
  }

  // The same batch_id: the same batch, or a contradiction.
  [[nodiscard]] std::optional<Placement> by_identifier() const {
    const auto& batch_id = batch_->submission.batch_id;
    const auto decide = [&](std::uint64_t position, const Sha256Digest& held,
                            const Sha256Digest& offered) {
      return held == offered ? duplicate(position)
                             : refusal("batch_conflict", "",
                                       Conflict{.sequence = std::nullopt,
                                                .held_hash = held,
                                                .offered_hash = offered});
    };
    if (const auto* empty = ledger_->batch_without_records(batch_id); empty != nullptr) {
      return decide(empty->position, empty->acquired.hash, received_);
    }
    const auto* held = ledger_->batch(batch_id);
    if (held == nullptr) {
      return std::nullopt;
    }
    // A signed batch is its manifest: the same one may arrive in other bytes.
    return held->manifest_hash.has_value() && batch_->manifest_hash.has_value()
               ? decide(held->commit_position, *held->manifest_hash, *batch_->manifest_hash)
               : decide(held->commit_position, held->acquired.hash, received_);
  }

  [[nodiscard]] std::optional<std::string> other_run() const {
    const auto& nonce = batch_->submission.stream_nonce;
    if (stream_ == nullptr || stream_->nonces.empty() ||
        std::ranges::find(stream_->nonces, nonce) != stream_->nonces.end()) {
      return std::nullopt;
    }
    return stream_->nonces.front();
  }

  // The held batches whose range overlaps this one's, in order of sequence.
  [[nodiscard]] std::vector<const HeldBatch*> overlapping() const {
    std::vector<const HeldBatch*> held;
    if (stream_ == nullptr) {
      return held;
    }
    auto next = stream_->batches.upper_bound(range_.first);
    if (next != stream_->batches.begin()) {
      --next;
    }
    for (; next != stream_->batches.end() && next->first <= range_.last; ++next) {
      const auto& batch = ledger_->batches()[next->second];
      if (batch.range.overlaps(range_)) {
        held.push_back(&batch);
      }
    }
    return held;
  }

  // Some of the sequences are held. Equal records make it a restatement, a different one a
  // contradiction. Only part of the range held is neither, and no source produces it.
  [[nodiscard]] VaultResult<Placement> overlap(const std::vector<const HeldBatch*>& held) const {
    using Outcome = VaultResult<Placement>;
    if (held.size() > kMaxHeldPositions) {
      return Outcome::success(
          refusal("sequence_range_mismatch", "overlaps more batches than one entry can name"));
    }
    std::vector<SequenceRange> ranges;
    Placement restated;
    restated.kind = Placement::Kind::restated;
    for (const auto* batch : held) {
      const auto stored = read_held(*derived_, *batch);
      if (!stored) {
        return Outcome::failure(stored.error());
      }
      const auto difference = first_difference(*batch, stored.value());
      if (!difference) {
        return Outcome::failure(difference.error());
      }
      if (const auto& conflict = difference.value(); conflict.has_value()) {
        return Outcome::success(
            refusal("equivocation", at_sequence(conflict->sequence.value_or(0)), conflict));
      }
      ranges.push_back(batch->range);
      restated.held_positions.push_back(batch->commit_position);
    }
    if (!covers(std::move(ranges), range_)) {
      auto partly = refusal("sequence_range_mismatch", "part of the range is already held");
      partly.refused.partly_held = true;
      return Outcome::success(std::move(partly));
    }
    return Outcome::success(std::move(restated));
  }

  [[nodiscard]] VaultResult<std::optional<Conflict>> first_difference(
      const HeldBatch& held, const DerivedBatch& stored) const {
    using Outcome = VaultResult<std::optional<Conflict>>;
    // Two signed records are equal when their hashes are. The salt of an unsigned record is the
    // vault's own, so there the events are compared.
    const bool by_hash = held.signature_verified && batch_->is_signed();
    auto offered = records().begin();
    for (const auto& item : stored.records) {
      const auto record = source_record_of(item);
      if (!record) {
        return Outcome::failure(record.error());
      }
      const auto sequence = record.value().ordering.source_sequence;
      offered = std::lower_bound(offered, records().end(), sequence,
                                 [](const SourceRecord& left, std::uint64_t right) {
                                   return left.ordering.source_sequence < right;
                                 });
      if (offered == records().end()) {
        break;
      }
      if (offered->ordering.source_sequence != sequence) {
        continue;
      }
      const auto index = static_cast<std::size_t>(std::distance(records().begin(), offered));
      const auto held_hash = evidence::source_record_hash(record.value());
      if (!held_hash) {
        return Outcome::failure(
            vault_error(VaultErrorCode::log_corrupt, "a stored record", held_hash.error()));
      }
      const bool equal = by_hash
                             ? held_hash.value() == batch_->record_hashes[index]
                             : offered->event_type == record.value().event_type &&
                                   offered->ordering.boot_id == record.value().ordering.boot_id &&
                                   offered->event == record.value().event;
      if (!equal) {
        return Outcome::success(Conflict{.sequence = sequence,
                                         .held_hash = held_hash.value(),
                                         .offered_hash = batch_->record_hashes[index]});
      }
    }
    return Outcome::success(std::nullopt);
  }

  // The nearest held batches on both sides.
  void find_neighbours() {
    if (stream_ == nullptr) {
      return;
    }
    const auto above = stream_->batches.upper_bound(range_.last);
    if (above != stream_->batches.end()) {
      above_ = &ledger_->batches()[above->second];
    }
    if (above != stream_->batches.begin()) {
      below_ = &ledger_->batches()[std::prev(above)->second];
    }
  }

  // Signed records name the one before them, so a batch must fit the records on both sides. An
  // unsigned one states no chain, and nothing is concluded from it.
  [[nodiscard]] VaultResult<std::optional<Placement>> check_neighbours() {
    using Outcome = VaultResult<std::optional<Placement>>;
    find_neighbours();
    if (!batch_->is_signed()) {
      return Outcome::success(std::nullopt);
    }
    const auto& predecessor = records().front().predecessor_hash;
    const bool below_signed = below_ != nullptr && below_->signature_verified;
    if (range_.first == 1 && predecessor.has_value()) {
      return Outcome::success(
          refusal("chain_break_in_batch", "the first record of an epoch names a predecessor"));
    }
    if (below_signed && !predecessor.has_value()) {
      return Outcome::success(
          refusal("chain_break_in_batch", "no predecessor, and an earlier record is held"));
    }
    if (below_signed && below_->range.last + 1 == range_.first &&
        *predecessor != below_->last_record_hash) {
      return Outcome::success(refusal("equivocation", at_sequence(below_->range.last),
                                      Conflict{.sequence = below_->range.last,
                                               .held_hash = below_->last_record_hash,
                                               .offered_hash = *predecessor}));
    }
    linked_below_ = below_signed ? *predecessor == below_->last_record_hash
                                 : below_ == nullptr && range_.first == 1;
    if (above_ == nullptr || !above_->signature_verified) {
      return Outcome::success(std::nullopt);
    }
    return check_above(below_signed);
  }

  [[nodiscard]] VaultResult<std::optional<Placement>> check_above(bool below_signed) {
    using Outcome = VaultResult<std::optional<Placement>>;
    const auto stored = read_held(*derived_, *above_);
    if (!stored) {
      return Outcome::failure(stored.error());
    }
    const auto first = source_record_of(stored.value().records.front());
    if (!first) {
      return Outcome::failure(first.error());
    }
    const auto& stated = first.value().predecessor_hash;
    const auto& last = batch_->record_hashes.back();
    linked_above_ = stated == last;
    if (linked_above_) {
      return Outcome::success(std::nullopt);
    }
    if (!stated.has_value() || (below_signed && *stated == below_->last_record_hash)) {
      return Outcome::success(refusal(
          "chain_break_in_batch", "the held chain leaves no place for records between its links"));
    }
    if (range_.last + 1 == above_->range.first) {
      return Outcome::success(
          refusal("equivocation", at_sequence(range_.last),
                  Conflict{.sequence = range_.last, .held_hash = *stated, .offered_hash = last}));
    }
    return Outcome::success(std::nullopt);
  }

  // Every missing number is recorded once: when a batch first shows that it is missing.
  void find_gaps(Placement& placement) const {
    if (above_ != nullptr) {
      fill_gaps(placement);
      return;
    }
    const auto declared = declared_ranges();
    std::uint64_t next = below_ == nullptr ? 1 : below_->range.last + 1;
    for (const auto& record : records()) {
      const auto sequence = record.ordering.source_sequence;
      if (sequence > next) {
        const SequenceRange gap{.first = next, .last = sequence - 1};
        placement.gaps.push_back({.range = gap, .declared = covers(declared, gap)});
      }
      next = sequence + 1;
    }
  }

  // Only a signed statement explains a gap.
  [[nodiscard]] std::vector<SequenceRange> declared_ranges() const {
    std::vector<SequenceRange> ranges;
    if (stream_ != nullptr) {
      ranges = stream_->declared_losses;
    }
    if (batch_->is_signed()) {
      for (const auto& loss : batch_->losses) {
        if (loss.range.has_value()) {
          ranges.push_back(*loss.range);
        }
      }
    }
    return ranges;
  }

  // A late batch lies between held ones, so all its numbers are in recorded gaps. What it does not
  // supply stays open.
  void fill_gaps(Placement& placement) const {
    std::optional<SequenceRange> run;
    const auto close = [&] {
      if (!run.has_value() || stream_ == nullptr) {
        return;
      }
      for (const auto& [first, gap] : stream_->open_gaps) {
        if (gap.range.contains(*run)) {
          placement.fills.push_back({.range = *run,
                                     .gap_position = gap.position,
                                     .links_verified = linked_below_ && linked_above_});
        }
      }
    };
    for (const auto& record : records()) {
      const auto sequence = record.ordering.source_sequence;
      if (run.has_value() && run->last + 1 == sequence) {
        run->last = sequence;
        continue;
      }
      close();
      run = SequenceRange{.first = sequence, .last = sequence};
    }
    close();
  }

  [[nodiscard]] VaultResult<void> find_links(Placement& placement) const {
    const auto& key = batch_->submission.stream;
    if (auto link = own_link(); link.has_value()) {
      const auto* current = stream_ == nullptr ? nullptr : &stream_->link;
      if (current == nullptr || !current->has_value() || !(**current == link->link)) {
        placement.links.push_back(std::move(*link));
      }
    }
    // The end of this epoch may be what a later epoch has been waiting for.
    std::optional<StreamTail> tail;
    if (above_ != nullptr) {
      tail = signed_tail(*ledger_, key);
    } else if (batch_->is_signed()) {
      tail = StreamTail{.sequence = range_.last, .record_hash = batch_->record_hashes.back()};
    }
    const auto& streams = ledger_->streams();
    for (auto later = streams.upper_bound(key);
         later != streams.end() && later->first.source_id == key.source_id; ++later) {
      if (auto changed = later_link(later->first, later->second, tail, placement); !changed) {
        return changed;
      }
    }
    return VaultResult<void>::success();
  }

  // The latest held epoch of the source before `key`, this batch's own not counted.
  [[nodiscard]] const StreamKey* earlier_epoch(const StreamKey& key) const {
    const auto& streams = ledger_->streams();
    const StreamKey* result = nullptr;
    for (auto item = streams.lower_bound({.source_id = key.source_id, .stream_epoch = 0});
         item != streams.end() && item->first < key; ++item) {
      if (!item->second.batches.empty()) {
        result = &item->first;
      }
    }
    return result;
  }

  // What the first batch of this epoch says about the epoch before it.
  [[nodiscard]] std::optional<LinkChange> own_link() const {
    const auto& key = batch_->submission.stream;
    const auto change = [&](std::string_view reason, const std::optional<StreamTail>& held) {
      return LinkChange{.stream = key,
                        .link = {.linked = false, .reason = std::string(reason), .stated = {}},
                        .held = held};
    };
    const auto* earlier = earlier_epoch(key);
    const auto held = earlier == nullptr ? std::nullopt : signed_tail(*ledger_, *earlier);
    const auto* stated = batch_->submission.stated();
    if (stated != nullptr && !stated->prev_manifest_hash.has_value()) {
      if (const auto& previous = stated->previous_epoch; previous.has_value()) {
        const auto end = signed_tail(
            *ledger_, {.source_id = key.source_id, .stream_epoch = previous->stream_epoch});
        return LinkChange{.stream = key, .link = judge_epoch_link(*previous, end), .held = end};
      }
      if (stated->previous_epoch_reason == evidence::kSourceStateLost) {
        return change(kLinkStateLost, held);
      }
      return earlier == nullptr ? std::nullopt : std::optional(change(kLinkEarlierEpochHeld, held));
    }
    // Any other batch says nothing about it. That is recorded once, when it first matters.
    const bool judged = stream_ != nullptr && stream_->link.has_value();
    return earlier == nullptr || judged ? std::nullopt
                                        : std::optional(change(kLinkNotStated, held));
  }

  // The first manifest of a later epoch, as the vault holds it. Null when it is not held.
  [[nodiscard]] VaultResult<std::optional<evidence::BatchManifest>> first_manifest(
      const StreamState& stream) const {
    using Outcome = VaultResult<std::optional<evidence::BatchManifest>>;
    if (stream.batches.empty()) {
      return Outcome::success(std::nullopt);
    }
    const auto stored = read_held(*derived_, ledger_->batches()[stream.batches.begin()->second]);
    if (!stored) {
      return Outcome::failure(stored.error());
    }
    const auto& manifest = stored.value().manifest;
    return Outcome::success(manifest.has_value() && !manifest->manifest.prev_manifest_hash
                                ? std::optional(manifest->manifest)
                                : std::nullopt);
  }

  [[nodiscard]] VaultResult<void> later_link(const StreamKey& later, const StreamState& state,
                                             const std::optional<StreamTail>& tail,
                                             Placement& placement) const {
    const auto& key = batch_->submission.stream;
    LinkChange change{.stream = later, .link = {}, .held = tail};
    if (state.link.has_value() && state.link->stated.has_value()) {
      if (state.link->stated->stream_epoch != key.stream_epoch) {
        return VaultResult<void>::success();
      }
      change.link = judge_epoch_link(*state.link->stated, tail);
    } else if (!state.link.has_value() && !state.batches.empty()) {
      // It had nothing before it. Now it has: did its source say that it was the first?
      const auto first = first_manifest(state);
      if (!first) {
        return VaultResult<void>::failure(first.error());
      }
      change.link.reason = first.value().has_value() ? kLinkEarlierEpochHeld : kLinkNotStated;
    } else {
      return VaultResult<void>::success();
    }
    if (!state.link.has_value() || !(*state.link == change.link)) {
      placement.links.push_back(std::move(change));
    }
    return VaultResult<void>::success();
  }

  const CheckedBatch* batch_;
  Sha256Digest received_;
  const LedgerState* ledger_;
  const ObjectStore* derived_;
  const StreamState* stream_;
  SequenceRange range_;
  const HeldBatch* below_ = nullptr;
  const HeldBatch* above_ = nullptr;
  bool linked_below_ = false;
  bool linked_above_ = false;
};

}  // namespace

VaultResult<DerivedBatch> read_held(const ObjectStore& derived, const HeldBatch& batch) {
  const auto bytes = derived.get(batch.envelopes.hash, batch.envelopes.bytes);
  if (!bytes) {
    return VaultResult<DerivedBatch>::failure(bytes.error());
  }
  auto stored = decode_derived_batch(
      {reinterpret_cast<const char*>(bytes.value().data()),  // NOLINT(*-reinterpret-cast)
       bytes.value().size()});
  if (stored && (stored.value().batch_id != batch.batch_id ||
                 stored.value().records.size() != batch.record_count)) {
    return vault_fail<DerivedBatch>(VaultErrorCode::log_corrupt,
                                    "a derived object does not belong to its batch");
  }
  return stored;
}

VaultResult<Placement> place(const CheckedBatch& batch, const Sha256Digest& received,
                             const LedgerState& ledger, const ObjectStore& derived) {
  return Placer(batch, received, ledger, derived).run();
}

}  // namespace agentforge::forensics
