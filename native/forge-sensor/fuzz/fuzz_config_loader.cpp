// libFuzzer harness: the sensor configuration parser and validator.

#include <cstddef>
#include <cstdint>
#include <string_view>

#include "agentforge/sensor/config.hpp"

// NOLINTNEXTLINE(readability-identifier-naming): the libFuzzer entry point name is fixed.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as characters
  const std::string_view text(reinterpret_cast<const char*>(data), size);
  static_cast<void>(agentforge::sensor::parse_sensor_config(text));
  return 0;
}
