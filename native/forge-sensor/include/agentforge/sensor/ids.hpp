#pragma once

#include <array>
#include <compare>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>

/// Identity value types shared by every sensor component.
namespace agentforge::sensor {

/// Canonical decimal text of an unsigned 64-bit value, as the JSON contracts write 64-bit values.
[[nodiscard]] std::string to_decimal(std::uint64_t value);

/// Kernel boot identifier: a UUID whose text form is canonical lowercase 8-4-4-4-12.
class BootId {
 public:
  static constexpr std::size_t kTextLength = 36;
  static constexpr std::size_t kByteLength = 16;

  /// The all-zero identifier.
  BootId() = default;
  explicit constexpr BootId(const std::array<std::uint8_t, kByteLength>& bytes) noexcept
      : bytes_(bytes) {}

  /// Accepts only the canonical lowercase text form.
  [[nodiscard]] static std::optional<BootId> parse(std::string_view text) noexcept;
  [[nodiscard]] std::string to_string() const;
  [[nodiscard]] const std::array<std::uint8_t, kByteLength>& bytes() const noexcept {
    return bytes_;
  }

  friend auto operator<=>(const BootId&, const BootId&) = default;

 private:
  std::array<std::uint8_t, kByteLength> bytes_{};
};

/// Identifies a process across PID reuse: (pid, start_time_ns, boot_id).
struct ProcessKey {
  std::uint32_t pid{};
  std::uint64_t start_time_ns{};
  BootId boot_id;

  friend auto operator<=>(const ProcessKey&, const ProcessKey&) = default;
};

/// Kernel cgroup v2 identifier (the cgroup directory's inode number on Linux). Zero is never a
/// valid identifier; the wire layout uses it to mean "unknown".
struct CgroupId {
  std::uint64_t value{};

  friend auto operator<=>(const CgroupId&, const CgroupId&) = default;
};

/// How a workload identity was determined. Contract spelling in kResolutionMethodNames.
enum class ResolutionMethod : std::uint8_t {
  /// Looked up in the static cgroup-to-workload map of the sensor configuration.
  static_cgroup_map,
  /// No method applied: the workload is unknown.
  none,
};

inline constexpr std::array<std::string_view, 2> kResolutionMethodNames{"static_cgroup_map",
                                                                        "none"};

[[nodiscard]] std::string_view to_string(ResolutionMethod method) noexcept;

/// Phase 1D: how an attribution was made. Contract spelling in kAttributionMethodNames. The 1.1
/// field ResolutionMethod is unchanged: static_cgroup_map corresponds to configured_cgroup, and
/// none to every other method.
enum class AttributionMethod : std::uint8_t {
  /// The cgroup is listed in the configured workload registry (by ID or exact path).
  configured_cgroup,
  /// A container ID was recognized in the cgroup path; never a basis for authorization.
  cgroup_path_pattern,
  /// The cgroup path was read from the process's /proc entry, not resolved from the cgroup ID.
  proc_lookup,
  /// Nothing applied.
  unknown,
};

inline constexpr std::array<std::string_view, 4> kAttributionMethodNames{
    "configured_cgroup", "cgroup_path_pattern", "proc_lookup", "unknown"};

enum class Confidence : std::uint8_t { high, medium, low, none };

inline constexpr std::array<std::string_view, 4> kConfidenceNames{"high", "medium", "low", "none"};

/// What kind of workload a registry entry describes.
enum class WorkloadClass : std::uint8_t { build_test, deployed, synthetic_test };

inline constexpr std::array<std::string_view, 3> kWorkloadClassNames{"build_test", "deployed",
                                                                     "synthetic_test"};

[[nodiscard]] std::string_view to_string(AttributionMethod method) noexcept;
[[nodiscard]] std::string_view to_string(Confidence confidence) noexcept;
[[nodiscard]] std::string_view to_string(WorkloadClass workload_class) noexcept;
[[nodiscard]] std::optional<WorkloadClass> parse_workload_class(std::string_view text) noexcept;

/// The workload an event is attributed to. workload_id nullopt means unknown, never "none".
struct WorkloadIdentity {
  std::optional<std::string> workload_id;
  ResolutionMethod method{ResolutionMethod::none};
  /// True only for workloads that configuration declares as synthetic test workloads.
  bool synthetic{false};
  /// Phase 1D attribution details. Each optional is nullopt when unknown.
  AttributionMethod attribution{AttributionMethod::unknown};
  Confidence confidence{Confidence::none};
  // The empty initializers keep existing {id, method, synthetic} aggregate initializations free
  // of -Wmissing-field-initializers (members with an initializer are exempt).
  // NOLINTBEGIN(readability-redundant-member-init)
  std::optional<WorkloadClass> workload_class{};
  std::optional<std::string> workspace_id{};
  std::optional<std::string> run_id{};
  /// Recognized in the cgroup path (cgroup_path_pattern). Never used for authorization.
  std::optional<std::string> container_id{};
  // NOLINTEND(readability-redundant-member-init)

  [[nodiscard]] static WorkloadIdentity unknown() { return WorkloadIdentity{}; }

  friend bool operator==(const WorkloadIdentity&, const WorkloadIdentity&) = default;
};

}  // namespace agentforge::sensor

template <>
struct std::hash<agentforge::sensor::BootId> {
  [[nodiscard]] std::size_t operator()(const agentforge::sensor::BootId& id) const noexcept;
};

template <>
struct std::hash<agentforge::sensor::ProcessKey> {
  [[nodiscard]] std::size_t operator()(const agentforge::sensor::ProcessKey& key) const noexcept;
};

template <>
struct std::hash<agentforge::sensor::CgroupId> {
  [[nodiscard]] std::size_t operator()(agentforge::sensor::CgroupId id) const noexcept {
    return std::hash<std::uint64_t>{}(id.value);
  }
};
