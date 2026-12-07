#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/sensor/result.hpp"

/// Checks one Phase 1B lab run (forge_sensor_smoke outputs) against what the synthetic workload
/// recorded about itself. Portable: it only reads text, so its unit tests run on every platform;
/// the inputs it judges come from the lab.
namespace agentforge::sensor::lab {

/// What workload-exec-exit.sh and control-workload.sh write (key=value lines).
struct LabManifest {
  std::uint32_t workload_pid{0};
  std::uint32_t uid{0};
  std::uint64_t workload_cgroup_id{0};
  std::vector<std::uint32_t> true_pids;
  std::optional<std::uint32_t> exit_child_pid;
  std::optional<std::uint32_t> nested_pid;
  std::vector<std::uint32_t> control_pids;
  std::optional<std::uint64_t> control_cgroup_id;
  bool done{false};
};

/// Parses manifest text. Keys: workload_pid, uid, workload_cgroup_id, true_pid (repeated),
/// exit_child_pid, nested_pid, control_pid (repeated), control_cgroup_id, done=1. Unknown keys and
/// malformed values are errors.
[[nodiscard]] Result<LabManifest> parse_manifest(std::string_view text);

/// expectations/exec-exit.json.
struct LabExpectations {
  std::uint32_t true_runs{0};
  std::int32_t exit_child_status{0};
  std::int32_t nested_status{0};
  std::string true_comm;
  std::string shell_comm;
  /// Effective capabilities the loader must hold, exactly, in bit order.
  std::vector<std::string> effective_capabilities;
};

[[nodiscard]] Result<LabExpectations> parse_expectations(std::string_view text);

enum class LabMode : std::uint8_t {
  /// Complete expected event set, zero loss, control workload not observed.
  smoke,
  /// Small ring buffer and a paused consumer: reservation failures counted and reconciled.
  overflow,
  /// Stopped by SIGTERM while collecting: clean detach and reconciliation.
  signal,
  /// An optional hook failed to attach: degraded, process events still complete.
  attach_optional,
  /// A required hook failed to attach: the start failed closed and nothing was emitted.
  attach_required,
};

[[nodiscard]] std::optional<LabMode> parse_mode(std::string_view text) noexcept;

struct LabInputs {
  LabMode mode{LabMode::smoke};
  std::string events_text;
  std::string health_text;
  std::string summary_text;
  /// Required for smoke and attach_optional.
  std::optional<LabManifest> manifest;
  LabExpectations expectations;
  /// Marker strings that must not appear in any scanned text (privacy test).
  std::vector<std::string> forbidden_markers;
  /// (name, text) of every output to scan for markers, the files above included.
  std::vector<std::pair<std::string, std::string>> scanned;
};

struct LabCheckResult {
  std::vector<std::string> passed;
  std::vector<std::string> failed;

  [[nodiscard]] bool ok() const noexcept { return failed.empty() && !passed.empty(); }
};

/// Decodes a raw exit status the way wait(2) does: "exited(<code>)" or "signaled(<signal>)".
[[nodiscard]] std::string decode_wait_status(std::int32_t raw);

[[nodiscard]] LabCheckResult check_lab_run(const LabInputs& inputs);

}  // namespace agentforge::sensor::lab
