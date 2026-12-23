#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::evidence::access {

/// Status of a case as the control plane last stated it. A revocation is the last version.
enum class CaseStatus : std::uint8_t { open, closed, revoked };

[[nodiscard]] std::string_view to_string(CaseStatus status) noexcept;

/// An inclusive range of evidence IDs (compared as text, which is the order of the UUIDs).
struct EvidenceRange {
  std::string first_evidence_id;
  std::string last_evidence_id;

  friend bool operator==(const EvidenceRange&, const EvidenceRange&) = default;
};

/// Case scope v1 (packages/contracts/schemas/evidence-access/case-scope.v1.schema.json).
struct CaseScope {
  std::string tenant_id;
  std::string case_id;
  std::uint64_t scope_version = 0;
  CaseStatus status = CaseStatus::open;
  std::string purpose;
  std::vector<std::string> source_ids;         // Sorted, unique, 1 to 256.
  std::optional<UtcTime> ingest_from_utc;      // Inclusive.
  std::optional<UtcTime> ingest_until_utc;     // Exclusive.
  std::vector<EvidenceRange> evidence_ranges;  // Empty: null on the wire, no restriction.

  friend bool operator==(const CaseScope&, const CaseScope&) = default;
};

[[nodiscard]] JsonValue case_scope_to_json(const CaseScope& scope);
/// Strict: exactly the contract's members, in canonical spelling, sorted and not overlapping.
[[nodiscard]] Result<CaseScope> decode_case_scope(const JsonValue& value);
[[nodiscard]] Result<std::string> canonical_case_scope(const CaseScope& scope);
/// H(agentforge/evidence/v1/case-scope, canonical(scope)). The one definition of the scope digest.
[[nodiscard]] Result<Sha256Digest> case_scope_digest(const CaseScope& scope);

/// The envelope fields a scope decision uses. All four are assigned or checked by ingestion.
struct ScopedRecord {
  std::string_view tenant_id;
  std::string_view source_id;
  std::string_view evidence_id;
  UtcTime ingest_time_utc;
};

/// True when the record is inside the scope: every condition must hold. Status is not looked at;
/// a revoked scope is refused before any record is read (scope_registration.hpp).
[[nodiscard]] bool scope_contains(const CaseScope& scope, const ScopedRecord& record) noexcept;

}  // namespace agentforge::evidence::access
