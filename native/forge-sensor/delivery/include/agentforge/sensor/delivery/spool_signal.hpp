#pragma once

#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <mutex>

namespace agentforge::sensor::delivery {

/// Wakes the sender when the spool holds something new (Phase 1D). The SpoolSink calls notify()
/// after every record it makes the spool write (a stored batch, or a loss marker the spool wrote
/// for a dropped one), so the sender waits instead of polling the spool. The generation counter
/// means a notification that falls between two waits is never missed: a waiter passes the
/// generation it last saw and returns at once when it has moved on. Thread-safe; any number of
/// waiters.
class SpoolSignal {
 public:
  SpoolSignal() = default;
  SpoolSignal(const SpoolSignal&) = delete;
  SpoolSignal& operator=(const SpoolSignal&) = delete;
  SpoolSignal(SpoolSignal&&) = delete;
  SpoolSignal& operator=(SpoolSignal&&) = delete;
  ~SpoolSignal() = default;

  /// Counts one change and wakes every waiter.
  void notify();
  /// Changes counted so far.
  [[nodiscard]] std::uint64_t generation() const;
  /// Waits until generation() differs from `seen`, close() was called or `timeout` passed, and
  /// returns the generation then.
  [[nodiscard]] std::uint64_t wait_for(std::uint64_t seen, std::chrono::milliseconds timeout) const;
  /// Wakes every waiter; later waits return at once. For shutdown.
  void close();
  [[nodiscard]] bool closed() const;

 private:
  mutable std::mutex mutex_;
  mutable std::condition_variable changed_;
  std::uint64_t generation_{0};
  bool closed_{false};
};

}  // namespace agentforge::sensor::delivery
