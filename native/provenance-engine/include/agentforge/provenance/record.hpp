#pragma once

#include <compare>
#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"

/// What the provenance graph and the timeline are made of (FR-FOR-007, FR-FOR-008, ADR-0055). The
/// engine verifies nothing. Whoever calls it says how far each record can be relied on.
namespace agentforge::provenance {

inline constexpr std::string_view kEngineName = "agentforge-provenance-engine";
/// Raised with every change of what the same input gives.
inline constexpr std::string_view kMappingVersion = "1";
inline constexpr std::string_view kRulesVersion = "1";

enum class Standing : std::uint8_t {
  /// The signature of its batch, its place in the batch and everything derived from it are good.
  verified,
  /// Nothing contradicts it, and something could not be checked. It never makes an edge observed.
  unverifiable,
  /// A check failed. It supports nothing and is only listed.
  excluded,
};
[[nodiscard]] std::string_view to_string(Standing standing) noexcept;

struct StreamId {
  std::string source_id;
  std::uint64_t epoch = 0;
  friend auto operator<=>(const StreamId&, const StreamId&) = default;
};

struct Record {
  std::string evidence_id;
  /// Unset for a record of an unsigned batch.
  std::optional<std::string> batch_id;
  StreamId stream;
  std::uint64_t sequence = 0;
  std::string source_type;
  std::optional<std::string> collector_id;
  std::optional<std::string> boot_id;
  std::optional<std::uint64_t> monotonic_ns;
  std::optional<evidence::UtcTime> event_time;
  std::optional<std::uint64_t> event_uncertainty_ms;
  std::optional<evidence::UtcTime> observed_time;
  std::optional<std::uint64_t> observed_uncertainty_ms;
  std::string event_type;
  /// The event as the source stated it, or as redaction left it.
  evidence::JsonValue event;
  Standing standing = Standing::unverifiable;
  bool is_redacted = false;
};

/// Why sequence numbers of a stream are not there. Whatever no range covers is unexplained.
enum class Absence : std::uint8_t { declared_loss, outside_export };
struct KnownAbsence {
  StreamId stream;
  std::uint64_t first = 0;
  std::uint64_t last = 0;
  Absence why = Absence::declared_loss;
};

/// How often the verification gave a reason that is not "verified".
struct FindingCount {
  std::string status;
  std::string reason;
  std::uint64_t count = 0;
};

struct Input {
  std::string export_id;
  std::string export_manifest_hash;
  std::string trust_file_hash;
  std::string verdict;
  bool is_redacted = false;
  std::vector<Record> records;
  std::vector<KnownAbsence> absences;
  std::vector<FindingCount> findings;
};

}  // namespace agentforge::provenance
