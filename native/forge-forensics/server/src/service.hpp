#pragma once

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/sensor/transport/connection.hpp"
#include "service_log.hpp"
#include "service_status.hpp"
#include "session.hpp"
#include "vault_writer.hpp"

namespace agentforge::forensics {

struct ServiceSettings {
  /// batches_waiting and accepts_unsigned come from the vault's configuration.
  SessionSettings session;
  /// How often a stop is noticed, and how long a listener that failed is left alone.
  std::chrono::milliseconds accept_wait{200};
  std::chrono::milliseconds upkeep_interval{1000};
};

/// The ingestion service (FR-FOR-001): takes connections of collectors and hands what they send to
/// the vault's one writer. The vault's configuration bounds the sessions and the batches that wait.
class Service {
 public:
  /// Fails with config_invalid for unusable settings, and for a vault that takes signed batches
  /// only: transport 1.0 carries no signature, and with AnswerRules::published no answer would tell
  /// the collectors so. `log` outlives the service.
  [[nodiscard]] static VaultResult<std::unique_ptr<Service>> create(
      std::unique_ptr<Ingestor> ingestor, const ServiceSettings& settings, ServiceLog& log);
  Service(const Service&) = delete;
  Service& operator=(const Service&) = delete;
  Service(Service&&) = delete;
  Service& operator=(Service&&) = delete;
  ~Service();

  /// Serves until stop() or until the listener cannot go on. Then every session is told, what was
  /// read is written, and the last checkpoints follow. Call once.
  [[nodiscard]] VaultResult<void> run(sensor::transport::Listener& listener);
  /// From any thread.
  void stop() noexcept { stopping_.store(true); }

  [[nodiscard]] const ServiceStatus& status() const noexcept { return status_; }
  [[nodiscard]] std::size_t active_sessions() const noexcept { return active_.load(); }
  /// Only before run() and after it.
  [[nodiscard]] Ingestor& ingestor() noexcept { return writer_.ingestor(); }

 private:
  struct Worker {
    std::unique_ptr<sensor::transport::Connection> connection;
    std::thread thread;
    std::atomic<bool> done{false};
  };
  Service(std::unique_ptr<Ingestor> ingestor, const ServiceSettings& settings,
          std::size_t max_sessions, ServiceLog& log);

  [[nodiscard]] VaultResult<void> accept_until_stopped(sensor::transport::Listener& listener);
  void start_session(std::unique_ptr<sensor::transport::Connection> connection);
  void serve(Worker& worker);
  void refuse_busy(sensor::transport::Connection& connection);
  void reap(bool all);

  ServiceSettings settings_;
  std::size_t max_sessions_;
  ServiceLog* log_;
  ServiceStatus status_;
  VaultWriter writer_;
  std::atomic<bool> stopping_{false};
  std::atomic<std::size_t> active_{0};
  std::vector<std::unique_ptr<Worker>> workers_;
};

}  // namespace agentforge::forensics
