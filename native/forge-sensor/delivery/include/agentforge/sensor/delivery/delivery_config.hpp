#pragma once

#include <string>

#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/spool/spool.hpp"
#include "agentforge/sensor/transport/backoff.hpp"
#include "agentforge/sensor/transport/batcher.hpp"

/// Options of the delivery components from a validated configuration 1.3 (Phase 1D). The loader
/// (parse_sensor_config) checks ranges and the cross-section rules; these functions only map.
namespace agentforge::sensor::delivery {

/// The spool of a `spool` section for the collector `collector_id`. Records are always encrypted:
/// the unencrypted mode exists for tests only and has no configuration key.
[[nodiscard]] spool::SpoolOptions spool_options(const SpoolConfig& config,
                                                std::string collector_id);

/// The batch limits of a `delivery` section (the batcher of SpoolSink).
[[nodiscard]] transport::BatcherOptions batcher_options(const DeliveryConfig& config);

/// The reconnect backoff of a `delivery` section (the sender's).
[[nodiscard]] transport::BackoffOptions backoff_options(const DeliveryConfig& config);

}  // namespace agentforge::sensor::delivery
