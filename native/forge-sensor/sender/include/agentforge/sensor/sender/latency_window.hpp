#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <optional>

namespace agentforge::sensor::sender {

/// Percentiles of the samples in a sliding window, in nanoseconds (nearest rank). Every member is
/// nullopt when the window holds no sample. A caller decides how many samples a percentile needs
/// to mean something: `samples` is reported with them for that reason.
struct LatencyPercentiles {
  std::uint64_t window_ms{0};
  std::uint64_t samples{0};
  std::optional<std::uint64_t> p50_ns;
  std::optional<std::uint64_t> p95_ns;
  std::optional<std::uint64_t> p99_ns;
  std::optional<std::uint64_t> max_ns;

  friend bool operator==(const LatencyPercentiles&, const LatencyPercentiles&) = default;
};

/// A bounded sliding window of latency samples, each with the monotonic time it was taken. Holds
/// at most `max_samples`: beyond that the oldest sample leaves the window and is counted in
/// bounded_out(), so a burst can narrow the window but never grows memory. Not thread-safe; the
/// owner locks it.
class LatencyWindow {
 public:
  /// A window of at least 1 ms and at least one sample (smaller values are raised to those).
  LatencyWindow(std::chrono::milliseconds window, std::size_t max_samples);

  /// A sample taken at `at_ns` (monotonic). Samples older than the window, measured from this
  /// one, leave it.
  void add(std::uint64_t at_ns, std::uint64_t latency_ns);

  /// The samples taken in (now_ns - window, now_ns]. A sample taken after now_ns is left out.
  [[nodiscard]] LatencyPercentiles summary(std::uint64_t now_ns) const;

  /// Samples that left the window early because of max_samples, since construction.
  [[nodiscard]] std::uint64_t bounded_out() const noexcept { return bounded_out_; }

 private:
  struct Sample {
    std::uint64_t at_ns{0};
    std::uint64_t latency_ns{0};
  };

  std::uint64_t window_ns_;
  std::size_t max_samples_;
  std::deque<Sample> samples_;
  std::uint64_t bounded_out_{0};
};

}  // namespace agentforge::sensor::sender
