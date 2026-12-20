#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/sensor/result.hpp"

/// Checks one lab run (forge_sensor_smoke outputs) against what the synthetic workload recorded
/// about itself: the Phase 1B exec/exit runs and the Phase 1C file and network runs. Portable: it
/// only reads text, so its unit tests run on every platform; the inputs it judges come from the
/// lab.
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
  /// Stopped by SIGTERM after the workload: clean detach and reconciliation, and the complete
  /// expected event set of the smoke mode (DC-SEN-043).
  signal,
  /// An optional hook failed to attach: degraded, process events still complete.
  attach_optional,
  /// A required hook failed to attach: the start failed closed and nothing was emitted.
  attach_required,
  /// Phase 1D restart run, the run killed with SIGKILL after the workload (DC-SEN-043). No summary
  /// and no sensor_stop can exist after SIGKILL, so the run is judged from what the test receiver
  /// stored of its stream, the capability report it wrote at start and its last health report;
  /// what only a summary or a terminal record could establish is reported as a note, not judged.
  killed,
};

[[nodiscard]] std::optional<LabMode> parse_mode(std::string_view text) noexcept;

struct LabInputs {
  LabMode mode{LabMode::smoke};
  std::string events_text;
  std::string health_text;
  /// Empty in killed mode.
  std::string summary_text;
  /// Required for smoke, signal, attach_optional and killed.
  std::optional<LabManifest> manifest;
  LabExpectations expectations;
  /// Marker strings that must not appear in any scanned text (privacy test).
  std::vector<std::string> forbidden_markers;
  /// (name, text) of every output to scan for markers, the files above included.
  std::vector<std::pair<std::string, std::string>> scanned;
  /// Phase 1D delivery runs: the lifecycle records of the run's stream as the test receiver stored
  /// them (forge-sensor-receiver-export --lifecycle-out); events_text is then what the receiver
  /// stored as well. With them, the data events and these records together must number 1..n and
  /// the records themselves are checked (detail::check_lifecycle_stream).
  std::optional<std::string> lifecycle_text;
  /// Phase 1D: when set, every event must carry this workload ID, attributed from the configured
  /// cgroup with high confidence as a synthetic test workload.
  std::optional<std::string> workload_id;
  /// Phase 1D delivery runs: the export report (forge-sensor-receiver-export --report-out). With
  /// it, the sequences that the stream's loss markers cover count in the numbering, the report must
  /// list every marker (not truncated), and the markers are checked against the expected loss.
  std::optional<std::string> export_report_text;
  /// Killed mode: the capability report the killed run wrote at start.
  std::optional<std::string> report_text;
  /// Killed mode: the killed run's stream epoch, a canonical decimal string. The stored data
  /// events must all belong to that stream; its lifecycle records are selected by it.
  std::optional<std::string> killed_epoch;
  /// Phase 1D spool-full run (smoke mode, with lifecycle_text and export_report_text): the spool
  /// dropped records, and that loss, and no other, must be reported and marked exactly: every loss
  /// marker and loss_marker record is the spool's, the markers cover exactly the loader's spool
  /// loss, and sensor_stop reports it. Without it, a run other than overflow expects no loss.
  bool expect_spool_loss{false};
};

struct LabCheckResult {
  std::vector<std::string> passed;
  std::vector<std::string> failed;
  /// Things a reader must know that are neither a pass nor a failure (a step that was not run).
  std::vector<std::string> notes;

  [[nodiscard]] bool ok() const noexcept { return failed.empty() && !passed.empty(); }
};

/// Decodes a raw exit status the way wait(2) does: "exited(<code>)" or "signaled(<signal>)".
[[nodiscard]] std::string decode_wait_status(std::int32_t raw);

[[nodiscard]] LabCheckResult check_lab_run(const LabInputs& inputs);

// ---- Phase 1C: file and network metadata run (tests/lab/run-file-net.sh). ----

enum class FileNetMode : std::uint8_t {
  /// Every step of the workload's manifest is observed, nothing is lost, the redaction policy is
  /// applied and the out-of-scope control workload is not observed.
  complete,
  /// Small ring buffer and a paused consumer: loss is counted and reconciled.
  overflow,
};

[[nodiscard]] std::optional<FileNetMode> parse_file_net_mode(std::string_view text) noexcept;

/// tests/lab/expectations/file-net.json.
struct FileNetExpectations {
  /// Effective capabilities the loader must hold, exactly, in bit order.
  std::vector<std::string> effective_capabilities;
  /// Hooks that must be attached.
  std::vector<std::string> hooks;
  /// Identifiers the coverage report must list as never observed.
  std::vector<std::string> not_observed;
};

[[nodiscard]] Result<FileNetExpectations> parse_file_net_expectations(std::string_view text);

struct FileNetInputs {
  FileNetMode mode{FileNetMode::complete};
  std::string events_text;
  std::string health_text;
  std::string summary_text;
  /// The capability report the tool wrote at start.
  std::string report_text;
  /// Manifest of af_lab_workload run inside the allowlisted cgroup.
  std::string manifest_text;
  /// Manifest of the same workload run outside the allowlist (complete mode).
  std::optional<std::string> control_manifest_text;
  /// Output of --raw-capture-out, when a capture was taken.
  std::optional<std::string> raw_capture_text;
  FileNetExpectations expectations;
  /// Marker strings that must not appear in any scanned text or captured record.
  std::vector<std::string> forbidden_markers;
  /// (name, text) of every output to scan for markers, the sensor outputs above included. The
  /// manifests are not scanned: they are written by the workload, not by the sensor.
  std::vector<std::pair<std::string, std::string>> scanned;
  /// Phase 1D delivery runs: as LabInputs::lifecycle_text.
  std::optional<std::string> lifecycle_text;
  /// Phase 1D: as LabInputs::workload_id.
  std::optional<std::string> workload_id;
  /// Phase 1D delivery runs: as LabInputs::export_report_text.
  std::optional<std::string> export_report_text;
};

[[nodiscard]] LabCheckResult check_file_net_run(const FileNetInputs& inputs);

}  // namespace agentforge::sensor::lab
