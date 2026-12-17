#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <ostream>
#include <span>
#include <vector>

#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/sequence.hpp"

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

  /// Phase 1D: time-based work between submissions, such as closing a batch that reached its age
  /// limit (the delivery library's SpoolSink). The pipeline's consumer calls it on every loop
  /// iteration, at least every 20 ms while it runs, whether or not events arrived; the work should
  /// end by `deadline`. The pipeline does not count a failure: a sink reports its own (the
  /// SpoolSink through its health provider). The default does nothing.
  [[nodiscard]] virtual Result<void> poll(Deadline /*deadline*/) { return Result<void>::success(); }

  /// Phase 1D: the run's stream ended and `last_sequence` was the last number issued in it.
  /// stop() calls it after the drain and before flush(), when the run issued at least one number.
  /// Numbers after the last event the sink received never reach it: they were dropped from the
  /// queue or cleared at the drain deadline, and the pipeline counts them as loss. A sink that
  /// accounts for every number of a stream (the delivery library's SpoolSink) covers them with
  /// loss markers. As with poll(), a failure is the sink's to report. The default does nothing.
  [[nodiscard]] virtual Result<void> end_stream(const StreamKey& /*stream*/,
                                                std::uint64_t /*last_sequence*/) {
    return Result<void>::success();
  }

  /// Phase 1D (DC-SEN-036): the producer stopped and every event issued before the stop record
  /// reached the sink. The sink stores everything it holds by `deadline`, so that the loss of
  /// those events is final when the pipeline takes the stop record's snapshot; what it receives
  /// after this call is the run's final records. The pipeline's consumer calls it once per run,
  /// only with lifecycle events on. The default is flush().
  [[nodiscard]] virtual Result<void> seal(Deadline deadline) { return flush(deadline); }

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
