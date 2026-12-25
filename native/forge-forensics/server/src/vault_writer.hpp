#pragma once

#include <chrono>
#include <condition_variable>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <string>
#include <thread>

#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "service_log.hpp"

namespace agentforge::forensics {

/// The one thread that writes to the vault (ADR-0040 section 4). Sessions hand it jobs, and it runs
/// them one at a time in the order they came, so the answers of a session leave in the order of its
/// batches. Between jobs it does what is due: checkpoints, heartbeats, summaries of refusals and
/// releases that nobody finished.
class VaultWriter {
 public:
  using Job = std::function<void(Ingestor&)>;

  /// `log` outlives the writer. Nothing else uses the ingestor until stop() has returned.
  VaultWriter(std::unique_ptr<Ingestor> ingestor, ServiceLog& log,
              std::chrono::milliseconds upkeep_interval);
  VaultWriter(const VaultWriter&) = delete;
  VaultWriter& operator=(const VaultWriter&) = delete;
  VaultWriter(VaultWriter&&) = delete;
  VaultWriter& operator=(VaultWriter&&) = delete;
  ~VaultWriter();

  /// Throws std::system_error when no thread can be started.
  void start();
  /// Queues a job. The caller bounds how many it has waiting. False: the writer stops, and the job
  /// will not run.
  [[nodiscard]] bool post(Job job);
  /// Runs what is queued, writes the last summaries and checkpoints, and ends the thread.
  void stop();

  /// Only before start() and after stop().
  [[nodiscard]] Ingestor& ingestor() noexcept { return *ingestor_; }

 private:
  void run();
  void run_job(const Job& job);
  void do_upkeep(bool last);
  /// Says a problem once, and once more when it changed or came back.
  void report(const std::string& step, const VaultResult<void>& result);
  void report_blocked();
  /// Says once that tenants are refused for want of room, again when the list changed, and once
  /// that it is over.
  void report_room();

  std::unique_ptr<Ingestor> ingestor_;
  ServiceLog* log_;
  std::chrono::milliseconds upkeep_interval_;

  std::mutex mutex_;
  std::condition_variable changed_;
  std::deque<Job> jobs_;
  bool stopping_ = false;

  // The writer's thread only.
  std::map<std::string, VaultError> problems_;
  std::set<std::string> reported_blocked_;
  std::string reported_without_room_;
  std::thread thread_;
};

}  // namespace agentforge::forensics
