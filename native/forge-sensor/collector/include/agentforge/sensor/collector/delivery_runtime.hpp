#pragma once

// The collector's delivery composition (Phase 1D; ADR-0023 decisions 4, 5 and 12): one process
// holds the pipeline's delivery output (stream epochs, encrypted spool, SpoolSink) and the sender
// that drains the spool to the receiver over TLS 1.3 with mutual authentication.
//
//   pipeline -> LiveStreamSink -> SpoolSink -> spool -> Sender -> Connector (TLS) -> receiver
//                    |                          |          ^
//                    +-- set_live_stream -------|----------+
//                              SpoolSignal -> bridge thread -> Sender::notify()
//                              Sender::status() -> bridge thread -> TransportStateBoard -> health
//
// A run, in this order (a collector's main does exactly this):
//
//   open(config) -> pipeline_options(base) -> start() -> pipeline start ... pipeline stop
//   -> [drain(timeout)] -> stop() -> close()
//
// Every step fails closed: a collector configured for delivery whose TLS files, stream epoch store
// or spool cannot be opened does not start, and never falls back to another output. Nothing here
// changes the pipeline's queue, ring, collection policy or loss handling: the composition only
// connects parts that each keep their own accounting.

#include <atomic>
#include <chrono>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <thread>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/delivery/delivery_output.hpp"
#include "agentforge/sensor/delivery/transport_state.hpp"
#include "agentforge/sensor/delivery_metrics.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/pipeline.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/sender/sender.hpp"
#include "agentforge/sensor/sequence.hpp"
#include "agentforge/sensor/spool/file_system.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/thread_role.hpp"
#include "agentforge/sensor/tls/tls.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "agentforge/sensor/transport/batcher.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::collector {

/// Extended degraded reasons of the transport (health 1.3, an open set). Current conditions
/// clear when they end; the two marked sticky stay for the life of the sender.
///   receiver_unreachable       the last connect failed and no session is open
///   receiver_session_failed    the last session ended in a failure (connection, protocol, ERROR
///                              from the receiver, HELLO_ACK or heartbeat timeout, retryable
///                              rejection) and no session is open
///   receiver_version_mismatch  the receiver answered with another protocol version
///   receiver_limits_exceeded   the next record does not fit the receiver's announced limits
///   spool_settle_failed        a spool acknowledgment or quarantine failed and waits for a retry
///   batch_quarantined          sticky: the receiver rejected batches for good (transport loss)
///   spool_record_unsendable    sticky: spool records could not be turned into a BATCH
inline constexpr std::string_view kReceiverUnreachableReason = "receiver_unreachable";
inline constexpr std::string_view kReceiverSessionFailedReason = "receiver_session_failed";
inline constexpr std::string_view kReceiverVersionMismatchReason = "receiver_version_mismatch";
inline constexpr std::string_view kReceiverLimitsExceededReason = "receiver_limits_exceeded";
inline constexpr std::string_view kSpoolSettleFailedReason = "spool_settle_failed";
inline constexpr std::string_view kBatchQuarantinedReason = "batch_quarantined";
inline constexpr std::string_view kSpoolRecordUnsendableReason = "spool_record_unsendable";

/// Health's view of the sender:
///   batches_sent            BATCH frames written, resends included
///   batches_acked           ACKs with durable: true (accepted or duplicate), and records settled
///                           by the durable coverage of a HELLO_ACK
///   retries                 BATCHes rejected with a retryable reason (each is sent again after
///                           backoff); resends after a lost connection are in batches_sent only
///   reconnects              sessions that failed and were retried after backoff
///   oldest_unacked_age_ms   age of the oldest spool record not yet durably acknowledged, sent or
///                           not, so never below the age of the oldest batch in flight; nullopt
///                           when nothing is pending or the record's time is ahead of the clock.
///                           A record written before a reboot is timed in another monotonic
///                           domain: its age is wrong, as in the spool usage (DeliveryHealth)
///   ack_latency and end_to_end_latency  not measured by the sender: no samples
///   events_lost             events of quarantined batch records (transport loss)
[[nodiscard]] delivery::TransportState transport_state_of(const sender::SenderStatus& status);

/// The sender's options for a configuration with a delivery section: collector ID and
/// configuration version from the configuration, backoff, in-flight window and heartbeat from
/// `delivery`; one connect is bounded by connect_timeout plus handshake_timeout (the TCP
/// connection, then TLS), the HELLO_ACK wait by handshake_timeout. Fails with invalid_argument
/// without a delivery section.
[[nodiscard]] Result<sender::SenderOptions> sender_options_from(
    const SensorConfig& config, std::optional<std::string> binary_sha256);

/// The TLS client options of the delivery section.
[[nodiscard]] tls::ClientOptions tls_options_from(const DeliveryConfig& delivery);

/// An EventSink in front of another: reports each stream to a listener before the first call that
/// carries it (an event, or the stream's end) reaches the inner sink, then forwards every call
/// unchanged. The runtime's listener is Sender::set_live_stream, so the sender knows a new stream
/// is the live one before any record of it is in the spool. Thread-safe like SpoolSink: calls are
/// serialized by the caller (the pipeline's consumer, then stop()); the listener is set before the
/// pipeline starts.
class LiveStreamSink final : public EventSink {
 public:
  using Listener = std::function<void(const transport::StreamIdentity&)>;

  /// `stream_nonce` is the run's (DeliveryOutput::stream_nonce()): the streams reported carry it.
  LiveStreamSink(EventSink& inner, const transport::RandomId& stream_nonce) noexcept
      : inner_(inner), stream_nonce_(stream_nonce) {}

  /// Replaces the listener; an empty one reports nothing.
  void set_listener(Listener listener);

  [[nodiscard]] Result<SinkAck> submit(std::span<const NormalizedEvent> events) override;
  [[nodiscard]] Result<void> poll(Deadline deadline) override;
  [[nodiscard]] Result<void> seal(Deadline deadline) override;
  [[nodiscard]] Result<void> end_stream(const StreamKey& stream,
                                        std::uint64_t last_sequence) override;
  [[nodiscard]] Result<void> flush(Deadline deadline) override;

 private:
  /// Reports `identity` when it is not the last stream reported. Requires mutex_.
  void observe_locked(const transport::StreamIdentity& identity);

  EventSink& inner_;
  transport::RandomId stream_nonce_;
  std::mutex mutex_;
  Listener listener_;
  std::optional<transport::StreamIdentity> last_;
};

struct DeliveryRuntimeOptions {
  /// HELLO.binary_sha256: the digest of the running binary when known (64 lowercase hexadecimal
  /// characters).
  std::optional<std::string> binary_sha256;
  /// Real time stop() lets the sender wait for outstanding ACKs (0 or more).
  std::chrono::milliseconds stop_timeout{5'000};
  /// Period of the sender status publication to health, 1 ms to 10 s.
  std::chrono::milliseconds status_interval{250};
  /// Changes to the sender options derived from the configuration (tests use faster timings).
  std::function<void(sender::SenderOptions&)> adjust_sender;
  /// Measurement only (1D-P): called on the sender and bridge threads when they start.
  ThreadStartHook on_thread_start;
};

class DeliveryRuntime {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  // A non-owning bundle of collaborators; each must outlive the runtime.
  // NOLINTBEGIN(cppcoreguidelines-avoid-const-or-ref-data-members)
  struct Dependencies {
    spool::SpoolFileSystem& file_system;
    /// The pipeline's clock: batch ages, stream boot IDs and the sender's protocol deadlines.
    const Clock& clock;
    transport::BatchIdSource& ids;
    transport::RandomSource& random;
    /// The connection to the receiver; null: a TLS connector built from config.delivery.
    transport::Connector* connector{nullptr};
  };
  // NOLINTEND(cppcoreguidelines-avoid-const-or-ref-data-members)

  /// Checks the options and the sender options, loads the TLS files (when no connector is given),
  /// then opens the delivery output (stream epoch store, then spool, in config.spool->directory).
  /// The TLS files are checked first, so a bad certificate or key leaves the state directory
  /// untouched. Fails with invalid_argument for options out of range, a configuration without
  /// delivery output or a TLS file problem, and with the delivery output's error.
  [[nodiscard]] static Result<std::unique_ptr<DeliveryRuntime>> open(
      const SensorConfig& config, Dependencies dependencies, DeliveryRuntimeOptions options = {});

  DeliveryRuntime(ConstructionKey key, std::unique_ptr<delivery::DeliveryOutput> output,
                  std::unique_ptr<transport::Connector> owned_connector,
                  transport::Connector& connector, const Clock& clock,
                  transport::RandomSource& random, sender::SenderOptions sender_options,
                  DeliveryRuntimeOptions options);
  DeliveryRuntime(const DeliveryRuntime&) = delete;
  DeliveryRuntime& operator=(const DeliveryRuntime&) = delete;
  DeliveryRuntime(DeliveryRuntime&&) = delete;
  DeliveryRuntime& operator=(DeliveryRuntime&&) = delete;
  /// Stops (stop()) when still running. The delivery output is closed by close(), or released.
  ~DeliveryRuntime();

  /// The pipeline's options: DeliveryOutput::pipeline_options(base), which picks the run's stream
  /// epoch and adds the hook that reserves each epoch. Also creates the sender, whose first live
  /// stream is the pipeline's first: base.collector_id, the clock's boot ID and that epoch.
  /// base.collector_id must be the configuration's. Call once, before start(); fails with
  /// invalid_state otherwise, and with the output's or the sender's error.
  [[nodiscard]] Result<PipelineOptions> pipeline_options(PipelineOptions base);

  /// Starts the sender and the bridge thread. Call after pipeline_options() and before the
  /// pipeline starts. Fails with invalid_state when called out of order or twice, start_failed
  /// when a thread cannot be created.
  [[nodiscard]] Result<void> start();

  /// Waits (real time) until the spool holds nothing pending and nothing is in flight, or until
  /// `timeout` passed; true when drained. For bounded runs and tests, after the pipeline stopped: a
  /// collector that stops without draining sends the rest at its next start.
  [[nodiscard]] bool drain(std::chrono::milliseconds timeout) const;

  /// drain(timeout), then the outcome for health 1.4 `delivery.drain_outcome` (DEC-1D-122 D4):
  /// drained when nothing is pending, receiver_unavailable when records are pending and no session
  /// is open at the deadline, timeout when records are pending with a session open; not_configured
  /// before pipeline_options(). Publishes the sender's status to health before it returns. The
  /// pipeline calls it through PipelineOptions::stop_drain (see stop_drain_option()).
  [[nodiscard]] DrainOutcome drain_outcome(std::chrono::milliseconds timeout);

  /// A PipelineOptions::stop_drain that calls drain_outcome(timeout). The runtime must outlive the
  /// pipeline's stop().
  [[nodiscard]] std::function<std::optional<DrainOutcome>()> stop_drain_option(
      std::chrono::milliseconds timeout);

  /// Stops the bridge thread and the sender (outstanding ACKs are awaited for stop_timeout;
  /// unacknowledged records stay in the spool), then publishes the final status. Call after the
  /// pipeline stopped. Idempotent.
  void stop();

  /// stop(), then closes the delivery output: wakes every waiter and closes the spool. Once.
  [[nodiscard]] Result<void> close();

  /// The pipeline's sink.
  [[nodiscard]] EventSink& sink() noexcept { return live_sink_; }
  /// The pipeline's delivery metrics provider (SensorPipeline::Parts::delivery).
  [[nodiscard]] const DeliveryMetricsProvider& health() const noexcept { return output_->health(); }
  /// The sender's status; an idle status before pipeline_options().
  [[nodiscard]] sender::SenderStatus sender_status() const;
  /// Measurement only (1D-P): the sender's delivery samples (SenderOptions::delivery_samples, set
  /// through DeliveryRuntimeOptions::adjust_sender); none when that is 0, the default, or before
  /// pipeline_options(). Read after stop(), it holds every durable ACK of the run.
  [[nodiscard]] sender::DeliverySamples delivery_samples() const;
  /// The spool's usage (spool::Spool::usage()), from any thread, before or after close(): its
  /// counters are cumulative since the spool opened. Read after stop(), it holds every durable
  /// acknowledgment and quarantine of the run, among them the commit-state counters (P-d, I-3,
  /// DC-SEN-026), which nothing else exports.
  [[nodiscard]] spool::SpoolUsage spool_usage() const;
  /// The run's stream nonce (DeliveryOutput::stream_nonce(); DC-SEN-034).
  [[nodiscard]] const transport::RandomId& stream_nonce() const noexcept {
    return output_->stream_nonce();
  }
  [[nodiscard]] delivery::DeliveryOutput& output() noexcept { return *output_; }

 private:
  void bridge();
  void publish();

  // Declaration order is construction order; destruction runs backwards, so the sender goes
  // before the sink, the connector and the output it uses.
  std::unique_ptr<delivery::DeliveryOutput> output_;
  std::unique_ptr<transport::Connector> owned_connector_;
  transport::Connector& connector_;
  const Clock& clock_;
  transport::RandomSource& random_;
  sender::SenderOptions sender_options_;
  DeliveryRuntimeOptions options_;
  LiveStreamSink live_sink_;
  std::unique_ptr<sender::Sender> sender_;

  // Guards the run state below (start(), stop(), close() from one controlling thread, but
  // sender_status() and drain() from any).
  mutable std::mutex mutex_;
  bool started_{false};
  bool stopped_{false};
  bool closed_{false};
  std::atomic<bool> stopping_{false};
  std::thread bridge_;
};

}  // namespace agentforge::sensor::collector
