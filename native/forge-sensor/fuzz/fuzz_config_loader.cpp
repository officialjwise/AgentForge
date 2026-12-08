// libFuzzer harness: the sensor configuration parser and validator, and the stand-alone path
// redaction policy reader (the same input goes to both). A policy the reader accepts must also pass
// validate(), so that no accepted policy can degrade to something else at run time.

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>

#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/redaction.hpp"

// NOLINTNEXTLINE(readability-identifier-naming): the libFuzzer entry point name is fixed.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as characters
  const std::string_view text(reinterpret_cast<const char*>(data), size);
  const auto config = agentforge::sensor::parse_sensor_config(text);
  if (config.has_value()) {
    const auto& embedded = config.value().redaction_policy;
    if (embedded.has_value() && !agentforge::sensor::validate(*embedded).has_value()) {
      std::abort();
    }
  }
  const auto policy = agentforge::sensor::parse_redaction_policy(text);
  if (policy.has_value() && !agentforge::sensor::validate(policy.value()).has_value()) {
    std::abort();
  }
  return 0;
}
