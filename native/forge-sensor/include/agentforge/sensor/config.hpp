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
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

/// Sensor configuration (JSON) with strict validation.
///
/// Format "agentforge.sensor.config" 1.0, documented in native/forge-sensor/README.md. Unknown
/// keys, duplicate keys, wrong types and out-of-range values are errors; a configuration is
/// trusted only after it validates.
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

  friend bool operator==(const PipelineConfig&, const PipelineConfig&) = default;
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

}  // namespace agentforge::sensor
