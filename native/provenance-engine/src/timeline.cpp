#include "agentforge/provenance/timeline.hpp"

#include <algorithm>
#include <map>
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

/// Collector and boot, or a stream of its own where one of them or the clock is missing.
struct LaneKey {
  std::string collector_id;
  std::string boot_id;
  std::optional<StreamId> stream;
  friend auto operator<=>(const LaneKey&, const LaneKey&) = default;
};

[[nodiscard]] LaneKey lane_of(const Record& record) {
  if (record.monotonic_ns.has_value() && record.boot_id.has_value() &&
      record.collector_id.has_value()) {
    return {.collector_id = *record.collector_id, .boot_id = *record.boot_id, .stream = {}};
  }
  return {.collector_id = record.collector_id.value_or(""),
          .boot_id = record.boot_id.value_or(""),
          .stream = record.stream};
}

class TimelineBuilder {
 public:
  TimelineBuilder(const Input& input, const TimelineOptions& options)
      : input_(&input), options_(&options) {}

  [[nodiscard]] Timeline build() {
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
             .after = {}});
      }
    }
    std::ranges::sort(timeline_.excluded, {}, &Record::evidence_id);
    for (auto& [key, entries] : lanes) {
      add_lane(key, entries);
    }
    // An entry that is proven to be earlier than another one also begins earlier. So this order
    // agrees with everything that is proven. Within a lane the beginnings never decrease, and a
    // stable sort keeps the order of the lane.
    std::ranges::stable_sort(timeline_.entries, [](const Entry& left, const Entry& right) {
      return std::tie(left.not_before, left.lane) < std::tie(right.not_before, right.lane);
    });
    find_undecided();
    find_predecessors();
    timeline_.annotations = describe_coverage(*input_);
    return std::move(timeline_);
  }

 private:
  void add_lane(const LaneKey& key, std::vector<Entry>& entries) {
    Lane lane{.order = key.stream.has_value() ? LaneOrder::sequence : LaneOrder::monotonic_time,
              .collector_id = entries.front().record->collector_id,
              .boot_id = entries.front().record->boot_id,
              .stream = key.stream,
              .entries = entries.size(),
              .numbered_otherwise = 0,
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
    count_other_numbering(entries, lane);
    bound(entries, lane);
    for (auto& entry : entries) {
      entry.lane = timeline_.lanes.size();
      timeline_.entries.push_back(std::move(entry));
    }
    timeline_.lanes.push_back(std::move(lane));
  }

  static void count_other_numbering(const std::vector<Entry>& entries, Lane& lane) {
    std::map<StreamId, std::uint64_t> last;
    for (const auto& entry : entries) {
      const auto [seen, is_new] = last.emplace(entry.record->stream, entry.record->sequence);
      if (!is_new) {
        lane.numbered_otherwise += entry.record->sequence < seen->second ? 1U : 0U;
        seen->second = entry.record->sequence;
      }
    }
  }

  /// The order of the lane narrows every interval: from below by what came before, from above by
  /// what came after.
  static void bound(std::vector<Entry>& entries, Lane& lane) {
    std::optional<UtcTime> latest_start;
    for (auto& entry : entries) {
      latest_start = std::max(latest_start, entry.stated.from);  // Unset is the smallest.
      entry.not_before = latest_start;
    }
    std::optional<UtcTime> earliest_end;
    for (auto place = entries.rbegin(); place != entries.rend(); ++place) {
      const auto& end = place->stated.to;
      if (end.has_value() && (!earliest_end.has_value() || *end < *earliest_end)) {
        earliest_end = end;
      }
      place->not_after = earliest_end;
    }
    lane.has_contradictory_bounds = std::ranges::any_of(entries, [](const Entry& entry) {
      return entry.not_before.has_value() && entry.not_after.has_value() &&
             *entry.not_after < *entry.not_before;
    });
    if (lane.has_contradictory_bounds) {
      for (auto& entry : entries) {
        entry.not_before.reset();
        entry.not_after.reset();
      }
    }
  }

  /// Cuts the list wherever everything before is proven to be earlier than everything after. What
  /// lies between two cuts and has more than one lane is undecided.
  void find_undecided() {
    const auto& entries = timeline_.entries;
    std::size_t first = 0;
    std::optional<UtcTime> end;  // The last moment possible for the current part.
    bool is_open = false;        // Or none is known.
    const auto close = [&](std::size_t next) {
      const auto begin = entries.begin() + static_cast<std::ptrdiff_t>(first);
      const auto stop = entries.begin() + static_cast<std::ptrdiff_t>(next);
      if (std::any_of(begin, stop, [&](const Entry& e) { return e.lane != begin->lane; })) {
        timeline_.undecided.push_back(
            {.first = first,
             .last = next - 1,
             .has_open_bounds = std::any_of(begin, stop, [](const Entry& e) {
               return !e.not_before.has_value() || !e.not_after.has_value();
             })});
      }
    };
    for (std::size_t index = 0; index < entries.size(); ++index) {
      const auto& entry = entries[index];
      if (index > first && !is_open && entry.not_before.has_value() && end.has_value() &&
          *end < *entry.not_before) {
        close(index);
        first = index;
        end.reset();
      }
      is_open = is_open || !entry.not_after.has_value();
      end = std::max(end, entry.not_after);
    }
    if (!entries.empty()) {
      close(entries.size());
    }
  }

  /// For every entry the last one of each other lane that is proven to be earlier. Beginnings do
  /// not decrease along the list and ends do not decrease along a lane, so every lane is read once.
  void find_predecessors() {
    auto& entries = timeline_.entries;
    const auto lanes = timeline_.lanes.size();
    std::vector<std::vector<std::size_t>> places(lanes);
    for (std::size_t index = 0; index < entries.size(); ++index) {
      places[entries[index].lane].push_back(index);
    }
    std::vector<std::size_t> passed(lanes, 0);
    /// By lane of the entry and other lane: what was already said.
    std::map<std::pair<std::size_t, std::size_t>, std::size_t> said;
    for (auto& entry : entries) {
      if (!entry.not_before.has_value()) {
        continue;
      }
      for (std::size_t other = 0; other < lanes; ++other) {
        const auto& candidates = places[other];
        auto& count = passed[other];
        while (count < candidates.size() && ends_before(entries[candidates[count]], entry)) {
          ++count;
        }
        if (other == entry.lane || count == 0) {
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
  [[nodiscard]] static bool ends_before(const Entry& left, const Entry& right) {
    return left.not_after.has_value() && right.not_before.has_value() &&
           *left.not_after < *right.not_before;
  }

  const Input* input_;
  const TimelineOptions* options_;
  Timeline timeline_;
};

// ---- Output
// --------------------------------------------------------------------------------------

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
                            {"proven_after", std::move(after)}});
}

[[nodiscard]] JsonValue lane_to_json(const Lane& lane, std::size_t index) {
  return JsonValue::object(
      {{"lane", position(index)},
       {"ordered_by", lane.order == LaneOrder::sequence ? "sequence" : "monotonic_time"},
       {"collector_id", or_null(lane.collector_id)},
       {"boot_id", or_null(lane.boot_id)},
       {"source_id", lane.stream.has_value() ? JsonValue(lane.stream->source_id) : JsonValue()},
       {"stream_epoch", lane.stream.has_value()
                            ? JsonValue(evidence::to_decimal(lane.stream->epoch))
                            : JsonValue()},
       {"entries", evidence::to_decimal(lane.entries)},
       {"numbered_otherwise", evidence::to_decimal(lane.numbered_otherwise)},
       {"has_contradictory_bounds", lane.has_contradictory_bounds}});
}

constexpr std::string_view kOrderNote =
    "The entries stand in one order that agrees with the evidence. It is not the only one. Two "
    "entries of one lane are ordered by the lane, except two of different streams with the same "
    "monotonic_ns. Two entries of different lanes are ordered only when not_after_utc of the one "
    "is earlier than not_before_utc of the other. Every other pair "
    "is undecided.";
constexpr std::string_view kCoverageNote =
    "Gaps, missing heartbeats and missing anchors show that something may be missing. That none is "
    "listed does not show that nothing is.";

}  // namespace

Order order_of(const Timeline& timeline, std::size_t left, std::size_t right) {
  const auto& a = timeline.entries[left];
  const auto& b = timeline.entries[right];
  if (a.lane == b.lane) {
    const bool is_tied = timeline.lanes[a.lane].order == LaneOrder::monotonic_time &&
                         a.record->monotonic_ns == b.record->monotonic_ns;
    if (left == right || (is_tied && a.record->stream != b.record->stream)) {
      return Order::undecided;
    }
    return left < right ? Order::before : Order::after;
  }
  const auto ends_before = [](const Entry& one, const Entry& other) {
    return one.not_after.has_value() && other.not_before.has_value() &&
           *one.not_after < *other.not_before;
  };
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
  return Built::success(TimelineBuilder(input, options).build());
}

JsonValue timeline_to_json(const Timeline& timeline, const Input& input) {
  JsonArray lanes;
  for (std::size_t index = 0; index < timeline.lanes.size(); ++index) {
    lanes.push_back(lane_to_json(timeline.lanes[index], index));
  }
  JsonArray entries;
  entries.reserve(timeline.entries.size());
  for (std::size_t index = 0; index < timeline.entries.size(); ++index) {
    entries.push_back(entry_to_json(timeline.entries[index], index));
  }
  JsonArray undecided;
  for (const auto& group : timeline.undecided) {
    undecided.push_back(
        JsonValue::object({{"first", position(group.first)},
                           {"last", position(group.last)},
                           {"reason", group.has_open_bounds ? "no_bound" : "intervals_overlap"}}));
  }
  std::vector<std::string> excluded;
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
  document.set("undecided", std::move(undecided));
  document.set("excluded_evidence_ids", texts_to_json(excluded));
  document.set("annotations", coverage_to_json(timeline.annotations));
  return document;
}

}  // namespace agentforge::provenance
