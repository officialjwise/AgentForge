#pragma once

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <functional>
#include <memory>
#include <span>
#include <vector>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/fixture_loader.hpp"
#include "agentforge/sensor/mock/fault_plan.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/wire/parser.hpp"

namespace agentforge::sensor::mock {

struct MockHooks {
  /// Called on the producer thread when FaultPlan::boot_change_at is reached (for example to
  /// reboot a FakeClock). Must not throw.
  std::function<void()> on_boot_change;
};

/// Replays synthetic fixture events as real raw_event_v1 wire records, with optional faults.
///
/// Records are encoded on demand, so a long replay (benchmarks) uses constant memory. The source
/// always labels itself synthetic_fixture: nothing it produces is live evidence, and no
/// configuration can change that. It is a test double and is never linked into a collector.
class MockEventSource final : public EventSource {
  struct ConstructionKey {
    explicit ConstructionKey() = default;
  };

 public:
  using CreateResult = Result<std::unique_ptr<MockEventSource>, std::vector<FixtureError>>;

  /// Loads and validates the fixture, then checks every record fits the wire layout. Fails with
  /// every fixture error, or with a constraint_violation for a record the wire cannot carry.
  [[nodiscard]] static CreateResult from_fixture(const std::filesystem::path& path,
                                                 FaultPlan plan = {}, MockHooks hooks = {},
                                                 const FixtureLimits& limits = {}) noexcept;

  /// Same as from_fixture with already loaded events.
  [[nodiscard]] static CreateResult from_events(std::vector<ProcessEventV1> events,
                                                FaultPlan plan = {}, MockHooks hooks = {});

  MockEventSource(ConstructionKey key, std::vector<wire::ParsedEvent> base, FaultPlan plan,
                  MockHooks hooks);

  [[nodiscard]] Result<void> start(const SourceStartOptions& options) override;
  [[nodiscard]] Result<std::size_t> poll(std::span<RawRecord> out,
                                         std::chrono::milliseconds timeout) override;
  void stop() noexcept override;
  [[nodiscard]] SourceKind kind() const noexcept override { return SourceKind::synthetic_fixture; }
  [[nodiscard]] SourceCapabilities capabilities() const override;
  [[nodiscard]] SourceCounters counters() const noexcept override;
  [[nodiscard]] bool exhausted() const noexcept override;

  /// Input records in one replay (fixture size times repeat).
  [[nodiscard]] std::size_t input_size() const noexcept { return total_; }

 private:
  [[nodiscard]] wire::ParsedEvent event_at(std::size_t index) const;
  [[nodiscard]] bool chosen(const std::vector<std::size_t>& positions, std::size_t index,
                            std::uint32_t per_mille, std::uint64_t salt) const;
  [[nodiscard]] RawRecord corrupt(RawRecord record, std::size_t index) const;
  void produce_next();

  std::vector<wire::ParsedEvent> base_;
  FaultPlan plan_;
  MockHooks hooks_;
  std::size_t total_;
  std::uint64_t cycle_period_ns_{0};

  // Producer-thread state.
  std::size_t cursor_{0};
  std::uint64_t kernel_seq_{0};
  std::uint64_t boot_rebase_ns_{0};
  std::deque<RawRecord> pending_;

  std::atomic<bool> started_{false};
  std::atomic<bool> stopped_{false};
  std::atomic<bool> start_failed_{false};
  std::atomic<bool> exhausted_{false};
  std::atomic<std::uint64_t> received_{0};
  std::atomic<std::uint64_t> dropped_{0};
};

}  // namespace agentforge::sensor::mock
