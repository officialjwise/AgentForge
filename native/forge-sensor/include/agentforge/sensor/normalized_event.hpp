#pragma once

#include <cstdint>
#include <optional>
#include <string>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/ids.hpp"

namespace agentforge::sensor {

/// A normalized process event, contract 1.1: the 1.0 fields plus the 1.1 additions.
///
/// Mirrors packages/contracts/schemas/sensor/process-event.v1.schema.json. std::nullopt always
/// means unknown and is written as an explicit null.
struct NormalizedEvent {
  /// The 1.0 fields. event.schema_minor is 1 for every normalized event.
  ProcessEventV1 event;
  /// 1.1: the workload the event is attributed to, and how.
  WorkloadIdentity workload;
  /// 1.1: the configuration version the sensor ran with.
  std::optional<std::string> config_version;
  /// 1.1: bound on the error of observed_time_utc, in nanoseconds; nullopt when unknown.
  std::optional<std::uint64_t> time_uncertainty_ns;

  friend bool operator==(const NormalizedEvent&, const NormalizedEvent&) = default;
};

/// Contract JSON of one normalized event, as one line without the trailing newline. Keys follow
/// the schema order and 64-bit values are decimal strings, so the output is byte-for-byte
/// deterministic.
[[nodiscard]] std::string to_json_line(const NormalizedEvent& normalized);

}  // namespace agentforge::sensor
