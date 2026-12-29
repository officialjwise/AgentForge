#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/bounded_queue.hpp"
#include "agentforge/sensor/delivery_metrics.hpp"
#include "agentforge/sensor/error.hpp"
#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/lifecycle.hpp"
#include "agentforge/sensor/wire/parser.hpp"

/// Sensor health contract v1 (draft; Phase 1D finalizes the transport fields).
///
/// Mirrors packages/contracts/schemas/sensor/health.v1.schema.json. A health snapshot reports
/// what the sensor observes, what it cannot observe and every loss it counted, so that no loss is
/// silent.
namespace agentforge::sensor {

inline constexpr std::string_view kHealthSchemaId = "agentforge.sensor.health";
inline constexpr std::uint32_t kHealthSchemaMajor = 1;
/// 1.1 (Phase 1B) adds kernel_counters; a 1.1 writer always sends it, null when not applicable.
/// 1.2 (Phase 1C) adds kernel_groups and coverage (both null when not applicable),
/// counters.normalizer.dropped_by_policy and the invalid_field_value key of rejected_by_code; a
/// 1.2 writer always sends each.
/// 1.3 (Phase 1D) adds attach_attempted, loss (per stage), spool and delivery (null without a
/// spool or transport), extended_degraded_reasons, binary_digest, kernel_release, architecture,
/// profile and counters.lifecycle; a 1.3 writer always sends each.
/// 1.4 (DEC-1D-122, DEC-1D-123) adds the hook members attachment_result, current_state,
/// monitoring_active and detach_reason, delivery.drain_outcome and spool.previous_run_unclean; a
/// 1.4 writer always sends each. From 1.4 the stopped record follows the delivery drain
/// (PipelineOptions::stop_drain), and a record whose only reason is transport_not_started reads
/// starting, not degraded (D5).
inline constexpr std::uint32_t kHealthSchemaMinor = 4;

enum class HealthState : std::uint8_t { starting, running, degraded, stopping, stopped, failed };

inline constexpr std::array<std::string_view, 6> kHealthStateNames{
    "starting", "running", "degraded", "stopping", "stopped", "failed"};

/// Why a sensor is degraded. Several may hold at once; listed in declaration order.
enum class DegradedReason : std::uint8_t {
  /// A hook is not attached (unsupported, failed or not attempted).
  hook_unavailable,
  /// The source reported records it lost before delivery.
  source_loss,
  /// Records were rejected by the source or the parser.
  malformed_records,
  /// Records could not be normalized.
  normalization_failures,
  /// The queue discarded events.
  queue_overflow,
  /// The sink rejected events or failed.
  sink_failures,
  /// Events were still queued when the drain deadline passed.
  undrained_at_shutdown,
  /// The stream used up its sequence numbers.
  sequence_exhausted,
};

inline constexpr std::array<std::string_view, 8> kDegradedReasonNames{
    "hook_unavailable", "source_loss",   "malformed_records",     "normalization_failures",
    "queue_overflow",   "sink_failures", "undrained_at_shutdown", "sequence_exhausted"};

[[nodiscard]] std::string_view to_string(HealthState state) noexcept;
[[nodiscard]] std::string_view to_string(DegradedReason reason) noexcept;

struct ParserCounters {
  std::uint64_t accepted{0};
  std::uint64_t rejected{0};
  /// Rejections per wire::ParseErrorCode, in declaration order.
  std::array<std::uint64_t, wire::kParseErrorCodeNames.size()> rejected_by_code{};

  friend bool operator==(const ParserCounters&, const ParserCounters&) = default;
};

struct NormalizerCounters {
  std::uint64_t normalized{0};
  /// Out of scope (resolver): not collected by design, not loss.
  std::uint64_t filtered{0};
  std::uint64_t failed{0};
  /// 1.2: not emitted because the redaction policy says drop_event. Not collected by policy, not
  /// loss.
  std::uint64_t dropped_by_policy{0};

  friend bool operator==(const NormalizerCounters&, const NormalizerCounters&) = default;
};

struct SinkCounters {
  std::uint64_t submitted{0};
  std::uint64_t accepted{0};
  /// Submitted but not accepted, including every event of a failed submission.
  std::uint64_t rejected{0};
  std::uint64_t failed_submissions{0};
  std::uint64_t failed_flushes{0};

  friend bool operator==(const SinkCounters&, const SinkCounters&) = default;
};

/// Counters for one pipeline run (one stream epoch), plus totals that reconcile:
///   source.received = parser.rejected + parser.accepted
///   parser.accepted = normalizer.filtered + normalizer.dropped_by_policy + normalizer.failed
///                     + normalizer.normalized
///   normalizer.normalized = sequenced + sequence_exhausted_drops
///   sequenced = queue.pushed + queue.dropped_newest + queue.block_timeouts + queue.rejected_closed
///   queue.pushed = queue.popped + queue.dropped_oldest + queue.cleared + queue.depth
///   queue.popped = sink.submitted
/// With lifecycle events (1.3), which are sequenced and queued like data events, the third line
/// reads normalizer.normalized + lifecycle_generated = sequenced + sequence_exhausted_drops; with
/// lifecycle events off lifecycle_generated is 0 and every line above holds unchanged.
struct StageCounters {
  SourceCounters source;
  ParserCounters parser;
  NormalizerCounters normalizer;
  std::uint64_t sequenced{0};
  std::uint64_t sequence_exhausted_drops{0};
  QueueCounters queue;
  SinkCounters sink;
  std::uint64_t source_poll_errors{0};
  /// 1.3: lifecycle records the pipeline generated (each then sequenced or counted in
  /// sequence_exhausted_drops).
  std::uint64_t lifecycle_generated{0};

  friend bool operator==(const StageCounters&, const StageCounters&) = default;
};

/// Cumulative per-batch stage timings (DC-SEN-023), measured with std::chrono::steady_clock once
/// per batch, never per event, so the measurement does not dominate what it measures. Each time
/// covers the whole batch: poll_wait the source poll (including the wait for records), parse the
/// wire parser, normalize the normalizer (including redaction and workload attribution), sequence
/// the sequence numbering, queue_push the queue pushes; sink_submit the sink call (including
/// output formatting).
struct PipelineProfile {
  std::uint64_t producer_batches{0};
  std::uint64_t producer_records{0};
  std::uint64_t poll_wait_ns{0};
  std::uint64_t parse_ns{0};
  std::uint64_t normalize_ns{0};
  std::uint64_t sequence_ns{0};
  std::uint64_t queue_push_ns{0};
  std::uint64_t consumer_batches{0};
  std::uint64_t consumer_events{0};
  std::uint64_t sink_submit_ns{0};

  friend bool operator==(const PipelineProfile&, const PipelineProfile&) = default;
};

struct HealthSnapshot {
  std::string collector_id;
  BootId boot_id;
  std::uint64_t stream_epoch{0};
  SourceKind source_kind{SourceKind::synthetic_fixture};
  HealthState state{HealthState::starting};
  std::vector<DegradedReason> degraded_reasons;
  std::vector<HookReport> hooks;
  StageCounters counters;
  /// Last sequence number assigned in this epoch, or nullopt before the first.
  std::optional<std::uint64_t> last_sequence;
  /// Last sequence number of the previous epoch of this pipeline, or nullopt.
  std::optional<std::uint64_t> previous_epoch_last_sequence;
  std::optional<std::string> config_version;
  /// Monotonic nanoseconds since the run started (clock domain of the sensor clock).
  std::uint64_t uptime_ns{0};
  /// Set when the state is failed.
  std::optional<Error> error;
  /// 1.1: the source's kernel-side counters since its last start; nullopt for sources without a
  /// kernel part. Not part of the stage reconciliation above.
  std::optional<KernelCounters> kernel_counters;
  /// 1.2: kernel-side counters of the file and network hook groups; nullopt for sources without
  /// them.
  std::optional<KernelGroupCounters> kernel_groups;
  /// 1.2: what the source observes and does not observe; nullopt for sources that do not report
  /// coverage.
  std::optional<CoverageReport> coverage;
  /// 1.3 (DEC-1C-04): false only in the report written while starting, before the source was
  /// asked to attach its hooks. Hooks that are not_attempted then do not make hook_unavailable.
  bool attach_attempted{true};
  /// 1.3: cumulative loss per stage (see LossByStage).
  LossByStage loss;
  /// 1.3: spool usage and delivery metrics from the DeliveryMetricsProvider; nullopt (null)
  /// without a spool or transport.
  std::optional<SpoolUsage> spool;
  std::optional<DeliveryMetrics> delivery;
  /// 1.3: spool and transport degradation names (an open set); any of them makes a running
  /// sensor degraded, like degraded_reasons.
  std::vector<std::string> extended_degraded_reasons;
  /// 1.3: the binary digest, kernel release and architecture of the running sensor.
  SensorBuildInfo build;
  /// 1.3: per-batch stage timings; nullopt before the pipeline ran.
  std::optional<PipelineProfile> profile;

  friend bool operator==(const HealthSnapshot&, const HealthSnapshot&) = default;
};

/// Per-stage loss of a snapshot from its counters, kernel counters and kernel groups (spool and
/// transport stay nullopt: the DeliveryMetricsProvider supplies them). LossByStage documents each
/// sum.
[[nodiscard]] LossByStage loss_by_stage(const HealthSnapshot& snapshot);

/// Contract JSON of a snapshot as one line, without the trailing newline; deterministic.
[[nodiscard]] std::string to_json_line(const HealthSnapshot& snapshot);

}  // namespace agentforge::sensor
