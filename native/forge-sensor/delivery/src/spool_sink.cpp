#include "agentforge/sensor/delivery/spool_sink.hpp"

#include <algorithm>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace agentforge::sensor::delivery {
namespace {

using transport::EncodedBatch;
using ClosedList = Result<std::vector<EncodedBatch>, transport::ProtocolError>;

constexpr std::uint64_t kMaxSequence = std::numeric_limits<std::uint64_t>::max();

bool in_stream(const NormalizedEvent& event, const transport::StreamIdentity& identity) noexcept {
  return event.event.stream_epoch == identity.stream_epoch &&
         event.event.boot_id == identity.boot_id &&
         event.event.collector_id == identity.collector_id;
}

// The last number the stream's batches cover so far, the open batch included; 0 for none. Valid
// while the stream's coverage has not reached 2^64 - 1 (the caller's `exhausted` flag).
std::uint64_t covered_through(const transport::Batcher& batcher) noexcept {
  if (const auto last = batcher.pending_last_sequence()) {
    return *last;
  }
  return batcher.first_uncovered_sequence() - 1;
}

spool::BatchInput input_of(const EncodedBatch& encoded, bool terminal) {
  spool::BatchInput input;
  input.terminal = terminal;
  input.batch_id.bytes = encoded.batch.batch_id.bytes;
  input.boot_id = encoded.batch.stream.boot_id;
  input.stream_epoch = encoded.batch.stream.stream_epoch;
  input.stream_nonce = encoded.batch.stream.stream_nonce.bytes;
  input.first_sequence = encoded.batch.first_sequence;
  input.last_sequence = encoded.batch.last_sequence;
  // At most kMaxBatchEventsCeiling events: the batcher closes a batch at max_events.
  input.event_count = static_cast<std::uint32_t>(encoded.batch.events.size());
  input.created_monotonic_ns = encoded.batch.created_monotonic_ns;
  input.payload = std::span<const std::uint8_t>(
      reinterpret_cast<const std::uint8_t*>(encoded.payload.data()),  // NOLINT(*-reinterpret-cast)
      encoded.payload.size());
  return input;
}

ClosedList as_list(Result<std::optional<EncodedBatch>, transport::ProtocolError> closed) {
  if (!closed.has_value()) {
    return ClosedList::failure(std::move(closed).error());
  }
  std::vector<EncodedBatch> list;
  if (std::optional<EncodedBatch> batch = std::move(closed).value(); batch.has_value()) {
    list.push_back(std::move(*batch));
  }
  return ClosedList::success(std::move(list));
}

// The failed batch's range as loss markers: its own markers, and its events as runs of
// consecutive numbers under stage spool. Events and markers do not overlap, so a run of
// consecutive event numbers never crosses a marker.
std::vector<transport::LossMarker> replacement_markers(const transport::BatchV1& failed) {
  std::vector<transport::LossMarker> markers;
  const auto& events = failed.events;
  const auto& kept = failed.loss_markers;
  std::size_t event = 0;
  std::size_t marker = 0;
  while (event < events.size() || marker < kept.size()) {
    if (marker < kept.size() &&
        (event >= events.size() || kept[marker].from_sequence < events[event].sequence)) {
      markers.push_back(kept[marker]);
      ++marker;
      continue;
    }
    const std::uint64_t from = events[event].sequence;
    std::uint64_t to = from;
    ++event;
    while (event < events.size() && to != kMaxSequence && events[event].sequence == to + 1) {
      to = events[event].sequence;
      ++event;
    }
    markers.push_back(transport::LossMarker{from, to, transport::LossStage::spool,
                                            std::string(kSpoolWriteFailedReason)});
  }
  return markers;
}

}  // namespace

Result<std::unique_ptr<SpoolSink>> SpoolSink::create(SpoolSinkOptions options, spool::Spool& spool,
                                                     const Clock& clock,
                                                     transport::BatchIdSource& ids,
                                                     SpoolSignal* signal) {
  using Created = std::unique_ptr<SpoolSink>;
  const transport::BatcherOptions& batching = options.batching;
  if (batching.max_events < 1 || batching.max_events > transport::kMaxBatchEventsCeiling ||
      batching.max_bytes < transport::kMinBatchBytes ||
      batching.max_bytes >= transport::kMaxFrameLength ||
      batching.max_delay < std::chrono::milliseconds{1}) {
    return fail<Created>(ErrorCode::invalid_argument,
                         "batch options are out of range: max_events 1 to 100000, max_bytes 4096 "
                         "to 1048575, max_delay at least 1 ms");
  }
  options.batching.first_uncovered_sequence = 1;
  return Result<Created>::success(
      std::make_unique<SpoolSink>(ConstructionKey{}, options, spool, clock, ids, signal));
}

SpoolSink::SpoolSink(ConstructionKey /*key*/, SpoolSinkOptions options, spool::Spool& spool,
                     const Clock& clock, transport::BatchIdSource& ids, SpoolSignal* signal)
    : options_(options), spool_(spool), clock_(clock), ids_(ids), signal_(signal) {}

template <typename Operation>
bool SpoolSink::run(Stream& stream, Operation&& operation) {
  transport::Batcher& batcher = *stream.batcher;
  const std::uint64_t first_before = batcher.first_uncovered_sequence();
  const std::size_t pending_before = batcher.pending_events();
  std::optional<std::vector<EncodedBatch>> closed;
  try {
    ClosedList result = std::forward<Operation>(operation)(batcher);
    if (result.has_value()) {
      closed = std::move(result).value();
    }
  } catch (const std::exception&) {
    // Out of memory inside the batcher: a failure, accounted for below.
    closed.reset();
  }
  if (closed.has_value()) {
    store(*closed);
    return true;
  }
  if (batcher.first_uncovered_sequence() != first_before) {
    // The operation closed a batch and failed after that (Batcher::add closes a full batch, then
    // the batch of a 1-event limit), so the closed batch never reached this sink: its events are
    // lost and nothing durable covers its range.
    const std::lock_guard lock(counters_mutex_);
    ++counters_.losses_unrecorded;
    counters_.events_failed += pending_before;
  }
  return false;
}

Result<SinkAck> SpoolSink::submit(std::span<const NormalizedEvent> events) {
  std::size_t accepted = 0;
  {
    const std::lock_guard lock(work_mutex_);
    while (accepted < events.size()) {
      bool added = false;
      try {
        added = add_event(events[accepted]);
      } catch (const std::exception&) {
        // add_event throws only before it changes anything for the event (allocating its JSON or
        // its stream): the event is refused like the others.
        added = false;
      }
      if (!added) {
        break;
      }
      ++accepted;
    }
    if (accepted < events.size()) {
      note_refused(events.subspan(accepted));
    }
  }
  {
    const std::lock_guard lock(counters_mutex_);
    counters_.events_accepted += accepted;
    counters_.events_rejected += events.size() - accepted;
  }
  return Result<SinkAck>::success(SinkAck{accepted});
}

Result<void> SpoolSink::poll(Deadline /*deadline*/) {
  const std::lock_guard lock(work_mutex_);
  if (!stream_.has_value()) {
    return Result<void>::success();
  }
  if (run(*stream_, [](transport::Batcher& batcher) { return as_list(batcher.poll()); })) {
    return Result<void>::success();
  }
  return Result<void>::failure(
      Error{ErrorCode::internal_error, "the open batch could not be closed"});
}

Result<void> SpoolSink::end_stream(const StreamKey& stream, std::uint64_t last_sequence) {
  const std::lock_guard lock(work_mutex_);
  if (last_sequence == 0) {
    return Result<void>::success();
  }
  try {
    // The pipeline's streams only move forward: a stream other than the current one is one whose
    // events never reached the sink.
    Stream* const ended = stream_for(transport::StreamIdentity{
        stream.collector_id, stream.boot_id, stream.stream_epoch, options_.stream_nonce});
    if (ended == nullptr) {
      return Result<void>::failure(
          Error{ErrorCode::internal_error, "the ended stream could not be opened"});
    }
    ended->highest_seen = std::max(ended->highest_seen, last_sequence);
  } catch (const std::exception&) {
    return Result<void>::failure(Error{ErrorCode::internal_error, "out of memory"});
  }
  return Result<void>::success();
}

Result<void> SpoolSink::flush(Deadline /*deadline*/) {
  const std::lock_guard lock(work_mutex_);
  bool closed = true;
  if (stream_.has_value()) {
    try {
      closed = close_stream_batch(*stream_);
    } catch (const std::exception&) {
      closed = false;
    }
  }
  auto flushed = spool_.flush();
  // The spool may have written a closing loss marker.
  notify();
  if (!closed) {
    return Result<void>::failure(
        Error{ErrorCode::internal_error, "the open batch could not be closed"});
  }
  return flushed;
}

Result<void> SpoolSink::seal(Deadline deadline) {
  auto flushed = flush(deadline);
  const std::lock_guard lock(work_mutex_);
  sealed_ = true;
  return flushed;
}

SpoolSinkCounters SpoolSink::counters() const {
  const std::lock_guard lock(counters_mutex_);
  return counters_;
}

bool SpoolSink::add_event(const NormalizedEvent& event) {
  Stream* const current =
      stream_for(transport::StreamIdentity{event.event.collector_id, event.event.boot_id,
                                           event.event.stream_epoch, options_.stream_nonce});
  if (current == nullptr) {
    return false;
  }
  Stream& stream = *current;
  const std::uint64_t sequence = event.event.sequence;
  stream.highest_seen = std::max(stream.highest_seen, sequence);
  // Zero is issued by no stream; a number already covered means the caller's order is broken.
  if (stream.exhausted || sequence == 0 || sequence <= covered_through(*stream.batcher)) {
    return false;
  }
  if (sequence - 1 > covered_through(*stream.batcher) &&
      !mark(stream, sequence - 1, transport::LossStage::pipeline, kPipelineLossReason)) {
    return false;
  }
  std::string json = to_json_line(event);
  std::optional<transport::ProtocolErrorCode> refusal;
  const bool added = run(stream, [&](transport::Batcher& batcher) {
    auto closed = batcher.add(transport::BatchEvent{sequence, std::move(json)});
    if (!closed.has_value()) {
      refusal = closed.error().code;
    }
    return closed;
  });
  // A failure after the event joined the open batch (closing a full batch failed) still took it.
  if (added || covered_through(*stream.batcher) >= sequence) {
    stream.exhausted = sequence == kMaxSequence;
    return true;
  }
  if (refusal == transport::ProtocolErrorCode::batch_too_large) {
    // The event alone exceeds the batch limit. A stage-spool marker stands in its place, so the
    // events after it are not refused with it; the loss is counted as spool loss.
    if (!mark(stream, sequence, transport::LossStage::spool, kEventTooLargeReason)) {
      return false;
    }
    const std::lock_guard lock(counters_mutex_);
    ++counters_.events_too_large;
    return true;
  }
  return false;
}

SpoolSink::Stream* SpoolSink::stream_for(const transport::StreamIdentity& identity) {
  if (stream_.has_value() && stream_->identity == identity) {
    return &*stream_;
  }
  return open_stream(identity);
}

SpoolSink::Stream* SpoolSink::open_stream(const transport::StreamIdentity& identity) {
  if (stream_.has_value() && !close_stream_batch(*stream_)) {
    return nullptr;
  }
  auto batcher = transport::Batcher::create(options_.batching, identity, clock_, ids_);
  if (!batcher.has_value()) {
    return nullptr;
  }
  Stream& opened = stream_.emplace(Stream{identity, std::move(batcher).value(), 0, false});
  const std::lock_guard lock(counters_mutex_);
  ++counters_.streams;
  return &opened;
}

bool SpoolSink::mark(Stream& stream, std::uint64_t to, transport::LossStage stage,
                     std::string_view reason) {
  const std::uint64_t from = covered_through(*stream.batcher) + 1;
  transport::LossMarker marker{from, to, stage, std::string(reason)};
  if (!run(stream, [&marker](transport::Batcher& batcher) {
        return batcher.add_loss(std::move(marker));
      })) {
    return false;
  }
  stream.exhausted = to == kMaxSequence;
  if (stage == transport::LossStage::pipeline) {
    const std::lock_guard lock(counters_mutex_);
    ++counters_.gap_markers;
    counters_.gap_sequences += to - from + 1;
  }
  return true;
}

bool SpoolSink::close_stream_batch(Stream& stream) {
  if (!stream.exhausted && stream.highest_seen > covered_through(*stream.batcher) &&
      !mark(stream, stream.highest_seen, transport::LossStage::pipeline, kPipelineLossReason)) {
    return false;
  }
  return run(stream, [](transport::Batcher& batcher) { return as_list(batcher.flush()); });
}

void SpoolSink::note_refused(std::span<const NormalizedEvent> refused) {
  if (!stream_.has_value()) {
    return;
  }
  // Refused numbers of the current stream are covered when its batch closes. Refused events of a
  // later stream are covered from 1 when that stream opens.
  for (const NormalizedEvent& event : refused) {
    if (in_stream(event, stream_->identity)) {
      stream_->highest_seen = std::max(stream_->highest_seen, event.event.sequence);
    }
  }
}

void SpoolSink::store(const std::vector<EncodedBatch>& batches) {
  for (const EncodedBatch& batch : batches) {
    store_one(batch);
  }
}

std::optional<spool::AppendResult> SpoolSink::append_with_retry(const EncodedBatch& batch) {
  const spool::BatchInput input = input_of(batch, sealed_);
  auto appended = spool_.append(input);
  if (!appended.has_value()) {
    // The spool abandoned its active segment; a second append starts a new one. If the first
    // write reached the disk after all, recovery keeps one copy (same batch ID).
    {
      const std::lock_guard lock(counters_mutex_);
      ++counters_.append_retries;
    }
    appended = spool_.append(input);
  }
  if (!appended.has_value()) {
    return std::nullopt;
  }
  return appended.value();
}

void SpoolSink::store_one(const EncodedBatch& batch) {
  const auto events = static_cast<std::uint64_t>(batch.batch.events.size());
  std::optional<spool::AppendResult> appended;
  try {
    appended = append_with_retry(batch);
  } catch (const std::exception&) {
    appended.reset();
  }
  if (appended.has_value()) {
    const bool stored = appended->outcome == spool::AppendOutcome::stored;
    {
      const std::lock_guard lock(counters_mutex_);
      if (stored) {
        ++counters_.batches_stored;
        counters_.events_stored += events;
        counters_.last_append_dropped = false;
        counters_.last_append_failed = false;
      } else {
        ++counters_.batches_dropped;
        counters_.events_dropped += events;
        counters_.last_append_dropped = true;
      }
    }
    if (stored || appended->markers_written > 0) {
      notify();
    }
    return;
  }
  {
    const std::lock_guard lock(counters_mutex_);
    ++counters_.batches_failed;
    counters_.events_failed += events;
    counters_.last_append_failed = true;
  }
  replace(batch);
}

void SpoolSink::replace(const EncodedBatch& failed) {
  const auto unrecorded = [this] {
    const std::lock_guard lock(counters_mutex_);
    ++counters_.losses_unrecorded;
  };
  try {
    // A separate batcher over the failed range alone: it splits the markers into batches within
    // the limits, and the replacements fill exactly the range the failed batch left.
    transport::BatcherOptions options = options_.batching;
    options.first_uncovered_sequence = failed.batch.first_sequence;
    auto batcher = transport::Batcher::create(options, failed.batch.stream, clock_, ids_);
    if (!batcher.has_value()) {
      unrecorded();
      return;
    }
    std::vector<EncodedBatch> replacements;
    for (transport::LossMarker& marker : replacement_markers(failed.batch)) {
      auto closed = batcher.value()->add_loss(std::move(marker));
      if (!closed.has_value()) {
        unrecorded();
        return;
      }
      for (EncodedBatch& batch : closed.value()) {
        replacements.push_back(std::move(batch));
      }
    }
    auto last = batcher.value()->flush();
    if (!last.has_value()) {
      unrecorded();
      return;
    }
    if (std::optional<EncodedBatch>& tail = last.value(); tail.has_value()) {
      replacements.push_back(std::move(*tail));
    }
    for (const EncodedBatch& replacement : replacements) {
      const auto appended = append_with_retry(replacement);
      if (!appended.has_value()) {
        unrecorded();
        continue;
      }
      const bool stored = appended->outcome == spool::AppendOutcome::stored;
      {
        const std::lock_guard lock(counters_mutex_);
        if (stored) {
          ++counters_.replacements_stored;
          counters_.last_append_dropped = false;
          counters_.last_append_failed = false;
        } else {
          ++counters_.replacements_dropped;
          counters_.last_append_dropped = true;
        }
      }
      if (stored || appended->markers_written > 0) {
        notify();
      }
    }
  } catch (const std::exception&) {
    unrecorded();
  }
}

void SpoolSink::notify() {
  if (signal_ != nullptr) {
    signal_->notify();
  }
}

}  // namespace agentforge::sensor::delivery
