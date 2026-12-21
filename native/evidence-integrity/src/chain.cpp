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

Result<std::vector<VerificationItem>> verify_record_chains(std::span<const SourceRecord> records,
                                                           const DeclaredLosses& declared) {
  std::vector<VerificationItem> items;
  std::map<StreamKey, std::map<std::uint64_t, std::vector<RecordEntry>>> streams;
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

  for (const auto& [stream, by_sequence] : streams) {
    std::set<std::optional<std::string>> boot_ids;
    for (const auto& [sequence, entries] : by_sequence) {
      for (const auto& entry : entries) {
        boot_ids.insert(entry.record->ordering.boot_id);
      }
    }
    if (boot_ids.size() > 1) {
      items.push_back(
          VerificationItem{"stream:" + stream.source_id + "/" + to_decimal(stream.stream_epoch),
                           "record_chain", Status::failed, ReasonCode::ordering_inconsistent,
                           "more than one boot_id in one stream"});
    }

    std::uint64_t previous_sequence = 0;
    std::set<Sha256Digest> previous_hashes;
    for (const auto& [sequence, entries] : by_sequence) {
      const std::string subject = record_subject(stream, sequence);
      // Distinct versions of this sequence, in hash order (deterministic).
      std::map<Sha256Digest, const SourceRecord*> versions;
      for (const auto& entry : entries) {
        versions.emplace(entry.hash, entry.record);
      }
      if (versions.size() > 1) {
        items.push_back(VerificationItem{
            subject, "record_chain", Status::failed, ReasonCode::equivocation,
            std::to_string(versions.size()) + " different records with this sequence"});
      }
      if (entries.size() > versions.size()) {
        items.push_back(VerificationItem{subject, "record_chain", Status::warning,
                                         ReasonCode::duplicate,
                                         std::to_string(entries.size() - versions.size()) +
                                             " identical copies beyond the first"});
      }

      const bool contiguous = sequence == previous_sequence + 1;
      if (!contiguous) {
        const SourceRecord* first_version = versions.begin()->second;
        std::string note;
        if (previous_sequence > 0 && first_version->predecessor_hash.has_value() &&
            previous_hashes.count(*first_version->predecessor_hash) > 0) {
          note = "the predecessor links across the gap (numbers skipped before chaining)";
        } else if (previous_sequence == 0 && !first_version->predecessor_hash.has_value()) {
          note = "chaining started at this record";
        } else {
          note = "the predecessor is not among the records supplied";
        }
        items.push_back(gap_item(subject, "record_chain", declared, stream, previous_sequence + 1,
                                 sequence - 1, note));
      }
      for (const auto& [hash, record] : versions) {
        const auto& predecessor = record->predecessor_hash;
        if (contiguous) {
          if (sequence == 1) {
            items.push_back(predecessor.has_value()
                                ? VerificationItem{subject, "record_chain", Status::failed,
                                                   ReasonCode::chain_break,
                                                   "sequence 1 names a predecessor"}
                                : VerificationItem{subject, "record_chain", Status::verified,
                                                   ReasonCode::first_record_of_epoch, ""});
          } else if (!predecessor.has_value()) {
            items.push_back(VerificationItem{subject, "record_chain", Status::failed,
                                             ReasonCode::chain_break,
                                             "a null predecessor after the start of the chain"});
          } else if (previous_hashes.count(*predecessor) > 0) {
            items.push_back(VerificationItem{subject, "record_chain", Status::verified,
                                             ReasonCode::link_verified, ""});
          } else {
            items.push_back(VerificationItem{subject, "record_chain", Status::failed,
                                             ReasonCode::chain_break,
                                             "the predecessor differs from the previous record"});
          }
        } else if (!predecessor.has_value() && previous_sequence > 0) {
          items.push_back(VerificationItem{subject, "record_chain", Status::failed,
                                           ReasonCode::chain_break,
                                           "a null predecessor after the start of the chain"});
        }
      }
      previous_sequence = sequence;
      previous_hashes.clear();
      for (const auto& [hash, record] : versions) {
        previous_hashes.insert(hash);
      }
    }
  }
  return Result<std::vector<VerificationItem>>::success(std::move(items));
}

Result<std::vector<VerificationItem>> verify_manifest_chains(
    std::span<const SignedManifest> manifests, const DeclaredLosses& declared) {
  struct Entry {
    const BatchManifest* manifest;
    Sha256Digest hash;
  };
  std::vector<VerificationItem> items;
  std::map<StreamKey, std::vector<Entry>> streams;
  for (const auto& signed_manifest : manifests) {
    auto digest = manifest_hash(signed_manifest.manifest);
    if (!digest) {
      return Result<std::vector<VerificationItem>>::failure(std::move(digest).error());
    }
    const auto& m = signed_manifest.manifest;
    streams[StreamKey{m.source_id, m.stream_epoch}].push_back(Entry{&m, digest.value()});
  }
  const auto subject_of = [](const Sha256Digest& hash) { return "manifest:" + hash.to_string(); };

  // The end of each stream's chain, for epoch links: the last distinct manifest.
  std::map<StreamKey, const Entry*> last_of_stream;

  for (auto& [stream, entries] : streams) {
    std::sort(entries.begin(), entries.end(), [](const Entry& left, const Entry& right) {
      return std::tie(left.manifest->first_sequence, left.hash) <
             std::tie(right.manifest->first_sequence, right.hash);
    });
    std::vector<const Entry*> distinct;
    for (std::size_t index = 0; index < entries.size(); ++index) {
      const Entry& entry = entries[index];
      if (!distinct.empty() && distinct.back()->hash == entry.hash) {
        items.push_back(VerificationItem{subject_of(entry.hash), "manifest_chain", Status::warning,
                                         ReasonCode::duplicate,
                                         "the same manifest more than once"});
        continue;
      }
      distinct.push_back(&entry);
    }
    const Entry* previous = nullptr;
    for (const Entry* entry : distinct) {
      const BatchManifest& m = *entry->manifest;
      const std::string subject = subject_of(entry->hash);
      if (previous == nullptr) {
        if (m.prev_manifest_hash.has_value()) {
          items.push_back(VerificationItem{subject, "manifest_chain", Status::unverifiable,
                                           ReasonCode::sequence_gap_undeclared,
                                           "the previous manifest is not among those supplied"});
        } else if (m.first_sequence > 1) {
          items.push_back(gap_item(subject, "manifest_chain", declared, stream, 1,
                                   m.first_sequence - 1, "before the first manifest of the epoch"));
        } else {
          items.push_back(VerificationItem{subject, "manifest_chain", Status::verified,
                                           ReasonCode::link_verified,
                                           "first manifest of the epoch"});
        }
        previous = entry;
        continue;
      }
      const BatchManifest& p = *previous->manifest;
      if (m.first_sequence <= p.last_sequence) {
        items.push_back(
            VerificationItem{subject, "manifest_chain", Status::failed, ReasonCode::equivocation,
                             m.first_sequence == p.first_sequence
                                 ? "two different manifests start at the same sequence"
                                 : "the sequence range overlaps the previous manifest"});
        continue;  // Keep `previous`: an overlapping manifest cannot extend the chain.
      }
      const bool contiguous = m.first_sequence == p.last_sequence + 1;
      const bool names_previous =
          m.prev_manifest_hash.has_value() && *m.prev_manifest_hash == previous->hash;
      if (!m.prev_manifest_hash.has_value()) {
        items.push_back(VerificationItem{subject, "manifest_chain", Status::failed,
                                         ReasonCode::chain_break,
                                         "a second manifest without prev_manifest_hash"});
      } else if (!names_previous) {
        if (contiguous) {
          items.push_back(
              VerificationItem{subject, "manifest_chain", Status::failed, ReasonCode::chain_break,
                               "prev_manifest_hash differs from the previous manifest"});
        } else {
          items.push_back(gap_item(subject, "manifest_chain", declared, stream, p.last_sequence + 1,
                                   m.first_sequence - 1,
                                   "a manifest between these is not among those supplied"));
        }
      } else if (m.first_predecessor_hash != std::optional<Sha256Digest>(p.last_record_hash)) {
        items.push_back(
            VerificationItem{subject, "manifest_chain", Status::failed, ReasonCode::chain_break,
                             "first_predecessor_hash differs from the previous last_record_hash"});
      } else if (!contiguous) {
        items.push_back(gap_item(
            subject, "manifest_chain", declared, stream, p.last_sequence + 1, m.first_sequence - 1,
            "the record chain links across the gap (numbers skipped before chaining)"));
      } else {
        items.push_back(VerificationItem{subject, "manifest_chain", Status::verified,
                                         ReasonCode::link_verified, ""});
      }
      previous = entry;
    }
    if (!distinct.empty()) {
      last_of_stream[stream] = previous;
    }
  }

  // Epoch links, from the first manifest of each epoch.
  for (const auto& [stream, entries] : streams) {
    const Entry* first = nullptr;
    for (const auto& entry : entries) {
      if (!entry.manifest->prev_manifest_hash.has_value()) {
        first = &entry;
        break;
      }
    }
    if (first == nullptr) {
      continue;  // The start of this epoch's chain is missing; reported as a gap above.
    }
    const BatchManifest& m = *first->manifest;
    const std::string subject = subject_of(first->hash);
    // The latest earlier epoch of this source among the manifests supplied.
    std::optional<std::uint64_t> latest_earlier;
    for (const auto& [other, ignored] : last_of_stream) {
      if (other.source_id == stream.source_id && other.stream_epoch < stream.stream_epoch &&
          (!latest_earlier.has_value() || other.stream_epoch > *latest_earlier)) {
        latest_earlier = other.stream_epoch;
      }
    }
    if (!m.previous_epoch.has_value()) {
      const bool first_epoch =
          m.previous_epoch_reason == std::optional<std::string>(kFirstEpochOfSource);
      if (first_epoch && latest_earlier.has_value()) {
        items.push_back(VerificationItem{subject, "epoch_link", Status::failed,
                                         ReasonCode::epoch_link_mismatch,
                                         "declared the first epoch, but an earlier epoch exists"});
      } else if (first_epoch) {
        items.push_back(VerificationItem{subject, "epoch_link", Status::verified,
                                         ReasonCode::first_epoch_declared, ""});
      } else {
        items.push_back(VerificationItem{subject, "epoch_link", Status::unverifiable,
                                         ReasonCode::epoch_link_missing,
                                         "the source declared its state lost"});
      }
      continue;
    }
    const PreviousEpoch& link = *m.previous_epoch;
    const auto previous_end = last_of_stream.find(StreamKey{stream.source_id, link.stream_epoch});
    if (previous_end == last_of_stream.end()) {
      items.push_back(VerificationItem{
          subject, "epoch_link", Status::unverifiable, ReasonCode::epoch_link_missing,
          "no manifests of epoch " + to_decimal(link.stream_epoch) + " supplied"});
      continue;
    }
    const BatchManifest& end = *previous_end->second->manifest;
    if (latest_earlier.has_value() && *latest_earlier != link.stream_epoch) {
      items.push_back(VerificationItem{subject, "epoch_link", Status::failed,
                                       ReasonCode::epoch_link_mismatch,
                                       "a later epoch than the one linked exists"});
    } else if (end.last_sequence != link.last_sequence ||
               end.last_record_hash != link.last_record_hash) {
      items.push_back(VerificationItem{subject, "epoch_link", Status::failed,
                                       ReasonCode::epoch_link_mismatch,
                                       "previous_epoch differs from that epoch's last manifest"});
    } else {
      items.push_back(VerificationItem{subject, "epoch_link", Status::verified,
                                       ReasonCode::epoch_link_verified, ""});
    }
  }
  return Result<std::vector<VerificationItem>>::success(std::move(items));
}

}  // namespace agentforge::evidence
