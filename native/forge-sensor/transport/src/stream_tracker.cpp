#include "agentforge/sensor/transport/stream_tracker.hpp"

#include <iterator>
#include <limits>
#include <utility>

#include "json_text.hpp"
#include "strict_reader.hpp"

namespace agentforge::sensor::transport {
namespace {

using TrackerResult = Result<StreamTracker, ProtocolError>;
using detail::Fields;
using detail::Json;
using detail::malformed;

constexpr std::uint64_t kMaxU64 = std::numeric_limits<std::uint64_t>::max();
constexpr std::size_t kMaxBound = 1'000'000;

[[nodiscard]] StreamDecision rejected(AckReason reason) {
  return StreamDecision{AckStatus::rejected, reason};
}

// One stream of the persisted state, checked.
struct LoadedStream {
  std::string collector_id;
  BootId boot_id;
  std::uint64_t stream_epoch{0};
  RandomId stream_nonce;
  std::uint64_t contiguous{0};
  std::map<std::uint64_t, std::uint64_t> ranges;
};

// Ranges must ascend, be disjoint and non-adjacent, and start above contiguous + 1.
[[nodiscard]] Result<void, ProtocolError> read_ranges(const Json& ranges, LoadedStream& stream) {
  std::uint64_t floor = stream.contiguous;  // the next range must start above floor + 1
  for (const Json& item : ranges) {
    Fields range(item, "streams[].ranges[]");
    const std::uint64_t first = range.decimal("first_sequence");
    const std::uint64_t last = range.decimal("last_sequence");
    range.finish();
    if (!range.ok()) {
      return Result<void, ProtocolError>::failure(range.error());
    }
    if (floor == kMaxU64 || first <= floor + 1 || first > last) {
      return Result<void, ProtocolError>::failure(
          malformed("ranges are not ascending, disjoint and separated from the prefix"));
    }
    stream.ranges.emplace(first, last);
    floor = last;
  }
  return Result<void, ProtocolError>::success();
}

[[nodiscard]] Result<LoadedStream, ProtocolError> read_stream(const Json& item,
                                                              const StreamTrackerOptions& options) {
  using StreamResult = Result<LoadedStream, ProtocolError>;
  Fields fields(item, "streams[]");
  LoadedStream stream;
  stream.collector_id = fields.string("collector_id", detail::valid_identifier);
  const std::string boot = fields.string("boot_id", detail::valid_boot_id);
  stream.stream_epoch = fields.decimal("stream_epoch");
  stream.stream_nonce =
      RandomId::parse(fields.string("stream_nonce", detail::valid_random_id)).value_or(RandomId{});
  const auto contiguous = fields.nullable_decimal("highest_contiguous_sequence");
  const Json* ranges = fields.member("ranges");
  if (ranges != nullptr && !ranges->is_array()) {
    fields.fail("ranges is not an array");
  }
  fields.finish();
  if (!fields.ok()) {
    return StreamResult::failure(fields.error());
  }
  stream.boot_id = BootId::parse(boot).value_or(BootId{});
  if (contiguous.has_value() && *contiguous == 0) {
    return StreamResult::failure(malformed("highest_contiguous_sequence is zero"));
  }
  if (ranges->size() > options.max_ranges_per_stream) {
    return StreamResult::failure(malformed("too many ranges"));
  }
  stream.contiguous = contiguous.value_or(0);
  if (auto checked = read_ranges(*ranges, stream); !checked.has_value()) {
    return StreamResult::failure(std::move(checked).error());
  }
  return StreamResult::success(std::move(stream));
}

}  // namespace

Result<StreamTracker, ProtocolError> StreamTracker::create(StreamTrackerOptions options) {
  if (options.max_streams < 1 || options.max_streams > kMaxBound ||
      options.max_ranges_per_stream < 1 || options.max_ranges_per_stream > kMaxBound) {
    return TrackerResult::failure(malformed("stream tracker bounds are out of range"));
  }
  return TrackerResult::success(StreamTracker(options));
}

StreamTracker::Key StreamTracker::key_of(const StreamIdentity& stream) {
  return Key{stream.collector_id, stream.boot_id, stream.stream_epoch, stream.stream_nonce};
}

StreamDecision StreamTracker::classify(const State* state, std::uint64_t first,
                                       std::uint64_t last) const {
  if (first == 0 || first > last) {
    return rejected(AckReason::invalid_batch);
  }
  if (state == nullptr) {
    if (streams_.size() >= options_.max_streams) {
      return rejected(AckReason::stream_limit_exceeded);
    }
    return StreamDecision{};
  }
  const std::uint64_t contiguous = state->contiguous;
  if (last <= contiguous) {
    return StreamDecision{AckStatus::duplicate, std::nullopt};
  }
  if (first <= contiguous) {
    return rejected(AckReason::sequence_overlap);
  }
  const auto next = state->ranges.upper_bound(first);
  const bool has_previous = next != state->ranges.begin();
  if (has_previous) {
    const auto previous = std::prev(next);
    if (previous->second >= first) {
      return previous->second >= last ? StreamDecision{AckStatus::duplicate, std::nullopt}
                                      : rejected(AckReason::sequence_overlap);
    }
  }
  if (next != state->ranges.end() && next->first <= last) {
    return rejected(AckReason::sequence_overlap);
  }
  const bool extends_prefix = first == contiguous + 1;
  const bool joins_previous = has_previous && std::prev(next)->second + 1 == first;
  const bool joins_next = next != state->ranges.end() && last != kMaxU64 && last + 1 == next->first;
  if (!extends_prefix && !joins_previous && !joins_next &&
      state->ranges.size() >= options_.max_ranges_per_stream) {
    return rejected(AckReason::range_limit_exceeded);
  }
  return StreamDecision{};
}

StreamDecision StreamTracker::check(const StreamIdentity& stream, std::uint64_t first,
                                    std::uint64_t last) const {
  const auto found = streams_.find(key_of(stream));
  return classify(found == streams_.end() ? nullptr : &found->second, first, last);
}

Result<void, ProtocolError> StreamTracker::record(const StreamIdentity& stream, std::uint64_t first,
                                                  std::uint64_t last) {
  Key key = key_of(stream);
  const auto found = streams_.find(key);
  if (classify(found == streams_.end() ? nullptr : &found->second, first, last).status !=
      AckStatus::accepted) {
    return Result<void, ProtocolError>::failure(malformed("range is not acceptable"));
  }
  State& state = streams_[std::move(key)];
  if (first == state.contiguous + 1) {
    state.contiguous = last;
    while (!state.ranges.empty() && state.contiguous != kMaxU64 &&
           state.ranges.begin()->first == state.contiguous + 1) {
      state.contiguous = state.ranges.begin()->second;
      state.ranges.erase(state.ranges.begin());
    }
    return Result<void, ProtocolError>::success();
  }
  std::uint64_t merged_first = first;
  std::uint64_t merged_last = last;
  auto next = state.ranges.upper_bound(first);
  if (next != state.ranges.begin()) {
    const auto previous = std::prev(next);
    if (previous->second + 1 == first) {
      merged_first = previous->first;
      state.ranges.erase(previous);
    }
  }
  if (next != state.ranges.end() && last != kMaxU64 && last + 1 == next->first) {
    merged_last = next->second;
    state.ranges.erase(next);
  }
  state.ranges.emplace(merged_first, merged_last);
  return Result<void, ProtocolError>::success();
}

std::optional<std::uint64_t> StreamTracker::highest_contiguous(const StreamIdentity& stream) const {
  const auto found = streams_.find(key_of(stream));
  if (found == streams_.end() || found->second.contiguous == 0) {
    return std::nullopt;
  }
  return found->second.contiguous;
}

std::size_t StreamTracker::range_count(const StreamIdentity& stream) const {
  const auto found = streams_.find(key_of(stream));
  return found == streams_.end() ? 0 : found->second.ranges.size();
}

std::size_t StreamTracker::epoch_reuses(const StreamIdentity& stream) const {
  // Keys order by (collector_id, boot_id, stream_epoch) first, so the streams that share them are
  // one contiguous run of the map.
  const Key lowest{stream.collector_id, stream.boot_id, stream.stream_epoch, RandomId{}};
  std::size_t others = 0;
  for (auto found = streams_.lower_bound(lowest);
       found != streams_.end() && found->first.collector_id == stream.collector_id &&
       found->first.boot_id == stream.boot_id && found->first.stream_epoch == stream.stream_epoch;
       ++found) {
    if (found->first.stream_nonce != stream.stream_nonce) {
      ++others;
    }
  }
  return others;
}

std::string StreamTracker::to_json() const {
  std::string out;
  sensor::detail::JsonObjectWriter root(out);
  root.string("format", kStateFormat);
  root.integer("version", kStateVersion);
  std::string& streams = root.key("streams");
  streams.push_back('[');
  bool first_stream = true;
  for (const auto& [key, state] : streams_) {
    if (!first_stream) {
      streams.push_back(',');
    }
    first_stream = false;
    sensor::detail::JsonObjectWriter item(streams);
    item.string("collector_id", key.collector_id);
    item.string("boot_id", key.boot_id.to_string());
    item.decimal("stream_epoch", key.stream_epoch);
    item.string("stream_nonce", key.stream_nonce.to_hex());
    item.optional_decimal(
        "highest_contiguous_sequence",
        state.contiguous == 0 ? std::nullopt : std::optional<std::uint64_t>{state.contiguous});
    std::string& ranges = item.key("ranges");
    ranges.push_back('[');
    bool first_range = true;
    for (const auto& [range_first, range_last] : state.ranges) {
      if (!first_range) {
        ranges.push_back(',');
      }
      first_range = false;
      sensor::detail::JsonObjectWriter range(ranges);
      range.decimal("first_sequence", range_first);
      range.decimal("last_sequence", range_last);
      range.finish();
    }
    ranges.push_back(']');
    item.finish();
  }
  streams.push_back(']');
  root.finish();
  return out;
}

Result<StreamTracker, ProtocolError> StreamTracker::from_json(std::string_view text,
                                                              StreamTrackerOptions options) {
  auto created = create(options);
  if (!created.has_value()) {
    return created;
  }
  StreamTracker tracker = std::move(created).value();
  auto parsed = detail::parse_object(text);
  if (!parsed.has_value()) {
    return TrackerResult::failure(std::move(parsed).error());
  }
  const Json& root = parsed.value();
  Fields fields(root, "");
  const Json* format = fields.member("format");
  if (format != nullptr && (!format->is_string() || format->get<std::string>() != kStateFormat)) {
    fields.fail("format is not " + std::string(kStateFormat));
  }
  static_cast<void>(fields.integer("version", kStateVersion, kStateVersion));
  const Json* streams = fields.member("streams");
  if (streams != nullptr && !streams->is_array()) {
    fields.fail("streams is not an array");
  }
  fields.finish();
  if (!fields.ok()) {
    return TrackerResult::failure(fields.error());
  }
  if (streams->size() > options.max_streams) {
    return TrackerResult::failure(malformed("too many streams"));
  }
  for (const Json& item : *streams) {
    auto loaded = read_stream(item, options);
    if (!loaded.has_value()) {
      return TrackerResult::failure(std::move(loaded).error());
    }
    LoadedStream& stream = loaded.value();
    Key key{std::move(stream.collector_id), stream.boot_id, stream.stream_epoch,
            stream.stream_nonce};
    State state{stream.contiguous, std::move(stream.ranges)};
    if (!tracker.streams_.emplace(std::move(key), std::move(state)).second) {
      return TrackerResult::failure(malformed("duplicate stream"));
    }
  }
  return TrackerResult::success(std::move(tracker));
}

}  // namespace agentforge::sensor::transport
