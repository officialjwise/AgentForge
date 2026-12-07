#pragma once

#include <cstdint>

#include "agentforge/sensor/event.hpp"

namespace agentforge::sensor {

enum class SourceStatus : std::uint8_t { ok, end_of_stream, error };

/// A producer of process events, injected by reference or std::unique_ptr owned by the caller.
///
/// Phase 0B minimum: the only implementation is MockEventSource. Phase 1A adds the other sensor
/// interfaces and Phase 1B the Linux kernel adapter. Failures are reported through SourceStatus;
/// no exception crosses this interface.
class EventSource {
 public:
  virtual ~EventSource() = default;
  EventSource(const EventSource&) = delete;
  EventSource& operator=(const EventSource&) = delete;
  EventSource(EventSource&&) = delete;
  EventSource& operator=(EventSource&&) = delete;

  /// On ok, `out` holds the next event. On end_of_stream or error, `out` is left unchanged.
  [[nodiscard]] virtual SourceStatus next(ProcessEventV1& out) noexcept = 0;

  /// The provenance label of every event this source produces.
  [[nodiscard]] virtual SourceKind kind() const noexcept = 0;

 protected:
  EventSource() = default;
};

}  // namespace agentforge::sensor
