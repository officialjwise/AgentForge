#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/redaction.hpp"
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

  /// Errors: ErrorCode::out_of_scope (filtered by the resolver), ErrorCode::invalid_record
  /// (the record cannot form a valid contract event, for example PID 0) or
  /// ErrorCode::dropped_by_policy (the redaction policy forbids emitting the event).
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

/// The Phase 1C normalizer: process records exactly as ProcessNormalizer, plus file and network
/// records.
///
/// File records: every requested path goes through the redaction policy here, before the event
/// exists outside this call; a drop_event decision for the path (or, for a rename, for either
/// path) returns ErrorCode::dropped_by_policy. mode is set only when the open flags ask for
/// creation; flags and mode are null when the kernel program could not read them; the result is
/// carried as the positive errno value, 0 for success.
/// Network records: addresses are written as text, an all-zero address or a zero port is null
/// (not assigned), and addr_scope classifies the destination address.
/// Shared rules are those of ProcessNormalizer (cgroup_id, comm, times, workload identity); file
/// and network events have no parent and no exit code.
class FileNetNormalizer final : public Normalizer {
 public:
  /// `clock` and `resolver` must outlive the normalizer. `policy` must have passed validate();
  /// see PathRedactor for what happens when it has not.
  FileNetNormalizer(const Clock& clock, WorkloadResolver& resolver,
                    std::optional<std::string> config_version, RedactionPolicy policy);

  [[nodiscard]] Result<NormalizedEvent> normalize(const wire::ParsedEvent& parsed,
                                                  const NormalizationContext& context) override;

  [[nodiscard]] const std::string& redaction_policy_version() const noexcept {
    return redactor_.policy_version();
  }

 private:
  [[nodiscard]] Result<NormalizedEvent> identity(const wire::ParsedEvent& parsed,
                                                 const NormalizationContext& context);

  const Clock& clock_;
  WorkloadResolver& resolver_;
  std::optional<std::string> config_version_;
  ProcessNormalizer process_;
  PathRedactor redactor_;
};

/// True when `text` is well-formed UTF-8 (no overlong forms, surrogates or values above U+10FFFF).
[[nodiscard]] bool is_valid_utf8(std::string_view text) noexcept;

}  // namespace agentforge::sensor
