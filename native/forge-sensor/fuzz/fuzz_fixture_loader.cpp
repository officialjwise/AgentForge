// libFuzzer harness: the synthetic fixture reader (JSON Lines, contract v1), with small limits so
// that every limit path is reachable.

#include <cstddef>
#include <cstdint>
#include <sstream>
#include <string>

#include "agentforge/sensor/fixture_loader.hpp"

// NOLINTNEXTLINE(readability-identifier-naming): the libFuzzer entry point name is fixed.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as characters
  std::istringstream input(std::string(reinterpret_cast<const char*>(data), size));
  const agentforge::sensor::FixtureLimits limits{1024, 64, 32};
  static_cast<void>(agentforge::sensor::read_process_fixture(input, limits));
  return 0;
}
