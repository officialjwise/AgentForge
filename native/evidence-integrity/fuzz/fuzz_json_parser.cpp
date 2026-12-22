// Fuzz harness: strict parser and canonicalizer round trip. For any input the parser accepts,
// canonicalize -> parse -> canonicalize must give the same bytes. (Parsed values keep input
// member order, so values are compared through their canonical bytes.) Any violation aborts,
// which libFuzzer and the replay report.

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string>
#include <string_view>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/json.hpp"

// NOLINTNEXTLINE(readability-identifier-naming): libFuzzer entry point.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  using namespace agentforge::evidence;  // NOLINT(google-build-using-namespace)
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as text.
  const std::string_view text(reinterpret_cast<const char*>(data), size);
  auto parsed = parse_json(text);
  if (!parsed) {
    return 0;
  }
  auto first = canonicalize(parsed.value());
  if (!first) {
    std::abort();  // Everything the parser accepts is canonicalizable.
  }
  auto reparsed = parse_json(first.value());
  if (!reparsed) {
    std::abort();
  }
  auto second = canonicalize(reparsed.value());
  if (!second || second.value() != first.value()) {
    std::abort();
  }
  return 0;
}
