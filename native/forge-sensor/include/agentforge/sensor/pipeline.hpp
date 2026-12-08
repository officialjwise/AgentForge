#pragma once

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include "agentforge/sensor/bounded_queue.hpp"
#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/health_reporter.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/sequence.hpp"

namespace agentforge::sensor {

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

  /// Options from a validated configuration.
  [[nodiscard]] static PipelineOptions from_config(const SensorConfig& config);
};

/// Composes source, parser, normalizer, sequencer, bounded queue and sink.
///
/// Threads: a producer polls the source, parses, normalizes (the resolver filters scope), assigns
/// sequence numbers and pushes into the queue; a consumer pops batches and submits them to the
/// sink. Sequence numbers are assigned before the queue, so an event the queue discards leaves a
/// visible gap; filtered and malformed records never consume a number.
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

  void produce();
  void consume();
  void handle_record(const RawRecord& record, const NormalizationContext& context);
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
  bool producer_done_{false};
  std::optional<std::chrono::steady_clock::time_point> drain_deadline_;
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
  };
  std::unique_ptr<AtomicCounters> counters_;
  QueueCounters queue_baseline_;
  SourceCounters source_baseline_;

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
