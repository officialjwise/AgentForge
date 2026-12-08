#include "agentforge/sensor/delivery/spool_signal.hpp"

#include <chrono>
#include <cstdint>
#include <mutex>

namespace agentforge::sensor::delivery {

void SpoolSignal::notify() {
  {
    const std::lock_guard lock(mutex_);
    ++generation_;
  }
  changed_.notify_all();
}

std::uint64_t SpoolSignal::generation() const {
  const std::lock_guard lock(mutex_);
  return generation_;
}

std::uint64_t SpoolSignal::wait_for(std::uint64_t seen, std::chrono::milliseconds timeout) const {
  std::unique_lock lock(mutex_);
  changed_.wait_for(lock, timeout, [&] { return closed_ || generation_ != seen; });
  return generation_;
}

void SpoolSignal::close() {
  {
    const std::lock_guard lock(mutex_);
    closed_ = true;
  }
  changed_.notify_all();
}

bool SpoolSignal::closed() const {
  const std::lock_guard lock(mutex_);
  return closed_;
}

}  // namespace agentforge::sensor::delivery
