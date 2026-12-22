#include "agentforge/sensor/receiver/session.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <variant>

#include "connection_io.hpp"
#include "files.hpp"

namespace agentforge::sensor::receiver {
namespace {

using transport::AckReason;
using transport::AckStatus;
using transport::MessageType;
using transport::ProtocolErrorCode;

constexpr std::size_t kReadBufferBytes = std::size_t{64} * 1024;
constexpr std::uint64_t kNanosecondsPerMillisecond = 1'000'000;
constexpr std::chrono::milliseconds kMaxDuration{std::chrono::hours(1)};
constexpr std::chrono::milliseconds kMaxErrorLinger{10000};
/// Intervals without a received frame before heartbeat_timeout (spec section 7.3).
constexpr std::uint64_t kLivenessIntervals = 3;

std::uint64_t to_ns(std::chrono::milliseconds duration) noexcept {
  return static_cast<std::uint64_t>(std::max<std::int64_t>(duration.count(), 0)) *
         kNanosecondsPerMillisecond;
}

// Time from `since` to `now`; 0 when the clock reads earlier than `since`.
std::uint64_t elapsed(std::uint64_t now, std::uint64_t since) noexcept {
  return now > since ? now - since : 0;
}

template <typename Names, typename Enum>
std::string_view name_of(const Names& names, Enum value) noexcept {
  const auto index = static_cast<std::size_t>(value);
  return index < names.size() ? names[index] : std::string_view{"unknown"};
}

template <typename Counters, typename Enum>
std::uint64_t load_at(const Counters& counters, Enum value) noexcept {
  const auto index = static_cast<std::size_t>(value);
  return index < counters.size() ? counters[index].load() : 0;
}

template <typename Counters, typename Enum>
void increment_at(Counters& counters, Enum value) noexcept {
  const auto index = static_cast<std::size_t>(value);
  if (index < counters.size()) {
    counters[index].fetch_add(1);
  }
}

void increment(std::atomic<std::uint64_t>& counter) noexcept { counter.fetch_add(1); }

std::string_view frame_error_detail(ProtocolErrorCode code) noexcept {
  switch (code) {
    case ProtocolErrorCode::frame_empty:
      return "a frame's payload length was 0";
    case ProtocolErrorCode::frame_too_large:
      return "a frame's payload length exceeded the frame limit";
    case ProtocolErrorCode::unknown_message_type:
      return "the frame's type byte names no v1 message";
    default:
      return "the frame could not be read";
  }
}

}  // namespace

std::string_view to_string(CrashMode mode) noexcept { return name_of(kCrashModeNames, mode); }

std::string_view to_string(SessionEndReason reason) noexcept {
  return name_of(kSessionEndReasonNames, reason);
}

Result<void> validate(const SessionSettings& settings) {
  const auto bad = [](std::string message) {
    return Result<void>::failure(Error{ErrorCode::invalid_argument, std::move(message)});
  };
  const auto& limits = settings.limits;
  if (limits.max_frame_bytes < transport::kMinFrameLengthLimit ||
      limits.max_frame_bytes > transport::kMaxFrameLength) {
    return bad("max_frame_bytes must be 16384 to 1048576");
  }
  if (limits.max_batch_bytes < transport::kMinBatchBytes ||
      limits.max_batch_bytes >= limits.max_frame_bytes) {
    return bad("max_batch_bytes must be at least 4096 and below max_frame_bytes");
  }
  if (limits.max_batch_events < 1 || limits.max_batch_events > transport::kMaxBatchEventsCeiling) {
    return bad("max_batch_events must be 1 to 100000");
  }
  if (limits.heartbeat_interval_ms < transport::kMinHeartbeatIntervalMs ||
      limits.heartbeat_interval_ms > transport::kMaxHeartbeatIntervalMs) {
    return bad("heartbeat_interval_ms must be 1000 to 60000");
  }
  const auto in_range = [](std::chrono::milliseconds value) {
    return value.count() >= 1 && value <= kMaxDuration;
  };
  if (!in_range(settings.hello_timeout) || !in_range(settings.poll_interval) ||
      !in_range(settings.write_timeout)) {
    return bad("hello_timeout, poll_interval and write_timeout must be 1 ms to 1 hour");
  }
  if (settings.error_linger.count() < 0 || settings.error_linger > kMaxErrorLinger) {
    return bad("error_linger must be 0 to 10 s");
  }
  return Result<void>::success();
}

// ----- ReceiverCounters -----

std::uint64_t ReceiverCounters::rejected(AckReason reason) const noexcept {
  return load_at(batches_rejected, reason);
}
std::uint64_t ReceiverCounters::sent(ProtocolErrorCode code) const noexcept {
  return load_at(errors_sent, code);
}
std::uint64_t ReceiverCounters::received(ProtocolErrorCode code) const noexcept {
  return load_at(errors_received, code);
}
std::uint64_t ReceiverCounters::ended(SessionEndReason reason) const noexcept {
  return load_at(sessions_ended, reason);
}
void ReceiverCounters::count_rejected(AckReason reason) noexcept {
  increment_at(batches_rejected, reason);
}
void ReceiverCounters::count_sent(ProtocolErrorCode code) noexcept {
  increment_at(errors_sent, code);
}
void ReceiverCounters::count_received(ProtocolErrorCode code) noexcept {
  increment_at(errors_received, code);
}
void ReceiverCounters::count_ended(SessionEndReason reason) noexcept {
  increment_at(sessions_ended, reason);
}

// ----- SessionContext -----

SessionContext::SessionContext(const Enrollment& enrollment, BatchStore& store, const Clock& clock,
                               spool::SpoolFileSystem& file_system, SessionSettings settings,
                               TestHooks hooks)
    : enrollment_(enrollment),
      store_(store),
      clock_(clock),
      file_system_(file_system),
      settings_(settings),
      hooks_(std::move(hooks)),
      rejections_left_(hooks_.reject_reason.has_value() ? hooks_.reject_count : 0) {}

void SessionContext::request_stop() {
  {
    const std::lock_guard lock(wait_mutex_);
    stop_.store(true);
  }
  wait_changed_.notify_all();
}

void SessionContext::request_abort() {
  {
    const std::lock_guard lock(wait_mutex_);
    abort_.store(true);
  }
  wait_changed_.notify_all();
}

bool SessionContext::stop_requested() const noexcept { return stop_.load(); }
bool SessionContext::abort_requested() const noexcept { return abort_.load(); }
bool SessionContext::crash_point_reached() const noexcept { return crash_point_.load(); }

std::optional<AckReason> SessionContext::take_forced_rejection() noexcept {
  if (!hooks_.reject_reason.has_value()) {
    return std::nullopt;
  }
  std::uint64_t left = rejections_left_.load();
  while (left > 0) {
    if (rejections_left_.compare_exchange_weak(left, left - 1)) {
      return hooks_.reject_reason;
    }
  }
  return std::nullopt;
}

bool SessionContext::count_stored_batch() {
  const std::uint64_t number = stored_.fetch_add(1) + 1;
  if (hooks_.crash_after_stored == 0 || number != hooks_.crash_after_stored) {
    return false;
  }
  write_crash_marker(number);
  crash_point_.store(true);
  return true;
}

void SessionContext::write_crash_marker(std::uint64_t batch_number) {
  if (hooks_.crash_marker_path.empty()) {
    return;
  }
  const std::string content =
      "crash point reached after stored batch " + std::to_string(batch_number) + "\n";
  // Best effort: a test waiting for the marker times out if it cannot be written.
  (void)detail::write_file_atomically(file_system_, hooks_.crash_marker_path, content);
}

bool SessionContext::wait(std::chrono::milliseconds duration) {
  std::unique_lock lock(wait_mutex_);
  return !wait_changed_.wait_for(lock, duration, [this] { return stop_.load() || abort_.load(); });
}

void SessionContext::wait_for_stop() {
  std::unique_lock lock(wait_mutex_);
  wait_changed_.wait(lock, [this] { return stop_.load() || abort_.load(); });
}

// ----- Session -----

Session::Session(transport::Connection& connection, SessionContext& context)
    : connection_(connection), context_(context), buffer_(kReadBufferBytes) {}

SessionEnd Session::run() {
  const std::uint64_t now = context_.clock().monotonic_ns();
  started_ns_ = now;
  last_received_ns_ = now;
  last_sent_ns_ = now;
  // Counted after the start time is taken, so an observer of the counter knows the timers run.
  increment(context_.counters().sessions_started);
  while (!ended_ && check_stop_and_timers() && read_and_handle()) {
  }
  connection_.close();
  context_.counters().count_ended(end_.reason);
  return end_;
}

bool Session::check_stop_and_timers() {
  if (context_.abort_requested()) {
    return finish(SessionEndReason::aborted);
  }
  if (context_.stop_requested()) {
    return fail(ProtocolErrorCode::shutting_down, "the receiver is stopping");
  }
  const SessionSettings& settings = context_.settings();
  const std::uint64_t now = context_.clock().monotonic_ns();
  if (state_ == State::awaiting_hello) {
    if (elapsed(now, started_ns_) >= to_ns(settings.hello_timeout)) {
      increment(context_.counters().hello_timeouts);
      return finish(SessionEndReason::hello_timeout);
    }
    return true;
  }
  const std::uint64_t interval =
      std::uint64_t{settings.limits.heartbeat_interval_ms} * kNanosecondsPerMillisecond;
  if (elapsed(now, last_received_ns_) >= kLivenessIntervals * interval) {
    increment(context_.counters().heartbeat_timeouts);
    return fail(ProtocolErrorCode::heartbeat_timeout, "no frame for three heartbeat intervals");
  }
  // Sent early by up to one poll interval, so the gap between frames never exceeds the interval.
  const std::uint64_t early = std::min(to_ns(settings.poll_interval), interval / 2);
  if (elapsed(now, last_sent_ns_) >= interval - early) {
    if (!send(transport::HeartbeatV1{now})) {
      return false;
    }
    increment(context_.counters().heartbeats_sent);
  }
  return true;
}

bool Session::read_and_handle() {
  // Input already read is handled first, one frame at a time, with the stop and timers checked
  // between frames.
  while (consumed_ < buffered_) {
    const auto pending =
        std::span<const std::uint8_t>(buffer_).subspan(consumed_, buffered_ - consumed_);
    auto fed = reader_.feed(pending);
    if (!fed) {
      const ProtocolErrorCode code = fed.error().code;
      return fail(code, frame_error_detail(code));
    }
    consumed_ += fed.value();
    if (reader_.has_frame()) {
      return handle(reader_.take());
    }
  }
  auto read = connection_.read_some(buffer_, context_.settings().poll_interval);
  if (!read) {
    if (read.error().code == transport::ConnectionErrorCode::closed) {
      return finish(SessionEndReason::peer_closed);
    }
    increment(context_.counters().connection_failures);
    return finish(SessionEndReason::connection_failed);
  }
  buffered_ = read.value();
  consumed_ = 0;
  return true;
}

bool Session::handle(const transport::Frame& frame) {
  last_received_ns_ = context_.clock().monotonic_ns();
  if (state_ == State::awaiting_hello) {
    if (frame.type != MessageType::hello) {
      return fail(ProtocolErrorCode::unexpected_message, "the first message must be HELLO");
    }
    return handle_hello(frame);
  }
  return handle_streaming(frame);
}

bool Session::handle_hello(const transport::Frame& frame) {
  // 1. The version, which decode_hello() checks before reading the rest of HELLO.
  auto decoded = transport::decode_hello(frame.payload);
  if (!decoded) {
    if (decoded.error().code == ProtocolErrorCode::unsupported_version) {
      return fail(ProtocolErrorCode::unsupported_version, "unsupported protocol major version");
    }
    return fail(ProtocolErrorCode::malformed_message, "HELLO is not a valid message");
  }
  const transport::HelloV1& hello = decoded.value();
  auto version = transport::negotiate(transport::ProtocolVersion{}, hello.protocol_version);
  if (!version) {
    return fail(ProtocolErrorCode::unsupported_version, "unsupported protocol major version");
  }
  // 2. The authenticated identity must be enrolled; 3. HELLO must name that identity.
  const std::string& identity = connection_.peer_identity();
  if (!context_.enrollment().contains(identity)) {
    return fail(ProtocolErrorCode::unknown_collector,
                "the certificate's collector is not enrolled");
  }
  if (hello.collector_id != identity) {
    return fail(ProtocolErrorCode::collector_id_mismatch,
                "HELLO.collector_id differs from the certificate's collector");
  }
  auto session_id = transport::RandomId::generate();
  if (!session_id) {
    return fail(ProtocolErrorCode::internal_error, "no session identifier");
  }
  stream_ = transport::StreamIdentity{hello.collector_id, hello.boot_id, hello.stream_epoch,
                                      hello.stream_nonce};
  end_.session_id = session_id.value();
  end_.stream = stream_;
  transport::HelloAckV1 ack;
  ack.protocol_version = version.value();
  ack.session_id = session_id.value();
  ack.limits = context_.settings().limits;
  ack.highest_contiguous_sequence = context_.store().highest_contiguous(stream_);
  if (!send(ack)) {
    return false;
  }
  end_.hello_ack_sent = true;
  state_ = State::streaming;
  // The negotiated frame limit applies from the next frame on (spec section 4).
  reader_ = transport::FrameReader(ack.limits.max_frame_bytes);
  increment(context_.counters().sessions_established);
  if (context_.store().epoch_reuses(stream_) > 0) {
    increment(context_.counters().sessions_epoch_reused);
  }
  return true;
}

bool Session::handle_streaming(const transport::Frame& frame) {
  if (frame.type == MessageType::batch) {
    return handle_batch(frame);
  }
  auto decoded = transport::decode_frame(frame);
  if (!decoded) {
    return fail(ProtocolErrorCode::malformed_message, "the message is not valid");
  }
  if (frame.type == MessageType::heartbeat) {
    increment(context_.counters().heartbeats_received);
    return true;
  }
  if (const auto* error = std::get_if<transport::ErrorV1>(&decoded.value())) {
    context_.counters().count_received(error->code);
    return finish(SessionEndReason::error_received, error->code);
  }
  // HELLO, HELLO_ACK and ACK are valid messages that streaming does not accept.
  return fail(ProtocolErrorCode::unexpected_message, "the message is not accepted while streaming");
}

bool Session::handle_batch(const transport::Frame& frame) {
  auto decoded = transport::decode_frame(frame);
  const auto* batch = decoded ? std::get_if<transport::BatchV1>(&decoded.value()) : nullptr;
  if (batch == nullptr) {
    if (const auto batch_id = transport::peek_batch_id(frame.payload)) {
      return reject(*batch_id, AckReason::invalid_batch);
    }
    return fail(ProtocolErrorCode::malformed_message, "BATCH is not valid and has no batch_id");
  }
  if (const auto forced = context_.take_forced_rejection()) {
    return reject(batch->batch_id, *forced);
  }
  if (const auto reason = transport::check_batch_against_session(
          *batch, stream_.collector_id, context_.settings().limits, frame.payload.size())) {
    return reject(batch->batch_id, *reason);
  }
  if (batch->stream.boot_id != stream_.boot_id ||
      batch->stream.stream_epoch != stream_.stream_epoch ||
      batch->stream.stream_nonce != stream_.stream_nonce) {
    // One session carries one stream (spec sections 3 and 14).
    return fail(ProtocolErrorCode::unexpected_message, "BATCH of a stream other than the HELLO's");
  }
  const StoreDecision decision = context_.store().submit(*batch, frame.payload);
  if (decision.status == AckStatus::accepted) {
    context_.counters().bytes_stored.fetch_add(decision.bytes_written);
    if (context_.count_stored_batch()) {
      increment(context_.counters().batches_accepted);
      ++end_.batches_accepted;
      return reach_crash_point();
    }
  }
  return acknowledge(batch->batch_id, decision);
}

bool Session::reject(const transport::RandomId& batch_id, AckReason reason) {
  StoreDecision decision;
  decision.status = AckStatus::rejected;
  decision.reason = reason;
  decision.highest_contiguous = context_.store().highest_contiguous(stream_);
  return acknowledge(batch_id, decision);
}

bool Session::acknowledge(const transport::RandomId& batch_id, const StoreDecision& decision) {
  // Taken before the counters change, so that an observer of the counters knows it was taken.
  const std::uint64_t decided_ns = context_.clock().monotonic_ns();
  ReceiverCounters& counters = context_.counters();
  switch (decision.status) {
    case AckStatus::accepted:
      increment(counters.batches_accepted);
      ++end_.batches_accepted;
      break;
    case AckStatus::duplicate:
      increment(counters.batches_duplicate);
      ++end_.batches_duplicate;
      break;
    case AckStatus::rejected:
      counters.count_rejected(decision.reason.value_or(AckReason::invalid_batch));
      ++end_.batches_rejected;
      break;
  }
  const TestHooks& hooks = context_.hooks();
  if (hooks.ack_delay.count() > 0) {
    if (!context_.wait(hooks.ack_delay) && context_.abort_requested()) {
      return finish(SessionEndReason::aborted);
    }
    // Nothing is read during the delay, so the receiver's own stall must not count against the
    // collector's liveness: frames it sent meanwhile are still unread.
    last_received_ns_ += elapsed(context_.clock().monotonic_ns(), decided_ns);
  }
  transport::AckV1 ack;
  ack.batch_id = batch_id;
  ack.status = decision.status;
  ack.reason = decision.reason;
  ack.durable = decision.status != AckStatus::rejected && !hooks.non_durable_acks;
  ack.highest_contiguous_sequence = decision.highest_contiguous;
  if (!send(ack)) {
    return false;
  }
  ++end_.batches_answered;
  return true;
}

bool Session::reach_crash_point() {
  switch (context_.hooks().crash_mode) {
    case CrashMode::exit_process:
      // TEST-ONLY: ends the process as a crash would, after the batch was fsynced and before its
      // ACK. No destructor runs and no buffer is flushed.
      std::_Exit(kCrashExitCode);
    case CrashMode::pause:
      context_.wait_for_stop();
      break;
    case CrashMode::abrupt_stop:
      context_.request_abort();
      break;
  }
  return finish(SessionEndReason::crash_point);
}

bool Session::send(const transport::MessageV1& message) {
  // The send time is taken before the write. The peer can act on the frame as soon as it is
  // written, and a clock read after the write could land after that, which would push the next
  // heartbeat back by up to the time the write took and the peer's reaction. Taken before, the
  // next heartbeat can only come early, never late.
  const std::uint64_t sending_ns = context_.clock().monotonic_ns();
  if (!detail::write_message(connection_, message, context_.settings().write_timeout)) {
    increment(context_.counters().connection_failures);
    return finish(SessionEndReason::connection_failed);
  }
  last_sent_ns_ = sending_ns;
  return true;
}

bool Session::fail(ProtocolErrorCode code, std::string_view text) {
  if (!send(transport::ErrorV1{code, std::string(text)})) {
    return false;
  }
  context_.counters().count_sent(code);
  detail::discard_input(connection_, context_.settings().error_linger);
  return finish(SessionEndReason::error_sent, code);
}

bool Session::finish(SessionEndReason reason, std::optional<ProtocolErrorCode> code) {
  ended_ = true;
  end_.reason = reason;
  end_.error = code;
  return false;
}

}  // namespace agentforge::sensor::receiver
