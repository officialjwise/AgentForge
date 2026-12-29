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
/// Format "agentforge.sensor.config" 1.0 to 1.3, documented in native/forge-sensor/README.md.
/// 1.3 (Phase 1D) adds the optional "spool" and "delivery" sections, the opt-in delivery output:
/// both or neither (without them the sensor has no delivery output).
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

/// 1.3 (Phase 1D): when the spool makes an appended batch durable (fsync).
enum class SpoolSyncMode : std::uint8_t {
  /// Before the append returns (default).
  every_batch,
  /// When sync_interval has passed since the last fsync, and at flush and close: a crash can lose
  /// what was appended since. Not allowed with the production profile.
  interval,
};
inline constexpr std::array<std::string_view, 2> kSpoolSyncModeNames{"every_batch", "interval"};

/// 1.3: the durable spool of the delivery output (native/forge-sensor/spool). The delivery
/// library maps it to the spool's options; records are always encrypted. The defaults are the
/// spool library's and are proposals until the Phase 1D review.
struct SpoolConfig {
  /// Absolute path of the collector state directory: spool segments, spool key, commit state and
  /// stream epoch. Created with mode 0700 when missing; it must belong to the sensor's user.
  std::string directory;
  /// Bound of all segment files together; at least segment_bytes + 24576 (two loss-marker slots
  /// rounded to 8192, plus the 16384-byte terminal reserve; src/config.cpp kBudgetMarginBytes).
  std::uint64_t budget_bytes{std::uint64_t{64} * 1024 * 1024};
  /// Bound of one segment file, at most 64 MiB; at least max_payload_bytes + 4096.
  std::uint64_t segment_bytes{std::uint64_t{4} * 1024 * 1024};
  /// Largest batch payload the spool stores, 4096 bytes to 16 MiB; at least
  /// delivery.batch_max_bytes.
  std::uint64_t max_payload_bytes{std::uint64_t{1024} * 1024};
  SpoolSyncMode sync_mode{SpoolSyncMode::every_batch};
  /// Interval of SpoolSyncMode::interval; may be set only with that mode.
  std::chrono::milliseconds sync_interval{1000};
  /// Bound of the copies of unauthenticated records kept in the quarantine directory.
  std::uint64_t max_quarantine_bytes{std::uint64_t{1024} * 1024};

  friend bool operator==(const SpoolConfig&, const SpoolConfig&) = default;
};

/// 1.3: delivery of spooled batches to one receiver over TLS 1.3 with mutual authentication
/// (ADR-0023; protocol packages/contracts/transport/sensor-transport-v1.md). Batches are formed
/// before any session and never change afterwards, so the batch limits must not exceed the limits
/// the receiver announces. The defaults are proposals until the Phase 1D review.
struct DeliveryConfig {
  /// Receiver host name or IP address literal.
  std::string host;
  std::uint16_t port{0};
  /// The name the receiver's certificate must carry.
  std::string server_name;
  /// Absolute paths of the CA certificate that issued the receiver's certificate, and of the
  /// collector's certificate and private key.
  std::string ca_file;
  std::string cert_file;
  std::string key_file;
  /// Batch limits: 1 to 100000 events; 4096 to 1048575 bytes of BATCH payload (at most
  /// spool.max_payload_bytes); the age at which an open batch is closed, 1 ms to 60 s.
  std::uint32_t batch_max_events{1000};
  std::uint32_t batch_max_bytes{512U * 1024U};
  std::chrono::milliseconds batch_max_delay{200};
  /// BATCHes sent and not yet acknowledged, at most (1 to 1024).
  std::uint32_t in_flight_window{16};
  /// Reconnect backoff with full jitter: base and cap 1 ms to 24 h with base <= cap, integer
  /// factor 1 to 10.
  std::chrono::milliseconds backoff_base{500};
  std::uint32_t backoff_factor{2};
  std::chrono::milliseconds backoff_cap{30'000};
  /// TCP connection and TLS plus HELLO handshake timeouts, 100 ms to 5 minutes.
  std::chrono::milliseconds connect_timeout{5'000};
  std::chrono::milliseconds handshake_timeout{5'000};
  /// Longest idle time between the frames the collector sends, 1 to 60 s. The interval the
  /// receiver announces in HELLO_ACK applies when it is shorter (protocol section 7.3: each side
  /// sends at least that often); it also sets the three-interval timeout.
  std::chrono::milliseconds heartbeat_interval{10'000};

  friend bool operator==(const DeliveryConfig&, const DeliveryConfig&) = default;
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
  /// 1.3: the delivery output; both set or both nullopt (off, the default).
  std::optional<SpoolConfig> spool;
  std::optional<DeliveryConfig> delivery;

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
/// Policy: a production profile must not select the mock source (FR-SEN-003), nor (1.3) the
/// interval sync mode of the spool.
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
