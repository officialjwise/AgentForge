#include "agentforge/provenance/coverage.hpp"

#include <algorithm>
#include <array>
#include <iterator>
#include <map>
#include <set>
#include <string_view>
#include <tuple>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "reading.hpp"

namespace agentforge::provenance {
namespace {

using evidence::JsonArray;
using evidence::JsonValue;

constexpr std::string_view kLifecycle = "sensor.lifecycle";
/// Fewer intervals than this say nothing about what is usual.
constexpr std::size_t kLeastIntervals = 3;
constexpr std::array<std::string_view, 5> kLossStages{"kernel", "staging", "pipeline", "spool",
                                                      "transport"};

/// One stream, with its records in the order of their numbers.
class StreamCoverage {
 public:
  /// All `records` have one standing. `weaker` holds the numbers of records with a lower one.
  StreamCoverage(const StreamId& stream, std::vector<const Record*> records,
                 std::set<std::uint64_t> weaker, std::vector<const KnownAbsence*> absences,
                 std::vector<Annotation>& out)
      : stream_(&stream),
        records_(std::move(records)),
        weaker_(std::move(weaker)),
        absences_(std::move(absences)),
        standing_(records_.front()->standing),
        out_(&out) {
    std::ranges::sort(records_, [](const Record* left, const Record* right) {
      return std::tie(left->sequence, left->evidence_id) <
             std::tie(right->sequence, right->evidence_id);
    });
  }

  /// What is there and what is not.
  void describe() {
    if (records_.front()->sequence != 1) {
      add("stream_start_missing", 1, records_.front()->sequence - 1, nullptr,
          explained(1, records_.front()->sequence - 1));
    }
    for (std::size_t index = 1; index < records_.size(); ++index) {
      const auto before = records_[index - 1]->sequence;
      const auto next = records_[index]->sequence;
      if (next > before + 1) {
        add("gap", before + 1, next - 1, nullptr, explained(before + 1, next - 1));
      }
    }
    add("stream_end_unknown", records_.back()->sequence, records_.back()->sequence, nullptr,
        JsonValue(evidence::JsonObject{}));
    statements();
    heartbeats();
  }

  /// What the collector says about itself.
  void statements() {
    for (const auto* record : records_) {
      if (record->event_type == kLifecycle) {
        lifecycle(*record);
      }
    }
    if (last_loss_ != nullptr) {
      count_losses(*last_loss_);
    }
  }

  void name_unverified() {
    add("unverified_records", records_.front()->sequence, records_.back()->sequence, nullptr,
        JsonValue::object({{"records", evidence::to_decimal(records_.size())}}));
  }

 private:
  void add(std::string type, std::uint64_t first, std::uint64_t last, const Record* record,
           JsonValue details) {
    out_->push_back(
        {.type = std::move(type),
         .stream = *stream_,
         .first_sequence = first,
         .last_sequence = last,
         .evidence_id = record == nullptr ? std::nullopt : std::optional(record->evidence_id),
         .standing = standing_,
         .details = std::move(details)});
  }
  void add(std::string type, const Record& record, JsonValue details) {
    add(std::move(type), record.sequence, record.sequence, &record, std::move(details));
  }

  /// Which part of the numbers is accounted for, and by what. The rest is unexplained. A record
  /// that could not be verified explains nothing, and is counted beside it.
  [[nodiscard]] JsonValue explained(std::uint64_t first, std::uint64_t last) const {
    const auto count = [&](Absence why) {
      // The ranges of one kind can overlap: every number counts once.
      std::vector<std::pair<std::uint64_t, std::uint64_t>> parts;
      for (const auto* absence : absences_) {
        if (absence->why == why && absence->first <= last && absence->last >= first &&
            absence->first <= absence->last) {
          parts.emplace_back(std::max(absence->first, first), std::min(absence->last, last));
        }
      }
      std::ranges::sort(parts);
      return parts;
    };
    const auto lost = count(Absence::declared_loss);
    const auto outside = count(Absence::outside_export);
    auto all = lost;
    all.insert(all.end(), outside.begin(), outside.end());
    std::ranges::sort(all);
    return JsonValue::object(
        {{"missing", evidence::to_decimal(last - first + 1)},
         {"declared_lost", evidence::to_decimal(covered(lost))},
         {"outside_export", evidence::to_decimal(covered(outside))},
         {"unexplained", evidence::to_decimal(last - first + 1 - covered(all))},
         {"unverifiable_at_hand", evidence::to_decimal(static_cast<std::uint64_t>(std::distance(
                                      weaker_.lower_bound(first), weaker_.upper_bound(last))))}});
  }
  [[nodiscard]] static std::uint64_t covered(
      const std::vector<std::pair<std::uint64_t, std::uint64_t>>& sorted) {
    std::uint64_t total = 0;
    std::uint64_t end = 0;  // The last number counted. Numbers begin at 1.
    for (const auto& [first, last] : sorted) {
      const auto from = std::max(first, end + 1);
      if (last >= from) {
        total += last - from + 1;
        end = last;
      }
    }
    return total;
  }

  void lifecycle(const Record& record) {
    const auto type = text_in(record.event, "lifecycle_type").value_or("");
    if (type == "sensor_start") {
      const auto* hooks = record.event.find("hooks");
      add("coverage_stated", record,
          JsonValue::object({{"hooks", hooks == nullptr ? JsonValue() : *hooks}}));
    } else if (type == "hook_status_change") {
      const auto* change = object_in(record.event, "hook_change");
      add("coverage_change", record,
          change == nullptr ? JsonValue(evidence::JsonObject{}) : *change);
    } else if (type == "loss_marker") {
      const auto* marker = object_in(record.event, "loss_marker");
      add("loss_declared", record, marker == nullptr ? JsonValue(evidence::JsonObject{}) : *marker);
    } else if (type == "heartbeat") {
      heartbeats_.push_back(&record);
    }
    if (object_in(record.event, "loss") != nullptr) {
      last_loss_ = &record;
    }
  }

  void count_losses(const Record& record) {
    const auto& loss = *object_in(record.event, "loss");
    const bool any = std::ranges::any_of(kLossStages, [&loss](std::string_view stage) {
      return decimal_in(loss, stage).value_or(0) > 0;
    });
    if (any) {
      add("loss_counted", record, loss);
    }
  }

  /// No record states how often a heartbeat is due. What is usual is told from the evidence: the
  /// median of the times between them. A silence of more than twice that is reported, also the one
  /// before the first heartbeat and the one after the last.
  void heartbeats() {
    std::erase_if(heartbeats_,
                  [](const Record* record) { return !record->monotonic_ns.has_value(); });
    std::vector<std::uint64_t> times;
    for (std::size_t index = 1; index < heartbeats_.size(); ++index) {
      times.push_back(since(*heartbeats_[index - 1], *heartbeats_[index]));
    }
    if (times.size() < kLeastIntervals) {
      out_->push_back({.type = "heartbeat_absent",
                       .stream = *stream_,
                       .first_sequence = std::nullopt,
                       .last_sequence = std::nullopt,
                       .evidence_id = std::nullopt,
                       .standing = standing_,
                       .details = JsonValue::object(
                           {{"heartbeats", evidence::to_decimal(heartbeats_.size())}})});
      return;
    }
    auto sorted = times;
    std::ranges::sort(sorted);
    const auto usual = sorted[(sorted.size() - 1) / 2];
    silence(*records_.front(), *heartbeats_.front(), usual);
    for (std::size_t index = 1; index < heartbeats_.size(); ++index) {
      silence(*heartbeats_[index - 1], *heartbeats_[index], usual);
    }
    silence(*heartbeats_.back(), *records_.back(), usual);
  }
  [[nodiscard]] static std::uint64_t since(const Record& from, const Record& to) {
    return from.monotonic_ns.has_value() && to.monotonic_ns.has_value() &&
                   *to.monotonic_ns > *from.monotonic_ns
               ? *to.monotonic_ns - *from.monotonic_ns
               : 0;
  }
  void silence(const Record& from, const Record& to, std::uint64_t usual) {
    const auto lasted = since(from, to);
    if (lasted / 2 > usual || (lasted / 2 == usual && lasted % 2 != 0)) {
      add("heartbeat_missing", from.sequence, to.sequence, &from,
          JsonValue::object({{"silence_ns", evidence::to_decimal(lasted)},
                             {"usual_ns", evidence::to_decimal(usual)}}));
    }
  }

  const StreamId* stream_;
  std::vector<const Record*> records_;
  std::set<std::uint64_t> weaker_;
  std::vector<const KnownAbsence*> absences_;
  Standing standing_;
  std::vector<Annotation>* out_;
  std::vector<const Record*> heartbeats_;
  const Record* last_loss_ = nullptr;
};

}  // namespace

std::vector<Annotation> describe_coverage(const Input& input) {
  /// The number of an excluded record is only what somebody wrote into it.
  struct Stream {
    std::vector<const Record*> verified;
    std::vector<const Record*> unverifiable;
    std::uint64_t excluded = 0;
    std::vector<const KnownAbsence*> absences;
  };
  std::map<StreamId, Stream> streams;
  for (const auto& record : input.records) {
    auto& stream = streams[record.stream];
    switch (record.standing) {
      case Standing::verified:
        stream.verified.push_back(&record);
        break;
      case Standing::unverifiable:
        stream.unverifiable.push_back(&record);
        break;
      case Standing::excluded:
        ++stream.excluded;
        break;
    }
  }
  for (const auto& absence : input.absences) {
    if (const auto stream = streams.find(absence.stream); stream != streams.end()) {
      stream->second.absences.push_back(&absence);
    }
  }
  std::vector<Annotation> result;
  for (auto& [id, stream] : streams) {
    if (stream.verified.empty() && stream.unverifiable.empty()) {
      // A stream of which nothing is left has no gap that could be shown.
      result.push_back(
          {.type = "stream_excluded",
           .stream = id,
           .first_sequence = std::nullopt,
           .last_sequence = std::nullopt,
           .evidence_id = std::nullopt,
           .standing = Standing::excluded,
           .details = JsonValue::object({{"records", evidence::to_decimal(stream.excluded)}})});
      continue;
    }
    std::set<std::uint64_t> weaker;
    if (!stream.verified.empty()) {
      for (const auto* record : stream.unverifiable) {
        weaker.insert(record->sequence);
      }
      StreamCoverage(id, std::move(stream.verified), std::move(weaker), stream.absences, result)
          .describe();
    }
    if (!stream.unverifiable.empty()) {
      StreamCoverage others(id, std::move(stream.unverifiable), {}, stream.absences, result);
      others.name_unverified();
      if (stream.verified.empty()) {
        others.describe();
      } else {
        others.statements();
      }
    }
  }
  std::ranges::sort(result, [](const Annotation& left, const Annotation& right) {
    return std::tie(left.stream, left.first_sequence, left.last_sequence, left.type, left.standing,
                    left.evidence_id) < std::tie(right.stream, right.first_sequence,
                                                 right.last_sequence, right.type, right.standing,
                                                 right.evidence_id);
  });
  return result;
}

JsonValue annotation_to_json(const Annotation& annotation) {
  return JsonValue::object({{"type", annotation.type},
                            {"source_id", annotation.stream.source_id},
                            {"stream_epoch", evidence::to_decimal(annotation.stream.epoch)},
                            {"first_sequence", or_null(annotation.first_sequence)},
                            {"last_sequence", or_null(annotation.last_sequence)},
                            {"evidence_id", or_null(annotation.evidence_id)},
                            {"standing", to_string(annotation.standing)},
                            {"details", annotation.details}});
}

}  // namespace agentforge::provenance
