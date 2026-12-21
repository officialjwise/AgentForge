#include "agentforge/evidence/chain.hpp"

#include <algorithm>
#include <cstdint>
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
RecordStreams group_records(std::span<const SourceRecord> records,
                            std::vector<VerificationItem>& items) {
  RecordStreams streams;
  for (const auto& record : records) {
    const StreamKey stream = stream_of(record);
    auto digest = source_record_hash(record);
    if (!digest) {
      items.push_back(VerificationItem{record_subject(stream, record.ordering.source_sequence),
                                       "record_chain", Status::failed, ReasonCode::malformed,
                                       std::string(to_string(digest.error().code))});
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
  return VerificationItem{"stream:" + stream.source_id + "/" + to_decimal(stream.stream_epoch),
                          "record_chain", Status::failed, ReasonCode::ordering_inconsistent,
                          "more than one boot_id in one stream"};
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
using StreamEnds = std::map<StreamKey, const ManifestEntry*>;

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
std::optional<std::uint64_t> latest_earlier_epoch(const StreamKey& stream, const StreamEnds& ends) {
  std::optional<std::uint64_t> latest;
  for (const auto& [other, ignored] : ends) {
    if (other.source_id == stream.source_id && other.stream_epoch < stream.stream_epoch &&
        (!latest.has_value() || other.stream_epoch > *latest)) {
      latest = other.stream_epoch;
    }
  }
  return latest;
}

VerificationItem epoch_link_item(const std::string& subject, const StreamKey& stream,
                                 const BatchManifest& m, const StreamEnds& ends) {
  const auto latest_earlier = latest_earlier_epoch(stream, ends);
  const auto item = [&](Status status, ReasonCode reason, std::string detail) {
    return VerificationItem{subject, "epoch_link", status, reason, std::move(detail)};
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
  if (end.last_sequence != link.last_sequence || end.last_record_hash != link.last_record_hash) {
    return item(Status::failed, ReasonCode::epoch_link_mismatch,
                "previous_epoch differs from that epoch's last manifest");
  }
  return item(Status::verified, ReasonCode::epoch_link_verified, "");
}

}  // namespace

Result<std::vector<VerificationItem>> verify_record_chains(std::span<const SourceRecord> records,
                                                           const DeclaredLosses& declared) {
  std::vector<VerificationItem> items;
  const RecordStreams streams = group_records(records, items);
  for (const auto& [stream, by_sequence] : streams) {
    if (auto boot = boot_consistency_item(stream, by_sequence); boot.has_value()) {
      items.push_back(std::move(*boot));
    }
    RecordStreamWalk walk(stream, declared, items);
    for (const auto& [sequence, entries] : by_sequence) {
      walk.visit(sequence, entries);
    }
  }
  return Result<std::vector<VerificationItem>>::success(std::move(items));
}

Result<std::vector<VerificationItem>> verify_manifest_chains(
    std::span<const SignedManifest> manifests, const DeclaredLosses& declared) {
  std::vector<VerificationItem> items;
  ManifestStreams streams;
  for (const auto& signed_manifest : manifests) {
    auto digest = manifest_hash(signed_manifest.manifest);
    if (!digest) {
      return Result<std::vector<VerificationItem>>::failure(std::move(digest).error());
    }
    const auto& m = signed_manifest.manifest;
    streams[StreamKey{m.source_id, m.stream_epoch}].push_back(ManifestEntry{&m, digest.value()});
  }

  // The end of each stream's chain, for epoch links: the last distinct manifest.
  StreamEnds ends;
  for (auto& [stream, entries] : streams) {
    if (const ManifestEntry* last = verify_manifest_stream(stream, entries, declared, items);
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
      items.push_back(
          epoch_link_item(manifest_subject(first->hash), stream, *first->manifest, ends));
    }
  }
  return Result<std::vector<VerificationItem>>::success(std::move(items));
}

}  // namespace agentforge::evidence
