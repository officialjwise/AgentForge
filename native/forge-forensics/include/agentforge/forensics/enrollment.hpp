#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"

namespace agentforge::forensics {

enum class SubmitterType : std::uint8_t { collector, service };
enum class EnrollmentStatus : std::uint8_t { active, suspended, revoked };
[[nodiscard]] std::string_view to_string(SubmitterType type) noexcept;
[[nodiscard]] std::string_view to_string(EnrollmentStatus status) noexcept;

/// Enrollment record v1: which authenticated peer may submit for which tenant. The tenant of every
/// submission comes from here and from nowhere else (FR-EVD-002).
struct EnrollmentRecord {
  SubmitterType submitter_type = SubmitterType::collector;
  /// The collector_id, or the svc_ identifier of a service.
  std::string submitter_id;
  std::uint64_t version = 0;
  /// Empty for a service only.
  std::string tenant_id;
  EnrollmentStatus status = EnrollmentStatus::active;
  /// SHA-256 of the client certificate's public key information, 64 lowercase hex characters.
  std::optional<std::string> certificate_spki_sha256;
  std::vector<std::string> signing_key_ids;  // Sorted, unique.
  std::vector<std::string> source_ids;       // Sorted, unique.
  evidence::UtcTime enrolled_at_utc;

  friend bool operator==(const EnrollmentRecord&, const EnrollmentRecord&) = default;
};

[[nodiscard]] evidence::JsonValue enrollment_to_json(const EnrollmentRecord& record);
/// Strict decoding of enrollment-record.v1, with every rule the schema states in words.
[[nodiscard]] VaultResult<EnrollmentRecord> decode_enrollment(const evidence::JsonValue& value);

}  // namespace agentforge::forensics
