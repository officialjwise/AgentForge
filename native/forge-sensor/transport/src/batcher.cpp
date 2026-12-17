#include "agentforge/sensor/transport/batcher.hpp"

#include <algorithm>
#include <limits>
#include <utility>

#include "json_text.hpp"

namespace agentforge::sensor::transport {
namespace {

using BatchesResult = Result<std::vector<EncodedBatch>, ProtocolError>;
using OptionalBatchResult = Result<std::optional<EncodedBatch>, ProtocolError>;

constexpr std::uint64_t kMaxU64 = std::numeric_limits<std::uint64_t>::max();
constexpr std::int64_t kWidestCount = kMaxBatchEventsCeiling;

[[nodiscard]] ProtocolError invalid(std::string message) {
  return ProtocolError{ProtocolErrorCode::malformed_message, std::move(message)};
}

}  // namespace

std::size_t batch_overhead_bytes(const StreamIdentity& stream) {
  // The encoder's exact layout with the widest value of every variable field.
  std::string out;
  sensor::detail::JsonObjectWriter writer(out);
  writer.string("message", to_string(MessageType::batch));
  writer.string("batch_id", std::string(32, 'f'));
  writer.string("collector_id", stream.collector_id);
  writer.string("boot_id", stream.boot_id.to_string());
  writer.decimal("stream_epoch", kMaxU64);
  writer.string("stream_nonce", std::string(32, 'f'));
  writer.decimal("first_sequence", kMaxU64);
  writer.decimal("last_sequence", kMaxU64);
  writer.integer("count", kWidestCount);
  writer.decimal("created_monotonic_ns", kMaxU64);
  writer.key("events") += "[]";
  writer.key("loss_markers") += "[]";
  writer.finish();
  return out.size();
}

std::size_t loss_marker_bytes(std::size_t reason_length) {
  std::string out;
  sensor::detail::JsonObjectWriter item(out);
  item.decimal("from_sequence", kMaxU64);
  item.decimal("to_sequence", kMaxU64);
  item.string("stage", "pipeline");  // the longest stage name
  item.string("reason", std::string(reason_length, 'a'));
  item.finish();
  return out.size() + 1;  // separating comma
}

Result<std::unique_ptr<Batcher>, ProtocolError> Batcher::create(BatcherOptions options,
                                                                StreamIdentity stream,
                                                                const Clock& clock,
                                                                BatchIdSource& ids) {
  using Created = Result<std::unique_ptr<Batcher>, ProtocolError>;
  if (options.max_events < 1 || options.max_events > kMaxBatchEventsCeiling ||
      options.max_bytes < kMinBatchBytes || options.max_bytes >= kMaxFrameLength ||
      options.max_delay < std::chrono::milliseconds{1} || options.first_uncovered_sequence == 0) {
    return Created::failure(invalid("batcher options are out of range"));
  }
  BatchV1 probe;
  probe.stream = stream;
  probe.first_sequence = 1;
  probe.last_sequence = 1;
  probe.events.push_back(BatchEvent{1, "{}"});
  if (auto checked = validate_batch(probe); !checked.has_value()) {
    return Created::failure(std::move(checked).error());
  }
  const std::size_t overhead = batch_overhead_bytes(stream);
  return Created::success(std::make_unique<Batcher>(ConstructionKey{}, options, std::move(stream),
                                                    clock, ids, overhead));
}

Batcher::Batcher(ConstructionKey /*key*/, BatcherOptions options, StreamIdentity stream,
                 const Clock& clock, BatchIdSource& ids, std::size_t overhead_bytes)
    : options_(options),
      stream_(std::move(stream)),
      clock_(clock),
      ids_(ids),
      overhead_bytes_(overhead_bytes),
      next_first_(options.first_uncovered_sequence) {}

std::optional<std::uint64_t> Batcher::pending_last_sequence() const noexcept {
  if (!open_) {
    return std::nullopt;
  }
  return pending_.last_sequence;
}

bool Batcher::fits(std::size_t extra_bytes, std::size_t extra_events) const noexcept {
  return overhead_bytes_ + pending_bytes_ + extra_bytes <= options_.max_bytes &&
         pending_.events.size() + extra_events <= options_.max_events;
}

void Batcher::open_if_empty() {
  if (open_) {
    return;
  }
  pending_ = BatchV1{};
  pending_.stream = stream_;
  pending_.first_sequence = next_first_;
  pending_.last_sequence = next_first_;
  pending_bytes_ = 0;
  opened_ns_ = clock_.monotonic_ns();
  open_ = true;
}

Result<EncodedBatch, ProtocolError> Batcher::close() {
  auto id = ids_.next();
  if (!id.has_value()) {
    return Result<EncodedBatch, ProtocolError>::failure(std::move(id).error());
  }
  pending_.batch_id = id.value();
  pending_.created_monotonic_ns = clock_.monotonic_ns();
  auto payload = encode_payload(MessageV1{pending_});
  if (!payload.has_value()) {
    return Result<EncodedBatch, ProtocolError>::failure(std::move(payload).error());
  }
  if (payload.value().size() > options_.max_bytes) {
    // The size bound is an upper bound by construction; reaching here is a defect.
    return Result<EncodedBatch, ProtocolError>::failure(
        ProtocolError{ProtocolErrorCode::internal_error, "batch exceeded its byte bound"});
  }
  if (pending_.last_sequence == kMaxU64) {
    exhausted_ = true;
  } else {
    next_first_ = pending_.last_sequence + 1;
  }
  EncodedBatch done{std::move(pending_), std::move(payload).value()};
  pending_ = BatchV1{};
  pending_bytes_ = 0;
  open_ = false;
  return Result<EncodedBatch, ProtocolError>::success(std::move(done));
}

BatchesResult Batcher::add(BatchEvent event) {
  std::vector<EncodedBatch> closed;
  if (exhausted_ || event.sequence < next_first_ ||
      (open_ && (!pending_.events.empty() || !pending_.loss_markers.empty()) &&
       event.sequence <= pending_.last_sequence)) {
    return BatchesResult::failure(invalid("event sequence does not follow the covered range"));
  }
  const std::size_t size = event.json.size() + 1;
  if (overhead_bytes_ + size > options_.max_bytes) {
    return BatchesResult::failure(
        ProtocolError{ProtocolErrorCode::batch_too_large, "event alone exceeds the batch limit"});
  }
  if (open_ && !fits(size, 1)) {
    auto done = close();
    if (!done.has_value()) {
      return BatchesResult::failure(std::move(done).error());
    }
    closed.push_back(std::move(done).value());
  }
  open_if_empty();
  pending_.last_sequence = event.sequence;
  pending_.events.push_back(std::move(event));
  pending_bytes_ += size;
  if (pending_.events.size() >= options_.max_events) {
    auto done = close();
    if (!done.has_value()) {
      return BatchesResult::failure(std::move(done).error());
    }
    closed.push_back(std::move(done).value());
  }
  return BatchesResult::success(std::move(closed));
}

BatchesResult Batcher::add_loss(LossMarker marker) {
  std::vector<EncodedBatch> closed;
  const bool has_items = open_ && (!pending_.events.empty() || !pending_.loss_markers.empty());
  if (exhausted_ || marker.from_sequence > marker.to_sequence ||
      marker.from_sequence < next_first_ ||
      (has_items && marker.from_sequence <= pending_.last_sequence)) {
    return BatchesResult::failure(invalid("loss marker does not follow the covered range"));
  }
  const std::size_t size = loss_marker_bytes(marker.reason.size());
  if (open_ && (!fits(size, 0) || pending_.loss_markers.size() >= kMaxLossMarkersPerBatch)) {
    auto done = close();
    if (!done.has_value()) {
      return BatchesResult::failure(std::move(done).error());
    }
    closed.push_back(std::move(done).value());
  }
  open_if_empty();
  pending_.last_sequence = marker.to_sequence;
  pending_.loss_markers.push_back(std::move(marker));
  pending_bytes_ += size;
  if (auto checked = validate_batch(pending_); !checked.has_value()) {
    // Only an invalid reason can fail here; undo the append.
    pending_.loss_markers.pop_back();
    pending_bytes_ -= size;
    if (pending_.events.empty() && pending_.loss_markers.empty()) {
      open_ = false;
    } else {
      pending_.last_sequence = std::max(
          pending_.events.empty() ? pending_.first_sequence : pending_.events.back().sequence,
          pending_.loss_markers.empty() ? pending_.first_sequence
                                        : pending_.loss_markers.back().to_sequence);
    }
    return BatchesResult::failure(std::move(checked).error());
  }
  return BatchesResult::success(std::move(closed));
}

OptionalBatchResult Batcher::poll() {
  if (!open_) {
    return OptionalBatchResult::success(std::nullopt);
  }
  const auto delay = static_cast<std::uint64_t>(
      std::chrono::duration_cast<std::chrono::nanoseconds>(options_.max_delay).count());
  const std::uint64_t now = clock_.monotonic_ns();
  if (now < opened_ns_ || now - opened_ns_ < delay) {
    return OptionalBatchResult::success(std::nullopt);
  }
  return flush();
}

OptionalBatchResult Batcher::flush() {
  if (!open_) {
    return OptionalBatchResult::success(std::nullopt);
  }
  auto done = close();
  if (!done.has_value()) {
    return OptionalBatchResult::failure(std::move(done).error());
  }
  return OptionalBatchResult::success(std::move(done).value());
}

std::optional<std::uint64_t> Batcher::deadline_ns() const noexcept {
  if (!open_) {
    return std::nullopt;
  }
  const auto delay = static_cast<std::uint64_t>(
      std::chrono::duration_cast<std::chrono::nanoseconds>(options_.max_delay).count());
  return opened_ns_ > kMaxU64 - delay ? kMaxU64 : opened_ns_ + delay;
}

}  // namespace agentforge::sensor::transport
