#include "agentforge/sensor/delivery/transport_state.hpp"

#include <functional>
#include <mutex>
#include <utility>

namespace agentforge::sensor::delivery {

void TransportStateBoard::publish(TransportState state) {
  const std::lock_guard lock(mutex_);
  state_ = std::move(state);
}

void TransportStateBoard::update(const std::function<void(TransportState&)>& change) {
  const std::lock_guard lock(mutex_);
  change(state_);
}

TransportState TransportStateBoard::transport_state() const {
  const std::lock_guard lock(mutex_);
  return state_;
}

}  // namespace agentforge::sensor::delivery
