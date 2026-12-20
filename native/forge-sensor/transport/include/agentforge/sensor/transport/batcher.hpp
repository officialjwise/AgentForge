#pragma once

// Groups sequenced events into BATCH messages by size or age (Phase 1D, prompt 01d section 14).
//
// A batch closes when one more event would exceed max_events or max_bytes (the BATCH payload size,
// counted as an upper bound so the limit is never exceeded), when it reaches max_events, when its
// oldest item is max_delay old (poll()), or on flush() at stop. Batches of one stream cover the
// sequence numbers without holes: each batch's range starts right after the previous batch's, so
// numbers lost before batching (queue loss) fall inside a range and the receiver can count them.

#include <chrono>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::transport {

/// Source of batch identifiers; RandomBatchIdSource in production, a deterministic one in tests.
class BatchIdSource {
 public:
  virtual ~BatchIdSource() = default;
  BatchIdSource(const BatchIdSource&) = delete;
  BatchIdSource& operator=(const BatchIdSource&) = delete;
  BatchIdSource(BatchIdSource&&) = delete;
  BatchIdSource& operator=(BatchIdSource&&) = delete;

  [[nodiscard]] virtual Result<RandomId, ProtocolError> next() = 0;

 protected:
  BatchIdSource() = default;
};

/// 128 random bits from OpenSSL's RAND_bytes per batch.
class RandomBatchIdSource final : public BatchIdSource {
 public:
  RandomBatchIdSource() = default;
  [[nodiscard]] Result<RandomId, ProtocolError> next() override { return RandomId::generate(); }
};

struct BatcherOptions {
  std::uint32_t max_events{kDefaultMaxBatchEvents};
  /// Upper bound of the BATCH payload in bytes (not counting the 5-byte frame header).
  std::uint32_t max_bytes{kDefaultMaxBatchBytes};
  std::chrono::milliseconds max_delay{200};
  /// The first sequence number no earlier batch of this stream covered: 1 for a new stream.
  std::uint64_t first_uncovered_sequence{1};
};

/// A closed batch and its BATCH payload (JSON, not framed). Immutable from here on: a resend uses
/// these exact bytes, so the receiver recognizes it.
struct EncodedBatch {
  BatchV1 batch;
  std::string payload;
};

class Batcher {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  /// Fails with malformed_message when the options are out of range (max_events outside 1 to
  /// 100000, max_bytes outside 4096 to 1 MiB - 1, max_delay below 1 ms) or the stream is invalid.
  [[nodiscard]] static Result<std::unique_ptr<Batcher>, ProtocolError> create(
      BatcherOptions options, StreamIdentity stream, const Clock& clock, BatchIdSource& ids);

  Batcher(ConstructionKey key, BatcherOptions options, StreamIdentity stream, const Clock& clock,
          BatchIdSource& ids, std::size_t overhead_bytes);
  Batcher(const Batcher&) = delete;
  Batcher& operator=(const Batcher&) = delete;
  Batcher(Batcher&&) = delete;
  Batcher& operator=(Batcher&&) = delete;
  ~Batcher() = default;

  /// Adds one event; returns the batches this closed (zero, one or two). Fails with
  /// malformed_message when the sequence does not follow the last one added, and with
  /// batch_too_large when the event alone cannot fit a batch; the event is then not added and the
  /// caller counts it as lost.
  [[nodiscard]] Result<std::vector<EncodedBatch>, ProtocolError> add(BatchEvent event);

  /// Records sequence numbers the caller knows were lost before batching, after every number
  /// added so far. Returns the batches this closed.
  [[nodiscard]] Result<std::vector<EncodedBatch>, ProtocolError> add_loss(LossMarker marker);

  /// Closes the open batch when its oldest item is at least max_delay old.
  [[nodiscard]] Result<std::optional<EncodedBatch>, ProtocolError> poll();

  /// Closes the open batch, whatever its age (stop).
  [[nodiscard]] Result<std::optional<EncodedBatch>, ProtocolError> flush();

  /// Monotonic time at which poll() will close the open batch, or nullopt when nothing is open.
  [[nodiscard]] std::optional<std::uint64_t> deadline_ns() const noexcept;
  [[nodiscard]] std::size_t pending_events() const noexcept { return pending_.events.size(); }
  [[nodiscard]] std::uint64_t first_uncovered_sequence() const noexcept { return next_first_; }
  /// Highest sequence number the open batch covers so far (events and markers), or nullopt.
  [[nodiscard]] std::optional<std::uint64_t> pending_last_sequence() const noexcept;

 private:
  [[nodiscard]] bool fits(std::size_t extra_bytes, std::size_t extra_events) const noexcept;
  [[nodiscard]] Result<EncodedBatch, ProtocolError> close();
  void open_if_empty();

  BatcherOptions options_;
  StreamIdentity stream_;
  const Clock& clock_;
  BatchIdSource& ids_;
  std::size_t overhead_bytes_;

  BatchV1 pending_;
  bool open_{false};
  std::size_t pending_bytes_{0};
  std::uint64_t opened_ns_{0};
  /// Next number the stream has not covered: the next batch starts here.
  std::uint64_t next_first_;
  /// The stream reached sequence 2^64 - 1: nothing more can be covered.
  bool exhausted_{false};
};

/// Upper bound of a BATCH payload for `stream` without events or loss markers.
[[nodiscard]] std::size_t batch_overhead_bytes(const StreamIdentity& stream);
/// Upper bound of one encoded loss marker of `reason`'s length, comma included.
[[nodiscard]] std::size_t loss_marker_bytes(std::size_t reason_length);

}  // namespace agentforge::sensor::transport
