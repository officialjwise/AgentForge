#pragma once

#include <array>
#include <cstdint>
#include <map>
#include <mutex>
#include <string>
#include <string_view>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/ingestor.hpp"

namespace agentforge::forensics {

/// How a session ended.
enum class SessionEnd : std::uint8_t {
  peer_closed,
  error_received,
  error_sent,
  no_hello,
  connection_failed,
};
[[nodiscard]] std::string_view to_string(SessionEnd end) noexcept;

/// What the service did since it started, for whoever runs it. It is no evidence: the vault's logs
/// are. Thread-safe.
class ServiceStatus {
 public:
  void count(std::string_view what, std::uint64_t by = 1);
  void count_outcome(const IngestOutcome& outcome);
  void count_end(SessionEnd end);

  [[nodiscard]] std::uint64_t of(std::string_view what) const;
  /// One object with a member for everything that happened at least once.
  [[nodiscard]] evidence::JsonValue to_json() const;

 private:
  mutable std::mutex mutex_;
  std::map<std::string, std::uint64_t, std::less<>> counts_;
};

}  // namespace agentforge::forensics
