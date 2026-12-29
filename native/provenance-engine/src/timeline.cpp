#include "agentforge/provenance/timeline.hpp"

#include <algorithm>
#include <cstdint>
#include <map>
#include <ranges>
#include <tuple>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "mapping.hpp"
#include "output.hpp"
#include "reading.hpp"

namespace agentforge::provenance {
namespace {

using evidence::JsonArray;
using evidence::JsonObject;
using evidence::JsonValue;
using evidence::UtcTime;

constexpr std::string_view kTimelineVersion = "1";

/// Collector and boot, or a stream of its own where one of them or the clock is missing. Verified
/// lanes come first, so their numbers do not depend on what else is there.
struct LaneKey {
  enum class Proof : std::uint8_t { verified, unverified };
  Proof proof = Proof::verified;
  std::string collector_id;
  std::string boot_id;
  std::optional<StreamId> stream;
  friend auto operator<=>(const LaneKey&, const LaneKey&) = default;
};

[[nodiscard]] LaneKey lane_of(const Record& record) {
  const bool has_clock = record.monotonic_ns.has_value() && record.boot_id.has_value() &&
                         record.collector_id.has_value();
  return {.proof = record.standing == Standing::verified ? LaneKey::Proof::verified
                                                         : LaneKey::Proof::unverified,
          .collector_id = record.collector_id.value_or(""),
          .boot_id = record.boot_id.value_or(""),
          .stream = has_clock ? std::nullopt : std::optional(record.stream)};
}

/// Unset is no bound: later than everything.
[[nodiscard]] bool ends_earlier(const std::optional<UtcTime>& left,
                                const std::optional<UtcTime>& right) {
  return left.has_value() && (!right.has_value() || *left < *right);
}
[[nodiscard]] bool ends_before(const Entry& left, const Entry& right) {
  return left.not_after.has_value() && right.not_before.has_value() &&
         *left.not_after < *right.not_before;
}

class TimelineBuilder {
 public:
  TimelineBuilder(const Input& input, const TimelineOptions& options)
      : input_(&input), options_(&options) {}

  [[nodiscard]] evidence::Result<Timeline> build() {
    using Built = evidence::Result<Timeline>;
    timeline_.assumed_skew_ms = options_->assume_max_skew_ms;
    std::map<LaneKey, std::vector<Entry>> lanes;
    for (const auto& record : input_->records) {
      if (record.standing == Standing::excluded) {
        timeline_.excluded.push_back(&record);
      } else {
        lanes[lane_of(record)].push_back(
            {.record = &record,
             .lane = 0,
             .stated = interval_of(record, options_->assume_max_skew_ms),
             .not_before = std::nullopt,
             .not_after = std::nullopt,
             .rests_on_assumption = false,
             .after = {}});
      }
    }
    if (lanes.size() > options_->max_lanes) {
      return Built::failure({evidence::ErrorCode::invalid_argument,
                             "more than " + std::to_string(options_->max_lanes) + " lanes"});
    }
    std::ranges::sort(timeline_.excluded, {}, &Record::evidence_id);
    for (auto& [key, entries] : lanes) {
      add_lane(key, entries);
    }
    // An entry that is proven to be earlier than another one also begins earlier. So this order
    // agrees with everything that is proven. Within a lane with a clock the beginnings never
    // decrease, and a stable sort keeps the order of the lane.
    std::ranges::stable_sort(timeline_.entries, [](const Entry& left, const Entry& right) {
      return std::tie(left.not_before, left.lane) < std::tie(right.not_before, right.lane);
    });
    std::vector<std::size_t> all;
    all.reserve(timeline_.entries.size());
    std::vector<std::size_t> verified;
    for (std::size_t index = 0; index < timeline_.entries.size(); ++index) {
      all.push_back(index);
      if (timeline_.lanes[timeline_.entries[index].lane].is_verified) {
        verified.push_back(index);
      }
    }
    timeline_.undecided = undecided_parts(all);
    timeline_.undecided_among_verified = undecided_parts(verified);
    find_predecessors();
    timeline_.annotations = describe_coverage(*input_);
    return Built::success(std::move(timeline_));
  }

 private:
  void add_lane(const LaneKey& key, std::vector<Entry>& entries) {
    Lane lane{.order = key.stream.has_value() ? LaneOrder::numbering : LaneOrder::monotonic_time,
              .is_verified = key.proof == LaneKey::Proof::verified,
              .collector_id = entries.front().record->collector_id,
              .boot_id = entries.front().record->boot_id,
              .stream = key.stream,
              .entries = entries.size(),
              .numbered_otherwise = 0,
              .same_moment = 0,
              .has_contradictory_bounds = false};
    const bool has_clock = !key.stream.has_value();
    std::ranges::sort(entries, [has_clock](const Entry& left, const Entry& right) {
      const auto& a = *left.record;
      const auto& b = *right.record;
      const auto clock_a = has_clock ? a.monotonic_ns : std::nullopt;
      const auto clock_b = has_clock ? b.monotonic_ns : std::nullopt;
      return std::tie(clock_a, a.stream, a.sequence, a.evidence_id) <
             std::tie(clock_b, b.stream, b.sequence, b.evidence_id);
    });
    if (has_clock) {
      count_other_numbering(entries, lane);
      bound(entries, lane);
    } else {
      for (auto& entry : entries) {
        entry.not_before = entry.stated.from;
        entry.not_after = entry.stated.to;
        entry.rests_on_assumption = is_assumed(entry);
      }
    }
    for (auto& entry : entries) {
      entry.lane = timeline_.lanes.size();
      timeline_.entries.push_back(std::move(entry));
    }
    timeline_.lanes.push_back(std::move(lane));
  }

  static void count_other_numbering(const std::vector<Entry>& entries, Lane& lane) {
    for (std::size_t index = 1; index < entries.size(); ++index) {
      const auto& one = *entries[index - 1].record;
      const auto& other = *entries[index].record;
      lane.same_moment +=
          one.monotonic_ns == other.monotonic_ns && one.stream != other.stream ? 1U : 0U;
    }
    std::map<StreamId, std::uint64_t> last;
    for (const auto& entry : entries) {
      const auto [seen, is_new] = last.emplace(entry.record->stream, entry.record->sequence);
      if (!is_new) {
        lane.numbered_otherwise += entry.record->sequence < seen->second ? 1U : 0U;
        seen->second = entry.record->sequence;
      }
    }
  }

  [[nodiscard]] static bool is_assumed(const Entry& entry) {
    return entry.stated.basis == TimeBasis::assumed_skew;
  }

  /// The order of the lane narrows every interval: from below by what came before, from above by
  /// what came after. A bound that travels takes along whether it was assumed.
  static void bound(std::vector<Entry>& entries, Lane& lane) {
    std::optional<UtcTime> latest_start;
    bool start_is_assumed = false;
    for (auto& entry : entries) {
      const auto& start = entry.stated.from;
      if (start > latest_start || (start == latest_start && !is_assumed(entry))) {
        latest_start = start;  // Unset is the smallest.
        start_is_assumed = start.has_value() && is_assumed(entry);
      }
      entry.not_before = latest_start;
      entry.rests_on_assumption = start_is_assumed;
    }
    std::optional<UtcTime> earliest_end;
    bool end_is_assumed = false;
    for (auto& entry : std::views::reverse(entries)) {
      const auto& end = entry.stated.to;
      if (ends_earlier(end, earliest_end) || (end == earliest_end && !is_assumed(entry))) {
        earliest_end = end;
        end_is_assumed = end.has_value() && is_assumed(entry);
      }
      entry.not_after = earliest_end;
      entry.rests_on_assumption = entry.rests_on_assumption || end_is_assumed;
    }
    lane.has_contradictory_bounds = std::ranges::any_of(entries, [](const Entry& entry) {
      return entry.not_before.has_value() && entry.not_after.has_value() &&
             *entry.not_after < *entry.not_before;
    });
    if (lane.has_contradictory_bounds) {
      for (auto& entry : entries) {
        entry.not_before.reset();
        entry.not_after.reset();
        entry.rests_on_assumption = false;
      }
    }
  }

  /// Cuts these entries wherever everything before is proven to be earlier than everything after.
  /// What lies between two cuts is undecided, unless one clock orders all of it.
  [[nodiscard]] std::vector<UndecidedGroup> undecided_parts(
      const std::vector<std::size_t>& places) const {
    std::vector<UndecidedGroup> parts;
    const auto entry_at = [&](std::size_t place) -> const Entry& {
      return timeline_.entries[places[place]];
    };
    const auto close = [&](std::size_t first, std::size_t next) {
      const auto lane = entry_at(first).lane;
      bool is_ordered = next - first == 1 || timeline_.lanes[lane].order != LaneOrder::numbering;
      bool has_open_bounds = false;
      for (std::size_t place = first; place < next; ++place) {
        const auto& entry = entry_at(place);
        is_ordered = is_ordered && entry.lane == lane;
        has_open_bounds =
            has_open_bounds || !entry.not_before.has_value() || !entry.not_after.has_value();
      }
      if (!is_ordered) {
        parts.push_back(
            {.first = places[first], .last = places[next - 1], .has_open_bounds = has_open_bounds});
      }
    };
    std::size_t first = 0;
    std::optional<UtcTime> end;  // The last moment possible for the current part.
    bool is_open = false;        // Or none is known.
    for (std::size_t place = 0; place < places.size(); ++place) {
      const auto& entry = entry_at(place);
      if (place > first && !is_open && entry.not_before.has_value() && end.has_value() &&
          *end < *entry.not_before) {
        close(first, place);
        first = place;
        end.reset();
      }
      is_open = is_open || !entry.not_after.has_value();
      end = std::max(end, entry.not_after);
    }
    if (!places.empty()) {
      close(first, places.size());
    }
    return parts;
  }

  /// Beginnings do not decrease along the list. With the entries of a lane in the order of their
  /// ends, every lane is read once.
  void find_predecessors() {
    auto& entries = timeline_.entries;
    const auto& lanes = timeline_.lanes;
    std::vector<std::vector<std::size_t>> by_end(lanes.size());
    for (std::size_t index = 0; index < entries.size(); ++index) {
      by_end[entries[index].lane].push_back(index);
    }
    for (auto& candidates : by_end) {
      std::ranges::stable_sort(candidates, [&entries](std::size_t left, std::size_t right) {
        return ends_earlier(entries[left].not_after, entries[right].not_after);
      });
    }
    std::vector<std::size_t> passed(lanes.size(), 0);
    /// By lane of the entry and other lane: what was already said.
    std::map<std::pair<std::size_t, std::size_t>, std::size_t> said;
    for (auto& entry : entries) {
      if (!entry.not_before.has_value()) {
        continue;
      }
      for (std::size_t other = 0; other < lanes.size(); ++other) {
        const auto& candidates = by_end[other];
        auto& count = passed[other];
        while (count < candidates.size() && ends_before(entries[candidates[count]], entry)) {
          ++count;
        }
        const bool is_ordered_by_clock =
            other == entry.lane && lanes[other].order == LaneOrder::monotonic_time;
        const bool is_weaker = lanes[entry.lane].is_verified && !lanes[other].is_verified;
        if (count == 0 || is_ordered_by_clock || is_weaker) {
          continue;
        }
        auto& known = said[{entry.lane, other}];
        if (known != count) {
          known = count;
          entry.after.push_back(candidates[count - 1]);
        }
      }
    }
  }

  const Input* input_;
  const TimelineOptions* options_;
  Timeline timeline_;
};

// ---- Output ------------------------------------------------------------------------------------

/// What an entry is about, in the words of its event. The path and the address are what the source
/// wrote, and no statement of this program.
[[nodiscard]] JsonValue subject_of(const Record& record) {
  const auto& event = record.event;
  std::optional<std::string> process;
  if (const auto* about = object_in(event, "process");
      about != nullptr && record.boot_id.has_value()) {
    const auto pid = integer_in(*about, "pid");
    const auto start = decimal_in(*about, "start_time_ns");
    if (pid.has_value() && start.has_value()) {
      process = process_node_id(*record.boot_id, *pid, *start);
    }
  }
  std::optional<std::string> operation;
  for (const auto* name : {"operation", "event_type", "lifecycle_type"}) {
    if (!operation.has_value()) {
      operation = text_in(event, name);
    }
  }
  std::optional<std::string> object = text_in(event, "path");
  if (const auto address = text_in(event, "dst_addr"); !object.has_value() && address.has_value()) {
    const auto port = integer_in(event, "dst_port");
    object = *address + " port " + (port.has_value() ? std::to_string(*port) : "unknown");
  }
  return JsonValue::object({{"operation", or_null(operation)},
                            {"process", or_null(process)},
                            {"object", or_null(object)},
                            {"new_object", or_null(text_in(event, "new_path"))},
                            {"result", or_null(text_in(event, "result"))},
                            {"source_kind", or_null(text_in(event, "source_kind"))}});
}

[[nodiscard]] JsonValue written(const std::optional<UtcTime>& time) {
  return time.has_value() ? JsonValue(evidence::format_utc(*time)) : JsonValue();
}
/// Positions count from 1.
[[nodiscard]] JsonValue position(std::size_t index) { return static_cast<std::int64_t>(index) + 1; }

[[nodiscard]] JsonValue entry_to_json(const Entry& entry, std::size_t index) {
  const auto& record = *entry.record;
  JsonArray after;
  after.reserve(entry.after.size());
  for (const auto earlier : entry.after) {
    after.push_back(position(earlier));
  }
  return JsonValue::object({{"position", position(index)},
                            {"lane", position(entry.lane)},
                            {"evidence_id", record.evidence_id},
                            {"standing", to_string(record.standing)},
                            {"is_redacted", record.is_redacted},
                            {"source_id", record.stream.source_id},
                            {"stream_epoch", evidence::to_decimal(record.stream.epoch)},
                            {"source_sequence", evidence::to_decimal(record.sequence)},
                            {"event_type", record.event_type},
                            {"about", subject_of(record)},
                            {"monotonic_ns", or_null(record.monotonic_ns)},
                            {"stated_time", interval_to_json(entry.stated)},
                            {"not_before_utc", written(entry.not_before)},
                            {"not_after_utc", written(entry.not_after)},
                            {"rests_on_assumption", entry.rests_on_assumption},
                            {"proven_after", std::move(after)}});
}

[[nodiscard]] JsonValue lane_to_json(const Lane& lane, std::size_t index) {
  return JsonValue::object(
      {{"lane", position(index)},
       {"ordered_by", lane.order == LaneOrder::numbering ? "nothing" : "monotonic_time"},
       {"standing", to_string(lane.is_verified ? Standing::verified : Standing::unverifiable)},
       {"collector_id", or_null(lane.collector_id)},
       {"boot_id", or_null(lane.boot_id)},
       {"source_id", lane.stream.has_value() ? JsonValue(lane.stream->source_id) : JsonValue()},
       {"stream_epoch", lane.stream.has_value()
                            ? JsonValue(evidence::to_decimal(lane.stream->epoch))
                            : JsonValue()},
       {"entries", evidence::to_decimal(lane.entries)},
       {"numbered_otherwise", evidence::to_decimal(lane.numbered_otherwise)},
       {"same_moment", evidence::to_decimal(lane.same_moment)},
       {"has_contradictory_bounds", lane.has_contradictory_bounds}});
}

[[nodiscard]] JsonArray parts_to_json(const std::vector<UndecidedGroup>& parts) {
  JsonArray result;
  result.reserve(parts.size());
  for (const auto& part : parts) {
    result.push_back(
        JsonValue::object({{"first", position(part.first)},
                           {"last", position(part.last)},
                           {"reason", part.has_open_bounds ? "no_bound" : "intervals_overlap"}}));
  }
  return result;
}

constexpr std::string_view kOrderNote =
    "The entries stand in one order that agrees with the evidence. It is not the only one. The "
    "clock of a lane orders its entries, except two of different streams with the same "
    "monotonic_ns. Any other two entries are ordered only when not_after_utc of the one is earlier "
    "than not_before_utc of the other. Every other pair is undecided. An order with an entry that "
    "is unverifiable holds only as far as its record is true.";
constexpr std::string_view kCoverageNote =
    "Gaps and missing heartbeats show that something may be missing. That none is listed does not "
    "show that nothing is. Missing anchors and what else could not be checked are counted in "
    "verification.findings; the report of the verification names them.";

}  // namespace

Order order_of(const Timeline& timeline, std::size_t left, std::size_t right) {
  const auto& a = timeline.entries[left];
  const auto& b = timeline.entries[right];
  if (left != right && a.lane == b.lane &&
      timeline.lanes[a.lane].order == LaneOrder::monotonic_time) {
    if (a.record->monotonic_ns == b.record->monotonic_ns && a.record->stream != b.record->stream) {
      return Order::undecided;
    }
    return left < right ? Order::before : Order::after;
  }
  if (ends_before(a, b)) {
    return Order::before;
  }
  return ends_before(b, a) ? Order::after : Order::undecided;
}

evidence::Result<Timeline> build_timeline(const Input& input, const TimelineOptions& options) {
  using Built = evidence::Result<Timeline>;
  if (input.records.size() > options.max_records) {
    return Built::failure({evidence::ErrorCode::invalid_argument,
                           "more than " + std::to_string(options.max_records) + " records"});
  }
  return TimelineBuilder(input, options).build();
}

JsonValue timeline_to_json(const Timeline& timeline, const Input& input) {
  JsonArray lanes;
  lanes.reserve(timeline.lanes.size());
  for (std::size_t index = 0; index < timeline.lanes.size(); ++index) {
    lanes.push_back(lane_to_json(timeline.lanes[index], index));
  }
  JsonArray entries;
  entries.reserve(timeline.entries.size());
  for (std::size_t index = 0; index < timeline.entries.size(); ++index) {
    entries.push_back(entry_to_json(timeline.entries[index], index));
  }
  std::vector<std::string> excluded;
  excluded.reserve(timeline.excluded.size());
  for (const auto* record : timeline.excluded) {
    excluded.push_back(record->evidence_id);
  }
  auto document = header_to_json(input);
  document.set("timeline_version", kTimelineVersion);
  document.set("assumptions",
               JsonValue::object({{"max_skew_ms", or_null(timeline.assumed_skew_ms)}}));
  document.set("notes", JsonValue::object({{"order", kOrderNote}, {"coverage", kCoverageNote}}));
  document.set("lanes", std::move(lanes));
  document.set("entries", std::move(entries));
  document.set("undecided", parts_to_json(timeline.undecided));
  document.set("undecided_among_verified", parts_to_json(timeline.undecided_among_verified));
  document.set("excluded_evidence_ids", texts_to_json(excluded));
  document.set("annotations", coverage_to_json(timeline.annotations));
  return document;
}

}  // namespace agentforge::provenance
