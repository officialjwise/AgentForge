// libFuzzer harness: the raw wire parser, then the normalizer and the JSON writer on every record
// the parser accepts, plus the round trip parse(encode(parse(x))) == parse(x).
//
// Phase 1C adds a privacy invariant: under the redact-everything policy no file event carries any
// part of a requested path, whatever bytes the record holds.

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <optional>
#include <span>
#include <variant>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

namespace sensor = agentforge::sensor;

namespace {

sensor::RedactionPolicy fuzz_policy() {
  sensor::RedactionPolicy policy;
  policy.policy_version = "fuzz-policy-1";
  policy.rules = {{"/srv/synthetic/work/private", sensor::RedactionAction::drop_event},
                  {"/srv/synthetic/work", sensor::RedactionAction::verbatim},
                  {"/srv/synthetic", sensor::RedactionAction::prefix_only}};
  policy.default_action = sensor::RedactionAction::prefix_only;
  return policy;
}

bool fully_redacted(const sensor::EventPath& path) {
  return !path.text.has_value() || *path.text == sensor::kRedactedMarker;
}

}  // namespace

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
  static sensor::FileNetNormalizer normalizer(clock, resolver, "fuzz", fuzz_policy());
  static sensor::FileNetNormalizer redact_all(clock, resolver, "fuzz",
                                              sensor::redact_everything_policy());
  const sensor::NormalizationContext context{"fuzz-collector", sensor::BootId{}, 1,
                                             sensor::SourceKind::synthetic_fixture};
  const auto normalized = normalizer.normalize(parsed.value(), context);
  if (normalized.has_value()) {
    static_cast<void>(sensor::to_json_line(normalized.value()));
  }
  const auto redacted = redact_all.normalize(parsed.value(), context);
  if (redacted.has_value()) {
    if (const auto* file = std::get_if<sensor::FileDetail>(&redacted.value().detail)) {
      if (!fully_redacted(file->path) ||
          (file->new_path.has_value() && !fully_redacted(*file->new_path))) {
        std::abort();  // a path survived the redact-everything policy
      }
    }
    static_cast<void>(sensor::to_json_line(redacted.value()));
  }
  return 0;
}
