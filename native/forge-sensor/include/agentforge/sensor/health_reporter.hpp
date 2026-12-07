#pragma once

#include <cstddef>
#include <mutex>
#include <ostream>
#include <vector>

#include "agentforge/sensor/health.hpp"

namespace agentforge::sensor {

/// Receives health snapshots. report() must not throw and must not block indefinitely; it may be
/// called from any pipeline thread.
class HealthReporter {
 public:
  virtual ~HealthReporter() = default;
  HealthReporter(const HealthReporter&) = delete;
  HealthReporter& operator=(const HealthReporter&) = delete;
  HealthReporter(HealthReporter&&) = delete;
  HealthReporter& operator=(HealthReporter&&) = delete;

  virtual void report(const HealthSnapshot& snapshot) noexcept = 0;

 protected:
  HealthReporter() = default;
};

/// Keeps every snapshot, up to a fixed maximum (later ones are counted, not stored); for tests.
class RecordingHealthReporter final : public HealthReporter {
 public:
  explicit RecordingHealthReporter(std::size_t max_snapshots = 10'000)
      : max_snapshots_(max_snapshots) {}

  void report(const HealthSnapshot& snapshot) noexcept override;

  [[nodiscard]] std::vector<HealthSnapshot> snapshots() const;
  [[nodiscard]] std::size_t discarded() const;

 private:
  mutable std::mutex mutex_;
  std::size_t max_snapshots_;
  std::vector<HealthSnapshot> snapshots_;
  std::size_t discarded_{0};
};

/// Writes each snapshot as one contract JSON line to a caller-provided stream (structured log).
/// The stream must outlive the reporter. Write failures are counted, never thrown.
class LogHealthReporter final : public HealthReporter {
 public:
  explicit LogHealthReporter(std::ostream& output) noexcept : output_(output) {}

  void report(const HealthSnapshot& snapshot) noexcept override;
  [[nodiscard]] std::size_t write_failures() const;

 private:
  mutable std::mutex mutex_;
  std::ostream& output_;
  std::size_t write_failures_{0};
};

}  // namespace agentforge::sensor
