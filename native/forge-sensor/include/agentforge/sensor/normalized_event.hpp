#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>

#include "agentforge/sensor/address_scope.hpp"
#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/lifecycle.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "agentforge/sensor/wire/parser.hpp"

namespace agentforge::sensor {

inline constexpr std::string_view kFileEventSchemaId = "agentforge.sensor.file_event";
inline constexpr std::string_view kNetworkEventSchemaId = "agentforge.sensor.network_event";
/// Version both Phase 1C contracts are written at.
inline constexpr std::string_view kFileEventSchemaVersion = "1.1";
inline constexpr std::string_view kNetworkEventSchemaVersion = "1.1";
/// The only path semantics Phase 1C records: the text a system call was given, not resolved
/// against a directory descriptor, symbolic links or the mount table.
inline constexpr std::string_view kPathResolutionUnresolved = "unresolved_requested";

/// One requested path after redaction, as a file event carries it.
struct EventPath {
  /// The text the policy allows; nullopt when the path is unavailable.
  std::optional<std::string> text;
  /// The kernel program cut the requested path at 255 bytes.
  bool truncated{false};
  PathRedaction redaction{PathRedaction::redacted};

  friend bool operator==(const EventPath&, const EventPath&) = default;
};

/// The file part of a normalized event (contract agentforge.sensor.file_event 1.0).
/// Mirrors packages/contracts/schemas/sensor/file-event.v1.schema.json.
struct FileDetail {
  wire::FileOperation operation{wire::FileOperation::open};
  /// Thread that made the system call.
  std::uint32_t tid{0};
  /// Directory descriptor the path is relative to; AF_RAW_DIRFD_CWD is the working directory.
  std::int32_t dirfd{AF_RAW_DIRFD_CWD};
  EventPath path;
  /// Rename only: where the new path is relative to, and the new path.
  std::optional<std::int32_t> new_dirfd;
  std::optional<EventPath> new_path;
  /// Requested flags; nullopt when the kernel program could not read them (openat2).
  std::optional<std::uint64_t> flags;
  /// AF_RAW_ABI_*: the ABI the open flag values follow.
  std::uint8_t abi{AF_RAW_ABI_LINUX_GENERIC};
  /// Requested permission bits; set only for an open that asks for creation.
  std::optional<std::uint32_t> mode;
  /// 0: the call succeeded. Otherwise the Linux errno value (positive).
  std::int32_t error_number{0};
  /// Version of the redaction policy that produced `path` and `new_path`.
  std::string redaction_policy_version;

  friend bool operator==(const FileDetail&, const FileDetail&) = default;
};

/// The network part of a normalized event (contract agentforge.sensor.network_event 1.0).
/// Mirrors packages/contracts/schemas/sensor/network-event.v1.schema.json.
struct NetworkDetail {
  wire::NetworkOperation operation{wire::NetworkOperation::tcp_connect};
  /// Thread that called connect.
  std::uint32_t tid{0};
  /// AF_RAW_FAMILY_*.
  std::uint8_t family{AF_RAW_FAMILY_IPV4};
  /// Text addresses; nullopt when not assigned (all zero).
  std::optional<std::string> src_addr;
  std::optional<std::string> dst_addr;
  /// nullopt when not assigned (0), as the source port is at connect time.
  std::optional<std::uint16_t> src_port;
  std::optional<std::uint16_t> dst_port;
  /// AF_RAW_TCP_*.
  std::uint8_t old_state{AF_RAW_TCP_CLOSE};
  std::uint8_t new_state{AF_RAW_TCP_SYN_SENT};
  /// Scope of dst_addr, the remote end of an outbound connection.
  AddressScope addr_scope{AddressScope::unknown};
  /// AF_RAW_ATTRIBUTION_*.
  std::uint8_t attribution{AF_RAW_ATTRIBUTION_PROCESS_CONTEXT};
  /// The kernel's identifier of the socket, equal in every event of one connection.
  std::optional<std::uint64_t> socket_cookie;

  friend bool operator==(const NetworkDetail&, const NetworkDetail&) = default;
};

/// A normalized event.
///
/// With `detail` empty it is a process event, contract 1.1 (the 1.0 fields plus the 1.1
/// additions), mirroring packages/contracts/schemas/sensor/process-event.v1.schema.json.
/// With a FileDetail or NetworkDetail (Phase 1C) it is a file or network event: `event` then
/// supplies the identity block the three contracts share (source kind, collector, boot, epoch,
/// sequence, times, process key and comm, cgroup, synthetic workload ID), and its event_type,
/// parent and exit_code mean nothing and are not written.
/// With a LifecycleDetail (Phase 1D) it is a lifecycle event: `event` supplies only the stream
/// identity (source kind, collector, boot, epoch, sequence, monotonic and observed times); its
/// process, cgroup and workload members mean nothing and are not written.
/// std::nullopt always means unknown and is written as an explicit null.
struct NormalizedEvent {
  /// The 1.0 fields. event.schema_minor is 2 for every normalized process event.
  ProcessEventV1 event;
  /// 1.1: the workload the event is attributed to, and how.
  WorkloadIdentity workload;
  /// 1.1: the configuration version the sensor ran with.
  std::optional<std::string> config_version;
  /// 1.1: bound on the error of observed_time_utc, in nanoseconds; nullopt when unknown.
  std::optional<std::uint64_t> time_uncertainty_ns;
  /// Phase 1C: the file or network part; std::monostate for a process event. Phase 1D: the
  /// lifecycle part.
  std::variant<std::monostate, FileDetail, NetworkDetail, LifecycleDetail> detail;

  friend bool operator==(const NormalizedEvent&, const NormalizedEvent&) = default;
};

/// Contract JSON of one normalized event, as one line without the trailing newline: a process,
/// file, network or lifecycle event record according to `detail`. Keys follow the schema order and
/// 64-bit values are decimal strings, so the output is byte-for-byte deterministic.
[[nodiscard]] std::string to_json_line(const NormalizedEvent& normalized);

}  // namespace agentforge::sensor
