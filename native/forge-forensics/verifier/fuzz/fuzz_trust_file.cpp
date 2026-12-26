#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>

#include "agentforge/forensics/verifier/trust_file.hpp"

// Any text is either refused or a trust file with at least one key. Nothing crashes.
// NOLINTNEXTLINE(readability-identifier-naming): libFuzzer entry point.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as text.
  const std::string_view text(reinterpret_cast<const char*>(data), size);
  const auto trust = agentforge::forensics::verifier::read_trust_file(text);
  if (trust && trust.value().keys.size() == 0) {
    std::abort();
  }
  return 0;
}
