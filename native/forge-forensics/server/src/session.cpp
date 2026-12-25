#include "session.hpp"

#include <algorithm>
#include <array>
#include <exception>
#include <future>
#include <span>
#include <system_error>
#include <thread>
#include <utility>
#include <variant>

#include "agentforge/evidence/source_record.hpp"
#include "agentforge/forensics/custody.hpp"

namespace agentforge::forensics {
namespace {

using sensor::transport::Connection;
using sensor::transport::ConnectionErrorCode;
using std::chrono::milliseconds;
using transport::AckReason;
using transport::AckStatus;
using transport::MessageType;
using transport::ProtocolErrorCode;
using SteadyClock = std::chrono::steady_clock;

constexpr std::size_t kReadBufferBytes = std::size_t{64} * 1024;
constexpr std::size_t kMaxDiscardedBytes = std::size_t{4} << 20U;
/// A peer that sent nothing for this many heartbeat intervals is gone (section 7.3).
constexpr std::uint32_t kLivenessIntervals = 3;

[[nodiscard]] std::string_view frame_error_text(ProtocolErrorCode code) noexcept {
  switch (code) {
    case ProtocolErrorCode::frame_empty:
      return "a frame has no payload";
    case ProtocolErrorCode::frame_too_large:
      return "a frame is larger than the limit";
    default:
      return "a frame has an unknown type";
  }
}

[[nodiscard]] Refused refusal(std::string reason, std::string detail) {
  return {.reason = std::move(reason), .detail = std::move(detail), .tenant_id = ""};
}

}  // namespace

VaultResult<void> validate(const SessionSettings& settings) {
  const auto& limits = settings.limits;
  const auto between = [](auto value, auto low, auto high) {
    return value >= low && value <= high;
  };
  const bool usable =
      between(limits.max_frame_bytes, transport::kMinFrameLengthLimit,
              transport::kMaxFrameLength) &&
      between(limits.max_batch_bytes, transport::kMinBatchBytes, limits.max_frame_bytes - 1) &&
      between(limits.max_batch_events, 1U, transport::kMaxBatchEventsCeiling) &&
      between(limits.heartbeat_interval_ms, transport::kMinHeartbeatIntervalMs,
              transport::kMaxHeartbeatIntervalMs) &&
      settings.hello_timeout.count() > 0 && settings.poll_interval.count() > 0 &&
      settings.write_timeout.count() > 0 && settings.error_linger.count() >= 0 &&
      settings.batches_waiting > 0 && settings.refusals_in_a_row > 0;
  return usable ? VaultResult<void>::success()
                : vault_fail<void>(VaultErrorCode::config_invalid, "a session limit");
}

bool write_message(Connection& connection, const transport::MessageV1& message,
                   milliseconds timeout) {
  const auto encoded = transport::encode_message(message);
  if (!encoded) {
    return false;
  }
  const auto& text = encoded.value();
  const std::vector<std::uint8_t> bytes(text.begin(), text.end());
  return connection.write_all(bytes, timeout).has_value();
}

void discard_input(Connection& connection, milliseconds limit) {
  const auto deadline = SteadyClock::now() + limit;
  std::array<std::uint8_t, 4096> buffer{};
  std::size_t discarded = 0;
  while (discarded < kMaxDiscardedBytes) {
    const auto left = std::chrono::duration_cast<milliseconds>(deadline - SteadyClock::now());
    if (left.count() <= 0) {
      return;
    }
    const auto read = connection.read_some(buffer, left);
    if (!read) {
      return;
    }
    discarded += read.value();
  }
}

// ---- Outbox ----------------------------------------------------------------------------------

Outbox::Outbox(Connection& connection, const SessionSettings& settings, ServiceStatus& status)
    : connection_(&connection), settings_(&settings), status_(&status) {}

void Outbox::expect_answer() {
  const std::lock_guard lock(mutex_);
  ++answers_due_;
}

bool Outbox::wait_for_room(std::size_t limit, milliseconds timeout) {
  std::unique_lock lock(mutex_);
  return changed_.wait_for(lock, timeout,
                           [&] { return answers_due_ < limit || error_.has_value() || failed_; });
}

void Outbox::answer(transport::AckV1 ack) {
  {
    const std::lock_guard lock(mutex_);
    queue_.push_back({.message = ack, .is_answer = true});
  }
  changed_.notify_all();
}

void Outbox::drop_answer() {
  {
    const std::lock_guard lock(mutex_);
    --answers_due_;
  }
  changed_.notify_all();
}

void Outbox::end(ProtocolErrorCode code, std::string_view detail) {
  {
    const std::lock_guard lock(mutex_);
    if (error_.has_value() || failed_) {
      return;
    }
    error_ = code;
    queue_.push_back({.message = transport::ErrorV1{code, std::string(detail)}});
  }
  status_->count("errors_sent_" + std::string(transport::to_string(code)));
  changed_.notify_all();
}

void Outbox::finish() {
  {
    const std::lock_guard lock(mutex_);
    finishing_ = true;
  }
  changed_.notify_all();
}

bool Outbox::ended() const {
  const std::lock_guard lock(mutex_);
  return error_.has_value() || failed_;
}

std::optional<ProtocolErrorCode> Outbox::error() const {
  const std::lock_guard lock(mutex_);
  return error_;
}

bool Outbox::failed() const {
  const std::lock_guard lock(mutex_);
  return failed_;
}

bool Outbox::write(const transport::MessageV1& message) {
  if (write_message(*connection_, message, settings_->write_timeout)) {
    return true;
  }
  {
    const std::lock_guard lock(mutex_);
    failed_ = true;
  }
  changed_.notify_all();
  return false;
}

void Outbox::run() {
  // A little early, so that the gap between two frames never exceeds the interval.
  const milliseconds interval{settings_->limits.heartbeat_interval_ms};
  const auto quiet = interval - std::min(settings_->poll_interval, interval / 2);
  auto heartbeat_at = SteadyClock::now() + quiet;
  while (true) {
    std::optional<Outgoing> next;
    {
      std::unique_lock lock(mutex_);
      changed_.wait_until(lock, heartbeat_at, [this] { return finishing_ || !queue_.empty(); });
      if (!queue_.empty()) {
        next = std::move(queue_.front());
        queue_.pop_front();
      } else if (finishing_) {
        return;
      }
    }
    // Taken before the write: the next heartbeat can come early, never late.
    const auto now = SteadyClock::now();
    if (!next.has_value()) {
      if (now < heartbeat_at) {
        continue;
      }
      const auto ticks =
          std::chrono::duration_cast<std::chrono::nanoseconds>(now.time_since_epoch()).count();
      next = Outgoing{.message = transport::HeartbeatV1{static_cast<std::uint64_t>(ticks)}};
    }
    heartbeat_at = now + quiet;
    if (!write(next->message)) {
      return;
    }
    if (next->is_answer) {
      drop_answer();
    }
    if (std::holds_alternative<transport::ErrorV1>(next->message)) {
      return;
    }
  }
}

// ---- What the session shares with its jobs ---------------------------------------------------

struct Session::Shared {
  Shared(Connection& connection, const SessionSettings& session_settings,
         ServiceStatus& service_status)
      : settings(&session_settings),
        status(&service_status),
        outbox(connection, session_settings, service_status) {}

  const SessionSettings* settings;
  ServiceStatus* status;
  Submitter submitter;
  evidence::StreamKey stream;
  Outbox outbox;
  /// A job that says "heard" waits at the writer already.
  std::atomic<bool> heard_waiting{false};

  // The writer's thread only.
  std::optional<std::uint64_t> held;
  std::uint32_t refused_in_a_row = 0;
  /// The batch of the running job has its answer, or none is due for it any more.
  bool settled = false;

  /// Runs the job of one batch. A job that ends by an exception (no memory is the realistic case)
  /// decided nothing that could be answered, and nobody else would answer. So the session ends: an
  /// outbox that has ended waits for no answer, and a collector without one keeps its batch. The
  /// writer reports the job.
  template <typename Work>
  void settle(const Work& work) {
    settled = false;
    try {
      work();
    } catch (...) {
      if (!settled) {
        outbox.end(ProtocolErrorCode::internal_error, "the batch was not decided");
      }
      throw;
    }
  }

  void ingest(Ingestor& ingestor, const transport::BatchV1& batch, std::string received) {
    if (outbox.ended()) {
      // Nobody will hear the answer, and what follows a refused batch waits behind it.
      status->count("batches_left_undecided");
      drop_answer();
      return;
    }
    auto read = read_transport_batch(received, batch, *ingestor.vault().sources().random);
    if (!read) {
      give_answer(batch.batch_id, answer_unavailable());
      return;
    }
    if (auto* refused = std::get_if<Refused>(&read.value()); refused != nullptr) {
      conclude(batch.batch_id, ingestor.refuse(submitter, std::move(*refused), received));
      return;
    }
    conclude(batch.batch_id,
             ingestor.ingest(submitter, std::get<Submission>(std::move(read).value())));
    heard(ingestor);
  }

  /// A batch that this protocol version itself does not allow.
  void refuse(Ingestor& ingestor, const transport::RandomId& batch_id, AckReason reason,
              Refused refused, const std::string& received) {
    if (outbox.ended()) {
      drop_answer();
      return;
    }
    const auto recorded = ingestor.refuse(submitter, std::move(refused), received);
    if (!recorded) {
      give_answer(batch_id, answer_unavailable());
      return;
    }
    status->count_outcome(recorded.value());
    give_answer(
        batch_id,
        {.status = AckStatus::rejected, .reason = reason, .error = std::nullopt, .detail = ""});
  }

  void heard(Ingestor& ingestor) const {
    if (!ingestor.heard(submitter, stream, settings->limits.heartbeat_interval_ms)) {
      status->count("heartbeats_not_noted");
    }
  }

 private:
  void drop_answer() {
    settled = true;
    outbox.drop_answer();
  }

  void conclude(const transport::RandomId& batch_id, const VaultResult<IngestOutcome>& outcome) {
    if (!outcome) {
      status->count("batches_failed");
      give_answer(batch_id, answer_unavailable());
      return;
    }
    status->count_outcome(outcome.value());
    if (outcome.value().status != IngestStatus::refused) {
      held = outcome.value().coverage;
    }
    give_answer(batch_id, answer_batch(outcome.value(), settings->answers));
  }

  void give_answer(const transport::RandomId& batch_id, const WireAnswer& answer) {
    if (answer.error.has_value()) {
      outbox.end(*answer.error, answer.detail);
      drop_answer();
      return;
    }
    const bool rejected = answer.status == AckStatus::rejected;
    outbox.answer({.batch_id = batch_id,
                   .status = answer.status,
                   .durable = !rejected,
                   .highest_contiguous_sequence = held,
                   .reason = answer.reason});
    settled = true;
    refused_in_a_row = rejected ? refused_in_a_row + 1 : 0;
    if (refused_in_a_row >= settings->refusals_in_a_row) {
      outbox.end(ProtocolErrorCode::server_busy, "too many batches in a row were refused");
    }
  }
};

// ---- Session ---------------------------------------------------------------------------------

Session::Session(Connection& connection, VaultWriter& writer, const SessionSettings& settings,
                 ServiceStatus& status, const std::atomic<bool>& stopping)
    : connection_(&connection),
      writer_(&writer),
      settings_(&settings),
      status_(&status),
      stopping_(&stopping),
      buffer_(kReadBufferBytes),
      shared_(std::make_shared<Shared>(connection, settings, status)) {}

std::optional<ProtocolErrorCode> Session::error_sent() const { return shared_->outbox.error(); }

SessionEnd Session::run() {
  const auto session_id = transport::RandomId::generate();
  submitter_ = {.collector_id = connection_->peer_identity(),
                .session_id = session_id ? session_id.value().to_hex() : "",
                .authentication = std::string(kAuthenticatedByMtls),
                .certificate_spki_sha256 = connection_->peer_key_sha256()};
  if (!session_id) {
    fail(ProtocolErrorCode::internal_error, "no session identifier");
  } else if (session_id_ = session_id.value(); greet()) {
    status_->count("sessions_established");
    stream();
  }
  if (!streamed_) {
    // An ERROR that waits leaves before the connection closes.
    shared_->outbox.finish();
    shared_->outbox.run();
  }
  if (end_ == SessionEnd::error_sent) {
    discard_input(*connection_, settings_->error_linger);
  }
  connection_->close();
  return end_.value_or(SessionEnd::connection_failed);
}

std::optional<transport::Frame> Session::read_frame() {
  if (consumed_ == buffered_) {
    const auto read = connection_->read_some(buffer_, settings_->poll_interval);
    if (!read) {
      end_ = read.error().code == ConnectionErrorCode::closed ? SessionEnd::peer_closed
                                                              : SessionEnd::connection_failed;
      return std::nullopt;
    }
    buffered_ = read.value();
    consumed_ = 0;
  }
  const auto fed = reader_.feed(
      std::span<const std::uint8_t>(buffer_).subspan(consumed_, buffered_ - consumed_));
  if (!fed) {
    const auto code = fed.error().code;
    const bool too_large = code == ProtocolErrorCode::frame_too_large;
    record_refusal(too_large ? "frame_too_large" : "schema_invalid",
                   std::string(frame_error_text(code)), std::nullopt);
    fail(code, frame_error_text(code));
    return std::nullopt;
  }
  consumed_ += fed.value();
  return reader_.has_frame() ? std::optional(reader_.take()) : std::nullopt;
}

std::optional<transport::Frame> Session::wait_for_hello() {
  const auto deadline = Clock::now() + settings_->hello_timeout;
  while (!end_.has_value()) {
    if (stopping_->load()) {
      fail(ProtocolErrorCode::shutting_down, "the vault's service is stopping");
      break;
    }
    if (Clock::now() >= deadline) {
      end_ = SessionEnd::no_hello;
      break;
    }
    if (auto frame = read_frame(); frame.has_value()) {
      return frame;
    }
  }
  return std::nullopt;
}

bool Session::greet() {
  const auto frame = wait_for_hello();
  if (!frame.has_value()) {
    return false;
  }
  if (frame->type != MessageType::hello) {
    record_refusal("schema_invalid", "the first message is no HELLO", frame->payload);
    fail(ProtocolErrorCode::unexpected_message, "the first message must be HELLO");
    return false;
  }
  const auto decoded = transport::decode_hello(frame->payload);
  const auto version =
      decoded ? transport::negotiate(transport::ProtocolVersion{}, decoded.value().protocol_version)
              : transport::Result<transport::ProtocolVersion, transport::ProtocolError>::failure(
                    decoded.error());
  if (!version) {
    const bool unknown = version.error().code == ProtocolErrorCode::unsupported_version;
    record_refusal("schema_invalid", unknown ? "HELLO: another major version" : "HELLO",
                   frame->payload);
    fail(unknown ? ProtocolErrorCode::unsupported_version : ProtocolErrorCode::malformed_message,
         unknown ? "unsupported protocol major version" : "HELLO is not a valid message");
    return false;
  }
  const auto& hello = decoded.value();
  stream_ = {.collector_id = hello.collector_id,
             .boot_id = hello.boot_id,
             .stream_epoch = hello.stream_epoch,
             .stream_nonce = hello.stream_nonce};
  // Transport 1.0 names no source, so the collector is the source of its events.
  shared_->submitter = submitter_;
  shared_->stream = {.source_id = submitter_.collector_id, .stream_epoch = hello.stream_epoch};

  const bool names_itself = hello.collector_id == submitter_.collector_id;
  const auto admitted = admit(frame->payload, names_itself && settings_->accepts_unsigned);
  if (!admitted) {
    status_->count("hellos_not_answered");
    fail(ProtocolErrorCode::server_busy, "the vault cannot take a session now");
    return false;
  }
  if (const auto& refused = admitted.value().refused; refused.has_value()) {
    status_->count("hellos_refused_" + refused->reason);
    const auto answer = answer_hello(*refused);
    fail(answer.error.value_or(ProtocolErrorCode::internal_error), answer.detail);
    return false;
  }
  if (!names_itself) {
    record_refusal("collector_id_mismatch", "HELLO", frame->payload);
    fail(ProtocolErrorCode::collector_id_mismatch,
         "HELLO.collector_id differs from the certificate's collector");
    return false;
  }
  if (!settings_->accepts_unsigned) {
    record_refusal("unsigned_batch_rejected", "HELLO", frame->payload);
    fail(ProtocolErrorCode::unsupported_version, "the vault takes signed batches only");
    return false;
  }
  if (!write_message(*connection_,
                     transport::HelloAckV1{.protocol_version = version.value(),
                                           .session_id = session_id_,
                                           .limits = settings_->limits,
                                           .highest_contiguous_sequence = admitted.value().held},
                     settings_->write_timeout)) {
    end_ = SessionEnd::connection_failed;
    return false;
  }
  reader_ = transport::FrameReader(settings_->limits.max_frame_bytes);
  return true;
}

VaultResult<Ingestor::Admission> Session::admit(const std::string& hello, bool expected) {
  using Answer = VaultResult<Ingestor::Admission>;
  const auto unavailable = [] {
    return vault_fail<Ingestor::Admission>(VaultErrorCode::internal_error, "no answer");
  };
  auto promise = std::make_shared<std::promise<Answer>>();
  auto answer = promise->get_future();
  // The job is the only owner of the promise. When it ends by an exception, the promise goes with
  // it and the wait below ends with an error. With a second owner here that wait would never end.
  const bool posted = writer_->post([promise = std::move(promise), shared = shared_,
                                     nonce = stream_.stream_nonce.to_hex(), hello = hello,
                                     expected](Ingestor& vault) {
    auto admission = vault.admit(shared->submitter, shared->stream, nonce, hello);
    if (expected && admission && !admission.value().refused.has_value()) {
      shared->held = admission.value().held;
      shared->heard(vault);
    }
    promise->set_value(std::move(admission));
  });
  if (!posted) {
    return unavailable();
  }
  try {
    return answer.get();
  } catch (const std::future_error&) {
    return unavailable();  // The job failed before it had an answer.
  }
}

void Session::stream() {
  auto& outbox = shared_->outbox;
  std::thread sender;
  try {
    sender = std::thread([&outbox] { outbox.run(); });
  } catch (const std::system_error&) {
    fail(ProtocolErrorCode::server_busy, "no thread for this session");
    return;
  }
  streamed_ = true;
  const auto patience = milliseconds(settings_->limits.heartbeat_interval_ms) * kLivenessIntervals;
  auto last_heard = Clock::now();
  while (!end_.has_value()) {
    if (outbox.ended()) {
      end_ = outbox.failed() ? SessionEnd::connection_failed : SessionEnd::error_sent;
    } else if (stopping_->load()) {
      fail(ProtocolErrorCode::shutting_down, "the vault's service is stopping");
    } else if (!outbox.wait_for_room(settings_->batches_waiting, settings_->poll_interval)) {
      // Nothing is read now, so the peer's silence is not its own.
      last_heard = Clock::now();
    } else if (auto frame = read_frame(); frame.has_value()) {
      last_heard = Clock::now();
      handle(std::move(*frame));
    } else if (!end_.has_value() && Clock::now() - last_heard >= patience) {
      fail(ProtocolErrorCode::heartbeat_timeout, "no frame for three heartbeat intervals");
    }
  }
  outbox.finish();
  sender.join();
}

void Session::handle(transport::Frame frame) {
  if (frame.type == MessageType::batch) {
    take_batch(std::move(frame));
    return;
  }
  const auto decoded = transport::decode_frame(frame);
  if (!decoded) {
    record_refusal("schema_invalid", "not a valid message", std::move(frame.payload));
    fail(ProtocolErrorCode::malformed_message, "the message is not valid");
  } else if (frame.type == MessageType::heartbeat) {
    keep_alive();
  } else if (const auto* error = std::get_if<transport::ErrorV1>(&decoded.value())) {
    status_->count("errors_received_" + std::string(transport::to_string(error->code)));
    end_ = SessionEnd::error_received;
  } else {
    record_refusal("schema_invalid", "a message that streaming does not accept",
                   std::move(frame.payload));
    fail(ProtocolErrorCode::unexpected_message, "the message is not accepted while streaming");
  }
}

void Session::keep_alive() {
  status_->count("heartbeats_received");
  if (shared_->heard_waiting.exchange(true)) {
    return;
  }
  // After stop() nobody waits for this collector any more.
  static_cast<void>(writer_->post([shared = shared_](Ingestor& vault) {
    shared->heard_waiting.store(false);
    shared->heard(vault);
  }));
}

void Session::take_batch(transport::Frame frame) {
  status_->count("batches_received");
  status_->count("batch_bytes_received", frame.payload.size());
  auto decoded = transport::decode_frame(frame);
  auto* batch = decoded ? std::get_if<transport::BatchV1>(&decoded.value()) : nullptr;
  std::optional<transport::RandomId> batch_id;
  std::optional<AckReason> reason;
  Refused refused;
  if (batch == nullptr) {
    batch_id = transport::peek_batch_id(frame.payload);
    if (!batch_id.has_value()) {
      record_refusal("schema_invalid", "a BATCH without a batch_id", std::move(frame.payload));
      fail(ProtocolErrorCode::malformed_message, "BATCH is not valid and has no batch_id");
      return;
    }
    reason = AckReason::invalid_batch;
    refused = refusal("schema_invalid", "BATCH");
  } else {
    batch_id = batch->batch_id;
    reason = transport::check_batch_against_session(*batch, stream_.collector_id, settings_->limits,
                                                    frame.payload.size());
    refused = reason == AckReason::collector_mismatch
                  ? refusal("collector_id_mismatch", "BATCH")
                  : refusal("schema_invalid", "BATCH: larger than the announced limits");
    if (!reason.has_value() && batch->stream != stream_) {
      record_refusal("schema_invalid", "a BATCH of another stream", std::move(frame.payload));
      fail(ProtocolErrorCode::unexpected_message, "BATCH of a stream other than the HELLO's");
      return;
    }
  }

  auto& outbox = shared_->outbox;
  outbox.expect_answer();
  VaultWriter::Job job;
  if (reason.has_value()) {
    job = [shared = shared_, id = *batch_id, reason = *reason, refused = std::move(refused),
           received = std::move(frame.payload)](Ingestor& vault) {
      shared->settle([&] { shared->refuse(vault, id, reason, refused, received); });
    };
  } else {
    job = [shared = shared_, batch = std::move(*batch),
           received = std::move(frame.payload)](Ingestor& vault) mutable {
      shared->settle([&] { shared->ingest(vault, batch, std::move(received)); });
    };
  }
  if (!writer_->post(std::move(job))) {
    outbox.drop_answer();
    fail(ProtocolErrorCode::shutting_down, "the vault's service is stopping");
  }
}

void Session::record_refusal(std::string reason, std::string detail,
                             std::optional<std::string> received) {
  const bool posted =
      writer_->post([submitter = submitter_, status = status_, received = std::move(received),
                     refused = refusal(std::move(reason), std::move(detail))](Ingestor& vault) {
        const auto recorded = vault.refuse(submitter, refused, received);
        if (recorded) {
          status->count_outcome(recorded.value());
        } else {
          status->count("refusals_not_recorded");
        }
      });
  if (!posted) {
    status_->count("refusals_not_recorded");
  }
}

void Session::fail(ProtocolErrorCode code, std::string_view detail) {
  auto& outbox = shared_->outbox;
  // What was read is answered first. The vault's writer always gets there, or ends the outbox when
  // a job of this session ended without an answer (Shared::settle).
  while (!outbox.wait_for_room(1, settings_->poll_interval)) {
  }
  outbox.end(code, detail);
  end_ = outbox.failed() ? SessionEnd::connection_failed : SessionEnd::error_sent;
}

}  // namespace agentforge::forensics
