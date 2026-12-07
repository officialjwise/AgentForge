#pragma once

#include <cstddef>
#include <filesystem>
#include <memory>
#include <vector>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/fixture_loader.hpp"
#include "agentforge/sensor/result.hpp"

namespace agentforge::sensor {

/// Replays a validated synthetic fixture, in file order, every time the same way.
///
/// The source owns the records it loaded, labels itself synthetic_fixture and never fabricates or
/// changes a field. It is a test double: nothing it produces is live evidence.
class MockEventSource final : public EventSource {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  using CreateResult = Result<std::unique_ptr<MockEventSource>, std::vector<FixtureError>>;

  /// Loads and validates the fixture. Fails with every fixture error if any record is invalid.
  [[nodiscard]] static CreateResult from_fixture(const std::filesystem::path& path,
                                                 const FixtureLimits& limits = {}) noexcept;

  /// Use from_fixture; the key keeps construction to validated contents.
  MockEventSource(ConstructionKey key, FixtureContents contents) noexcept;

  [[nodiscard]] SourceStatus next(ProcessEventV1& out) noexcept override;
  [[nodiscard]] SourceKind kind() const noexcept override { return SourceKind::synthetic_fixture; }

  /// Number of events in the fixture.
  [[nodiscard]] std::size_t size() const noexcept { return contents_.events.size(); }
  /// Number of events not yet returned by next().
  [[nodiscard]] std::size_t remaining() const noexcept { return size() - position_; }
  /// Fields of later 1.x records that were ignored while loading.
  [[nodiscard]] const std::vector<IgnoredField>& ignored_fields() const noexcept {
    return contents_.ignored_fields;
  }

 private:
  FixtureContents contents_;
  std::size_t position_{0};
};

}  // namespace agentforge::sensor
