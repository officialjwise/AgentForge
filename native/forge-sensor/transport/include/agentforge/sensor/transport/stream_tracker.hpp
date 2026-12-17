#pragma once

// Receiver-side sequence tracking per stream (Phase 1D; consumed by Phase 2B ingestion).
//
// A stream is (collector_id, boot_id, stream_epoch, stream_nonce). For each stream the tracker
// holds the
// highest contiguous sequence covered from 1 and a bounded set of disjoint ranges received out of
// order. A batch covers [first_sequence, last_sequence]; it is classified as:
//   duplicate: every number in the range is already held (a resend; 100% recognized);
//   rejected (sequence_overlap): part of the range is held and part is not;
//   rejected (stream_limit_exceeded / range_limit_exceeded, retryable): accepting would exceed
//     the bounds; a range that extends the contiguous prefix never adds a range, so progress is
//     always possible once the prefix's gap is filled;
//   accepted: nothing in the range is held.
// check() decides; record() commits an accepted range after the batch is stored durably.

#include <cstddef>
#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/protocol_error.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::transport {

struct StreamTrackerOptions {
  std::size_t max_streams{4096};
  /// Out-of-order ranges held per stream, not counting the contiguous prefix.
  std::size_t max_ranges_per_stream{4096};
};

struct StreamDecision {
  AckStatus status{AckStatus::accepted};
  /// Set exactly when status is rejected.
  std::optional<AckReason> reason;

  friend bool operator==(const StreamDecision&, const StreamDecision&) = default;
};

class StreamTracker {
 public:
  /// Identifier of the persisted state format.
  static constexpr std::string_view kStateFormat = "agentforge.sensor.receiver_stream_state";
  /// Version 2 adds stream_nonce to each stream (DC-SEN-034); version 1 is refused.
  static constexpr std::uint32_t kStateVersion = 2;

  /// Fails with malformed_message when a bound is zero or above 1,000,000.
  [[nodiscard]] static Result<StreamTracker, ProtocolError> create(StreamTrackerOptions options);

  /// Classifies [first, last] for `stream` without changing anything. A range with first == 0 or
  /// first > last is rejected with invalid_batch.
  [[nodiscard]] StreamDecision check(const StreamIdentity& stream, std::uint64_t first,
                                     std::uint64_t last) const;

  /// Commits [first, last] as held. Fails with malformed_message unless check() accepts it.
  [[nodiscard]] Result<void, ProtocolError> record(const StreamIdentity& stream,
                                                   std::uint64_t first, std::uint64_t last);

  /// Highest sequence n such that every number in [1, n] is held; nullopt when 1 is not held or
  /// the stream is unknown.
  [[nodiscard]] std::optional<std::uint64_t> highest_contiguous(const StreamIdentity& stream) const;
  /// Out-of-order ranges held for `stream` (not counting the contiguous prefix).
  [[nodiscard]] std::size_t range_count(const StreamIdentity& stream) const;
  /// Streams held with the same (collector_id, boot_id, stream_epoch) as `stream` but another
  /// stream_nonce: a stream epoch handed out twice, for example by a collector whose state
  /// directory was restored from an older copy (DC-SEN-034). The streams stay separate; this only
  /// makes the reuse visible.
  [[nodiscard]] std::size_t epoch_reuses(const StreamIdentity& stream) const;
  [[nodiscard]] std::size_t stream_count() const noexcept { return streams_.size(); }

  /// Deterministic JSON of the whole state (streams and ranges in ascending order).
  [[nodiscard]] std::string to_json() const;
  /// Strict reader of to_json()'s format: unknown fields, duplicate keys, wrong types, unsorted,
  /// overlapping or adjacent ranges, ranges touching the prefix and states over the bounds are
  /// rejected with malformed_message.
  [[nodiscard]] static Result<StreamTracker, ProtocolError> from_json(std::string_view text,
                                                                      StreamTrackerOptions options);

 private:
  struct Key {
    std::string collector_id;
    BootId boot_id;
    std::uint64_t stream_epoch{0};
    RandomId stream_nonce;

    friend auto operator<=>(const Key&, const Key&) = default;
  };
  struct State {
    /// 0 when sequence 1 is not held.
    std::uint64_t contiguous{0};
    /// first -> last; disjoint, non-adjacent, all above contiguous + 1.
    std::map<std::uint64_t, std::uint64_t> ranges;
  };

  explicit StreamTracker(StreamTrackerOptions options) noexcept : options_(options) {}
  [[nodiscard]] static Key key_of(const StreamIdentity& stream);
  [[nodiscard]] StreamDecision classify(const State* state, std::uint64_t first,
                                        std::uint64_t last) const;

  StreamTrackerOptions options_;
  std::map<Key, State> streams_;
};

}  // namespace agentforge::sensor::transport
