#include "agentforge/sensor/sender/latency_window.hpp"

#include <algorithm>
#include <cstdint>
#include <vector>

namespace agentforge::sensor::sender {
namespace {

constexpr std::uint64_t kNanosecondsPerMillisecond = 1'000'000;

// Nearest rank: the smallest value with at least percent % of the samples at or below it.
std::uint64_t nearest_rank(const std::vector<std::uint64_t>& sorted, std::uint64_t percent) {
  const std::uint64_t count = sorted.size();
  const std::uint64_t rank = std::max<std::uint64_t>(1, (percent * count + 99) / 100);
  return sorted[static_cast<std::size_t>(rank - 1)];
}

}  // namespace

LatencyWindow::LatencyWindow(std::chrono::milliseconds window, std::size_t max_samples)
    : window_ns_(
          static_cast<std::uint64_t>(std::max<std::chrono::milliseconds::rep>(window.count(), 1)) *
          kNanosecondsPerMillisecond),
      max_samples_(std::max<std::size_t>(max_samples, 1)) {}

void LatencyWindow::add(std::uint64_t at_ns, std::uint64_t latency_ns) {
  while (!samples_.empty() && at_ns > samples_.front().at_ns &&
         at_ns - samples_.front().at_ns >= window_ns_) {
    samples_.pop_front();
  }
  if (samples_.size() == max_samples_) {
    samples_.pop_front();
    ++bounded_out_;
  }
  samples_.push_back(Sample{at_ns, latency_ns});
}

LatencyPercentiles LatencyWindow::summary(std::uint64_t now_ns) const {
  LatencyPercentiles result;
  result.window_ms = window_ns_ / kNanosecondsPerMillisecond;
  std::vector<std::uint64_t> latencies;
  latencies.reserve(samples_.size());
  for (const Sample& sample : samples_) {
    if (sample.at_ns <= now_ns && now_ns - sample.at_ns < window_ns_) {
      latencies.push_back(sample.latency_ns);
    }
  }
  result.samples = latencies.size();
  if (latencies.empty()) {
    return result;
  }
  std::sort(latencies.begin(), latencies.end());
  result.p50_ns = nearest_rank(latencies, 50);
  result.p95_ns = nearest_rank(latencies, 95);
  result.p99_ns = nearest_rank(latencies, 99);
  result.max_ns = latencies.back();
  return result;
}

}  // namespace agentforge::sensor::sender
