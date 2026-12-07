#include "agentforge/sensor/event_sink.hpp"

#include <cstddef>
#include <exception>
#include <mutex>
#include <ostream>
#include <span>
#include <string>
#include <vector>

#include "agentforge/sensor/bounded_queue.hpp"

namespace agentforge::sensor {

std::string_view to_string(OverflowPolicy policy) noexcept {
  const auto index = static_cast<std::size_t>(policy);
  return index < kOverflowPolicyNames.size() ? kOverflowPolicyNames[index]
                                             : std::string_view{"unknown"};
}

std::optional<OverflowPolicy> parse_overflow_policy(std::string_view text) noexcept {
  for (std::size_t index = 0; index < kOverflowPolicyNames.size(); ++index) {
    if (kOverflowPolicyNames[index] == text) {
      return static_cast<OverflowPolicy>(index);
    }
  }
  return std::nullopt;
}

Result<SinkAck> InMemorySink::submit(std::span<const NormalizedEvent> events) {
  const std::lock_guard lock(mutex_);
  const std::size_t room = max_events_ > events_.size() ? max_events_ - events_.size() : 0;
  const std::size_t accepted = events.size() < room ? events.size() : room;
  events_.insert(events_.end(), events.begin(),
                 events.begin() + static_cast<std::ptrdiff_t>(accepted));
  return Result<SinkAck>::success(SinkAck{accepted});
}

Result<void> InMemorySink::flush(Deadline /*deadline*/) { return Result<void>::success(); }

std::vector<NormalizedEvent> InMemorySink::events() const {
  const std::lock_guard lock(mutex_);
  return events_;
}

std::size_t InMemorySink::size() const {
  const std::lock_guard lock(mutex_);
  return events_.size();
}

Result<SinkAck> JsonLinesSink::submit(std::span<const NormalizedEvent> events) {
  std::size_t written = 0;
  for (const auto& event : events) {
    output_ << to_json_line(event) << '\n';
    if (!output_) {
      // Report what was written before the failure; the caller counts the rest as rejected.
      if (written > 0) {
        return Result<SinkAck>::success(SinkAck{written});
      }
      return fail<SinkAck>(ErrorCode::io_error, "output stream failed");
    }
    ++written;
  }
  return Result<SinkAck>::success(SinkAck{written});
}

Result<void> JsonLinesSink::flush(Deadline /*deadline*/) {
  output_.flush();
  if (!output_) {
    return Result<void>::failure(Error{ErrorCode::io_error, "output stream failed to flush"});
  }
  return Result<void>::success();
}

Result<SinkAck> CountingSink::submit(std::span<const NormalizedEvent> events) {
  count_ += events.size();
  return Result<SinkAck>::success(SinkAck{events.size()});
}

Result<void> CountingSink::flush(Deadline /*deadline*/) { return Result<void>::success(); }

}  // namespace agentforge::sensor
