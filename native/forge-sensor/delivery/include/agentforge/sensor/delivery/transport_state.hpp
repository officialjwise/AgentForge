#pragma once

#include <cstdint>
#include <functional>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/delivery_metrics.hpp"

namespace agentforge::sensor::delivery {

/// The degraded reason a TransportStateBoard of DeliveryOutput starts with: nothing has reported
/// about delivery yet. The sender's first publish() replaces it.
inline constexpr std::string_view kTransportNotStartedReason = "transport_not_started";

/// What the sender reports about delivery to the receiver (Phase 1D). The sender is a separate
/// component; health 1.3 reads this through DeliveryHealth.
struct TransportState {
  /// Counters and latencies since the sender started (health `delivery`).
  DeliveryMetrics metrics;
  /// Events in batches the receiver rejected for good, which the sender quarantined: loss at the
  /// transport stage (health `loss.transport`). Cumulative, never counting down.
  std::uint64_t events_lost{0};
  /// Current degradation as snake_case names (health `extended_degraded_reasons`), for example
  /// receiver_unreachable or batch_quarantined. Names that do not match ^[a-z][a-z0-9_]{0,63}$
  /// are left out of health.
  std::vector<std::string> degraded_reasons;

  friend bool operator==(const TransportState&, const TransportState&) = default;
};

/// Read side of the transport state. Implementations are thread-safe and do not block for long:
/// health reads them from the pipeline's threads.
class TransportStateSource {
 public:
  virtual ~TransportStateSource() = default;
  TransportStateSource(const TransportStateSource&) = delete;
  TransportStateSource& operator=(const TransportStateSource&) = delete;
  TransportStateSource(TransportStateSource&&) = delete;
  TransportStateSource& operator=(TransportStateSource&&) = delete;

  [[nodiscard]] virtual TransportState transport_state() const = 0;

 protected:
  TransportStateSource() = default;
};

/// A TransportStateSource that the sender feeds: it replaces the whole state or changes it in
/// place. Thread-safe.
class TransportStateBoard final : public TransportStateSource {
 public:
  TransportStateBoard() = default;

  /// Replaces the state.
  void publish(TransportState state);
  /// Changes the state under the board's lock. `change` must not block or call the board.
  void update(const std::function<void(TransportState&)>& change);
  [[nodiscard]] TransportState transport_state() const override;

 private:
  mutable std::mutex mutex_;
  TransportState state_;
};

}  // namespace agentforge::sensor::delivery
