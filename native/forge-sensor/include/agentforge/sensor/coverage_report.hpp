#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

/// Coverage report (Phase 1C): which operations a sensor observes, through which system call or
/// tracepoint, and which it does not observe at all.
///
/// An investigator must be able to tell an operation that did not happen from one the sensor
/// could not see. The report lists every operation the sensor knows how to observe with its
/// status on this host, and a fixed list of what Phase 1C never observes. A missing file or
/// network event is therefore never proof that no access happened.
namespace agentforge::sensor {

/// Status of one way of observing an operation. Contract spelling in kCoverageStatusNames.
enum class CoverageStatus : std::uint8_t {
  /// The hook is attached; the operation is observed for in-scope workloads.
  attached,
  /// Attaching was tried and failed.
  failed,
  /// This kernel or architecture build cannot observe it.
  unsupported,
  /// The system call does not exist on this architecture (for example open on arm64, where
  /// every open is an openat), so there is nothing to observe.
  not_applicable,
  /// The hook group is switched off by configuration, or the sensor never started.
  not_attempted,
};

inline constexpr std::array<std::string_view, 5> kCoverageStatusNames{
    "attached", "failed", "unsupported", "not_applicable", "not_attempted"};

[[nodiscard]] std::string_view to_string(CoverageStatus status) noexcept;

/// Which opens the kernel program reports. Contract spelling in kFileOpenModeNames.
enum class FileOpenMode : std::uint8_t {
  /// Every open of an in-scope process.
  all,
  /// Only opens whose flags show an intent to write (O_WRONLY, O_RDWR, O_CREAT, O_TRUNC or
  /// O_APPEND). Read-only opens are counted as skipped_by_mode and not reported.
  write_intent_only,
};

inline constexpr std::array<std::string_view, 2> kFileOpenModeNames{"all", "write_intent_only"};

[[nodiscard]] std::string_view to_string(FileOpenMode mode) noexcept;
[[nodiscard]] std::optional<FileOpenMode> parse_file_open_mode(std::string_view text) noexcept;

/// How an optional hook group (file, network) is configured. Contract spelling in
/// kHookGroupModeNames.
enum class HookGroupMode : std::uint8_t {
  /// Not loaded: the sensor behaves exactly as without the group.
  off,
  /// Loaded when possible; a failure to load or attach is reported and degrades the sensor.
  optional,
  /// A failure to load or attach fails the start (fail closed).
  required,
};

inline constexpr std::array<std::string_view, 3> kHookGroupModeNames{"off", "optional", "required"};

[[nodiscard]] std::string_view to_string(HookGroupMode mode) noexcept;
[[nodiscard]] std::optional<HookGroupMode> parse_hook_group_mode(std::string_view text) noexcept;

/// The architecture whose system-call table the sensor's kernel programs were built for.
enum class SensorArchitecture : std::uint8_t { aarch64, x86_64, other };

inline constexpr std::array<std::string_view, 3> kSensorArchitectureNames{"aarch64", "x86_64",
                                                                          "other"};

[[nodiscard]] std::string_view to_string(SensorArchitecture architecture) noexcept;

/// The architecture this library was compiled for.
[[nodiscard]] SensorArchitecture build_architecture() noexcept;

struct OperationCoverage {
  /// The event the operation produces: "process_exec", "file_open", "tcp_connect", ...
  std::string operation;
  /// The system call or tracepoint it is observed through: "openat", "inet_sock_set_state", ...
  std::string via;
  CoverageStatus status{CoverageStatus::not_attempted};

  friend bool operator==(const OperationCoverage&, const OperationCoverage&) = default;
};

struct CoverageReport {
  SensorArchitecture architecture{SensorArchitecture::other};
  FileOpenMode file_open_mode{FileOpenMode::all};
  /// Every way of observing an operation the sensor implements, in a fixed order.
  std::vector<OperationCoverage> operations;
  /// Stable identifiers of what Phase 1C does not observe (kNotObserved).
  std::vector<std::string> not_observed;

  friend bool operator==(const CoverageReport&, const CoverageReport&) = default;
};

/// What Phase 1C never observes, whatever the hook status. Stable identifiers; the README
/// explains each.
inline constexpr std::array<std::string_view, 18> kNotObserved{"file_content",
                                                               "file_read_write_data",
                                                               "file_descriptor_operations",
                                                               "mmap",
                                                               "io_uring",
                                                               "splice_sendfile_copy_file_range",
                                                               "path_resolution",
                                                               "other_path_syscalls",
                                                               "compat_32bit_syscalls",
                                                               "tcp_inbound_accept",
                                                               "tcp_connect_errno",
                                                               "udp",
                                                               "unix_sockets",
                                                               "raw_and_packet_sockets",
                                                               "packet_payloads",
                                                               "tls_content",
                                                               "dns_names",
                                                               "http_metadata"};

/// Status of each hook group, as the source knows it.
struct CoverageInputs {
  SensorArchitecture architecture{SensorArchitecture::other};
  CoverageStatus process_group{CoverageStatus::not_attempted};
  CoverageStatus file_group{CoverageStatus::not_attempted};
  CoverageStatus network_group{CoverageStatus::not_attempted};
  FileOpenMode file_open_mode{FileOpenMode::all};
};

/// Builds the report. The legacy calls open, creat, unlink and rename exist on x86-64 only and
/// are not_applicable on aarch64; on any other architecture the file group is unsupported,
/// because the kernel programs know the system-call numbers of aarch64 and x86-64 only.
[[nodiscard]] CoverageReport compose_coverage(const CoverageInputs& inputs);

/// The report as a JSON object (the "coverage" member of the capability report and of health
/// 1.2), deterministic.
[[nodiscard]] std::string to_json(const CoverageReport& report);

}  // namespace agentforge::sensor
