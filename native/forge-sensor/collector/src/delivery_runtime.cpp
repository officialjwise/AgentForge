#include "agentforge/sensor/collector/delivery_runtime.hpp"

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <exception>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>
#include <utility>
#include <vector>

#include "agentforge/sensor/error.hpp"
#include "agentforge/sensor/thread_role.hpp"

namespace agentforge::sensor::collector {
namespace {

constexpr std::chrono::milliseconds kMinStatusInterval{1};
constexpr std::chrono::milliseconds kMaxStatusInterval{10'000};
constexpr std::chrono::milliseconds kDrainPoll{10};
constexpr std::uint64_t kNanosecondsPerMillisecond = 1'000'000;

bool session_failure(sender::SessionEnd end) noexcept {
  switch (end) {
    case sender::SessionEnd::connection_failed:
    case sender::SessionEnd::receiver_error:
    case sender::SessionEnd::protocol_violation:
    case sender::SessionEnd::hello_ack_timeout:
    case sender::SessionEnd::heartbeat_timeout:
    case sender::SessionEnd::ack_timeout:
    case sender::SessionEnd::retryable_rejection:
      return true;
    default:
      return false;
  }
}

transport::StreamIdentity identity_of(const NormalizedEvent& event,
                                      const transport::RandomId& stream_nonce) {
  return transport::StreamIdentity{event.event.collector_id, event.event.boot_id,
                                   event.event.stream_epoch, stream_nonce};
}

bool same_stream(const NormalizedEvent& event, const transport::StreamIdentity& identity) noexcept {
  return event.event.stream_epoch == identity.stream_epoch &&
         event.event.boot_id == identity.boot_id &&
         event.event.collector_id == identity.collector_id;
}

}  // namespace

delivery::TransportState transport_state_of(const sender::SenderStatus& status) {
  delivery::TransportState state;
  state.metrics.batches_sent = status.batches_sent;
  state.metrics.batches_acked = status.durable_acks + status.settled_by_coverage;
  state.metrics.retries = status.retryable_rejections;
  state.metrics.reconnects = status.reconnects;
  if (status.pending_records > 0 && status.oldest_pending_age_ns.has_value()) {
    state.metrics.oldest_unacked_age_ms =
        *status.oldest_pending_age_ns / kNanosecondsPerMillisecond;
  }
  state.events_lost = status.quarantined_events;

  auto& reasons = state.degraded_reasons;
  const bool open_session = status.state == sender::SenderState::streaming;
  if (!open_session && status.last_session_end == sender::SessionEnd::connect_failed) {
    reasons.emplace_back(kReceiverUnreachableReason);
  }
  if (!open_session && session_failure(status.last_session_end)) {
    reasons.emplace_back(kReceiverSessionFailedReason);
  }
  if (status.last_session_end == sender::SessionEnd::version_mismatch) {
    reasons.emplace_back(kReceiverVersionMismatchReason);
  }
  if (status.last_session_end == sender::SessionEnd::limits_exceeded) {
    reasons.emplace_back(kReceiverLimitsExceededReason);
  }
  if (status.settle_retries_pending > 0) {
    reasons.emplace_back(kSpoolSettleFailedReason);
  }
  if (status.quarantined > 0) {
    reasons.emplace_back(kBatchQuarantinedReason);
  }
  if (status.unsendable_records > 0) {
    reasons.emplace_back(kSpoolRecordUnsendableReason);
  }
  return state;
}

Result<sender::SenderOptions> sender_options_from(const SensorConfig& config,
                                                  std::optional<std::string> binary_sha256) {
  if (!config.delivery.has_value()) {
    return fail<sender::SenderOptions>(ErrorCode::invalid_argument,
                                       "the configuration has no delivery section");
  }
  const DeliveryConfig& delivery = *config.delivery;
  sender::SenderOptions options;
  options.collector_id = config.collector_id;
  options.config_version = config.config_version;
  options.binary_sha256 = std::move(binary_sha256);
  options.backoff = transport::BackoffOptions{delivery.backoff_base, delivery.backoff_factor,
                                              delivery.backoff_cap};
  // One connect is the TCP connection, then the TLS handshake, each bounded by its own timeout.
  options.connect_timeout = delivery.connect_timeout + delivery.handshake_timeout;
  options.hello_ack_timeout = delivery.handshake_timeout;
  options.heartbeat_interval = delivery.heartbeat_interval;
  options.max_in_flight_batches = delivery.in_flight_window;
  return Result<sender::SenderOptions>::success(std::move(options));
}

tls::ClientOptions tls_options_from(const DeliveryConfig& delivery) {
  tls::ClientOptions options;
  options.host = delivery.host;
  options.port = delivery.port;
  options.server_name = delivery.server_name;
  options.ca_file = delivery.ca_file;
  options.certificate_file = delivery.cert_file;
  options.key_file = delivery.key_file;
  options.connect_timeout = delivery.connect_timeout;
  options.handshake_timeout = delivery.handshake_timeout;
  return options;
}

// --- LiveStreamSink ---

void LiveStreamSink::set_listener(Listener listener) {
  const std::lock_guard lock(mutex_);
  listener_ = std::move(listener);
}

void LiveStreamSink::observe_locked(const transport::StreamIdentity& identity) {
  if (last_.has_value() && *last_ == identity) {
    return;
  }
  if (listener_) {
    listener_(identity);
  }
  last_ = identity;
}

Result<SinkAck> LiveStreamSink::submit(std::span<const NormalizedEvent> events) {
  try {
    const std::lock_guard lock(mutex_);
    // A stream's events arrive together and streams only move forward: comparing each event with
    // the last stream reported finds every change for a few field comparisons per event.
    for (const NormalizedEvent& event : events) {
      if (!last_.has_value() || !same_stream(event, *last_)) {
        observe_locked(identity_of(event, stream_nonce_));
      }
    }
  } catch (const std::exception&) {
    return Result<SinkAck>::failure(Error{ErrorCode::internal_error, "out of memory"});
  }
  return inner_.submit(events);
}

Result<void> LiveStreamSink::poll(Deadline deadline) { return inner_.poll(deadline); }

Result<void> LiveStreamSink::end_stream(const StreamKey& stream, std::uint64_t last_sequence) {
  if (last_sequence > 0) {
    try {
      const std::lock_guard lock(mutex_);
      observe_locked(transport::StreamIdentity{stream.collector_id, stream.boot_id,
                                               stream.stream_epoch, stream_nonce_});
    } catch (const std::exception&) {
      return Result<void>::failure(Error{ErrorCode::internal_error, "out of memory"});
    }
  }
  return inner_.end_stream(stream, last_sequence);
}

Result<void> LiveStreamSink::flush(Deadline deadline) { return inner_.flush(deadline); }

Result<void> LiveStreamSink::seal(Deadline deadline) { return inner_.seal(deadline); }

// --- DeliveryRuntime ---

Result<std::unique_ptr<DeliveryRuntime>> DeliveryRuntime::open(const SensorConfig& config,
                                                               Dependencies dependencies,
                                                               DeliveryRuntimeOptions options) {
  using Created = std::unique_ptr<DeliveryRuntime>;
  if (options.status_interval < kMinStatusInterval ||
      options.status_interval > kMaxStatusInterval) {
    return fail<Created>(ErrorCode::invalid_argument, "status_interval must be 1 ms to 10 s");
  }
  if (options.stop_timeout < std::chrono::milliseconds{0}) {
    return fail<Created>(ErrorCode::invalid_argument, "stop_timeout must not be negative");
  }
  if (!config.spool.has_value() || !config.delivery.has_value()) {
    return fail<Created>(ErrorCode::invalid_argument,
                         "the configuration has no spool and delivery sections");
  }
  auto sender_options = sender_options_from(config, options.binary_sha256);
  if (!sender_options.has_value()) {
    return Result<Created>::failure(sender_options.error());
  }
  sender_options.value().on_thread_start = options.on_thread_start;
  if (options.adjust_sender) {
    options.adjust_sender(sender_options.value());
  }

  // The TLS files first: a certificate or key problem must not leave a state directory behind.
  std::unique_ptr<transport::Connector> owned;
  transport::Connector* connector = dependencies.connector;
  if (connector == nullptr) {
    auto made = tls::make_connector(tls_options_from(*config.delivery));
    if (!made.has_value()) {
      return fail<Created>(ErrorCode::invalid_argument,
                           "the TLS client cannot be set up: " + made.error().message);
    }
    owned = std::move(made).value();
    connector = owned.get();
  }

  auto output = delivery::DeliveryOutput::open(config, dependencies.file_system, dependencies.clock,
                                               dependencies.ids);
  if (!output.has_value()) {
    return Result<Created>::failure(output.error());
  }
  try {
    return Result<Created>::success(std::make_unique<DeliveryRuntime>(
        ConstructionKey{}, std::move(output).value(), std::move(owned), *connector,
        dependencies.clock, dependencies.random, std::move(sender_options).value(),
        std::move(options)));
  } catch (const std::exception&) {
    return fail<Created>(ErrorCode::internal_error, "out of memory");
  }
}

DeliveryRuntime::DeliveryRuntime(ConstructionKey /*key*/,
                                 std::unique_ptr<delivery::DeliveryOutput> output,
                                 std::unique_ptr<transport::Connector> owned_connector,
                                 transport::Connector& connector, const Clock& clock,
                                 transport::RandomSource& random,
                                 sender::SenderOptions sender_options,
                                 DeliveryRuntimeOptions options)
    : output_(std::move(output)),
      owned_connector_(std::move(owned_connector)),
      connector_(connector),
      clock_(clock),
      random_(random),
      sender_options_(std::move(sender_options)),
      options_(std::move(options)),
      live_sink_(output_->sink(), output_->stream_nonce()) {}

DeliveryRuntime::~DeliveryRuntime() { stop(); }

Result<PipelineOptions> DeliveryRuntime::pipeline_options(PipelineOptions base) {
  const std::lock_guard lock(mutex_);
  if (sender_ != nullptr || started_ || stopped_) {
    return fail<PipelineOptions>(ErrorCode::invalid_state,
                                 "pipeline_options() is called once, before start()");
  }
  if (base.collector_id != sender_options_.collector_id) {
    return fail<PipelineOptions>(ErrorCode::invalid_argument,
                                 "the pipeline's collector ID is not the configuration's");
  }
  auto options = output_->pipeline_options(std::move(base));
  if (!options.has_value()) {
    return options;
  }
  try {
    transport::StreamIdentity first{options.value().collector_id, clock_.boot_id(),
                                    options.value().initial_stream_epoch, output_->stream_nonce()};
    auto created = sender::Sender::create(sender_options_, output_->spool(), connector_, clock_,
                                          random_, std::move(first));
    if (!created.has_value()) {
      return Result<PipelineOptions>::failure(created.error());
    }
    sender_ = std::move(created).value();
    sender::Sender* const sender = sender_.get();
    live_sink_.set_listener(
        [sender](const transport::StreamIdentity& stream) { sender->set_live_stream(stream); });
  } catch (const std::exception&) {
    return fail<PipelineOptions>(ErrorCode::internal_error, "out of memory");
  }
  return options;
}

Result<void> DeliveryRuntime::start() {
  const std::lock_guard lock(mutex_);
  if (sender_ == nullptr || started_ || stopped_) {
    return fail<void>(ErrorCode::invalid_state,
                      "start() follows pipeline_options() and is called once");
  }
  if (auto started = sender_->start(); !started.has_value()) {
    return started;
  }
  started_ = true;
  try {
    bridge_ = std::thread([this] {
      announce_thread(options_.on_thread_start, kBridgeThreadRole);
      bridge();
    });
  } catch (const std::system_error&) {
    sender_->stop(std::chrono::milliseconds{0});
    stopped_ = true;
    return fail<void>(ErrorCode::start_failed, "the delivery bridge thread could not be created");
  }
  return Result<void>::success();
}

void DeliveryRuntime::bridge() {
  delivery::SpoolSignal& signal = output_->signal();
  std::uint64_t seen = signal.generation();
  while (!stopping_.load(std::memory_order_acquire)) {
    const std::uint64_t current = signal.wait_for(seen, options_.status_interval);
    if (current != seen) {
      seen = current;
      sender_->notify();
    }
    publish();
  }
}

void DeliveryRuntime::publish() {
  if (sender_ != nullptr) {
    output_->transport_board().publish(transport_state_of(sender_->status()));
  }
}

bool DeliveryRuntime::drain(std::chrono::milliseconds timeout) const {
  const auto deadline = std::chrono::steady_clock::now() + timeout;
  while (true) {
    const sender::SenderStatus status = sender_status();
    if (status.pending_records == 0 && status.in_flight == 0) {
      return true;
    }
    if (std::chrono::steady_clock::now() >= deadline) {
      return false;
    }
    std::this_thread::sleep_for(kDrainPoll);
  }
}

DrainOutcome DeliveryRuntime::drain_outcome(std::chrono::milliseconds timeout) {
  {
    const std::lock_guard lock(mutex_);
    if (sender_ == nullptr) {
      return DrainOutcome{DrainResult::not_configured, 0, 0};
    }
  }
  const bool drained = drain(timeout);
  const sender::SenderStatus status = sender_status();
  // Health reads the board, which the bridge thread refreshes every status_interval: publish now,
  // so that the stopped record's delivery counters are those of the drain's end.
  publish();
  DrainOutcome outcome;
  outcome.records_pending = status.pending_records;
  outcome.batches_acknowledged = status.durable_acks + status.settled_by_coverage;
  if (drained) {
    outcome.result = DrainResult::drained;
  } else if (status.state != sender::SenderState::streaming) {
    outcome.result = DrainResult::receiver_unavailable;
  } else {
    outcome.result = DrainResult::timeout;
  }
  return outcome;
}

std::function<std::optional<DrainOutcome>()> DeliveryRuntime::stop_drain_option(
    std::chrono::milliseconds timeout) {
  return [this, timeout]() -> std::optional<DrainOutcome> { return drain_outcome(timeout); };
}

void DeliveryRuntime::stop() {
  const std::lock_guard lock(mutex_);
  if (stopped_) {
    return;
  }
  stopped_ = true;
  stopping_.store(true, std::memory_order_release);
  if (bridge_.joinable()) {
    // Wakes the bridge's wait at once; an extra notification only makes the sender read the spool.
    output_->signal().notify();
    bridge_.join();
  }
  if (sender_ != nullptr) {
    sender_->stop(options_.stop_timeout);
    publish();
  }
}

Result<void> DeliveryRuntime::close() {
  stop();
  const std::lock_guard lock(mutex_);
  if (closed_) {
    return fail<void>(ErrorCode::invalid_state, "the delivery runtime is already closed");
  }
  closed_ = true;
  return output_->close();
}

sender::SenderStatus DeliveryRuntime::sender_status() const {
  const std::lock_guard lock(mutex_);
  if (sender_ == nullptr) {
    return sender::SenderStatus{};
  }
  return sender_->status();
}

sender::DeliverySamples DeliveryRuntime::delivery_samples() const {
  const std::lock_guard lock(mutex_);
  return sender_ == nullptr ? sender::DeliverySamples{} : sender_->delivery_samples();
}

spool::SpoolUsage DeliveryRuntime::spool_usage() const { return output_->spool().usage(); }

}  // namespace agentforge::sensor::collector
