#pragma once

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#include "agentforge/sensor/bounded_queue.hpp"
#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/delivery_metrics.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/lifecycle.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/sequence.hpp"
#include "agentforge/sensor/thread_role.hpp"

namespace agentforge::sensor {

/// DC-SEN-036: extended degraded reason (health 1.3) when the drain before the stop record missed
/// the drain deadline, so the run wrote no sensor_stop.
inline constexpr std::string_view kStopDrainTimeoutReason = "stop_drain_timeout";

/// The extended reason of a delivery whose transport has not started yet (the delivery library's
/// delivery::kTransportNotStartedReason, which must equal it). Health 1.4 (DEC-1D-122 D5): while it
/// is a running sensor's only reason, the state reads starting, not degraded; any other reason
/// makes the sensor degraded.
inline constexpr std::string_view kTransportNotStartedReason = "transport_not_started";

struct PipelineOptions {
  std::string collector_id;
  std::optional<std::string> config_version;
  std::uint64_t initial_stream_epoch{1};
  QueueConfig queue;
  std::size_t poll_batch{64};
  std::chrono::milliseconds poll_timeout{50};
  std::size_t sink_batch{256};
  std::chrono::milliseconds drain_deadline{2000};
  std::chrono::milliseconds health_interval{1000};
  SourceStartOptions source_options;
  /// Phase 1D: lifecycle events and heartbeats in the event stream (configuration 1.2
  /// pipeline.lifecycle_events). Off by default: a pipeline without them emits exactly the
  /// Phase 1C stream.
  bool lifecycle_events{false};
  /// Phase 1D: heartbeat period, 1 to 60 seconds (pipeline.heartbeat_interval_ms).
  std::chrono::milliseconds heartbeat_interval{10'000};
  /// Phase 1D: binary digest, kernel release and architecture, written in sensor_start,
  /// config_loaded and health. Supplied by the caller (on Linux sha256_file("/proc/self/exe")
  /// and uname); unknown members stay nullopt.
  SensorBuildInfo build;
  /// Phase 1D (S-8): called with a stream epoch before anything is emitted under it (at start(),
  /// at a restart and when the boot ID changes during a run), so that the caller can make it
  /// durable; the delivery library's StreamEpochStore::reserve does. A failure stops the pipeline
  /// rather than emit under an epoch that a later run could repeat: start() fails and a retry
  /// uses the same epoch, or the run ends with the error in health. Empty (the default): no call.
  std::function<Result<void>(std::uint64_t epoch)> reserve_stream_epoch;
  /// Health 1.4 (DEC-1D-122 D4): called once by stop(), after the sink is flushed and before the
  /// stopped record, to drain the delivery (the collector's DeliveryRuntime::drain_outcome). Its
  /// outcome goes in the stopped record's delivery.drain_outcome, so that the last health record
  /// describes the run after the drain. It must return within its own bounded timeout. A start()
  /// that fails does not call it (nothing was delivered). Empty (the default): no call, and
  /// drain_outcome stays null.
  std::function<std::optional<DrainOutcome>()> stop_drain;
  /// Measurement only (1D-P): called on the consumer and producer threads when they start.
  ThreadStartHook on_thread_start;

  /// Options from a validated configuration.
  [[nodiscard]] static PipelineOptions from_config(const SensorConfig& config);
};

/// Composes source, parser, normalizer, sequencer, bounded queue and sink.
///
/// Threads: a producer polls the source, parses, normalizes (the resolver filters scope), assigns
/// sequence numbers and pushes into the queue, one stage over the whole polled batch at a time
/// (so that each stage is timed once per batch, health `profile`); a consumer pops batches and
/// submits them to the sink. With lifecycle events on, the producer also writes sensor_start and
/// config_loaded when it starts, a heartbeat (with hook_status_change and loss_marker records for
/// what changed since the previous one) every heartbeat_interval, and sensor_stop when it ends,
/// all sequenced in the same stream. Before sensor_stop (DC-SEN-036) the producer has the consumer
/// submit every queued event and seal the sink (EventSink::seal), within drain_deadline, so that
/// the stop record's loss is final for every event before it; if that misses the deadline, the run
/// writes no stop record and health reports stop_drain_timeout. Stopping takes at most two drain
/// deadlines (before and after the stop record) plus the sink's own calls. Sequence numbers are
/// assigned before the queue, so an event the queue discards leaves a visible gap; filtered and
/// malformed records never consume a number.
///
/// Every component is owned by the caller and must outlive the pipeline. start() and stop() are
/// called from one controlling thread; snapshot() is safe from any thread.
class SensorPipeline {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  // A non-owning bundle of the collaborators; each must outlive the pipeline.
  // NOLINTBEGIN(cppcoreguidelines-avoid-const-or-ref-data-members)
  struct Parts {
    EventSource& source;
    Normalizer& normalizer;
    EventSink& sink;
    const Clock& clock;
    HealthReporter& reporter;
    /// Phase 1D: spool and transport metrics for health and heartbeats; null without them.
    const DeliveryMetricsProvider* delivery{nullptr};
  };
  // NOLINTEND(cppcoreguidelines-avoid-const-or-ref-data-members)

  /// Validates the options (collector ID, batch sizes, queue settings).
  [[nodiscard]] static Result<std::unique_ptr<SensorPipeline>> create(PipelineOptions options,
                                                                      Parts parts);

  SensorPipeline(ConstructionKey key, PipelineOptions options, Parts parts,
                 std::unique_ptr<BoundedQueue<NormalizedEvent>> queue);
  SensorPipeline(const SensorPipeline&) = delete;
  SensorPipeline& operator=(const SensorPipeline&) = delete;
  SensorPipeline(SensorPipeline&&) = delete;
  SensorPipeline& operator=(SensorPipeline&&) = delete;
  /// Stops (with the drain deadline) if running.
  ~SensorPipeline();

  /// Starts the source and both threads. The first run uses initial_stream_epoch; every restart
  /// after stop() uses the next epoch and restarts sequence numbers at 1. If the source fails to
  /// start, the state becomes failed, no thread starts and no event is emitted.
  [[nodiscard]] Result<void> start();

  /// Stops the source, drains the queue until the drain deadline, flushes the sink and reports the
  /// final snapshot. Events still queued at the deadline are counted as cleared (undrained).
  /// Idempotent and never throws.
  void stop() noexcept;

  /// For finite sources: waits until the source is exhausted and every queued event has been
  /// submitted, or until `timeout`. Returns true when idle.
  [[nodiscard]] bool wait_until_idle(std::chrono::milliseconds timeout);

  [[nodiscard]] HealthSnapshot snapshot() const;

  /// Health reports that could not be built (allocation failure) and were therefore not sent.
  [[nodiscard]] std::uint64_t lost_reports() const noexcept { return lost_reports_.load(); }

 private:
  enum class RunState : std::uint8_t { idle, running, stopped, failed };

  // Per-batch staging of the producer, allocated once per run (poll_batch entries).
  struct Staging {
    std::vector<std::optional<wire::ParsedEvent>> parsed;
    std::vector<std::optional<NormalizedEvent>> normalized;
  };
  // Spool and transport loss as a DeliveryMetricsProvider reports it (Phase 1D).
  struct DeliveryLoss {
    std::optional<std::uint64_t> spool;
    std::optional<std::uint64_t> transport;
  };
  // What the producer reported in its last lifecycle records.
  struct LifecycleState {
    std::vector<HookReport> hooks;
    LossByStage loss;
  };

  void produce();
  // Starts the stream of a new boot ID (producer thread). False, with failure_ set, when epochs
  // are exhausted or the reservation hook failed: the run then ends.
  [[nodiscard]] bool begin_boot_stream(const BootId& boot, NormalizationContext& context);
  [[nodiscard]] DeliveryLoss delivery_loss() const;
  void consume();
  void process_batch(std::span<const RawRecord> records, Staging& staging,
                     const NormalizationContext& context);
  void sequence_and_push(NormalizedEvent event);
  void emit_lifecycle(LifecycleDetail detail, const NormalizationContext& context);
  void emit_start(const NormalizationContext& context, LifecycleState& state);
  void emit_changes(const HealthSnapshot& snapshot, const NormalizationContext& context,
                    LifecycleState& state);
  void emit_heartbeat(LifecycleType type, const NormalizationContext& context,
                      LifecycleState& state);
  // DC-SEN-036 (producer thread): asks the consumer to submit every queued event and seal the sink,
  // and waits for it until the drain deadline. False when the deadline passed first.
  [[nodiscard]] bool seal_before_stop();
  // DC-SEN-036 (consumer thread): seals the sink once the producer asked and the queue is empty.
  void seal_if_requested(bool& sealed);
  [[nodiscard]] HealthSnapshot build_snapshot(HealthState state) const;
  void report(HealthState state) noexcept;
  [[nodiscard]] HealthState current_health_state() const;

  PipelineOptions options_;
  Parts parts_;
  std::unique_ptr<BoundedQueue<NormalizedEvent>> queue_;

  // Guarded by mutex_.
  mutable std::mutex mutex_;
  std::condition_variable idle_changed_;
  RunState run_state_{RunState::idle};
  HealthState health_state_{HealthState::starting};
  std::optional<StreamSequencer> sequencer_;
  StreamKey stream_;
  std::optional<std::uint64_t> previous_epoch_last_sequence_;
  std::optional<Error> failure_;
  std::uint64_t run_started_monotonic_ns_{0};
  // DEC-1C-04: false while the starting report is written, before the source attaches hooks.
  bool attach_attempted_{false};
  bool producer_done_{false};
  std::optional<std::chrono::steady_clock::time_point> drain_deadline_;
  // DC-SEN-036: the consumer sealed the sink for the stop record; the producer's drain before the
  // stop record missed its deadline, so the run wrote no stop record.
  bool sealed_{false};
  bool stop_drain_timed_out_{false};
  // Health 1.4 (D4): the outcome of PipelineOptions::stop_drain, written in the stopped record.
  std::optional<DrainOutcome> drain_outcome_;
  std::atomic<bool> seal_requested_{false};
  // Last sequence number of the current stream (0: none yet); written by the producer.
  std::atomic<std::uint64_t> last_sequence_{0};

  // Written by the producer or consumer, read by snapshot(): relaxed atomics, because each
  // counter is independent and snapshots need no ordering between counters.
  struct AtomicCounters {
    std::atomic<std::uint64_t> parser_accepted{0};
    std::atomic<std::uint64_t> parser_rejected{0};
    std::array<std::atomic<std::uint64_t>, wire::kParseErrorCodeNames.size()> rejected_by_code{};
    std::atomic<std::uint64_t> filtered{0};
    std::atomic<std::uint64_t> normalize_failed{0};
    std::atomic<std::uint64_t> dropped_by_policy{0};
    std::atomic<std::uint64_t> normalized{0};
    std::atomic<std::uint64_t> sequenced{0};
    std::atomic<std::uint64_t> sequence_exhausted_drops{0};
    std::atomic<std::uint64_t> sink_submitted{0};
    std::atomic<std::uint64_t> sink_accepted{0};
    std::atomic<std::uint64_t> sink_rejected{0};
    std::atomic<std::uint64_t> sink_failed_submissions{0};
    std::atomic<std::uint64_t> sink_failed_flushes{0};
    std::atomic<std::uint64_t> source_poll_errors{0};
    std::atomic<std::uint64_t> lifecycle_generated{0};
    // Per-batch stage timings (steady_clock nanoseconds), health `profile`.
    std::atomic<std::uint64_t> producer_batches{0};
    std::atomic<std::uint64_t> producer_records{0};
    std::atomic<std::uint64_t> poll_wait_ns{0};
    std::atomic<std::uint64_t> parse_ns{0};
    std::atomic<std::uint64_t> normalize_ns{0};
    std::atomic<std::uint64_t> sequence_ns{0};
    std::atomic<std::uint64_t> queue_push_ns{0};
    std::atomic<std::uint64_t> consumer_batches{0};
    std::atomic<std::uint64_t> consumer_events{0};
    std::atomic<std::uint64_t> sink_submit_ns{0};
  };
  std::unique_ptr<AtomicCounters> counters_;
  QueueCounters queue_baseline_;
  SourceCounters source_baseline_;
  // Phase 1D: the delivery provider's cumulative spool and transport loss when this run started.
  // Health reports the increase since then, like the per-run counters above. Guarded by mutex_.
  DeliveryLoss delivery_baseline_;

  // Stop requests for the two threads; std::thread rather than std::jthread, which LLVM 18's
  // libc++ offers only as an experimental library.
  std::atomic<bool> stop_producer_{false};
  std::atomic<bool> stop_consumer_{false};
  // Reports that could not be built (allocation failure); never reset.
  std::atomic<std::uint64_t> lost_reports_{0};
  std::thread producer_;
  std::thread consumer_;
};

}  // namespace agentforge::sensor
