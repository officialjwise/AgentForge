// libFuzzer harness: the raw wire parser, then the normalizer and the JSON writer on every record
// the parser accepts, plus the round trip parse(encode(parse(x))) == parse(x).

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <optional>
#include <span>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

namespace sensor = agentforge::sensor;

// NOLINTNEXTLINE(readability-identifier-naming): the libFuzzer entry point name is fixed.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  const auto bytes = std::as_bytes(std::span<const std::uint8_t>(data, size));
  const auto parsed = sensor::wire::parse_raw_event(bytes);
  if (!parsed.has_value()) {
    return 0;
  }
  const auto encoded = sensor::mock::encode(parsed.value());
  const auto reparsed = sensor::wire::parse_raw_event(encoded.view());
  if (!reparsed.has_value() || !(reparsed.value() == parsed.value())) {
    std::abort();  // the encoder and parser disagree
  }
  static const sensor::FakeClock clock(sensor::BootId{}, 5'000'000'000, sensor::UtcTime{0});
  static sensor::StaticWorkloadResolver resolver({{sensor::CgroupId{4242}, "wl-fuzz", true}},
                                                 std::nullopt);
  static sensor::ProcessNormalizer normalizer(clock, resolver, "fuzz");
  const sensor::NormalizationContext context{"fuzz-collector", sensor::BootId{}, 1,
                                             sensor::SourceKind::synthetic_fixture};
  const auto normalized = normalizer.normalize(parsed.value(), context);
  if (normalized.has_value()) {
    static_cast<void>(sensor::to_json_line(normalized.value()));
  }
  return 0;
}
