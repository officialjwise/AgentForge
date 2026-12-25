#include "vault_writer.hpp"

#include <exception>
#include <utility>

#include "agentforge/evidence/json.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;

[[nodiscard]] JsonValue describe(const VaultError& error) {
  return JsonValue::object({{"code", to_string(error.code)}, {"detail", error.detail}});
}

}  // namespace

VaultWriter::VaultWriter(std::unique_ptr<Ingestor> ingestor, ServiceLog& log,
                         std::chrono::milliseconds upkeep_interval)
    : ingestor_(std::move(ingestor)), log_(&log), upkeep_interval_(upkeep_interval) {}

VaultWriter::~VaultWriter() { stop(); }

void VaultWriter::start() {
  report_blocked();
  thread_ = std::thread([this] { run(); });
}

bool VaultWriter::post(Job job) {
  {
    const std::lock_guard lock(mutex_);
    if (stopping_) {
      return false;
    }
    jobs_.push_back(std::move(job));
  }
  changed_.notify_one();
  return true;
}

void VaultWriter::stop() {
  {
    const std::lock_guard lock(mutex_);
    stopping_ = true;
  }
  changed_.notify_one();
  if (thread_.joinable()) {
    thread_.join();
  }
}

void VaultWriter::run() {
  auto next_upkeep = std::chrono::steady_clock::now() + upkeep_interval_;
  while (true) {
    Job job;
    {
      std::unique_lock lock(mutex_);
      changed_.wait_until(lock, next_upkeep, [this] { return stopping_ || !jobs_.empty(); });
      if (jobs_.empty() && stopping_) {
        break;
      }
      if (!jobs_.empty()) {
        job = std::move(jobs_.front());
        jobs_.pop_front();
      }
    }
    if (job) {
      run_job(job);
    }
    // Also while jobs keep coming: a checkpoint must not wait for a quiet moment.
    if (std::chrono::steady_clock::now() >= next_upkeep) {
      do_upkeep(false);
      next_upkeep = std::chrono::steady_clock::now() + upkeep_interval_;
    }
  }
  do_upkeep(true);
}

void VaultWriter::run_job(const Job& job) {
  try {
    job(*ingestor_);
  } catch (const std::exception&) {
    log_->write("job_failed", JsonValue::object({}));
  }
  report_blocked();
}

void VaultWriter::do_upkeep(bool last) {
  try {
    report("heartbeats", last ? VaultResult<void>::success() : ingestor_->check_heartbeats());
    report("releases", ingestor_->close_releases());
    report("summaries", ingestor_->summarize(last));
    report("checkpoints", ingestor_->checkpoint(last));
    const auto& unattributed = ingestor_->unattributed_problem();
    report("unattributed_refusals", unattributed.has_value()
                                        ? VaultResult<void>::failure(*unattributed)
                                        : VaultResult<void>::success());
    report_room();
  } catch (const std::exception&) {
    log_->write("upkeep_failed", JsonValue::object({}));
  }
  report_blocked();
}

void VaultWriter::report(const std::string& step, const VaultResult<void>& result) {
  if (result) {
    if (problems_.erase(step) > 0) {
      log_->write("problem_over", JsonValue::object({{"step", step}}));
    }
    return;
  }
  const auto known = problems_.find(step);
  if (known != problems_.end() && known->second == result.error()) {
    return;
  }
  problems_.insert_or_assign(step, result.error());
  log_->write("problem", JsonValue::object({{"step", step}, {"error", describe(result.error())}}));
}

// A collector cannot tell a full vault from a passing outage: transport 1.0 has one word for both,
// and the collector comes back for ever. So the service's own log says it, for a person.
void VaultWriter::report_room() {
  std::string now;
  for (const auto& [tenant_id, quota] : ingestor_->without_room()) {
    now.append(now.empty() ? "" : "; ").append(tenant_id).append(": ").append(quota);
  }
  if (now == reported_without_room_) {
    return;
  }
  if (now.empty()) {
    log_->write("problem_over", JsonValue::object({{"step", "room"}}));
  } else {
    log_->write("problem", JsonValue::object({{"step", "room"}, {"error", "vault_full: " + now}}));
  }
  reported_without_room_ = std::move(now);
}

void VaultWriter::report_blocked() {
  for (const auto& [tenant_id, error] : ingestor_->blocked()) {
    if (reported_blocked_.insert(tenant_id).second) {
      log_->write("tenant_blocked",
                  JsonValue::object({{"tenant_id", tenant_id}, {"error", describe(error)}}));
    }
  }
}

}  // namespace agentforge::forensics
