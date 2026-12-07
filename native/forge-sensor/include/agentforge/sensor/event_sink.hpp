#pragma once

#include <chrono>
#include <cstddef>
#include <mutex>
#include <ostream>
#include <span>
#include <vector>

#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/result.hpp"

namespace agentforge::sensor {

using Deadline = std::chrono::steady_clock::time_point;

struct SinkAck {
  /// Events accepted from the submitted batch, counted from its start. Fewer than submitted means
  /// the rest were rejected; the caller counts them as loss.
  std::size_t accepted{0};
};

/// Consumer of normalized events. Called from the pipeline's consumer thread only.
class EventSink {
 public:
  virtual ~EventSink() = default;
  EventSink(const EventSink&) = delete;
  EventSink& operator=(const EventSink&) = delete;
  EventSink(EventSink&&) = delete;
  EventSink& operator=(EventSink&&) = delete;

  [[nodiscard]] virtual Result<SinkAck> submit(std::span<const NormalizedEvent> events) = 0;
  [[nodiscard]] virtual Result<void> flush(Deadline deadline) = 0;

 protected:
  EventSink() = default;
};

/// Keeps events in memory, up to a fixed maximum; for tests and benchmarks.
class InMemorySink final : public EventSink {
 public:
  explicit InMemorySink(std::size_t max_events = 1'000'000) : max_events_(max_events) {}

  [[nodiscard]] Result<SinkAck> submit(std::span<const NormalizedEvent> events) override;
  [[nodiscard]] Result<void> flush(Deadline deadline) override;

  /// A copy of the events accepted so far. Safe from any thread.
  [[nodiscard]] std::vector<NormalizedEvent> events() const;
  [[nodiscard]] std::size_t size() const;

 private:
  mutable std::mutex mutex_;
  std::size_t max_events_;
  std::vector<NormalizedEvent> events_;
};

/// Development sink: writes one contract JSON line per event to a caller-provided stream, which
/// must outlive the sink. Not a transport and not evidence storage. When the stream fails part
/// way through a batch, the acknowledgement counts only the lines written before the failure (the
/// failing line may be partly written); a failure on the first line is an io_error.
class JsonLinesSink final : public EventSink {
 public:
  explicit JsonLinesSink(std::ostream& output) noexcept : output_(output) {}

  [[nodiscard]] Result<SinkAck> submit(std::span<const NormalizedEvent> events) override;
  [[nodiscard]] Result<void> flush(Deadline deadline) override;

 private:
  std::ostream& output_;
};

/// Counts and discards events; for benchmarks.
class CountingSink final : public EventSink {
 public:
  [[nodiscard]] Result<SinkAck> submit(std::span<const NormalizedEvent> events) override;
  [[nodiscard]] Result<void> flush(Deadline deadline) override;
  [[nodiscard]] std::size_t count() const noexcept { return count_; }

 private:
  std::size_t count_{0};
};

}  // namespace agentforge::sensor
