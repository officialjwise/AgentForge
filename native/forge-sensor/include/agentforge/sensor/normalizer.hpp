#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

namespace agentforge::sensor {

/// Stream identity and provenance the normalizer copies into every event. The pipeline fills it;
/// source_kind always comes from EventSource::kind(), so a normalizer can never relabel a source.
struct NormalizationContext {
  std::string_view collector_id;
  BootId boot_id;
  std::uint64_t stream_epoch{0};
  SourceKind source_kind{SourceKind::synthetic_fixture};
};

/// Turns a parsed wire record into a contract event. The sequence number is left at 0: the
/// pipeline assigns it only to events it accepts, so that sequence gaps mean loss.
class Normalizer {
 public:
  virtual ~Normalizer() = default;
  Normalizer(const Normalizer&) = delete;
  Normalizer& operator=(const Normalizer&) = delete;
  Normalizer(Normalizer&&) = delete;
  Normalizer& operator=(Normalizer&&) = delete;

  /// Errors: ErrorCode::out_of_scope (filtered by the resolver) or ErrorCode::invalid_record
  /// (the record cannot form a valid contract event, for example PID 0).
  [[nodiscard]] virtual Result<NormalizedEvent> normalize(const wire::ParsedEvent& parsed,
                                                          const NormalizationContext& context) = 0;

 protected:
  Normalizer() = default;
};

/// The process event normalizer. Field rules:
/// - parent: null unless both ppid and parent start time are non-zero.
/// - cgroup_id: null when the record carries 0.
/// - comm: null when empty or not valid UTF-8.
/// - observed_time_utc: the record's monotonic time mapped through the clock, or null.
/// - time_uncertainty_ns: the clock's mapping uncertainty, or null when unknown.
/// - synthetic_workload_id: the workload ID only when configuration marks the workload synthetic.
/// - The exec filename is never emitted (privacy review pending; see the 1A handoff).
class ProcessNormalizer final : public Normalizer {
 public:
  /// `clock` and `resolver` must outlive the normalizer.
  ProcessNormalizer(const Clock& clock, WorkloadResolver& resolver,
                    std::optional<std::string> config_version) noexcept;

  [[nodiscard]] Result<NormalizedEvent> normalize(const wire::ParsedEvent& parsed,
                                                  const NormalizationContext& context) override;

 private:
  const Clock& clock_;
  WorkloadResolver& resolver_;
  std::optional<std::string> config_version_;
};

/// True when `text` is well-formed UTF-8 (no overlong forms, surrogates or values above U+10FFFF).
[[nodiscard]] bool is_valid_utf8(std::string_view text) noexcept;

}  // namespace agentforge::sensor
