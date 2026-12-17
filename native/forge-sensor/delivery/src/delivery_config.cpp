#include "agentforge/sensor/delivery/delivery_config.hpp"

#include <cstddef>
#include <string>
#include <utility>

namespace agentforge::sensor::delivery {

spool::SpoolOptions spool_options(const SpoolConfig& config, std::string collector_id) {
  spool::SpoolOptions options;
  options.directory = config.directory;
  options.collector_id = std::move(collector_id);
  options.budget_bytes = config.budget_bytes;
  options.segment_bytes = config.segment_bytes;
  // At most 16 MiB: the loader checks the range.
  options.max_payload_bytes = static_cast<std::size_t>(config.max_payload_bytes);
  options.sync_mode = config.sync_mode == SpoolSyncMode::interval ? spool::SyncMode::interval
                                                                  : spool::SyncMode::every_batch;
  options.sync_interval = config.sync_interval;
  options.encryption = true;
  options.max_quarantine_bytes = config.max_quarantine_bytes;
  options.terminal_reserve_bytes = kTerminalReserveBytes;
  return options;
}

transport::BatcherOptions batcher_options(const DeliveryConfig& config) {
  transport::BatcherOptions options;
  options.max_events = config.batch_max_events;
  options.max_bytes = config.batch_max_bytes;
  options.max_delay = config.batch_max_delay;
  options.first_uncovered_sequence = 1;
  return options;
}

transport::BackoffOptions backoff_options(const DeliveryConfig& config) {
  transport::BackoffOptions options;
  options.base = config.backoff_base;
  options.factor = config.backoff_factor;
  options.cap = config.backoff_cap;
  return options;
}

}  // namespace agentforge::sensor::delivery
