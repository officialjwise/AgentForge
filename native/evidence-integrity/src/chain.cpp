#include "agentforge/evidence/chain.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"

namespace agentforge::evidence {
namespace {

using Status = VerificationStatus;

std::string record_subject(const StreamKey& stream, std::uint64_t sequence) {
  return "record:" + stream.source_id + "/" + to_decimal(stream.stream_epoch) + "/" +
         to_decimal(sequence);
}

std::string range_text(std::uint64_t from, std::uint64_t to) {
  return from == to ? "sequence " + to_decimal(from)
                    : "sequences " + to_decimal(from) + " to " + to_decimal(to);
}

// True when every number in [from, to] lies in one of the ranges.
bool covered(const std::vector<LossRange>* ranges, std::uint64_t from, std::uint64_t to) {
  if (ranges == nullptr) {
    return false;
  }
  std::vector<LossRange> sorted = *ranges;
  std::sort(sorted.begin(), sorted.end(),
            [](const LossRange& left, const LossRange& right) { return left.from < right.from; });
  std::uint64_t next = from;  // The lowest number not yet covered.
  for (const auto& range : sorted) {
    if (range.from > next) {
      break;
    }
    if (range.to >= next) {
      if (range.to >= to) {
        return true;
      }
      next = range.to + 1;
    }
  }
  return false;
}

const std::vector<LossRange>* ranges_of(const DeclaredLosses& declared, const StreamKey& stream) {
  const auto found = declared.find(stream);
  return found == declared.end() ? nullptr : &found->second;
}

VerificationItem gap_item(std::string subject, std::string check, const DeclaredLosses& declared,
                          const StreamKey& stream, std::uint64_t from, std::uint64_t to,
                          const std::string& note) {
  const bool is_declared = covered(ranges_of(declared, stream), from, to);
  std::string detail = range_text(from, to) + " absent" + (note.empty() ? "" : "; " + note);
  return VerificationItem{
      std::move(subject), std::move(check), is_declared ? Status::warning : Status::unverifiable,
      is_declared ? ReasonCode::sequence_gap_declared : ReasonCode::sequence_gap_undeclared,
      std::move(detail)};
}

struct RecordEntry {
  const SourceRecord* record;
  Sha256Digest hash;
};

std::string stream_subject(const StreamKey& stream) {
  return "stream:" + stream.source_id + "/" + to_decimal(stream.stream_epoch);
}

using ItemsByStream = std::map<StreamKey, std::vector<VerificationItem>>;

std::vector<VerificationItem> flatten(ItemsByStream by_stream) {
  std::vector<VerificationItem> items;
  for (auto& [stream, stream_items] : by_stream) {
    std::move(stream_items.begin(), stream_items.end(), std::back_inserter(items));
  }
  return items;
}

}  // namespace

DeclaredLosses sensor_loss_ranges(std::span<const SourceRecord> records) {
  DeclaredLosses declared;
  for (const auto& record : records) {
    if (record.event_type != "sensor.lifecycle") {
      continue;
    }
    const auto* type = record.event.find("lifecycle_type");
    const auto* marker = record.event.find("loss_marker");
    if (type == nullptr || type->if_string() == nullptr || *type->if_string() != "loss_marker" ||
        marker == nullptr) {
      continue;
    }
    const auto* from = marker->find("from_sequence");
    const auto* to = marker->find("to_sequence");
    if (from == nullptr || to == nullptr || from->if_string() == nullptr ||
        to->if_string() == nullptr) {
      continue;  // A count-only marker declares no range.
    }
    auto from_value = parse_decimal_u64(*from->if_string());
    auto to_value = parse_decimal_u64(*to->if_string());
    if (!from_value || !to_value || from_value.value() > to_value.value()) {
      continue;
    }
    declared[stream_of(record)].push_back(LossRange{from_value.value(), to_value.value()});
  }
  return declared;
}

namespace {

using RecordStreams = std::map<StreamKey, std::map<std::uint64_t, std::vector<RecordEntry>>>;

// Records grouped by stream and sequence; a record that cannot be hashed becomes a failed item.
RecordStreams group_records(std::span<const SourceRecord> records, ItemsByStream& items) {
  RecordStreams streams;
  for (const auto& record : records) {
    const StreamKey stream = stream_of(record);
    auto digest = source_record_hash(record);
    if (!digest) {
      items[stream].push_back(VerificationItem{
          record_subject(stream, record.ordering.source_sequence), "record_chain", Status::failed,
          ReasonCode::malformed, std::string(to_string(digest.error().code))});
      continue;
    }
    streams[stream][record.ordering.source_sequence].push_back(
        RecordEntry{&record, digest.value()});
  }
  return streams;
}

std::optional<VerificationItem> boot_consistency_item(
    const StreamKey& stream, const std::map<std::uint64_t, std::vector<RecordEntry>>& by_sequence) {
  std::set<std::optional<std::string>> boot_ids;
  for (const auto& [sequence, entries] : by_sequence) {
    for (const auto& entry : entries) {
      boot_ids.insert(entry.record->ordering.boot_id);
    }
  }
  if (boot_ids.size() <= 1) {
    return std::nullopt;
  }
  return VerificationItem{stream_subject(stream), "record_chain", Status::failed,
                          ReasonCode::ordering_inconsistent, "more than one boot_id in one stream"};
}

// Walks one stream's sequences in order, keeping the hashes of the previous sequence's versions.
class RecordStreamWalk {
 public:
  RecordStreamWalk(const StreamKey& stream, const DeclaredLosses& declared,
                   std::vector<VerificationItem>& items)
      : stream_(&stream), declared_(&declared), items_(&items) {}

  void visit(std::uint64_t sequence, const std::vector<RecordEntry>& entries) {
    const std::string subject = record_subject(*stream_, sequence);
    // Distinct versions of this sequence, in hash order (deterministic).
    std::map<Sha256Digest, const SourceRecord*> versions;
    for (const auto& entry : entries) {
      versions.emplace(entry.hash, entry.record);
    }
    if (versions.size() > 1) {
      items_->push_back(VerificationItem{
          subject, "record_chain", Status::failed, ReasonCode::equivocation,
          std::to_string(versions.size()) + " different records with this sequence"});
    }
    if (entries.size() > versions.size()) {
      items_->push_back(VerificationItem{
          subject, "record_chain", Status::warning, ReasonCode::duplicate,
          std::to_string(entries.size() - versions.size()) + " identical copies beyond the first"});
    }
    const bool contiguous = sequence == previous_sequence_ + 1;
    if (!contiguous) {
      items_->push_back(gap_item(subject, "record_chain", *declared_, *stream_,
                                 previous_sequence_ + 1, sequence - 1,
                                 gap_note(*versions.begin()->second)));
    }
    for (const auto& [hash, record] : versions) {
      if (auto link = link_item(subject, sequence, contiguous, record->predecessor_hash);
          link.has_value()) {
        items_->push_back(std::move(*link));
      }
    }
    previous_sequence_ = sequence;
    previous_hashes_.clear();
    for (const auto& [hash, record] : versions) {
      previous_hashes_.insert(hash);
    }
  }

 private:
  [[nodiscard]] bool links_to_previous(const std::optional<Sha256Digest>& predecessor) const {
    return predecessor.has_value() && previous_hashes_.contains(*predecessor);
  }

  [[nodiscard]] std::string gap_note(const SourceRecord& first_version) const {
    if (previous_sequence_ > 0 && links_to_previous(first_version.predecessor_hash)) {
      return "the predecessor links across the gap (numbers skipped before chaining)";
    }
    if (previous_sequence_ == 0 && !first_version.predecessor_hash.has_value()) {
      return "chaining started at this record";
    }
    return "the predecessor is not among the records supplied";
  }

  [[nodiscard]] std::optional<VerificationItem> link_item(
      const std::string& subject, std::uint64_t sequence, bool contiguous,
      const std::optional<Sha256Digest>& predecessor) const {
    const auto broken = [&](const char* detail) {
      return VerificationItem{subject, "record_chain", Status::failed, ReasonCode::chain_break,
                              detail};
    };
    if (!contiguous) {
      return !predecessor.has_value() && previous_sequence_ > 0
                 ? std::optional(broken("a null predecessor after the start of the chain"))
                 : std::nullopt;
    }
    if (sequence == 1) {
      return predecessor.has_value() ? broken("sequence 1 names a predecessor")
                                     : VerificationItem{subject, "record_chain", Status::verified,
                                                        ReasonCode::first_record_of_epoch, ""};
    }
    if (!predecessor.has_value()) {
      return broken("a null predecessor after the start of the chain");
    }
    if (links_to_previous(predecessor)) {
      return VerificationItem{subject, "record_chain", Status::verified, ReasonCode::link_verified,
                              ""};
    }
    return broken("the predecessor differs from the previous record");
  }

  const StreamKey* stream_;
  const DeclaredLosses* declared_;
  std::vector<VerificationItem>* items_;
  std::uint64_t previous_sequence_ = 0;
  std::set<Sha256Digest> previous_hashes_;
};

struct ManifestEntry {
  const BatchManifest* manifest;
  Sha256Digest hash;
};

using ManifestStreams = std::map<StreamKey, std::vector<ManifestEntry>>;
using ChainEnds = std::map<StreamKey, const ManifestEntry*>;

std::string manifest_subject(const Sha256Digest& hash) { return "manifest:" + hash.to_string(); }

// The stream's manifests in (first_sequence, hash) order without repeats; each repeat is a
// duplicate warning.
std::vector<const ManifestEntry*> distinct_manifests(std::vector<ManifestEntry>& entries,
                                                     std::vector<VerificationItem>& items) {
  std::sort(entries.begin(), entries.end(),
            [](const ManifestEntry& left, const ManifestEntry& right) {
              return std::tie(left.manifest->first_sequence, left.hash) <
                     std::tie(right.manifest->first_sequence, right.hash);
            });
  std::vector<const ManifestEntry*> distinct;
  for (const auto& entry : entries) {
    if (!distinct.empty() && distinct.back()->hash == entry.hash) {
      items.push_back(VerificationItem{manifest_subject(entry.hash), "manifest_chain",
                                       Status::warning, ReasonCode::duplicate,
                                       "the same manifest more than once"});
      continue;
    }
    distinct.push_back(&entry);
  }
  return distinct;
}

VerificationItem first_manifest_item(const std::string& subject, const BatchManifest& m,
                                     const DeclaredLosses& declared, const StreamKey& stream) {
  if (m.prev_manifest_hash.has_value()) {
    return VerificationItem{subject, "manifest_chain", Status::unverifiable,
                            ReasonCode::sequence_gap_undeclared,
                            "the previous manifest is not among those supplied"};
  }
  if (m.first_sequence > 1) {
    return gap_item(subject, "manifest_chain", declared, stream, 1, m.first_sequence - 1,
                    "before the first manifest of the epoch");
  }
  return VerificationItem{subject, "manifest_chain", Status::verified, ReasonCode::link_verified,
                          "first manifest of the epoch"};
}

// The link from a manifest to the previous distinct manifest of its stream (no overlap).
VerificationItem next_manifest_item(const std::string& subject, const BatchManifest& m,
                                    const ManifestEntry& previous, const DeclaredLosses& declared,
                                    const StreamKey& stream) {
  const BatchManifest& p = *previous.manifest;
  const auto broken = [&](const char* detail) {
    return VerificationItem{subject, "manifest_chain", Status::failed, ReasonCode::chain_break,
                            detail};
  };
  const bool contiguous = m.first_sequence == p.last_sequence + 1;
  if (!m.prev_manifest_hash.has_value()) {
    return broken("a second manifest without prev_manifest_hash");
  }
  if (*m.prev_manifest_hash != previous.hash) {
    return contiguous ? broken("prev_manifest_hash differs from the previous manifest")
                      : gap_item(subject, "manifest_chain", declared, stream, p.last_sequence + 1,
                                 m.first_sequence - 1,
                                 "a manifest between these is not among those supplied");
  }
  if (m.first_predecessor_hash != std::optional<Sha256Digest>(p.last_record_hash)) {
    return broken("first_predecessor_hash differs from the previous last_record_hash");
  }
  if (!contiguous) {
    return gap_item(subject, "manifest_chain", declared, stream, p.last_sequence + 1,
                    m.first_sequence - 1,
                    "the record chain links across the gap (numbers skipped before chaining)");
  }
  return VerificationItem{subject, "manifest_chain", Status::verified, ReasonCode::link_verified,
                          ""};
}

// Checks one stream's chain; returns the last distinct manifest the chain reached, or nullptr.
const ManifestEntry* verify_manifest_stream(const StreamKey& stream,
                                            std::vector<ManifestEntry>& entries,
                                            const DeclaredLosses& declared,
                                            std::vector<VerificationItem>& items) {
  const ManifestEntry* previous = nullptr;
  for (const ManifestEntry* entry : distinct_manifests(entries, items)) {
    const BatchManifest& m = *entry->manifest;
    const std::string subject = manifest_subject(entry->hash);
    if (previous == nullptr) {
      items.push_back(first_manifest_item(subject, m, declared, stream));
      previous = entry;
      continue;
    }
    const BatchManifest& p = *previous->manifest;
    if (m.first_sequence <= p.last_sequence) {
      items.push_back(VerificationItem{subject, "manifest_chain", Status::failed,
                                       ReasonCode::equivocation,
                                       m.first_sequence == p.first_sequence
                                           ? "two different manifests start at the same sequence"
                                           : "the sequence range overlaps the previous manifest"});
      continue;  // Keep `previous`: an overlapping manifest cannot extend the chain.
    }
    items.push_back(next_manifest_item(subject, m, *previous, declared, stream));
    previous = entry;
  }
  return previous;
}

// The latest earlier epoch of this source among the manifests supplied.
std::optional<std::uint64_t> latest_earlier_epoch(const StreamKey& stream, const ChainEnds& ends) {
  std::optional<std::uint64_t> latest;
  for (const auto& [other, ignored] : ends) {
    if (other.source_id == stream.source_id && other.stream_epoch < stream.stream_epoch &&
        (!latest.has_value() || other.stream_epoch > *latest)) {
      latest = other.stream_epoch;
    }
  }
  return latest;
}

// An epoch-link item. `absent_in` names the earlier epoch when the item reports records of that
// epoch as absent: the finding then also belongs to that epoch's own scope.
struct LinkItem {
  VerificationItem item;
  std::optional<StreamKey> absent_in;
};

LinkItem epoch_link_item(const std::string& subject, const StreamKey& stream,
                         const BatchManifest& m, const ChainEnds& ends,
                         const DeclaredLosses& declared) {
  const auto latest_earlier = latest_earlier_epoch(stream, ends);
  const auto item = [&](Status status, ReasonCode reason, std::string detail) {
    return LinkItem{VerificationItem{subject, "epoch_link", status, reason, std::move(detail)},
                    std::nullopt};
  };
  if (!m.previous_epoch.has_value()) {
    const bool first_epoch =
        m.previous_epoch_reason == std::optional<std::string>(kFirstEpochOfSource);
    if (!first_epoch) {
      return item(Status::unverifiable, ReasonCode::epoch_link_missing,
                  "the source declared its state lost");
    }
    return latest_earlier.has_value()
               ? item(Status::failed, ReasonCode::epoch_link_mismatch,
                      "declared the first epoch, but an earlier epoch exists")
               : item(Status::verified, ReasonCode::first_epoch_declared, "");
  }
  const PreviousEpoch& link = *m.previous_epoch;
  const auto previous_end = ends.find(StreamKey{stream.source_id, link.stream_epoch});
  if (previous_end == ends.end()) {
    return item(Status::unverifiable, ReasonCode::epoch_link_missing,
                "no manifests of epoch " + to_decimal(link.stream_epoch) + " supplied");
  }
  const BatchManifest& end = *previous_end->second->manifest;
  if (latest_earlier.has_value() && *latest_earlier != link.stream_epoch) {
    return item(Status::failed, ReasonCode::epoch_link_mismatch,
                "a later epoch than the one linked exists");
  }
  if (end.last_sequence < link.last_sequence) {
    // The link names a record beyond the manifests supplied: the tail of the earlier epoch is
    // absent, which is missing data and not a contradiction. A link that names an earlier record
    // than the manifests reach, or another hash at the same sequence, is contradicted below.
    const StreamKey earlier{stream.source_id, link.stream_epoch};
    return LinkItem{gap_item(subject, "epoch_link", declared, earlier, end.last_sequence + 1,
                             link.last_sequence,
                             "epoch " + to_decimal(link.stream_epoch) +
                                 " ends before the record previous_epoch names"),
                    earlier};
  }
  if (end.last_sequence != link.last_sequence || end.last_record_hash != link.last_record_hash) {
    return item(Status::failed, ReasonCode::epoch_link_mismatch,
                "previous_epoch differs from that epoch's last manifest");
  }
  return item(Status::verified, ReasonCode::epoch_link_verified, "");
}

// ---- Stream ends ------------------------------------------------------------------------------

struct ManifestEndPoint {
  std::uint64_t last_sequence;
  Sha256Digest last_record_hash;
};

using RecordsBySequence = std::map<std::uint64_t, std::vector<RecordEntry>>;

// What is held of one stream relative to the final record its source named.
struct HeldAgainstFinal {
  std::uint64_t highest_record_above = 0;    // 0: no record above the final sequence
  std::uint64_t highest_manifest_above = 0;  // 0: no manifest reaches beyond it
  std::uint64_t highest_at_or_below = 0;     // the highest position held up to the final sequence
  bool held = false;                         // the named record, or a manifest ending on it
  bool record_differs = false;
  bool manifest_differs = false;
};

void note_records(const FinalRecord& final_record, const RecordsBySequence& records,
                  HeldAgainstFinal& held) {
  for (const auto& [sequence, entries] : records) {
    if (sequence > final_record.sequence) {
      held.highest_record_above = std::max(held.highest_record_above, sequence);
      continue;
    }
    held.highest_at_or_below = std::max(held.highest_at_or_below, sequence);
    if (sequence != final_record.sequence) {
      continue;
    }
    for (const auto& entry : entries) {
      (entry.hash == final_record.record_hash ? held.held : held.record_differs) = true;
    }
  }
}

void note_manifests(const FinalRecord& final_record, const std::vector<ManifestEndPoint>& manifests,
                    HeldAgainstFinal& held) {
  for (const auto& end : manifests) {
    if (end.last_sequence > final_record.sequence) {
      held.highest_manifest_above = std::max(held.highest_manifest_above, end.last_sequence);
      continue;
    }
    held.highest_at_or_below = std::max(held.highest_at_or_below, end.last_sequence);
    if (end.last_sequence == final_record.sequence) {
      (end.last_record_hash == final_record.record_hash ? held.held : held.manifest_differs) = true;
    }
  }
}

HeldAgainstFinal held_against(const FinalRecord& final_record, const RecordsBySequence* records,
                              const std::vector<ManifestEndPoint>* manifests) {
  HeldAgainstFinal held;
  if (records != nullptr) {
    note_records(final_record, *records, held);
  }
  if (manifests != nullptr) {
    note_manifests(final_record, *manifests, held);
  }
  return held;
}

// A stream whose source named its final record: a signed upper bound of the epoch.
void bounded_end_items(const StreamKey& stream, StreamEndState state,
                       const FinalRecord& final_record, const RecordsBySequence* records,
                       const std::vector<ManifestEndPoint>* manifests,
                       const DeclaredLosses& declared, std::vector<VerificationItem>& out) {
  const std::string subject = stream_subject(stream);
  const std::string named =
      "the source named sequence " + to_decimal(final_record.sequence) + " as final; ";
  const auto failed = [&](ReasonCode reason, std::string detail) {
    out.push_back(
        VerificationItem{subject, "stream_end", Status::failed, reason, std::move(detail)});
  };
  const HeldAgainstFinal held = held_against(final_record, records, manifests);
  if (held.highest_record_above > 0) {
    failed(ReasonCode::record_after_stream_end,
           named + "records are held up to sequence " + to_decimal(held.highest_record_above));
  }
  if (held.highest_manifest_above > 0) {
    failed(ReasonCode::record_after_stream_end,
           named + "a manifest reaches sequence " + to_decimal(held.highest_manifest_above));
  }
  if (held.record_differs) {
    failed(ReasonCode::stream_end_mismatch,
           "the record held at the final sequence differs from the one the source named");
  }
  if (held.manifest_differs) {
    failed(ReasonCode::stream_end_mismatch,
           "a manifest ending at the final sequence names a different last record");
  }
  if (held.record_differs || held.manifest_differs) {
    return;
  }
  if (!held.held) {
    out.push_back(gap_item(subject, "stream_end", declared, stream, held.highest_at_or_below + 1,
                           final_record.sequence, "up to the final record the source named"));
    return;
  }
  if (held.highest_record_above > 0 || held.highest_manifest_above > 0) {
    return;
  }
  std::string detail;
  if (state == StreamEndState::unclean) {
    detail = "the run was reported unclean; the final record bounds the stream";
  } else if (state == StreamEndState::unknown) {
    detail = "the shutdown state is unknown; the final record bounds the stream";
  }
  out.push_back(VerificationItem{subject, "stream_end", Status::verified,
                                 ReasonCode::stream_end_verified, std::move(detail)});
}

// A stream with no final record: the tail is not bounded by anything the source signed.
VerificationItem unbounded_end_item(const StreamKey& stream, const StreamEnd* end) {
  const auto item = [&](Status status, ReasonCode reason, const char* detail) {
    return VerificationItem{stream_subject(stream), "stream_end", status, reason, detail};
  };
  if (end == nullptr) {
    return item(Status::warning, ReasonCode::stream_end_not_reported,
                "no statement says how this stream ended; it may still be running");
  }
  switch (end->state) {
    case StreamEndState::clean:
      return item(Status::warning, ReasonCode::stream_end_not_reported,
                  "a clean shutdown was reported without a final record");
    case StreamEndState::unclean:
      return item(Status::warning, ReasonCode::stream_end_unclean,
                  "the run did not close cleanly; records may be missing after the last one "
                  "held, with no range and no count");
    case StreamEndState::unknown:
      return item(Status::unverifiable, ReasonCode::stream_end_unknown,
                  "the source cannot establish how this stream ended");
    case StreamEndState::not_reported:
      break;
  }
  return item(Status::warning, ReasonCode::stream_end_not_reported,
              "the source's contract version does not report how a stream ends");
}

Result<void> check_stream_ends(const DeclaredStreamEnds& ends) {
  for (const auto& [stream, end] : ends) {
    if (!end.final_record.has_value()) {
      continue;
    }
    if (end.final_record->sequence == 0) {
      return Result<void>::failure(
          Error{ErrorCode::invalid_argument, "a final record needs a sequence of at least 1"});
    }
    if (end.state == StreamEndState::not_reported) {
      return Result<void>::failure(
          Error{ErrorCode::invalid_argument, "a final record without a reported end state"});
    }
  }
  return Result<void>::success();
}

ItemsByStream stream_end_items(const RecordStreams& records,
                               std::span<const SignedManifest> manifests,
                               const DeclaredStreamEnds& ends, const DeclaredLosses& declared) {
  std::map<StreamKey, std::vector<ManifestEndPoint>> manifest_ends;
  for (const auto& signed_manifest : manifests) {
    const auto& m = signed_manifest.manifest;
    manifest_ends[StreamKey{m.source_id, m.stream_epoch}].push_back(
        ManifestEndPoint{m.last_sequence, m.last_record_hash});
  }
  std::set<StreamKey> streams;
  for (const auto& [stream, ignored] : records) {
    streams.insert(stream);
  }
  for (const auto& [stream, ignored] : manifest_ends) {
    streams.insert(stream);
  }
  for (const auto& [stream, ignored] : ends) {
    streams.insert(stream);
  }

  ItemsByStream items;
  for (const auto& stream : streams) {
    const auto end = ends.find(stream);
    const StreamEnd* declared_end = end == ends.end() ? nullptr : &end->second;
    if (declared_end == nullptr || !declared_end->final_record.has_value()) {
      items[stream].push_back(unbounded_end_item(stream, declared_end));
      continue;
    }
    const auto held_records = records.find(stream);
    const auto held_manifests = manifest_ends.find(stream);
    bounded_end_items(stream, declared_end->state, *declared_end->final_record,
                      held_records == records.end() ? nullptr : &held_records->second,
                      held_manifests == manifest_ends.end() ? nullptr : &held_manifests->second,
                      declared, items[stream]);
  }
  return items;
}

// ---- Per-stream results -------------------------------------------------------------------------

ItemsByStream record_chain_items(const RecordStreams& streams, const DeclaredLosses& declared,
                                 ItemsByStream items) {
  for (const auto& [stream, by_sequence] : streams) {
    auto& out = items[stream];
    if (auto boot = boot_consistency_item(stream, by_sequence); boot.has_value()) {
      out.push_back(std::move(*boot));
    }
    RecordStreamWalk walk(stream, declared, out);
    for (const auto& [sequence, entries] : by_sequence) {
      walk.visit(sequence, entries);
    }
  }
  return items;
}

struct ManifestChainItems {
  ItemsByStream chain;
  std::map<StreamKey, LinkItem> links;  // the link into each epoch whose first manifest is held
};

Result<ManifestChainItems> manifest_chain_items(std::span<const SignedManifest> manifests,
                                                const DeclaredLosses& declared) {
  ManifestChainItems out;
  ManifestStreams streams;
  for (const auto& signed_manifest : manifests) {
    auto digest = manifest_hash(signed_manifest.manifest);
    if (!digest) {
      return Result<ManifestChainItems>::failure(std::move(digest).error());
    }
    const auto& m = signed_manifest.manifest;
    streams[StreamKey{m.source_id, m.stream_epoch}].push_back(ManifestEntry{&m, digest.value()});
  }

  // The end of each stream's chain, for epoch links: the last distinct manifest.
  ChainEnds ends;
  for (auto& [stream, entries] : streams) {
    if (const ManifestEntry* last =
            verify_manifest_stream(stream, entries, declared, out.chain[stream]);
        last != nullptr) {
      ends[stream] = last;
    }
  }

  // Epoch links, from the first manifest of each epoch. When the start of an epoch's chain is
  // missing, it is reported as a gap above.
  for (const auto& [stream, entries] : streams) {
    const auto first = std::ranges::find_if(entries, [](const ManifestEntry& entry) {
      return !entry.manifest->prev_manifest_hash.has_value();
    });
    if (first != entries.end()) {
      out.links.emplace(stream, epoch_link_item(manifest_subject(first->hash), stream,
                                                *first->manifest, ends, declared));
    }
  }
  return Result<ManifestChainItems>::success(std::move(out));
}

ScopeVerdict scope_verdict(std::string scope, const std::vector<VerificationItem>& items,
                           bool allow_warnings) {
  ScopeVerdict result;
  result.scope = std::move(scope);
  result.verdict = decide_verdict(items, allow_warnings);
  for (const auto& item : items) {
    result.counts.at(static_cast<std::size_t>(item.status)) += 1;
  }
  return result;
}

}  // namespace

Result<std::vector<VerificationItem>> verify_record_chains(std::span<const SourceRecord> records,
                                                           const DeclaredLosses& declared) {
  ItemsByStream malformed;
  const RecordStreams streams = group_records(records, malformed);
  return Result<std::vector<VerificationItem>>::success(
      flatten(record_chain_items(streams, declared, std::move(malformed))));
}

Result<std::vector<VerificationItem>> verify_manifest_chains(
    std::span<const SignedManifest> manifests, const DeclaredLosses& declared) {
  auto chains = manifest_chain_items(manifests, declared);
  if (!chains) {
    return Result<std::vector<VerificationItem>>::failure(std::move(chains).error());
  }
  std::vector<VerificationItem> items = flatten(std::move(chains.value().chain));
  for (auto& [stream, link] : chains.value().links) {
    items.push_back(std::move(link.item));
  }
  return Result<std::vector<VerificationItem>>::success(std::move(items));
}

Result<std::vector<VerificationItem>> verify_stream_ends(std::span<const SourceRecord> records,
                                                         std::span<const SignedManifest> manifests,
                                                         const DeclaredStreamEnds& ends,
                                                         const DeclaredLosses& declared) {
  if (auto checked = check_stream_ends(ends); !checked) {
    return Result<std::vector<VerificationItem>>::failure(std::move(checked).error());
  }
  ItemsByStream malformed;  // Reported by verify_record_chains, not here.
  const RecordStreams streams = group_records(records, malformed);
  return Result<std::vector<VerificationItem>>::success(
      flatten(stream_end_items(streams, manifests, ends, declared)));
}

Result<StreamVerification> verify_streams(std::span<const SourceRecord> records,
                                          std::span<const SignedManifest> manifests,
                                          const DeclaredLosses& declared,
                                          const DeclaredStreamEnds& ends, bool allow_warnings) {
  if (auto checked = check_stream_ends(ends); !checked) {
    return Result<StreamVerification>::failure(std::move(checked).error());
  }
  auto chains = manifest_chain_items(manifests, declared);
  if (!chains) {
    return Result<StreamVerification>::failure(std::move(chains).error());
  }
  ItemsByStream malformed;
  const RecordStreams streams = group_records(records, malformed);
  ItemsByStream by_stream = record_chain_items(streams, declared, std::move(malformed));
  for (auto& [stream, items] : chains.value().chain) {
    std::move(items.begin(), items.end(), std::back_inserter(by_stream[stream]));
  }
  for (auto& [stream, items] : stream_end_items(streams, manifests, ends, declared)) {
    std::move(items.begin(), items.end(), std::back_inserter(by_stream[stream]));
  }

  StreamVerification result;
  const auto& links = chains.value().links;
  // A stream's own scope: its record chain, manifest chain and end; a failed link carried by its
  // first manifest (the claim is that manifest's); and records another epoch's link shows absent
  // from it. An unverifiable or incomplete link into an epoch stays in the continuity scope, so
  // an epoch that cannot be tied to its predecessor is still assessed on its own evidence.
  for (const auto& [stream, items] : by_stream) {
    std::vector<VerificationItem> scope_items = items;
    if (const auto own = links.find(stream);
        own != links.end() && own->second.item.status == Status::failed) {
      scope_items.push_back(own->second.item);
    }
    for (const auto& [later, link] : links) {
      if (link.absent_in == std::optional<StreamKey>(stream)) {
        scope_items.push_back(link.item);
      }
    }
    result.scopes.push_back(scope_verdict(stream_subject(stream), scope_items, allow_warnings));
  }
  for (const auto& [stream, link] : links) {
    result.scopes.push_back(
        scope_verdict("continuity:" + stream.source_id + "/" + to_decimal(stream.stream_epoch),
                      {link.item}, allow_warnings));
  }
  std::sort(
      result.scopes.begin(), result.scopes.end(),
      [](const ScopeVerdict& left, const ScopeVerdict& right) { return left.scope < right.scope; });

  result.items = flatten(std::move(by_stream));
  for (const auto& [stream, link] : links) {
    result.items.push_back(link.item);
  }
  return Result<StreamVerification>::success(std::move(result));
}

}  // namespace agentforge::evidence
