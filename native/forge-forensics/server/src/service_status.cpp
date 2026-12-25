#include "service_status.hpp"

#include <utility>

#include "agentforge/evidence/encoding.hpp"

namespace agentforge::forensics {

std::string_view to_string(SessionEnd end) noexcept {
  switch (end) {
    case SessionEnd::peer_closed:
      return "peer_closed";
    case SessionEnd::error_received:
      return "error_received";
    case SessionEnd::error_sent:
      return "error_sent";
    case SessionEnd::no_hello:
      return "no_hello";
    case SessionEnd::connection_failed:
      return "connection_failed";
  }
  return "unknown";
}

void ServiceStatus::count(std::string_view what, std::uint64_t by) {
  const std::lock_guard lock(mutex_);
  counts_[std::string(what)] += by;
}

void ServiceStatus::count_outcome(const IngestOutcome& outcome) {
  count("batches_" + std::string(to_string(outcome.status)));
  if (outcome.status == IngestStatus::refused) {
    count("refused_" + outcome.reason);
  }
}

void ServiceStatus::count_end(SessionEnd end) {
  count("sessions_ended_" + std::string(to_string(end)));
}

std::uint64_t ServiceStatus::of(std::string_view what) const {
  const std::lock_guard lock(mutex_);
  const auto found = counts_.find(what);
  return found == counts_.end() ? 0 : found->second;
}

evidence::JsonValue ServiceStatus::to_json() const {
  const std::lock_guard lock(mutex_);
  auto counts = evidence::JsonValue::object({});
  for (const auto& [what, number] : counts_) {
    counts.set(what, evidence::to_decimal(number));
  }
  return counts;
}

}  // namespace agentforge::forensics
