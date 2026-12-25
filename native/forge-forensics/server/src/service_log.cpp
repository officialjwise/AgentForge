#include "service_log.hpp"

#include <utility>

#include "agentforge/evidence/canonical.hpp"

namespace agentforge::forensics {

void ServiceLog::write(std::string_view event, evidence::JsonValue details) {
  const auto line = evidence::canonicalize(evidence::JsonValue::object({
      {"details", std::move(details)},
      {"event", event},
      {"time_utc", evidence::format_utc(clock_->now_utc())},
  }));
  const std::lock_guard lock(mutex_);
  *out_ << (line ? line.value() : std::string(R"({"event":"unprintable"})")) << '\n';
  out_->flush();
}

}  // namespace agentforge::forensics
