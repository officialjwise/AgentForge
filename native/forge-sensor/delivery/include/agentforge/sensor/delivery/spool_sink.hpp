#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string_view>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/delivery/spool_signal.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/sequence.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/transport/batcher.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::delivery {

/// Reason of the stage-pipeline loss markers the sink writes for sequence numbers it never
/// received (dropped from the queue, cleared at shutdown, or refused by the sink itself).
inline constexpr std::string_view kPipelineLossReason = "pipeline_loss";
/// Reason of the stage-spool loss marker that stands for an event too large for any batch.
inline constexpr std::string_view kEventTooLargeReason = "event_too_large";
/// Reason of the stage-spool loss markers of a replacement batch: the events of a batch that the
/// spool failed to write.
inline constexpr std::string_view kSpoolWriteFailedReason = "spool_write_failed";

struct SpoolSinkOptions {
  /// Batch limits (configuration 1.3 delivery.batch_max_*); max_bytes must not exceed the spool's
  /// max_payload_bytes. first_uncovered_sequence is ignored: every stream starts at 1.
  transport::BatcherOptions batching;
  /// The run's stream nonce (DC-SEN-034), part of the identity of every stream the sink opens. The
  /// pipeline's events name (collector_id, boot_id, stream_epoch); the sink adds the nonce.
  transport::RandomId stream_nonce;
};

/// What the sink did, cumulative since it was created. Event counts are sequence numbers.
struct SpoolSinkCounters {
  /// Events acknowledged to the pipeline (the sum of SinkAck::accepted): each is in a batch, or
  /// covered by an event_too_large marker.
  std::uint64_t events_accepted{0};
  /// Events refused (not acknowledged): the pipeline counts them as sink.rejected, pipeline loss,
  /// and their numbers are later covered by pipeline_loss markers.
  std::uint64_t events_rejected{0};
  /// pipeline_loss markers the sink added, and the sequence numbers they cover.
  std::uint64_t gap_markers{0};
  std::uint64_t gap_sequences{0};
  /// Events too large for a batch, each covered by an event_too_large marker: spool loss.
  std::uint64_t events_too_large{0};
  /// Streams the sink opened.
  std::uint64_t streams{0};
  /// Batches stored in the spool, and their events.
  std::uint64_t batches_stored{0};
  std::uint64_t events_stored{0};
  /// Batches the spool dropped because its budget was reached, and their events: spool loss that
  /// the spool counts too (dropped_events) and records with a loss marker of its own.
  std::uint64_t batches_dropped{0};
  std::uint64_t events_dropped{0};
  /// Appends that failed and were tried a second time.
  std::uint64_t append_retries{0};
  /// Batches the spool could not write, even the second time, and their events: spool loss.
  std::uint64_t batches_failed{0};
  std::uint64_t events_failed{0};
  /// Replacement batches (no events, loss markers over a failed batch's range): stored, or dropped
  /// for the budget (the spool's own marker then covers the range).
  std::uint64_t replacements_stored{0};
  std::uint64_t replacements_dropped{0};
  /// Ranges no durable record covers: a replacement that could not be written either, or a batch
  /// lost inside the batcher when closing failed (no identifier from the random generator). Their
  /// events are in events_failed. Health reports spool_loss_unrecorded.
  std::uint64_t losses_unrecorded{0};
  /// The latest append was dropped for the budget, or failed. Cleared by a stored batch.
  bool last_append_dropped{false};
  bool last_append_failed{false};

  friend bool operator==(const SpoolSinkCounters&, const SpoolSinkCounters&) = default;
};

/// EventSink that turns the pipeline's events into transport batches and stores them in the
/// durable spool (Phase 1D, ADR-0023): the opt-in delivery output. The JSON-lines sink stays the
/// default; nothing here changes the pipeline's queue or loss handling.
///
/// Streams: one batcher per stream (collector_id, boot_id, stream_epoch, and the run's
/// stream_nonce). A stream change closes
/// the open batch of the previous stream; the new stream starts at sequence 1. An event's JSON in
/// a batch is exactly the line JsonLinesSink writes (to_json_line).
///
/// Coverage: the batches of a stream cover its sequence numbers from 1 without holes. A number
/// the sink did not receive (dropped from the queue, or refused by the sink) becomes part of a
/// loss marker with stage pipeline and reason pipeline_loss, in the batch of the stream's next
/// event; the numbers after the last event of a stream are covered when its batch closes, as far
/// as the sink knows them: from refused events, and from end_stream(), which the pipeline calls at
/// stop() with the stream's last number.
///
/// Accounting, never silent: the acknowledgement counts the events the sink took responsibility
/// for. A batch the spool drops for its budget is spool loss, counted by the spool (dropped_events)
/// and recorded there with a loss marker. A batch the spool fails to write is tried once more; if
/// that fails too, its events are counted here (events_failed) and replacement batches without
/// events cover its range (its pipeline markers kept, its events under markers with stage spool
/// and reason spool_write_failed), so the receiver still sees every number accounted for. A
/// failure of that too is counted in losses_unrecorded.
///
/// Threads: submit(), poll(), end_stream() and flush() are serialized by an internal lock (the
/// pipeline calls them from its consumer thread, and the last two from stop()); counters() is
/// safe from any thread. Every counter only grows, but a read during a submission can find a
/// batch counted as stored before its events are counted as accepted: the counters agree with
/// each other once the call returns. No exception leaves a public member.
class SpoolSink final : public EventSink {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  /// The spool, clock and identifier source must outlive the sink; `signal` may be null. The
  /// clock is the one the batches' ages and created_monotonic_ns are read from (the pipeline's).
  /// Fails with invalid_argument when a batch option is out of range (Batcher::create's rules).
  [[nodiscard]] static Result<std::unique_ptr<SpoolSink>> create(SpoolSinkOptions options,
                                                                 spool::Spool& spool,
                                                                 const Clock& clock,
                                                                 transport::BatchIdSource& ids,
                                                                 SpoolSignal* signal);

  SpoolSink(ConstructionKey key, SpoolSinkOptions options, spool::Spool& spool, const Clock& clock,
            transport::BatchIdSource& ids, SpoolSignal* signal);
  SpoolSink(const SpoolSink&) = delete;
  SpoolSink& operator=(const SpoolSink&) = delete;
  SpoolSink(SpoolSink&&) = delete;
  SpoolSink& operator=(SpoolSink&&) = delete;
  ~SpoolSink() override = default;

  /// Adds the events to the open batch of their stream and stores every batch that closes. The
  /// acknowledgement stops at the first event the sink cannot cover (its sequence number does not
  /// follow the covered range, or a batch could not be closed): that event and the rest are
  /// refused.
  [[nodiscard]] Result<SinkAck> submit(std::span<const NormalizedEvent> events) override;
  /// Closes the open batch once it is batching.max_delay old (on the sink's clock).
  [[nodiscard]] Result<void> poll(Deadline deadline) override;
  /// Records `last_sequence` as the end of `stream` (a stream the sink has not seen yet is opened),
  /// so that the next flush() covers the numbers after the last event received.
  [[nodiscard]] Result<void> end_stream(const StreamKey& stream,
                                        std::uint64_t last_sequence) override;
  /// Covers the known numbers after the stream's last event, closes the open batch and flushes the
  /// spool (a closing loss marker; fsync in interval mode).
  [[nodiscard]] Result<void> flush(Deadline deadline) override;
  /// DC-SEN-036: flush(), then every batch stored from now on is terminal: it may use the spool's
  /// terminal reserve, so the run's final records find room even when the spool is full.
  [[nodiscard]] Result<void> seal(Deadline deadline) override;

  [[nodiscard]] SpoolSinkCounters counters() const;

 private:
  struct Stream {
    transport::StreamIdentity identity;
    std::unique_ptr<transport::Batcher> batcher;
    /// The highest number seen in the stream, refused events and end_stream() included; 0 before
    /// the first.
    std::uint64_t highest_seen{0};
    /// The stream's coverage reached 2^64 - 1: nothing more can be covered.
    bool exhausted{false};
  };
  using Closed = Result<std::vector<transport::EncodedBatch>, transport::ProtocolError>;

  [[nodiscard]] bool add_event(const NormalizedEvent& event);
  /// The current stream when it is `identity`, otherwise the stream opened for it after the
  /// current one was closed; nullptr when that fails.
  [[nodiscard]] Stream* stream_for(const transport::StreamIdentity& identity);
  /// Closes the current stream, if any, and opens `identity`; nullptr when either fails.
  [[nodiscard]] Stream* open_stream(const transport::StreamIdentity& identity);
  /// Covers the numbers from the stream's next uncovered one to `to` with one loss marker.
  [[nodiscard]] bool mark(Stream& stream, std::uint64_t to, transport::LossStage stage,
                          std::string_view reason);
  /// Covers the known numbers after the last event and closes the open batch. False when a batch
  /// could not be closed (it stays open; a later call tries again).
  [[nodiscard]] bool close_stream_batch(Stream& stream);
  /// Runs one batcher operation, stores the batches it closed and accounts for a batch it lost.
  template <typename Operation>
  [[nodiscard]] bool run(Stream& stream, Operation&& operation);
  void note_refused(std::span<const NormalizedEvent> refused);
  void store(const std::vector<transport::EncodedBatch>& batches);
  void store_one(const transport::EncodedBatch& batch);
  void replace(const transport::EncodedBatch& failed);
  /// One append, tried a second time after an error. nullopt when both attempts failed.
  [[nodiscard]] std::optional<spool::AppendResult> append_with_retry(
      const transport::EncodedBatch& batch);
  void notify();

  SpoolSinkOptions options_;
  spool::Spool& spool_;
  const Clock& clock_;
  transport::BatchIdSource& ids_;
  SpoolSignal* signal_;

  std::mutex work_mutex_;
  std::optional<Stream> stream_;
  /// Set by seal(): later batches are the run's final records.
  bool sealed_{false};

  mutable std::mutex counters_mutex_;
  SpoolSinkCounters counters_;
};

}  // namespace agentforge::sensor::delivery
