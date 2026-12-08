#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/event_source.hpp"

/// Sensor lifecycle events and heartbeats (Phase 1D), contract
/// packages/contracts/schemas/sensor/lifecycle-event.v1.schema.json.
///
/// Lifecycle records are sequenced in the same stream as the data events, so a reader sees start,
/// configuration, hook changes, loss and liveness in order with the events, and a missing
/// heartbeat or a sequence gap is visible. They describe the sensor, never a workload: no process,
/// path or address is written.
namespace agentforge::sensor {

inline constexpr std::string_view kLifecycleEventSchemaId = "agentforge.sensor.lifecycle_event";
inline constexpr std::string_view kLifecycleEventSchemaVersion = "1.0";

enum class LifecycleType : std::uint8_t {
  sensor_start,
  sensor_stop,
  hook_status_change,
  config_loaded,
  loss_marker,
  heartbeat,
};
inline constexpr std::array<std::string_view, 6> kLifecycleTypeNames{
    "sensor_start",  "sensor_stop", "hook_status_change",
    "config_loaded", "loss_marker", "heartbeat"};

/// Where a loss happened, from the kernel to the receiver.
enum class LossStage : std::uint8_t { kernel, staging, pipeline, spool, transport };
inline constexpr std::array<std::string_view, 5> kLossStageNames{"kernel", "staging", "pipeline",
                                                                 "spool", "transport"};

[[nodiscard]] std::string_view to_string(LifecycleType type) noexcept;
[[nodiscard]] std::string_view to_string(LossStage stage) noexcept;

/// Cumulative loss per stage since the sensor started this stream (health 1.3 `loss`, heartbeat
/// `loss`). nullopt: the stage does not exist in this sensor (no kernel part, no spool, no
/// transport).
///   kernel    = rb_reserve_failed of the process group plus the file and network groups
///   staging   = records the source lost between the kernel and the pipeline (dropped_at_source)
///   pipeline  = parser.rejected + normalizer.failed + sequence_exhausted_drops
///               + queue.dropped_newest + queue.dropped_oldest + queue.block_timeouts
///               + queue.rejected_closed + queue.cleared + sink.rejected
///   spool, transport: reported by the DeliveryMetricsProvider.
/// Filtered and policy-dropped events are not collected by design and are not loss.
struct LossByStage {
  std::optional<std::uint64_t> kernel;
  std::uint64_t staging{0};
  std::uint64_t pipeline{0};
  std::optional<std::uint64_t> spool;
  std::optional<std::uint64_t> transport;

  [[nodiscard]] std::optional<std::uint64_t> at(LossStage stage) const noexcept;

  friend bool operator==(const LossByStage&, const LossByStage&) = default;
};

/// What identifies the running sensor build and host (sensor_start, config_loaded, health 1.3).
struct SensorBuildInfo {
  /// "sha256:<64 hex>" of the sensor binary (sha256_file), or nullopt when unknown.
  std::optional<std::string> binary_digest;
  /// Kernel release (uname -r on Linux), or nullopt when unknown or not applicable.
  std::optional<std::string> kernel_release;
  /// Machine architecture (uname -m on Linux, for example aarch64), or nullopt when unknown.
  std::optional<std::string> architecture;

  friend bool operator==(const SensorBuildInfo&, const SensorBuildInfo&) = default;
};

struct HookStatusChange {
  std::string hook;
  HookStatus previous{HookStatus::not_attempted};
  HookStatus status{HookStatus::not_attempted};

  friend bool operator==(const HookStatusChange&, const HookStatusChange&) = default;
};

/// A counted loss. A sequence range when the lost sequence numbers are known, otherwise a count;
/// the reason is a snake_case name (an open set, for example ring_buffer_full).
struct LossMarker {
  LossStage stage{LossStage::pipeline};
  std::optional<std::uint64_t> from_sequence;
  std::optional<std::uint64_t> to_sequence;
  std::optional<std::uint64_t> count;
  std::string reason;

  friend bool operator==(const LossMarker&, const LossMarker&) = default;
};

/// The lifecycle part of a NormalizedEvent. Members that do not apply to the type are empty and
/// written as null:
///   sensor_start: build, hooks           config_loaded: build
///   hook_status_change: hook_change      loss_marker: loss_marker
///   heartbeat, sensor_stop: loss, uptime_ns
struct LifecycleDetail {
  LifecycleType type{LifecycleType::heartbeat};
  std::optional<SensorBuildInfo> build;
  std::optional<std::vector<HookReport>> hooks;
  std::optional<HookStatusChange> hook_change;
  std::optional<LossMarker> loss_marker;
  std::optional<LossByStage> loss;
  std::optional<std::uint64_t> uptime_ns;

  friend bool operator==(const LifecycleDetail&, const LifecycleDetail&) = default;
};

/// True for a snake_case reason or extended degraded reason: [a-z][a-z0-9_]{0,63}.
[[nodiscard]] bool is_reason_name(std::string_view text) noexcept;

/// True for a kernel release or architecture name the contracts accept: 1 to 128 characters of
/// [A-Za-z0-9._+~-] (uname -r and uname -m output).
[[nodiscard]] bool is_build_token(std::string_view text) noexcept;

/// True when every present member of `info` has the form the contracts require: binary_digest
/// "sha256:<64 lowercase hex>", kernel_release and architecture build tokens.
[[nodiscard]] bool is_valid_build_info(const SensorBuildInfo& info) noexcept;

}  // namespace agentforge::sensor
