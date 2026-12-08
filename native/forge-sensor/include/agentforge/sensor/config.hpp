#pragma once

#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/bounded_queue.hpp"
#include "agentforge/sensor/coverage_report.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

/// Sensor configuration (JSON) with strict validation.
///
/// Format "agentforge.sensor.config" 1.0 to 1.2, documented in native/forge-sensor/README.md.
/// 1.2 (Phase 1D) adds the optional pipeline keys "lifecycle_events" and "heartbeat_interval_ms"
/// and the optional workload registry keys "workload_class", "cgroup_path", "workspace_id" and
/// "run_id" (contract workload-registry.v1); in 1.2 an entry needs "cgroup_id" or "cgroup_path".
/// 1.1 (Phase 1C) adds the optional "collection" and "redaction_policy" sections; a document that
/// declares 1.0 must not contain them. Unknown keys, duplicate keys, wrong types and
/// out-of-range values are errors; a configuration is trusted only after it validates.
namespace agentforge::sensor {

inline constexpr std::string_view kConfigSchemaId = "agentforge.sensor.config";
inline constexpr std::size_t kMaxConfigBytes = std::size_t{64} * 1024;
inline constexpr std::size_t kMaxWorkloadMappings = 1024;
inline constexpr std::size_t kMaxAllowlistEntries = 1024;

enum class Profile : std::uint8_t { development, production };
inline constexpr std::array<std::string_view, 2> kProfileNames{"development", "production"};

/// Which source the configuration asks for. linux_ebpf arrives in Phase 1B.
enum class SourceSelection : std::uint8_t { mock, linux_ebpf };
inline constexpr std::array<std::string_view, 2> kSourceSelectionNames{"mock", "linux_ebpf"};

struct QueueConfig {
  std::size_t capacity{4096};
  OverflowPolicy overflow_policy{OverflowPolicy::drop_newest};
  std::chrono::milliseconds block_timeout{10};

  friend bool operator==(const QueueConfig&, const QueueConfig&) = default;
};

struct PipelineConfig {
  std::size_t poll_batch{64};
  std::chrono::milliseconds poll_timeout{50};
  std::size_t sink_batch{256};
  std::chrono::milliseconds drain_deadline{2000};
  std::chrono::milliseconds health_interval{1000};
  std::uint64_t initial_stream_epoch{1};
  /// 1.2 (Phase 1D): lifecycle events and heartbeats in the event stream. Off unless enabled.
  bool lifecycle_events{false};
  /// 1.2: heartbeat interval, 1 to 60 s.
  std::chrono::milliseconds heartbeat_interval{10'000};

  friend bool operator==(const PipelineConfig&, const PipelineConfig&) = default;
};

/// 1.1: which optional hook groups to load and how. The defaults are the Phase 1B behavior:
/// process events only.
struct CollectionConfig {
  HookGroupMode file{HookGroupMode::off};
  HookGroupMode network{HookGroupMode::off};
  FileOpenMode file_open_mode{FileOpenMode::all};

  friend bool operator==(const CollectionConfig&, const CollectionConfig&) = default;
};

struct SensorConfig {
  std::string config_version;
  std::string collector_id;
  Profile profile{Profile::development};
  SourceSelection source{SourceSelection::mock};
  QueueConfig queue;
  PipelineConfig pipeline;
  /// nullopt: no cgroup scope restriction beyond the source's own. A list: only these cgroups.
  std::optional<std::vector<CgroupId>> cgroup_allowlist;
  std::vector<WorkloadMapping> workloads;
  /// 1.1.
  CollectionConfig collection;
  /// 1.1: the path redaction policy; nullopt means redact_everything_policy(). An invalid policy
  /// is a configuration error, so a sensor never starts with one.
  std::optional<RedactionPolicy> redaction_policy;

  friend bool operator==(const SensorConfig&, const SensorConfig&) = default;
};

/// Stable codes; append only.
enum class ConfigErrorCode : std::uint8_t {
  io_error,
  too_large,
  malformed_json,
  duplicate_key,
  unknown_key,
  missing_key,
  invalid_type,
  out_of_range,
  invalid_value,
  policy_violation,
  internal_error,
};

inline constexpr std::array<std::string_view, 11> kConfigErrorCodeNames{
    "io_error",      "too_large",        "malformed_json", "duplicate_key",
    "unknown_key",   "missing_key",      "invalid_type",   "out_of_range",
    "invalid_value", "policy_violation", "internal_error"};

[[nodiscard]] std::string_view to_string(ConfigErrorCode code) noexcept;

struct ConfigError {
  /// Dotted path such as "queue.capacity" or "workloads[2].cgroup_id"; empty for the document.
  std::string path;
  ConfigErrorCode code{ConfigErrorCode::internal_error};
  std::string message;
};

using ConfigResult = Result<SensorConfig, std::vector<ConfigError>>;

/// Parses and validates a configuration document. Every error found is returned, in path order.
/// Policy: a production profile must not select the mock source (FR-SEN-003).
[[nodiscard]] ConfigResult parse_sensor_config(std::string_view text) noexcept;

/// Reads at most kMaxConfigBytes from `path`, then parse_sensor_config().
[[nodiscard]] ConfigResult load_sensor_config(const std::filesystem::path& path) noexcept;

using RedactionPolicyResult = Result<RedactionPolicy, std::vector<ConfigError>>;

/// Parses and validates a standalone redaction policy document
/// (packages/contracts/schemas/sensor/redaction-policy.v1.schema.json) under the same strict
/// rules as the configuration. Every error found is returned, in path order.
[[nodiscard]] RedactionPolicyResult parse_redaction_policy(std::string_view text) noexcept;

/// Reads at most kMaxConfigBytes from `path`, then parse_redaction_policy().
[[nodiscard]] RedactionPolicyResult load_redaction_policy(
    const std::filesystem::path& path) noexcept;

}  // namespace agentforge::sensor
