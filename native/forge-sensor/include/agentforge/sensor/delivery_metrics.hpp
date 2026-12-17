#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace agentforge::sensor {

/// Usage of the durable spool (Phase 1D, health 1.3 `spool`).
struct SpoolUsage {
  std::uint64_t bytes_used{0};
  std::uint64_t bytes_limit{0};
  /// Records stored and not yet acknowledged by the receiver.
  std::uint64_t records{0};
  /// Age of the oldest stored record, or nullopt when the spool is empty.
  std::optional<std::uint64_t> oldest_record_age_ms;

  friend bool operator==(const SpoolUsage&, const SpoolUsage&) = default;
};

/// Latency percentiles over a sliding window (milliseconds); nullopt members when the window holds
/// no sample.
struct LatencySummary {
  std::uint64_t window_ms{0};
  std::uint64_t samples{0};
  std::optional<std::uint64_t> p50_ms;
  std::optional<std::uint64_t> p95_ms;
  std::optional<std::uint64_t> p99_ms;

  friend bool operator==(const LatencySummary&, const LatencySummary&) = default;
};

/// Transport delivery counters (Phase 1D, health 1.3 `delivery`), cumulative since the sensor
/// started.
struct DeliveryMetrics {
  std::uint64_t batches_sent{0};
  std::uint64_t batches_acked{0};
  std::uint64_t retries{0};
  std::uint64_t reconnects{0};
  /// Age of the oldest batch sent and not yet acknowledged, or nullopt when none is outstanding.
  std::optional<std::uint64_t> oldest_unacked_age_ms;
  /// Send to acknowledgment.
  LatencySummary ack_latency;
  /// Observation (event monotonic time) to acknowledgment.
  LatencySummary end_to_end_latency;

  friend bool operator==(const DeliveryMetrics&, const DeliveryMetrics&) = default;
};

/// What the spool and transport report into health and heartbeats. The pipeline only reads; the
/// transport and spool (separate components) implement it. Every method may be called from any
/// pipeline thread at any time, so implementations must be thread-safe and must not block for
/// long (they are read on the health and heartbeat paths). Without a provider, or when a method
/// returns nullopt, health writes null: no transport or spool is configured.
class DeliveryMetricsProvider {
 public:
  virtual ~DeliveryMetricsProvider() = default;
  DeliveryMetricsProvider(const DeliveryMetricsProvider&) = delete;
  DeliveryMetricsProvider& operator=(const DeliveryMetricsProvider&) = delete;
  DeliveryMetricsProvider(DeliveryMetricsProvider&&) = delete;
  DeliveryMetricsProvider& operator=(DeliveryMetricsProvider&&) = delete;

  [[nodiscard]] virtual std::optional<SpoolUsage> spool_usage() const = 0;
  [[nodiscard]] virtual std::optional<DeliveryMetrics> delivery_metrics() const = 0;
  /// Cumulative records lost at the spool (for example evicted when full, quarantined), or
  /// nullopt without a spool. Counted from the provider's creation and never counting down: the
  /// pipeline subtracts the value it read when a run started, so health `loss.spool` and the
  /// heartbeat count the run's own loss, like the pipeline's per-run counters.
  [[nodiscard]] virtual std::optional<std::uint64_t> spool_loss() const = 0;
  /// Cumulative records lost at the transport (rejected by the receiver for good), or nullopt
  /// without a transport. Counted like spool_loss().
  [[nodiscard]] virtual std::optional<std::uint64_t> transport_loss() const = 0;
  /// Spool and transport degradation, as snake_case names (health 1.3
  /// `extended_degraded_reasons`, an open set: for example spool_full, receiver_unreachable).
  /// Any name makes a running sensor degraded.
  [[nodiscard]] virtual std::vector<std::string> degraded_reasons() const = 0;

 protected:
  DeliveryMetricsProvider() = default;
};

}  // namespace agentforge::sensor
