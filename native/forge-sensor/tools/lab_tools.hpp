#pragma once

#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/event_source.hpp"
#include "agentforge/sensor/health.hpp"
#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/wire/parser.hpp"

/// Portable parts of the lab harness (forge_sensor_smoke): the text shown in the owner
/// demonstration, the reconciliation of a finished run and the bounded raw record capture.
/// They are kept out of the Linux-only tool so that their tests run on every platform.
namespace agentforge::sensor::lab {

/// One line for people about one event (owner demonstration). Not a contract: the JSON written by
/// to_json_line() is. Process events keep the Phase 1B wording.
[[nodiscard]] std::string pretty_event_line(const NormalizedEvent& normalized);

/// Emitted records and failed ring-buffer reservations of every hook group together.
struct KernelTotals {
  std::uint64_t emitted{0};
  std::uint64_t rb_reserve_failed{0};

  friend bool operator==(const KernelTotals&, const KernelTotals&) = default;
};

[[nodiscard]] KernelTotals kernel_totals(const std::optional<KernelCounters>& process,
                                         const std::optional<KernelGroupCounters>& groups) noexcept;

/// Which equations hold for a run that has stopped.
struct RunReconciliation {
  /// seen = filtered + thread_exits_ignored + emitted + rb_reserve_failed.
  bool process_group{false};
  /// FileKernelCounters::reconciles(); true when the group is not loaded.
  bool file_group{false};
  /// NetworkKernelCounters::reconciles(); true when the group is not loaded.
  bool network_group{false};
  /// seq_allocated = sum over groups of (emitted + rb_reserve_failed); true for a source without
  /// group counters.
  bool sequence_allocation{false};
  /// Emitted by every group = received + malformed + undelivered at stop.
  bool kernel_to_userspace{false};
  /// The stage equations of health.hpp from the source to the sink, lifecycle records included
  /// (health 1.3: normalized + lifecycle_generated = sequenced + sequence_exhausted_drops).
  bool pipeline{false};

  [[nodiscard]] bool ok() const noexcept {
    return process_group && file_group && network_group && sequence_allocation &&
           kernel_to_userspace && pipeline;
  }

  friend bool operator==(const RunReconciliation&, const RunReconciliation&) = default;
};

[[nodiscard]] RunReconciliation reconcile_run(const std::optional<KernelCounters>& process,
                                              const std::optional<KernelGroupCounters>& groups,
                                              const StageCounters& stages,
                                              std::uint64_t undelivered_at_stop) noexcept;

inline constexpr std::string_view kRawCaptureSchema = "agentforge.sensor.lab_raw_capture";
/// Upper limit of --raw-capture-max.
inline constexpr std::size_t kRawCaptureLimit = 256;
/// Wire record types a capture can hold: exec, exit, the three file and the three TCP types.
inline constexpr std::size_t kRawCaptureTypes = 8;

/// Bounded capture of raw kernel records for parser regression tests (DEC-1C-06, DEC-1C-16).
///
/// A record is kept only when all of these hold:
/// - it was normalized, so it passed the parser, the workload scope check and the redaction
///   policy (a record of a dropped event never reaches the capture);
/// - its workload is marked synthetic in the configuration;
/// - a file record: every path it carries is written verbatim by the policy, or could not be read
///   by the kernel program (then the field is empty). A record with a redacted path is not kept;
/// - a process record: it carries no exec filename;
/// - the capture and its share for the record's type are not full.
///
/// remember_batch() and consider() are called from the pipeline's producer thread; the other
/// members after the pipeline stopped.
class RawCapture {
 public:
  /// `max_records` is clamped to 1..kRawCaptureLimit. Each record type gets an equal share
  /// (at least one record), so a frequent type cannot fill the capture.
  explicit RawCapture(std::size_t max_records);

  /// Keeps a copy of the records the source just delivered; replaces the previous batch.
  void remember_batch(std::span<const RawRecord> batch);
  /// Decides about one normalized event and copies its record from the remembered batch.
  void consider(const wire::ParsedEvent& parsed, const NormalizedEvent& normalized);

  [[nodiscard]] std::size_t captured() const noexcept { return records_.size(); }
  [[nodiscard]] std::size_t max_records() const noexcept { return max_records_; }
  /// Events that were not eligible (not synthetic, a path not verbatim, an exec filename).
  [[nodiscard]] std::uint64_t not_eligible() const noexcept { return not_eligible_; }
  /// Eligible events not kept because the capture or the type's share was full.
  [[nodiscard]] std::uint64_t over_limit() const noexcept { return over_limit_; }
  /// Eligible events whose record was not in the remembered batch (a harness error).
  [[nodiscard]] std::uint64_t not_found() const noexcept { return not_found_; }

  /// One JSON line per record: schema, schema_version, record_type, cpu, kernel_seq (decimal
  /// string), size and hex (lower case, the record's bytes).
  [[nodiscard]] std::string to_json_lines() const;

 private:
  struct Captured {
    std::uint8_t type{0};
    std::uint32_t cpu{0};
    std::uint64_t kernel_seq{0};
    std::vector<std::byte> bytes;
  };

  std::size_t max_records_;
  std::size_t per_type_;
  std::vector<RawRecord> batch_;
  std::vector<Captured> records_;
  std::array<std::size_t, kRawCaptureTypes> by_type_{};
  std::uint64_t not_eligible_{0};
  std::uint64_t over_limit_{0};
  std::uint64_t not_found_{0};
};

/// Decodes the output of RawCapture::to_json_lines() back into records (for tests and for the
/// review of a capture before it becomes a fixture). Fails on any malformed line.
[[nodiscard]] Result<std::vector<std::vector<std::byte>>> parse_raw_capture(std::string_view text);

/// Forwards to another source and shows every delivered batch to a RawCapture.
class CapturingSource final : public EventSource {
 public:
  /// Both must outlive this object.
  CapturingSource(EventSource& inner, RawCapture& capture) noexcept
      : inner_(inner), capture_(capture) {}

  [[nodiscard]] Result<void> start(const SourceStartOptions& options) override {
    return inner_.start(options);
  }
  [[nodiscard]] Result<std::size_t> poll(std::span<RawRecord> out,
                                         std::chrono::milliseconds timeout) override;
  void stop() noexcept override { inner_.stop(); }
  [[nodiscard]] SourceKind kind() const noexcept override { return inner_.kind(); }
  [[nodiscard]] SourceCapabilities capabilities() const override { return inner_.capabilities(); }
  [[nodiscard]] SourceCounters counters() const noexcept override { return inner_.counters(); }
  [[nodiscard]] std::optional<KernelCounters> kernel_counters() const noexcept override {
    return inner_.kernel_counters();
  }
  [[nodiscard]] std::optional<KernelGroupCounters> kernel_group_counters() const noexcept override {
    return inner_.kernel_group_counters();
  }
  [[nodiscard]] std::optional<CoverageReport> coverage() const override {
    return inner_.coverage();
  }
  [[nodiscard]] bool exhausted() const noexcept override { return inner_.exhausted(); }

 private:
  EventSource& inner_;
  RawCapture& capture_;
};

/// Forwards to another normalizer and offers every event it produced to a RawCapture.
class CapturingNormalizer final : public Normalizer {
 public:
  /// Both must outlive this object.
  CapturingNormalizer(Normalizer& inner, RawCapture& capture) noexcept
      : inner_(inner), capture_(capture) {}

  [[nodiscard]] Result<NormalizedEvent> normalize(const wire::ParsedEvent& parsed,
                                                  const NormalizationContext& context) override;

 private:
  Normalizer& inner_;
  RawCapture& capture_;
};

}  // namespace agentforge::sensor::lab
