#pragma once

#include <cstdint>
#include <string>

#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "agentforge/sensor/transport/batcher.hpp"

/// Options of the delivery components from a validated configuration 1.3 (Phase 1D). The loader
/// (parse_sensor_config) checks ranges and the cross-section rules; these functions only map.
namespace agentforge::sensor::delivery {

/// DC-SEN-036: spool room kept for the run's final records (the loss_marker, hook_status_change
/// and sensor_stop records written after the stop drain). The largest such set, every hook
/// changed, every stage's loss grown, names at their maximum lengths and the smallest batches, is
/// measured by SpoolSink.TheLargestFinalRecordsFitTheTerminalReserve at 12,272 bytes (75% of the
/// reserve). Not configurable in configuration 1.3; the configuration 1.3 defaults review proposes
/// it to the owner.
inline constexpr std::uint64_t kTerminalReserveBytes = std::uint64_t{16} * 1024;

/// The spool of a `spool` section for the collector `collector_id`. Records are always encrypted:
/// the unencrypted mode exists for tests only and has no configuration key. The terminal reserve
/// is kTerminalReserveBytes.
[[nodiscard]] spool::SpoolOptions spool_options(const SpoolConfig& config,
                                                std::string collector_id);

/// The batch limits of a `delivery` section (the batcher of SpoolSink).
[[nodiscard]] transport::BatcherOptions batcher_options(const DeliveryConfig& config);

/// The reconnect backoff of a `delivery` section (the sender's).
[[nodiscard]] transport::BackoffOptions backoff_options(const DeliveryConfig& config);

}  // namespace agentforge::sensor::delivery
