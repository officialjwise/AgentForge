#pragma once

#include <cstddef>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/event_sink.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/sender/sender.hpp"
#include "agentforge/sensor/sequence.hpp"

/// The delivery times of a lab run (1D-P): one JSON line per durable ACK, from the sender's
/// samples. Portable, so that its tests run on every platform; the smoke tool writes the file.
namespace agentforge::sensor::lab {

inline constexpr std::string_view kDeliveryLatencySchema = "agentforge.sensor.lab_delivery_latency";
/// The samples the smoke tool asks the sender to keep: SenderOptions::delivery_samples.
inline constexpr std::size_t kDeliveryLatencySamples = 65'536;

/// A sequence number a lifecycle record took in the stream.
struct LifecycleNumber {
  std::uint64_t stream_epoch{0};
  std::uint64_t sequence{0};

  friend bool operator==(const LifecycleNumber&, const LifecycleNumber&) = default;
};

/// In front of another sink: notes the number of every lifecycle record and forwards every call
/// unchanged, so that a batch's lifecycle records can be told from its data events. A run has a few
/// lifecycle records (start, configuration, a heartbeat every some seconds, stop); at most
/// kMaxNumbers are kept, more are counted. submit() runs on the pipeline's consumer thread; read
/// the numbers after the pipeline stopped.
class LifecycleNotingSink final : public EventSink {
 public:
  static constexpr std::size_t kMaxNumbers = 4096;

  /// `inner` must outlive this object.
  explicit LifecycleNotingSink(EventSink& inner);

  [[nodiscard]] Result<SinkAck> submit(std::span<const NormalizedEvent> events) override;
  [[nodiscard]] Result<void> poll(Deadline deadline) override { return inner_.poll(deadline); }
  [[nodiscard]] Result<void> seal(Deadline deadline) override { return inner_.seal(deadline); }
  [[nodiscard]] Result<void> end_stream(const StreamKey& stream,
                                        std::uint64_t last_sequence) override {
    return inner_.end_stream(stream, last_sequence);
  }
  [[nodiscard]] Result<void> flush(Deadline deadline) override { return inner_.flush(deadline); }

  /// In ascending order: a stream's numbers only rise, and so do the epochs.
  [[nodiscard]] const std::vector<LifecycleNumber>& numbers() const noexcept { return numbers_; }
  [[nodiscard]] std::uint64_t not_kept() const noexcept { return not_kept_; }

 private:
  EventSink& inner_;
  std::vector<LifecycleNumber> numbers_;
  std::uint64_t not_kept_{0};
};

/// One line per sample, in the order the ACKs arrived: the batch ID, the stream epoch, the
/// sequence range, its data events and lifecycle records apart (`lifecycle`, ascending), whether it
/// is a loss marker (then both are 0 and events_lost says what it reports) and a duplicate, the
/// four monotonic times, and the spool's answer (`failed` when the call failed). 64-bit values are
/// decimal strings.
[[nodiscard]] std::string delivery_latency_lines(const sender::DeliverySamples& samples,
                                                 std::span<const LifecycleNumber> lifecycle);

}  // namespace agentforge::sensor::lab
