#pragma once

#include <array>
#include <compare>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

/// Sensor process event contract v1 (draft, Phase 0B).
///
/// Mirrors packages/contracts/schemas/sensor/process-event.v1.schema.json, which is the source of
/// truth. event_contract_test.cpp checks that this header and the schema agree; the TypeScript
/// mirror is packages/contracts/src/sensor/process-event.ts.
namespace agentforge::sensor {

inline constexpr std::string_view kProcessEventSchemaId = "agentforge.sensor.process_event";
inline constexpr std::uint32_t kProcessEventSchemaMajor = 1;
inline constexpr std::uint32_t kProcessEventSchemaMinor = 0;

/// Limit of process.comm, in bytes of UTF-8 (not characters).
inline constexpr std::size_t kMaxCommBytes = 16;
/// Length limit of collector_id and synthetic_workload_id.
inline constexpr std::size_t kMaxIdentifierLength = 128;

/// Top-level fields of a v1 record, in schema order. Every field is required; a nullable field is
/// sent as an explicit null.
inline constexpr std::array<std::string_view, 15> kProcessEventFieldNames{
    "schema",  "schema_version", "event_type", "source_kind",  "collector_id",
    "boot_id", "stream_epoch",   "sequence",   "monotonic_ns", "observed_time_utc",
    "process", "parent",         "cgroup_id",  "exit_code",    "synthetic_workload_id"};
inline constexpr std::array<std::string_view, 4> kProcessInfoFieldNames{"pid", "start_time_ns",
                                                                        "uid", "comm"};
inline constexpr std::array<std::string_view, 2> kProcessRefFieldNames{"pid", "start_time_ns"};

enum class EventType : std::uint8_t { process_exec, process_exit };

/// Where a record came from. Only a real kernel adapter may produce live_kernel; fixtures and the
/// mock event source produce synthetic_fixture.
enum class SourceKind : std::uint8_t { synthetic_fixture, mock, live_kernel };

/// Contract spelling of each enumerator, in declaration order.
inline constexpr std::array<std::string_view, 2> kEventTypeNames{"process_exec", "process_exit"};
inline constexpr std::array<std::string_view, 3> kSourceKindNames{"synthetic_fixture", "mock",
                                                                  "live_kernel"};

[[nodiscard]] std::string_view to_string(EventType type) noexcept;
[[nodiscard]] std::string_view to_string(SourceKind kind) noexcept;
[[nodiscard]] std::optional<EventType> parse_event_type(std::string_view text) noexcept;
[[nodiscard]] std::optional<SourceKind> parse_source_kind(std::string_view text) noexcept;

/// Kernel boot identifier: a UUID whose text form is canonical lowercase 8-4-4-4-12.
class BootId {
 public:
  static constexpr std::size_t kTextLength = 36;
  static constexpr std::size_t kByteLength = 16;

  /// The all-zero identifier.
  BootId() = default;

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

struct ProcessInfo {
  std::uint32_t pid{};
  std::uint64_t start_time_ns{};
  std::uint32_t uid{};
  /// Kernel task name, at most kMaxCommBytes bytes of UTF-8; nullopt means unknown. Never argv.
  std::optional<std::string> comm;

  friend bool operator==(const ProcessInfo&, const ProcessInfo&) = default;
};

struct ProcessRef {
  std::uint32_t pid{};
  std::uint64_t start_time_ns{};

  friend bool operator==(const ProcessRef&, const ProcessRef&) = default;
};

/// One process event, contract v1. std::nullopt always means unknown.
struct ProcessEventV1 {
  /// Minor version the record declared (1.x). Fields unknown to 1.0 are not represented here.
  std::uint32_t schema_minor{kProcessEventSchemaMinor};
  EventType event_type{EventType::process_exec};
  /// Defaults to the non-live label; only a kernel adapter may set live_kernel.
  SourceKind source_kind{SourceKind::synthetic_fixture};
  std::string collector_id;
  BootId boot_id;
  std::uint64_t stream_epoch{};
  /// Monotonic within (collector_id, boot_id, stream_epoch).
  std::uint64_t sequence{};
  /// Kernel monotonic clock in nanoseconds: not UTC and not comparable across boots.
  std::uint64_t monotonic_ns{};
  /// RFC 3339 UTC text with Z, as validated by the reader.
  std::optional<std::string> observed_time_utc;
  ProcessInfo process;
  /// nullopt means the parent is unknown, not that there is none.
  std::optional<ProcessRef> parent;
  std::optional<std::uint64_t> cgroup_id;
  /// Set for process_exit; always nullopt for process_exec.
  std::optional<std::int32_t> exit_code;
  std::optional<std::string> synthetic_workload_id;

  [[nodiscard]] ProcessKey process_key() const {
    return ProcessKey{process.pid, process.start_time_ns, boot_id};
  }

  friend bool operator==(const ProcessEventV1&, const ProcessEventV1&) = default;
};

}  // namespace agentforge::sensor
