#pragma once

#include <mutex>
#include <ostream>
#include <string_view>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::forensics {

/// What the service says about itself: one JSON object per line with the time, the name of the
/// event and its details. No line holds content of a submission, a key or a certificate. These
/// lines are for whoever runs the service. The record of what happened is in the vault's logs.
class ServiceLog {
 public:
  /// Both outlive the log. `clock` is called from every thread.
  ServiceLog(std::ostream& out, evidence::Clock& clock) : out_(&out), clock_(&clock) {}

  /// Thread-safe. `details` is an object.
  void write(std::string_view event, evidence::JsonValue details);

 private:
  std::mutex mutex_;
  std::ostream* out_;
  evidence::Clock* clock_;
};

}  // namespace agentforge::forensics
