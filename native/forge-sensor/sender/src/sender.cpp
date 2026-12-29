// The sender of the ForgeSensor collector: transport protocol v1, collector side, over the spool
// (Phase 1D). See sender.hpp for the contract.

#include "agentforge/sensor/sender/sender.hpp"

#include <algorithm>
#include <limits>
#include <span>
#include <string>
#include <system_error>
#include <tuple>
#include <utility>
#include <variant>

#include "agentforge/sensor/error.hpp"
#include "agentforge/sensor/spool/format.hpp"
#include "agentforge/sensor/transport/frame.hpp"

namespace agentforge::sensor::sender {
namespace {

using transport::AckReason;
using transport::AckStatus;
using transport::AckV1;
using transport::BatchV1;
using transport::ConnectionError;
using transport::ErrorV1;
using transport::Frame;
using transport::HeartbeatV1;
using transport::HelloAckV1;
using transport::HelloV1;
using transport::MessageType;
using transport::ProtocolErrorCode;
using transport::ProtocolVersion;
using transport::RandomId;
using transport::StreamIdentity;

static_assert(std::tuple_size_v<decltype(RandomId::bytes)> == spool::kRecordIdBytes,
              "a spool record ID is the batch ID");

constexpr std::chrono::milliseconds kMinPollSlice{1};
constexpr std::chrono::milliseconds kMaxPollSlice{1000};
/// Bound of a best-effort ERROR write before a close.
constexpr std::chrono::milliseconds kErrorWriteTimeout{1000};
constexpr std::size_t kReadBufferBytes = std::size_t{16} * 1024;
/// Other streams remembered for later sessions; more are found again by later scans.
constexpr std::size_t kMaxDeferredStreams = 64;
/// Spec section 7.3: no frame for three heartbeat intervals ends the session.
constexpr std::uint64_t kLivenessIntervals = 3;
constexpr std::uint64_t kNanosecondsPerMillisecond = 1'000'000;
/// The native encoder writes these fields first, in this order (canonical encoding).
constexpr std::string_view kBatchPrefix = R"({"message":"batch","batch_id":")";

[[nodiscard]] std::uint64_t add_saturating(std::uint64_t left, std::uint64_t right) noexcept {
  const std::uint64_t max = std::numeric_limits<std::uint64_t>::max();
  return left > max - right ? max : left + right;
}

[[nodiscard]] std::uint64_t to_ns(std::chrono::milliseconds value) noexcept {
  if (value.count() <= 0) {
    return 0;
  }
  const auto millis = static_cast<std::uint64_t>(value.count());
  const std::uint64_t max = std::numeric_limits<std::uint64_t>::max();
  return millis > max / kNanosecondsPerMillisecond ? max : millis * kNanosecondsPerMillisecond;
}

[[nodiscard]] std::span<const std::uint8_t> as_bytes(std::string_view text) noexcept {
  return {reinterpret_cast<const std::uint8_t*>(text.data()),  // NOLINT(*-reinterpret-cast)
          text.size()};
}

[[nodiscard]] std::string_view as_text(const spool::Bytes& bytes) noexcept {
  return {reinterpret_cast<const char*>(bytes.data()),  // NOLINT(*-reinterpret-cast)
          bytes.size()};
}

[[nodiscard]] RandomId batch_id_of(const spool::RecordId& id) noexcept {
  RandomId batch_id;
  batch_id.bytes = id.bytes;
  return batch_id;
}

[[nodiscard]] StreamIdentity stream_of(const std::string& collector_id,
                                       const spool::RecordMeta& meta) {
  return StreamIdentity{collector_id, meta.boot_id, meta.stream_epoch,
                        transport::RandomId{meta.stream_nonce}};
}

/// True when the payload's batch_id is the record ID: a prefix comparison for payloads of the
/// native encoder, a parse for anything else.
[[nodiscard]] bool payload_names(std::string_view payload, const spool::RecordId& id) {
  const std::string hex = id.hex();
  const std::size_t end = kBatchPrefix.size() + hex.size();
  if (payload.size() > end && payload.starts_with(kBatchPrefix) &&
      payload.substr(kBatchPrefix.size(), hex.size()) == hex && payload[end] == '"') {
    return true;
  }
  const auto peeked = transport::peek_batch_id(payload);
  return peeked.has_value() && peeked->bytes == id.bytes;
}

[[nodiscard]] bool is_failure(SessionEnd end) noexcept {
  switch (end) {
    case SessionEnd::none:
    case SessionEnd::drained:
    case SessionEnd::stream_changed:
    case SessionEnd::resync:
    case SessionEnd::stopped:
    case SessionEnd::limits_exceeded:
      return false;
    case SessionEnd::connect_failed:
    case SessionEnd::connection_failed:
    case SessionEnd::receiver_error:
    case SessionEnd::protocol_violation:
    case SessionEnd::hello_ack_timeout:
    case SessionEnd::heartbeat_timeout:
    case SessionEnd::ack_timeout:
    case SessionEnd::version_mismatch:
    case SessionEnd::retryable_rejection:
    case SessionEnd::spool_error:
      return true;
  }
  return true;
}

}  // namespace

std::string_view to_string(SenderState state) noexcept {
  switch (state) {
    case SenderState::idle:
      return "idle";
    case SenderState::connecting:
      return "connecting";
    case SenderState::awaiting_hello_ack:
      return "awaiting_hello_ack";
    case SenderState::streaming:
      return "streaming";
    case SenderState::backoff:
      return "backoff";
    case SenderState::stopping:
      return "stopping";
  }
  return "unknown";
}

std::string_view to_string(SessionEnd end) noexcept {
  switch (end) {
    case SessionEnd::none:
      return "none";
    case SessionEnd::drained:
      return "drained";
    case SessionEnd::stream_changed:
      return "stream_changed";
    case SessionEnd::resync:
      return "resync";
    case SessionEnd::stopped:
      return "stopped";
    case SessionEnd::connect_failed:
      return "connect_failed";
    case SessionEnd::connection_failed:
      return "connection_failed";
    case SessionEnd::receiver_error:
      return "receiver_error";
    case SessionEnd::protocol_violation:
      return "protocol_violation";
    case SessionEnd::hello_ack_timeout:
      return "hello_ack_timeout";
    case SessionEnd::heartbeat_timeout:
      return "heartbeat_timeout";
    case SessionEnd::ack_timeout:
      return "ack_timeout";
    case SessionEnd::version_mismatch:
      return "version_mismatch";
    case SessionEnd::retryable_rejection:
      return "retryable_rejection";
    case SessionEnd::limits_exceeded:
      return "limits_exceeded";
    case SessionEnd::spool_error:
      return "spool_error";
  }
  return "unknown";
}

Result<std::string, transport::ProtocolError> loss_batch_payload(std::string_view collector_id,
                                                                 const spool::RecordMeta& meta) {
  if (meta.kind != spool::RecordKind::loss_marker || meta.reason == spool::LossReason::none) {
    return Result<std::string, transport::ProtocolError>::failure(transport::ProtocolError{
        ProtocolErrorCode::malformed_message, "the record is not a loss marker with a reason"});
  }
  BatchV1 batch;
  batch.batch_id = batch_id_of(meta.id);
  batch.stream = StreamIdentity{std::string(collector_id), meta.boot_id, meta.stream_epoch,
                                transport::RandomId{meta.stream_nonce}};
  batch.first_sequence = meta.first_sequence;
  batch.last_sequence = meta.last_sequence;
  batch.created_monotonic_ns = meta.created_monotonic_ns;
  batch.loss_markers.push_back(transport::LossMarker{meta.first_sequence, meta.last_sequence,
                                                     transport::LossStage::spool,
                                                     std::string(spool::to_string(meta.reason))});
  // encode_payload validates the batch (range, marker inside it) before writing it.
  return transport::encode_payload(transport::MessageV1{std::move(batch)});
}

// One session: a connection carrying one stream, from connect to close. Sender thread only.
class Sender::Session {
 public:
  Session(Sender& sender, StreamIdentity stream)
      : sender_(sender),
        options_(sender.options_),
        stream_(std::move(stream)),
        live_(stream_ == sender.live_stream()),
        buffer_(kReadBufferBytes) {}
  Session(const Session&) = delete;
  Session& operator=(const Session&) = delete;
  Session(Session&&) = delete;
  Session& operator=(Session&&) = delete;
  ~Session() = default;

  /// Connects, sends HELLO, streams and closes; returns why the session ended.
  [[nodiscard]] SessionEnd run();

  [[nodiscard]] const StreamIdentity& stream() const noexcept { return stream_; }
  /// Records this session handled that are still pending: acknowledged only non-durably, or
  /// whose spool settlement failed.
  [[nodiscard]] bool left_unsettled() const noexcept {
    return non_durable_ > 0 || !retries_.empty();
  }
  /// A record was settled or quarantined.
  [[nodiscard]] bool made_progress() const noexcept { return progress_; }
  /// Streams of pending records found behind the live stream (live sessions only).
  [[nodiscard]] const std::vector<StreamIdentity>& other_streams() const noexcept {
    return other_streams_;
  }

 private:
  enum class Settle : std::uint8_t { acknowledge, quarantine };
  struct InFlight {
    spool::RecordId id;
    RandomId batch_id;
    std::uint64_t bytes{0};
    /// Events of a batch record; 0 for a loss marker (its events were lost at an earlier stage).
    std::uint32_t events{0};
    /// The record's spool creation time, and whether it was written in the live stream's boot.
    std::uint64_t created_monotonic_ns{0};
    bool current_boot{false};
    /// The clock time the BATCH was written (DC-SEN-028's deadline counts from it).
    std::uint64_t sent_ns{0};
    /// What a delivery sample needs besides; set only while samples are kept.
    std::uint64_t send_start_ns{0};
    std::uint64_t stream_epoch{0};
    std::uint64_t first_sequence{0};
    std::uint64_t last_sequence{0};
    std::uint32_t event_count{0};
    bool loss_marker{false};
  };
  /// A durable ACK's latency sample, taken when the spool applies the acknowledgment.
  struct AckSample {
    std::uint64_t created_monotonic_ns{0};
    std::uint64_t acked_ns{0};
    bool current_boot{false};
  };
  struct Retry {
    spool::RecordId id;
    Settle kind{Settle::acknowledge};
    std::optional<AckSample> sample;
  };
  /// What filling the window does next: continue, wait (window, limits) or end the session.
  struct Flow {
    bool wait{false};
    std::optional<SessionEnd> end;
  };

  [[nodiscard]] std::uint64_t now() const { return sender_.clock_.monotonic_ns(); }
  [[nodiscard]] SessionEnd converse();
  [[nodiscard]] std::optional<SessionEnd> await_hello_ack(std::uint64_t deadline);
  [[nodiscard]] std::optional<SessionEnd> step();
  [[nodiscard]] std::optional<SessionEnd> check_stop();
  [[nodiscard]] std::optional<SessionEnd> fill_window();
  [[nodiscard]] bool refill();
  [[nodiscard]] Flow handle_front();
  [[nodiscard]] Flow send_record(const spool::SpoolRecord& record);
  [[nodiscard]] std::optional<SessionEnd> idle_end();
  [[nodiscard]] std::optional<SessionEnd> keep_alive();
  [[nodiscard]] std::optional<SessionEnd> receive();
  [[nodiscard]] std::optional<SessionEnd> dispatch(const Frame& frame);
  [[nodiscard]] std::optional<SessionEnd> on_message(const HelloAckV1& ack);
  [[nodiscard]] std::optional<SessionEnd> on_message(const AckV1& ack);
  [[nodiscard]] std::optional<SessionEnd> on_message(const HeartbeatV1& /*heartbeat*/);
  [[nodiscard]] std::optional<SessionEnd> on_message(const ErrorV1& error);
  [[nodiscard]] std::optional<SessionEnd> on_message(const HelloV1& /*hello*/);
  [[nodiscard]] std::optional<SessionEnd> on_message(const BatchV1& /*batch*/);
  void on_delivery(const InFlight& entry, const AckV1& ack);
  void on_rejection(const InFlight& entry, AckReason reason);
  /// Returns the spool's answer; nullopt when the call failed and waits for a retry.
  std::optional<spool::AckOutcome> settle(const spool::RecordId& id, Settle kind,
                                          std::optional<AckSample> sample = std::nullopt);
  void sample_delivery(const InFlight& entry, std::uint64_t acked_ns, bool duplicate,
                       std::optional<spool::AckOutcome> answer);
  void retry_settlements();
  void note_other_stream(const StreamIdentity& other);
  void publish_window();
  [[nodiscard]] std::optional<SessionEnd> write_frame(std::string_view frame);
  [[nodiscard]] SessionEnd protocol_failure(ProtocolErrorCode code, std::string detail,
                                            SessionEnd end = SessionEnd::protocol_violation);
  [[nodiscard]] SessionEnd connection_failure(const ConnectionError& error, SessionEnd end);
  void send_error(ProtocolErrorCode code, std::string detail);

  Sender& sender_;
  const SenderOptions& options_;
  StreamIdentity stream_;
  /// The stream was the live stream when the session started.
  bool live_;
  std::unique_ptr<transport::Connection> connection_;
  transport::FrameReader reader_;
  std::vector<std::uint8_t> buffer_;
  /// The receiver's limits; defaults until HELLO_ACK.
  transport::ServerLimits limits_;
  bool streaming_{false};
  bool stopping_{false};
  /// HELLO_ACK's highest_contiguous_sequence when settle_on_coverage is on.
  std::optional<std::uint64_t> coverage_;
  std::uint64_t heartbeat_ns_{0};
  std::uint64_t liveness_ns_{0};
  std::uint64_t last_sent_ns_{0};
  std::uint64_t last_received_ns_{0};
  spool::SpoolCursor cursor_;
  /// Records read from the spool and not yet handled, oldest first.
  std::deque<spool::SpoolRecord> queue_;
  /// The last read returned nothing: read again only when notified (or after a heartbeat).
  bool caught_up_{false};
  bool reread_{false};
  /// Sent and not acknowledged, in send order (ACKs come in the same order, spec section 7.2).
  std::deque<InFlight> in_flight_;
  std::uint64_t in_flight_bytes_{0};
  std::vector<Retry> retries_;
  std::uint64_t next_retry_ns_{0};
  std::uint64_t non_durable_{0};
  std::optional<std::uint64_t> first_non_durable_ns_;
  bool progress_{false};
  /// Set when the session must end once nothing is in flight; no new BATCH is sent meanwhile.
  std::optional<SessionEnd> ending_;
  std::vector<StreamIdentity> other_streams_;
};

SessionEnd Sender::Session::run() {
  sender_.update([this](SenderStatus& current) {
    current.state = SenderState::connecting;
    ++current.connect_attempts;
    current.session_stream = stream_;
  });
  auto connected = sender_.connector_.connect(options_.connect_timeout);
  if (!connected.has_value()) {
    return connection_failure(connected.error(), SessionEnd::connect_failed);
  }
  connection_ = std::move(connected).value();
  if (!connection_) {
    return connection_failure(
        ConnectionError{transport::ConnectionErrorCode::internal, "the connector returned none"},
        SessionEnd::connect_failed);
  }
  sender_.update([](SenderStatus& current) { current.connected = true; });
  const SessionEnd end = converse();
  connection_->close();
  return end;
}

SessionEnd Sender::Session::converse() {
  const HelloV1 hello{ProtocolVersion{},      options_.collector_id, options_.config_version,
                      options_.binary_sha256, stream_.boot_id,       stream_.stream_epoch,
                      stream_.stream_nonce};
  auto encoded = transport::encode_message(hello);
  if (!encoded.has_value()) {
    // The fields were validated by create(); only the stream differs between sessions.
    return SessionEnd::protocol_violation;
  }
  last_received_ns_ = now();
  if (auto end = write_frame(encoded.value()); end.has_value()) {
    return *end;
  }
  // Deadlines are fixed before the state is published (see back_off()).
  const std::uint64_t deadline = add_saturating(now(), to_ns(options_.hello_ack_timeout));
  sender_.update([](SenderStatus& current) { current.state = SenderState::awaiting_hello_ack; });
  if (auto end = await_hello_ack(deadline); end.has_value()) {
    return *end;
  }
  for (;;) {
    if (auto end = step(); end.has_value()) {
      return *end;
    }
  }
}

std::optional<SessionEnd> Sender::Session::await_hello_ack(std::uint64_t deadline) {
  while (!streaming_) {
    if (sender_.stop_requested()) {
      return SessionEnd::stopped;
    }
    if (auto end = receive(); end.has_value()) {
      return end;
    }
    if (!streaming_ && now() >= deadline) {
      return SessionEnd::hello_ack_timeout;
    }
  }
  return std::nullopt;
}

std::optional<SessionEnd> Sender::Session::step() {
  if (auto end = check_stop(); end.has_value()) {
    return end;
  }
  if (!ending_.has_value() && live_ && sender_.live_stream() != stream_) {
    ending_ = SessionEnd::stream_changed;
  }
  if (!stopping_ && !ending_.has_value()) {
    if (auto end = fill_window(); end.has_value()) {
      return end;
    }
  }
  if (ending_.has_value() && in_flight_.empty()) {
    return ending_;
  }
  if (auto end = idle_end(); end.has_value()) {
    return end;
  }
  if (auto end = keep_alive(); end.has_value()) {
    return end;
  }
  if (auto end = receive(); end.has_value()) {
    return end;
  }
  retry_settlements();
  return std::nullopt;
}

std::optional<SessionEnd> Sender::Session::check_stop() {
  if (!stopping_ && sender_.stop_requested()) {
    stopping_ = true;
    sender_.update([](SenderStatus& current) { current.state = SenderState::stopping; });
  }
  if (stopping_ && (in_flight_.empty() || sender_.stop_deadline_passed())) {
    send_error(ProtocolErrorCode::shutting_down, "the collector is stopping");
    return SessionEnd::stopped;
  }
  return std::nullopt;
}

std::optional<SessionEnd> Sender::Session::fill_window() {
  while (in_flight_.size() < options_.max_in_flight_batches &&
         retries_.size() < options_.max_in_flight_batches) {
    if (queue_.empty()) {
      if (!refill()) {
        return SessionEnd::spool_error;
      }
      if (queue_.empty()) {
        return std::nullopt;
      }
    }
    const Flow flow = handle_front();
    if (flow.end.has_value()) {
      return flow.end;
    }
    if (flow.wait || ending_.has_value()) {
      return std::nullopt;
    }
  }
  return std::nullopt;
}

bool Sender::Session::refill() {
  if (caught_up_) {
    // Take the notification before reading, so a record stored meanwhile is either read now or
    // announced again: no wakeup is lost.
    const bool notified = sender_.take_notification();
    if (!notified && !reread_) {
      return true;
    }
    reread_ = false;
  }
  auto records = sender_.spool_.read_pending(cursor_, options_.read_chunk_records);
  if (!records.has_value()) {
    return false;
  }
  caught_up_ = records.value().empty();
  for (auto& record : records.value()) {
    queue_.push_back(std::move(record));
  }
  return true;
}

Sender::Session::Flow Sender::Session::handle_front() {
  const spool::SpoolRecord& record = queue_.front();
  const StreamIdentity record_stream = stream_of(options_.collector_id, record.meta);
  if (record_stream != stream_) {
    // Another stream's record: sent in a session of its own stream (spec section 9).
    note_other_stream(record_stream);
    queue_.pop_front();
    return {};
  }
  if (coverage_.has_value() && record.meta.last_sequence <= *coverage_) {
    // Durably acknowledged by the HELLO_ACK (spec section 9): settled, not sent again.
    sender_.update([](SenderStatus& current) { ++current.settled_by_coverage; });
    settle(record.meta.id, Settle::acknowledge);
    queue_.pop_front();
    return {};
  }
  const Flow flow = send_record(record);
  if (!flow.wait && !flow.end.has_value()) {
    queue_.pop_front();
  }
  return flow;
}

Sender::Session::Flow Sender::Session::send_record(const spool::SpoolRecord& record) {
  const bool loss = record.meta.kind == spool::RecordKind::loss_marker;
  std::string built;
  std::string_view payload;
  if (loss) {
    auto made = loss_batch_payload(options_.collector_id, record.meta);
    if (made.has_value()) {
      built = std::move(made).value();
      payload = built;
    }
  } else if (payload_names(as_text(record.payload), record.meta.id)) {
    payload = as_text(record.payload);
  }
  if (payload.empty()) {
    // Not expressible as a valid BATCH: never sent, quarantined locally and counted (an alert).
    const std::uint32_t lost = loss ? 0 : record.meta.event_count;
    sender_.update([lost](SenderStatus& current) {
      ++current.unsendable_records;
      current.quarantined_events += lost;
    });
    settle(record.meta.id, Settle::quarantine);
    return {};
  }
  const std::uint32_t events = loss ? 0 : record.meta.event_count;
  if (events > limits_.max_batch_events || payload.size() > limits_.max_batch_bytes) {
    // Kept, unsent, and nothing after it in the stream is sent: see SessionEnd::limits_exceeded.
    sender_.update([](SenderStatus& current) { ++current.limit_blocks; });
    ending_ = SessionEnd::limits_exceeded;
    return Flow{.wait = true, .end = std::nullopt};
  }
  const std::uint64_t frame_bytes = payload.size() + transport::kFrameHeaderBytes;
  if (!in_flight_.empty() &&
      add_saturating(in_flight_bytes_, frame_bytes) > options_.max_in_flight_bytes) {
    return Flow{.wait = true, .end = std::nullopt};
  }
  auto frame = transport::encode_frame(MessageType::batch, payload, limits_.max_frame_bytes);
  if (!frame.has_value()) {
    // Unreachable while max_batch_bytes is below max_frame_bytes (decode_frame checks it).
    sender_.update([](SenderStatus& current) { ++current.limit_blocks; });
    ending_ = SessionEnd::limits_exceeded;
    return Flow{.wait = true, .end = std::nullopt};
  }
  const std::uint64_t send_start_ns = sender_.samples_deliveries() ? now() : 0;
  if (auto end = write_frame(frame.value()); end.has_value()) {
    return Flow{.wait = false, .end = end};
  }
  InFlight entry{record.meta.id,
                 batch_id_of(record.meta.id),
                 frame_bytes,
                 events,
                 record.meta.created_monotonic_ns,
                 record.meta.boot_id == sender_.live_stream().boot_id,
                 now()};
  if (sender_.samples_deliveries()) {
    entry.send_start_ns = send_start_ns;
    entry.stream_epoch = record.meta.stream_epoch;
    entry.first_sequence = record.meta.first_sequence;
    entry.last_sequence = record.meta.last_sequence;
    entry.event_count = record.meta.event_count;
    entry.loss_marker = loss;
  }
  in_flight_.push_back(entry);
  in_flight_bytes_ += frame_bytes;
  sender_.update([loss, frame_bytes](SenderStatus& current) {
    ++current.batches_sent;
    if (loss) {
      ++current.loss_batches_sent;
    }
    current.bytes_sent += frame_bytes;
  });
  publish_window();
  return {};
}

std::optional<SessionEnd> Sender::Session::idle_end() {
  if (ending_.has_value() || !in_flight_.empty() || !queue_.empty() || !caught_up_) {
    return std::nullopt;
  }
  if (!live_) {
    return SessionEnd::drained;
  }
  if (!other_streams_.empty()) {
    return SessionEnd::stream_changed;
  }
  const std::uint64_t current = now();
  if (first_non_durable_ns_.has_value() &&
      current >= add_saturating(*first_non_durable_ns_, to_ns(options_.resync_interval))) {
    return SessionEnd::resync;
  }
  if (sender_.park_expired(current)) {
    return SessionEnd::resync;
  }
  return std::nullopt;
}

std::optional<SessionEnd> Sender::Session::keep_alive() {
  const std::uint64_t current = now();
  // DC-SEN-028: heartbeats keep the session alive, but not a window that never drains.
  if (options_.ack_timeout.count() > 0 && !in_flight_.empty() &&
      current >= add_saturating(in_flight_.front().sent_ns, to_ns(options_.ack_timeout))) {
    sender_.update([](SenderStatus& status) { ++status.ack_timeouts; });
    return SessionEnd::ack_timeout;
  }
  if (current >= add_saturating(last_received_ns_, liveness_ns_)) {
    sender_.update([](SenderStatus& status) { ++status.heartbeat_timeouts; });
    return protocol_failure(ProtocolErrorCode::heartbeat_timeout,
                            "no frame from the receiver for three heartbeat intervals",
                            SessionEnd::heartbeat_timeout);
  }
  if (current < add_saturating(last_sent_ns_, heartbeat_ns_)) {
    return std::nullopt;
  }
  auto encoded = transport::encode_message(HeartbeatV1{current}, limits_.max_frame_bytes);
  if (!encoded.has_value()) {
    return protocol_failure(ProtocolErrorCode::internal_error, "a heartbeat could not be encoded");
  }
  if (auto end = write_frame(encoded.value()); end.has_value()) {
    return end;
  }
  // A safety net: read the spool again even if a notify() was missed.
  reread_ = true;
  sender_.update([](SenderStatus& status) { ++status.heartbeats_sent; });
  return std::nullopt;
}

std::optional<SessionEnd> Sender::Session::receive() {
  auto read = connection_->read_some(std::span<std::uint8_t>(buffer_), options_.poll_slice);
  if (!read.has_value()) {
    return connection_failure(read.error(), SessionEnd::connection_failed);
  }
  std::span<const std::uint8_t> rest(buffer_.data(), read.value());
  while (!rest.empty()) {
    auto fed = reader_.feed(rest);
    if (!fed.has_value()) {
      // The stream is out of step: send ERROR and close, never guess the next frame (section 11).
      return protocol_failure(fed.error().code, "a frame could not be read");
    }
    rest = rest.subspan(fed.value());
    if (reader_.has_frame()) {
      if (auto end = dispatch(reader_.take()); end.has_value()) {
        return end;
      }
    }
  }
  return std::nullopt;
}

std::optional<SessionEnd> Sender::Session::dispatch(const Frame& frame) {
  last_received_ns_ = now();
  if (streaming_ && frame.payload.size() > limits_.max_frame_bytes) {
    return protocol_failure(ProtocolErrorCode::frame_too_large,
                            "a frame exceeds the session's frame limit");
  }
  auto decoded = transport::decode_frame(frame);
  if (!decoded.has_value()) {
    // A HELLO_ACK naming another major fails to decode: report it as the version mismatch it is
    // (spec section 10), so health shows a receiver on another protocol version.
    const bool other_major = !streaming_ && frame.type == MessageType::hello_ack &&
                             decoded.error().code == ProtocolErrorCode::unsupported_version;
    return protocol_failure(
        decoded.error().code, "a message could not be decoded",
        other_major ? SessionEnd::version_mismatch : SessionEnd::protocol_violation);
  }
  return std::visit([this](const auto& message) { return on_message(message); }, decoded.value());
}

std::optional<SessionEnd> Sender::Session::on_message(const HelloAckV1& ack) {
  if (streaming_) {
    return protocol_failure(ProtocolErrorCode::unexpected_message, "a second HELLO_ACK");
  }
  // The receiver chooses: our major and at most our minor (spec section 10).
  if (ack.protocol_version.major != transport::kProtocolMajor ||
      ack.protocol_version.minor > transport::kProtocolMinor) {
    return SessionEnd::version_mismatch;
  }
  limits_ = ack.limits;
  coverage_ = options_.settle_on_coverage ? ack.highest_contiguous_sequence : std::nullopt;
  // Spec section 7.3: the receiver sends at least every announced interval, so three of them
  // bound its silence; this side sends at least that often too, and more often when configured.
  const std::uint64_t announced =
      to_ns(std::chrono::milliseconds{ack.limits.heartbeat_interval_ms});
  heartbeat_ns_ = std::min(announced, to_ns(options_.heartbeat_interval));
  liveness_ns_ = announced * kLivenessIntervals;
  streaming_ = true;
  sender_.backoff_.reset();
  sender_.update([](SenderStatus& current) {
    current.state = SenderState::streaming;
    ++current.sessions;
  });
  return std::nullopt;
}

std::optional<SessionEnd> Sender::Session::on_message(const AckV1& ack) {
  if (!streaming_) {
    return protocol_failure(ProtocolErrorCode::unexpected_message, "an ACK before HELLO_ACK");
  }
  // The receiver answers BATCHes in the order they arrive (spec section 7.2).
  if (in_flight_.empty() || in_flight_.front().batch_id != ack.batch_id) {
    return protocol_failure(ProtocolErrorCode::unexpected_message,
                            "an ACK for no in-flight batch, or out of order");
  }
  const InFlight entry = in_flight_.front();
  in_flight_.pop_front();
  in_flight_bytes_ -= entry.bytes;
  if (ack.status == AckStatus::rejected) {
    // decode_frame guarantees a reason for every rejection.
    on_rejection(entry, ack.reason.value_or(AckReason::invalid_batch));
  } else {
    on_delivery(entry, ack);
  }
  publish_window();
  return std::nullopt;
}

std::optional<SessionEnd> Sender::Session::on_message(const HeartbeatV1& /*heartbeat*/) {
  if (!streaming_) {
    return protocol_failure(ProtocolErrorCode::unexpected_message, "a HEARTBEAT before HELLO_ACK");
  }
  return std::nullopt;
}

std::optional<SessionEnd> Sender::Session::on_message(const ErrorV1& error) {
  sender_.update([&error](SenderStatus& current) { current.last_receiver_error = error.code; });
  // A receiver that refuses our version at HELLO (ERROR unsupported_version before HELLO_ACK) is
  // the version mismatch health names, like a HELLO_ACK of another major: a receiver may require a
  // minimum minor (Phase 2B wire question W9). The spool is kept and the sender backs off and
  // retries, as for every receiver error; nothing is quarantined.
  if (!streaming_ && error.code == ProtocolErrorCode::unsupported_version) {
    return SessionEnd::version_mismatch;
  }
  return SessionEnd::receiver_error;
}

std::optional<SessionEnd> Sender::Session::on_message(const HelloV1& /*hello*/) {
  return protocol_failure(ProtocolErrorCode::unexpected_message, "a HELLO from the receiver");
}

std::optional<SessionEnd> Sender::Session::on_message(const BatchV1& /*batch*/) {
  return protocol_failure(ProtocolErrorCode::unexpected_message, "a BATCH from the receiver");
}

void Sender::Session::on_delivery(const InFlight& entry, const AckV1& ack) {
  if (ack.durable) {
    const std::uint64_t acked_ns = now();
    const auto answer = settle(entry.id, Settle::acknowledge,
                               AckSample{entry.created_monotonic_ns, acked_ns, entry.current_boot});
    if (sender_.samples_deliveries()) {
      sample_delivery(entry, acked_ns, ack.status == AckStatus::duplicate, answer);
    }
  } else {
    // Spec section 8.3: frees the window only; the record stays pending until a durable
    // acknowledgment. The spool counts it and changes nothing on disk: a failure needs no retry.
    static_cast<void>(sender_.spool_.acknowledge(entry.id, false));
    ++non_durable_;
    if (!first_non_durable_ns_.has_value()) {
      first_non_durable_ns_ = now();
    }
  }
  // Published last, so an observer of the counters sees the session's state already updated.
  const bool duplicate = ack.status == AckStatus::duplicate;
  sender_.update([duplicate, &ack](SenderStatus& current) {
    if (duplicate) {
      ++current.duplicates;
    }
    if (ack.durable) {
      ++current.durable_acks;
    } else {
      ++current.non_durable_acks;
    }
  });
}

void Sender::Session::on_rejection(const InFlight& entry, AckReason reason) {
  const bool retryable = transport::is_retryable(reason);
  sender_.update([reason, retryable, events = entry.events](SenderStatus& current) {
    current.last_rejection_reason = reason;
    if (retryable) {
      ++current.retryable_rejections;
    } else {
      ++current.quarantined;
      current.quarantined_events += events;
    }
  });
  if (retryable) {
    // Kept and sent again after backoff, in a new session (spec section 8.3).
    if (!ending_.has_value()) {
      ending_ = SessionEnd::retryable_rejection;
    }
    return;
  }
  settle(entry.id, Settle::quarantine);
}

std::optional<spool::AckOutcome> Sender::Session::settle(const spool::RecordId& id, Settle kind,
                                                         std::optional<AckSample> sample) {
  const auto settled = kind == Settle::quarantine ? sender_.spool_.quarantine(id)
                                                  : sender_.spool_.acknowledge(id, true);
  if (settled.has_value()) {
    progress_ = true;
    if (sample.has_value() && settled.value() == spool::AckOutcome::applied) {
      sender_.record_spool_ack(sample->created_monotonic_ns, sample->acked_ns,
                               sample->current_boot);
    }
    return settled.value();
  }
  // The record stays pending (spool review section 4): retried, never treated as delivered.
  if (retries_.empty()) {
    next_retry_ns_ = add_saturating(now(), to_ns(options_.settle_retry_interval));
  }
  retries_.push_back(Retry{id, kind, sample});
  sender_.update([](SenderStatus& current) { ++current.settle_failures; });
  publish_window();
  return std::nullopt;
}

void Sender::Session::sample_delivery(const InFlight& entry, std::uint64_t acked_ns, bool duplicate,
                                      std::optional<spool::AckOutcome> answer) {
  DeliverySample sample;
  sample.id = entry.id;
  sample.stream_epoch = entry.stream_epoch;
  sample.first_sequence = entry.first_sequence;
  sample.last_sequence = entry.last_sequence;
  sample.event_count = entry.event_count;
  sample.loss_marker = entry.loss_marker;
  sample.current_boot = entry.current_boot;
  sample.duplicate = duplicate;
  sample.created_ns = entry.created_monotonic_ns;
  sample.send_start_ns = entry.send_start_ns;
  sample.sent_ns = entry.sent_ns;
  sample.acked_ns = acked_ns;
  sample.spool_answer = answer;
  sender_.record_delivery(sample);
}

void Sender::Session::retry_settlements() {
  if (retries_.empty() || now() < next_retry_ns_) {
    return;
  }
  std::vector<Retry> due;
  due.swap(retries_);
  for (const Retry& retry : due) {
    settle(retry.id, retry.kind, retry.sample);
  }
  publish_window();
}

void Sender::Session::note_other_stream(const StreamIdentity& other) {
  if (!live_ || other == sender_.live_stream() || sender_.parked(other, now()) ||
      other_streams_.size() >= kMaxDeferredStreams ||
      std::find(other_streams_.begin(), other_streams_.end(), other) != other_streams_.end()) {
    return;
  }
  other_streams_.push_back(other);
}

void Sender::Session::publish_window() {
  sender_.update([this](SenderStatus& current) {
    current.in_flight = in_flight_.size();
    current.in_flight_bytes = in_flight_bytes_;
    current.settle_retries_pending = retries_.size();
  });
}

std::optional<SessionEnd> Sender::Session::write_frame(std::string_view frame) {
  auto written = connection_->write_all(as_bytes(frame), options_.write_timeout);
  if (!written.has_value()) {
    return connection_failure(written.error(), SessionEnd::connection_failed);
  }
  last_sent_ns_ = now();
  return std::nullopt;
}

SessionEnd Sender::Session::protocol_failure(ProtocolErrorCode code, std::string detail,
                                             SessionEnd end) {
  // Before HELLO_ACK the collector sends nothing and only closes (spec section 7.1).
  if (streaming_) {
    send_error(code, std::move(detail));
  }
  return end;
}

SessionEnd Sender::Session::connection_failure(const ConnectionError& error, SessionEnd end) {
  sender_.update([&error](SenderStatus& current) { current.last_connection_error = error.code; });
  return end;
}

void Sender::Session::send_error(ProtocolErrorCode code, std::string detail) {
  sender_.update([code](SenderStatus& current) { current.last_sent_error = code; });
  auto encoded =
      transport::encode_message(ErrorV1{code, std::move(detail)}, limits_.max_frame_bytes);
  if (!encoded.has_value()) {
    return;
  }
  // Best effort: the connection is closed next whatever happens.
  const auto written = connection_->write_all(as_bytes(encoded.value()),
                                              std::min(options_.write_timeout, kErrorWriteTimeout));
  if (!written.has_value()) {
    sender_.update([&written](SenderStatus& current) {
      current.last_connection_error = written.error().code;
    });
  }
}

Result<std::unique_ptr<Sender>> Sender::create(SenderOptions options, spool::Spool& spool,
                                               transport::Connector& connector, const Clock& clock,
                                               transport::RandomSource& random,
                                               StreamIdentity live_stream) {
  using Created = std::unique_ptr<Sender>;
  if (live_stream.collector_id != options.collector_id) {
    return fail<Created>(ErrorCode::invalid_argument,
                         "the live stream belongs to another collector");
  }
  const HelloV1 hello{ProtocolVersion{},       options.collector_id, options.config_version,
                      options.binary_sha256,   live_stream.boot_id,  live_stream.stream_epoch,
                      live_stream.stream_nonce};
  if (!transport::encode_message(hello).has_value()) {
    return fail<Created>(ErrorCode::invalid_argument, "the HELLO fields are not valid");
  }
  if (options.poll_slice < kMinPollSlice || options.poll_slice > kMaxPollSlice) {
    return fail<Created>(ErrorCode::invalid_argument, "poll_slice must be 1 ms to 1 s");
  }
  if (options.max_in_flight_batches == 0 || options.max_in_flight_bytes == 0 ||
      options.read_chunk_records == 0) {
    return fail<Created>(ErrorCode::invalid_argument, "the window and chunk must be at least 1");
  }
  const std::chrono::milliseconds least{1};
  if (options.ack_timeout.count() < 0) {
    return fail<Created>(ErrorCode::invalid_argument, "ack_timeout must be 0 (off) or positive");
  }
  if (options.connect_timeout < least || options.write_timeout < least ||
      options.hello_ack_timeout < least || options.heartbeat_interval < least ||
      options.resync_interval < least || options.settle_retry_interval < least) {
    return fail<Created>(ErrorCode::invalid_argument, "timeouts must be at least 1 ms");
  }
  if (options.delivery_samples > kMaxDeliverySamples) {
    return fail<Created>(ErrorCode::invalid_argument, "delivery_samples is above its bound");
  }
  auto backoff = transport::Backoff::create(options.backoff);
  if (!backoff.has_value()) {
    return fail<Created>(ErrorCode::invalid_argument, "the backoff options are out of range");
  }
  return Result<Created>::success(
      std::make_unique<Sender>(ConstructionKey{}, std::move(options), spool, connector, clock,
                               random, backoff.value(), std::move(live_stream)));
}

Sender::Sender(ConstructionKey /*key*/, SenderOptions options, spool::Spool& spool,
               transport::Connector& connector, const Clock& clock, transport::RandomSource& random,
               transport::Backoff backoff, StreamIdentity live_stream)
    : options_(std::move(options)),
      spool_(spool),
      connector_(connector),
      clock_(clock),
      random_(random),
      backoff_(backoff),
      live_stream_(std::move(live_stream)),
      spool_ack_window_(options_.latency_window, options_.latency_window_samples) {
  status_.live_stream = live_stream_;
  status_.settle_on_coverage = options_.settle_on_coverage;
  delivery_samples_.samples.reserve(options_.delivery_samples);
}

Sender::~Sender() { stop(std::chrono::milliseconds{0}); }

Result<void> Sender::start() {
  const std::lock_guard stop_lock(stop_mutex_);
  {
    const std::lock_guard lock(mutex_);
    if (started_ || stopping_) {
      return fail<void>(ErrorCode::invalid_state, "the sender was already started or stopped");
    }
    started_ = true;
  }
  try {
    thread_ = std::thread([this] {
      announce_thread(options_.on_thread_start, kSenderThreadRole);
      run();
    });
  } catch (const std::system_error& error) {
    return fail<void>(ErrorCode::start_failed,
                      std::string("the sender thread could not start: ") + error.what());
  }
  return Result<void>::success();
}

void Sender::notify() {
  const std::lock_guard lock(mutex_);
  notified_ = true;
}

void Sender::set_live_stream(StreamIdentity stream) {
  if (stream.collector_id != options_.collector_id) {
    return;
  }
  {
    const std::lock_guard lock(mutex_);
    if (stream == live_stream_) {
      return;
    }
    live_stream_ = std::move(stream);
    ++live_generation_;
    status_.live_stream = live_stream_;
  }
  wake_.notify_all();
}

void Sender::stop(std::chrono::milliseconds timeout) {
  const std::lock_guard stop_lock(stop_mutex_);
  {
    const std::lock_guard lock(mutex_);
    if (!stopping_) {
      stopping_ = true;
      stop_deadline_ =
          std::chrono::steady_clock::now() + std::max(timeout, std::chrono::milliseconds{0});
    }
  }
  wake_.notify_all();
  if (thread_.joinable()) {
    thread_.join();
  }
}

void Sender::record_spool_ack(std::uint64_t created_monotonic_ns, std::uint64_t acked_ns,
                              bool current_boot) {
  const std::lock_guard lock(mutex_);
  if (!current_boot || created_monotonic_ns > acked_ns) {
    ++status_.spool_ack_latency_excluded;
    return;
  }
  spool_ack_window_.add(acked_ns, acked_ns - created_monotonic_ns);
  ++status_.spool_ack_latency_samples;
}

void Sender::record_delivery(const DeliverySample& sample) {
  const std::lock_guard lock(mutex_);
  if (delivery_samples_.samples.size() >= options_.delivery_samples) {
    ++delivery_samples_.not_kept;
    return;
  }
  delivery_samples_.samples.push_back(sample);
}

DeliverySamples Sender::delivery_samples() const {
  const std::lock_guard lock(mutex_);
  return delivery_samples_;
}

SenderStatus Sender::status() const {
  SenderStatus snapshot;
  {
    const std::lock_guard lock(mutex_);
    snapshot = status_;
  }
  const spool::SpoolUsage usage = spool_.usage();
  {
    const std::lock_guard lock(mutex_);
    snapshot.spool_ack_latency = spool_ack_window_.summary(clock_.monotonic_ns());
    snapshot.spool_ack_latency_bounded_out = spool_ack_window_.bounded_out();
  }
  snapshot.pending_records = usage.pending_records;
  snapshot.oldest_pending_created_monotonic_ns = usage.oldest_pending_created_monotonic_ns;
  if (usage.oldest_pending_created_monotonic_ns.has_value()) {
    const std::uint64_t now = clock_.monotonic_ns();
    const std::uint64_t created = *usage.oldest_pending_created_monotonic_ns;
    if (now >= created) {
      snapshot.oldest_pending_age_ns = now - created;
    }
  }
  return snapshot;
}

template <typename Change>
void Sender::update(Change&& change) {
  const std::lock_guard lock(mutex_);
  std::forward<Change>(change)(status_);
}

void Sender::run() {
  while (!stop_requested()) {
    auto chosen = choose_stream();
    if (!chosen.has_value()) {
      update([](SenderStatus& current) { current.last_session_end = SessionEnd::spool_error; });
      if (!back_off()) {
        break;
      }
      continue;
    }
    Session session(*this, std::move(chosen).value());
    const SessionEnd end = session.run();
    update([end](SenderStatus& current) {
      current.last_session_end = end;
      current.connected = false;
      current.in_flight = 0;
      current.in_flight_bytes = 0;
      current.settle_retries_pending = 0;
    });
    if (end == SessionEnd::stopped || !conclude(session, end)) {
      break;
    }
  }
  update([](SenderStatus& current) {
    current.state = SenderState::idle;
    current.connected = false;
  });
}

bool Sender::conclude(const Session& session, SessionEnd end) {
  const std::uint64_t now = clock_.monotonic_ns();
  const std::uint64_t resync_at = add_saturating(now, to_ns(options_.resync_interval));
  const bool live = session.stream() == live_stream();
  for (const auto& other : session.other_streams()) {
    defer(other);
  }
  // An older stream that cannot be finished now waits, so other streams go first and no session
  // repeats at once without progress. After a failure it is simply retried after backoff.
  const bool unfinished = end == SessionEnd::limits_exceeded || session.left_unsettled() ||
                          (end == SessionEnd::drained && !session.made_progress());
  if (!live && !is_failure(end) && unfinished) {
    park(session.stream(), resync_at);
  }
  if (end == SessionEnd::limits_exceeded && live) {
    // A new session learns the receiver's limits again; until then nothing of the stream is sent.
    update([](SenderStatus& current) { current.state = SenderState::backoff; });
    return wait_until(resync_at, true);
  }
  if (is_failure(end)) {
    return back_off();
  }
  return true;
}

bool Sender::back_off() {
  // The deadline is fixed before the state is published, so an observer of `backoff` (health, a
  // test advancing a fake clock) never races its computation.
  auto at = backoff_.next_attempt_at(clock_, random_);
  // Without randomness, wait the whole ceiling (no jitter) rather than not at all.
  const std::uint64_t until =
      at.has_value() ? at.value()
                     : add_saturating(clock_.monotonic_ns(), to_ns(backoff_.ceiling()));
  update([](SenderStatus& current) {
    current.state = SenderState::backoff;
    ++current.reconnects;
  });
  return wait_until(until, false);
}

Result<StreamIdentity> Sender::choose_stream() {
  const std::uint64_t now = clock_.monotonic_ns();
  prune_parks(now);
  while (!deferred_.empty()) {
    StreamIdentity next = std::move(deferred_.front());
    deferred_.pop_front();
    if (!parked(next, now)) {
      return Result<StreamIdentity>::success(std::move(next));
    }
  }
  spool::SpoolCursor cursor;
  for (;;) {
    auto records = spool_.read_pending(cursor, 1);
    if (!records.has_value()) {
      return Result<StreamIdentity>::failure(std::move(records).error());
    }
    if (records.value().empty()) {
      return Result<StreamIdentity>::success(live_stream());
    }
    StreamIdentity candidate = stream_of(options_.collector_id, records.value().front().meta);
    if (!parked(candidate, now)) {
      return Result<StreamIdentity>::success(std::move(candidate));
    }
  }
}

bool Sender::wait_until(std::uint64_t until_ns, bool wake_on_live_change) {
  std::unique_lock lock(mutex_);
  const std::uint64_t generation = live_generation_;
  for (;;) {
    if (stopping_) {
      return false;
    }
    if (wake_on_live_change && live_generation_ != generation) {
      return true;
    }
    if (clock_.monotonic_ns() >= until_ns) {
      return true;
    }
    wake_.wait_for(lock, options_.poll_slice);
  }
}

bool Sender::stop_requested() const {
  const std::lock_guard lock(mutex_);
  return stopping_;
}

bool Sender::stop_deadline_passed() const {
  const std::lock_guard lock(mutex_);
  return stopping_ && std::chrono::steady_clock::now() >= stop_deadline_;
}

bool Sender::take_notification() {
  const std::lock_guard lock(mutex_);
  return std::exchange(notified_, false);
}

StreamIdentity Sender::live_stream() const {
  const std::lock_guard lock(mutex_);
  return live_stream_;
}

bool Sender::parked(const StreamIdentity& stream, std::uint64_t now_ns) const {
  return std::any_of(parks_.begin(), parks_.end(), [&](const Park& entry) {
    return entry.stream == stream && now_ns < entry.until_ns;
  });
}

bool Sender::park_expired(std::uint64_t now_ns) const {
  return std::any_of(parks_.begin(), parks_.end(),
                     [now_ns](const Park& entry) { return now_ns >= entry.until_ns; });
}

void Sender::park(const StreamIdentity& stream, std::uint64_t until_ns) {
  const auto found = std::find_if(parks_.begin(), parks_.end(),
                                  [&stream](const Park& entry) { return entry.stream == stream; });
  if (found != parks_.end()) {
    found->until_ns = until_ns;
  } else {
    parks_.push_back(Park{stream, until_ns});
  }
  update([count = parks_.size()](SenderStatus& current) { current.parked_streams = count; });
}

void Sender::prune_parks(std::uint64_t now_ns) {
  std::erase_if(parks_, [now_ns](const Park& entry) { return now_ns >= entry.until_ns; });
  update([count = parks_.size()](SenderStatus& current) { current.parked_streams = count; });
}

void Sender::defer(const StreamIdentity& stream) {
  if (deferred_.size() >= kMaxDeferredStreams ||
      std::find(deferred_.begin(), deferred_.end(), stream) != deferred_.end()) {
    return;
  }
  deferred_.push_back(stream);
}

}  // namespace agentforge::sensor::sender
