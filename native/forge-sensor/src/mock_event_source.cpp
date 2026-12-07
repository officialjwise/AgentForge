#include "agentforge/sensor/mock_event_source.hpp"

#include <exception>
#include <filesystem>
#include <memory>
#include <utility>
#include <vector>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/fixture_loader.hpp"

namespace agentforge::sensor {

MockEventSource::CreateResult MockEventSource::from_fixture(const std::filesystem::path& path,
                                                            const FixtureLimits& limits) noexcept {
  auto loaded = load_process_fixture(path, limits);
  if (!loaded.has_value()) {
    return CreateResult::failure(std::move(loaded).error());
  }
  try {
    return CreateResult::success(
        std::make_unique<MockEventSource>(ConstructionKey{}, std::move(loaded).value()));
  } catch (const std::exception& error) {
    return CreateResult::failure(
        {FixtureError{0, "", FixtureErrorCode::internal_error, error.what()}});
  }
}

MockEventSource::MockEventSource(ConstructionKey /*key*/, FixtureContents contents) noexcept
    : contents_(std::move(contents)) {}

SourceStatus MockEventSource::next(ProcessEventV1& out) noexcept {
  if (position_ >= contents_.events.size()) {
    return SourceStatus::end_of_stream;
  }
  try {
    // Copy first, then move-assign (which does not throw), so `out` is unchanged on failure.
    ProcessEventV1 event = contents_.events[position_];
    out = std::move(event);
  } catch (...) {
    return SourceStatus::error;
  }
  ++position_;
  return SourceStatus::ok;
}

}  // namespace agentforge::sensor
