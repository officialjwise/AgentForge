#pragma once

#include <array>
#include <compare>
#include <cstddef>
#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"

/// Per-stream sequence numbers and their checking (ADR-0007 addendum, "Sequence semantics").
///
/// A stream is (collector_id, boot_id, stream_epoch). Within a stream the sequence starts at 1 and
/// increases by exactly one per event the sensor accepted. A missing number means the event was
/// lost after it was accepted (queue overflow, failed delivery) or never arrived; it shows that
/// something may be missing, never which event or why.
namespace agentforge::sensor {

struct StreamKey {
  std::string collector_id;
  BootId boot_id;
  std::uint64_t stream_epoch{0};

  friend auto operator<=>(const StreamKey&, const StreamKey&) = default;
};

/// Assigns gap-free sequence numbers within one stream, starting at 1. Not thread-safe: one
/// producer owns it.
class StreamSequencer {
 public:
  explicit StreamSequencer(StreamKey key) noexcept : key_(std::move(key)) {}
  /// Continues a stream whose last issued number is known (0: none issued yet).
  StreamSequencer(StreamKey key, std::uint64_t last_issued) noexcept
      : key_(std::move(key)), last_(last_issued) {}

  /// The next number, or sequence_exhausted once 2^64 - 1 has been issued: numbers never wrap.
  [[nodiscard]] Result<std::uint64_t> next() noexcept;
  /// The last number issued, or nullopt before the first.
  [[nodiscard]] std::optional<std::uint64_t> last() const noexcept;
  [[nodiscard]] const StreamKey& key() const noexcept { return key_; }

 private:
  StreamKey key_;
  std::uint64_t last_{0};
};

/// How one observed sequence number relates to the ones before it. Contract spelling in
/// kSequenceClassNames.
enum class SequenceClass : std::uint8_t {
  /// The next expected number.
  in_order,
  /// Larger than expected: the numbers in between are missing (a gap opens).
  gap,
  /// Seen before.
  duplicate,
  /// A number inside an open gap arrived late; the gap shrinks.
  out_of_order,
  /// Below the range the tracker still remembers: cannot tell duplicate from late.
  stale,
  /// Zero, which no stream ever issues.
  invalid,
};

inline constexpr std::array<std::string_view, 6> kSequenceClassNames{
    "in_order", "gap", "duplicate", "out_of_order", "stale", "invalid"};

[[nodiscard]] std::string_view to_string(SequenceClass value) noexcept;

/// An inclusive range of missing sequence numbers.
struct SequenceRange {
  std::uint64_t first{0};
  std::uint64_t last{0};

  [[nodiscard]] std::uint64_t count() const noexcept { return last - first + 1; }
  friend bool operator==(const SequenceRange&, const SequenceRange&) = default;
};

struct SequenceObservation {
  SequenceClass classification{SequenceClass::in_order};
  /// The newly missing range when classification is gap.
  std::optional<SequenceRange> missing;

  friend bool operator==(const SequenceObservation&, const SequenceObservation&) = default;
};

struct SequenceTrackerCounters {
  std::uint64_t in_order{0};
  std::uint64_t gaps{0};
  /// Numbers ever reported missing (sum of gap ranges).
  std::uint64_t missing{0};
  std::uint64_t duplicates{0};
  std::uint64_t out_of_order{0};
  std::uint64_t stale{0};
  std::uint64_t invalid{0};
  /// Open gap ranges forgotten because the per-stream limit was reached.
  std::uint64_t forgotten_ranges{0};

  friend bool operator==(const SequenceTrackerCounters&, const SequenceTrackerCounters&) = default;
};

/// Classifies observed sequence numbers per stream with bounded memory. Not thread-safe.
class SequenceTracker {
 public:
  explicit SequenceTracker(std::size_t max_open_gaps_per_stream = 1024,
                           std::size_t max_streams = 64) noexcept
      : max_open_gaps_(max_open_gaps_per_stream == 0 ? 1 : max_open_gaps_per_stream),
        max_streams_(max_streams == 0 ? 1 : max_streams) {}

  /// Fails with capacity_exceeded when a new stream would exceed max_streams.
  [[nodiscard]] Result<SequenceObservation> observe(const StreamKey& stream,
                                                    std::uint64_t sequence);

  /// Missing ranges still open for the stream, in ascending order.
  [[nodiscard]] std::vector<SequenceRange> open_gaps(const StreamKey& stream) const;
  /// Highest number seen in the stream, or nullopt.
  [[nodiscard]] std::optional<std::uint64_t> highest(const StreamKey& stream) const;
  [[nodiscard]] const SequenceTrackerCounters& counters() const noexcept { return counters_; }

 private:
  struct StreamState {
    std::uint64_t highest{0};
    /// first -> last of each open gap.
    std::map<std::uint64_t, std::uint64_t> open;
    /// Numbers at or below this lie in forgotten ranges.
    std::uint64_t forgotten_up_to{0};
  };

  void open_gap(StreamState& state, SequenceRange range);

  std::size_t max_open_gaps_;
  std::size_t max_streams_;
  std::map<StreamKey, StreamState> streams_;
  SequenceTrackerCounters counters_;
};

}  // namespace agentforge::sensor
