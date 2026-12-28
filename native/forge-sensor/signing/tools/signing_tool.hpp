#pragma once

#include <cstdint>
#include <ostream>
#include <span>
#include <string_view>

#include "agentforge/evidence/time.hpp"
#include "agentforge/sensor/spool/file_system.hpp"

/// forge-sensor-signing: makes, replaces and shows the key that a collector signs its evidence
/// with. Library code, so that tests run it without a process.
namespace agentforge::sensor::signing {

enum class ToolStatus : std::uint8_t {
  ok = 0,
  /// The state directory refuses: there is a key already, or it is not private.
  refused = 1,
  usage = 64,
};

struct ToolParts {
  spool::SpoolFileSystem* files = nullptr;
  evidence::RandomSource* random = nullptr;
  evidence::Clock* clock = nullptr;
};

/// Prints public parts only, as one JSON object.
[[nodiscard]] ToolStatus signing_tool_main(std::span<const std::string_view> given,
                                           const ToolParts& parts, std::ostream& out,
                                           std::ostream& err);

}  // namespace agentforge::sensor::signing
