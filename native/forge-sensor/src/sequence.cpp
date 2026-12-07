#include "agentforge/sensor/sequence.hpp"

#include <cstddef>
#include <cstdint>
#include <iterator>
#include <limits>
#include <optional>
#include <vector>

namespace agentforge::sensor {

std::string_view to_string(SequenceClass value) noexcept {
  const auto index = static_cast<std::size_t>(value);
  return index < kSequenceClassNames.size() ? kSequenceClassNames[index]
                                            : std::string_view{"unknown"};
}

Result<std::uint64_t> StreamSequencer::next() noexcept {
  if (last_ == std::numeric_limits<std::uint64_t>::max()) {
    return Result<std::uint64_t>::failure(
        Error{ErrorCode::sequence_exhausted, "stream sequence numbers exhausted"});
  }
  ++last_;
  return Result<std::uint64_t>::success(last_);
}

std::optional<std::uint64_t> StreamSequencer::last() const noexcept {
  if (last_ == 0) {
    return std::nullopt;
  }
  return last_;
}

void SequenceTracker::open_gap(StreamState& state, SequenceRange range) {
  state.open.emplace(range.first, range.last);
  ++counters_.gaps;
  counters_.missing += range.count();
  while (state.open.size() > max_open_gaps_) {
    const auto oldest = state.open.begin();
    state.forgotten_up_to = oldest->second;
    state.open.erase(oldest);
    ++counters_.forgotten_ranges;
  }
}

Result<SequenceObservation> SequenceTracker::observe(const StreamKey& stream,
                                                     std::uint64_t sequence) {
  auto found = streams_.find(stream);
  if (found == streams_.end()) {
    if (streams_.size() >= max_streams_) {
      return fail<SequenceObservation>(ErrorCode::capacity_exceeded,
                                       "sequence tracker stream limit reached");
    }
    found = streams_.emplace(stream, StreamState{}).first;
  }
  StreamState& state = found->second;
  SequenceObservation observation;

  if (sequence == 0) {
    ++counters_.invalid;
    observation.classification = SequenceClass::invalid;
    return Result<SequenceObservation>::success(observation);
  }
  if (sequence == state.highest + 1) {
    state.highest = sequence;
    ++counters_.in_order;
    observation.classification = SequenceClass::in_order;
    return Result<SequenceObservation>::success(observation);
  }
  if (sequence > state.highest) {
    const SequenceRange missing{state.highest + 1, sequence - 1};
    state.highest = sequence;
    open_gap(state, missing);
    observation.classification = SequenceClass::gap;
    observation.missing = missing;
    return Result<SequenceObservation>::success(observation);
  }

  // sequence <= highest: late, repeated or forgotten.
  auto range = state.open.upper_bound(sequence);
  if (range != state.open.begin()) {
    range = std::prev(range);
    if (range->first <= sequence && sequence <= range->second) {
      const std::uint64_t first = range->first;
      const std::uint64_t last = range->second;
      state.open.erase(range);
      if (first < sequence) {
        state.open.emplace(first, sequence - 1);
      }
      if (sequence < last) {
        state.open.emplace(sequence + 1, last);
      }
      ++counters_.out_of_order;
      observation.classification = SequenceClass::out_of_order;
      return Result<SequenceObservation>::success(observation);
    }
  }
  if (sequence <= state.forgotten_up_to) {
    ++counters_.stale;
    observation.classification = SequenceClass::stale;
    return Result<SequenceObservation>::success(observation);
  }
  ++counters_.duplicates;
  observation.classification = SequenceClass::duplicate;
  return Result<SequenceObservation>::success(observation);
}

std::vector<SequenceRange> SequenceTracker::open_gaps(const StreamKey& stream) const {
  std::vector<SequenceRange> ranges;
  const auto found = streams_.find(stream);
  if (found == streams_.end()) {
    return ranges;
  }
  ranges.reserve(found->second.open.size());
  for (const auto& [first, last] : found->second.open) {
    ranges.push_back(SequenceRange{first, last});
  }
  return ranges;
}

std::optional<std::uint64_t> SequenceTracker::highest(const StreamKey& stream) const {
  const auto found = streams_.find(stream);
  if (found == streams_.end() || found->second.highest == 0) {
    return std::nullopt;
  }
  return found->second.highest;
}

}  // namespace agentforge::sensor
