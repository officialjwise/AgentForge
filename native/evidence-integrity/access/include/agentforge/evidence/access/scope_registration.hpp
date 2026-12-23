#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/hash.hpp"

namespace agentforge::evidence::access {

/// The rules for registering case scopes and for checking a request's scope, as pure functions
/// over the state a vault keeps for one case. They read nothing and write nothing: the vault
/// applies the returned action under its per-tenant lock, durably, before it answers
/// (packages/contracts/evidence-access/evidence-access-v1.md, section 5).

/// An inclusive range of scope version numbers.
struct VersionRange {
  std::uint64_t first = 0;
  std::uint64_t last = 0;

  friend bool operator==(const VersionRange&, const VersionRange&) = default;
};

/// The statement that a version resolves a recorded conflict. Its content is a person's decision;
/// the vault checks only that it names the open conflict and exactly the numbers it skips.
struct ScopeResolution {
  std::string conflict_id;
  std::optional<VersionRange> superseded;
  std::string decision_id;

  friend bool operator==(const ScopeResolution&, const ScopeResolution&) = default;
};

/// One registered version.
struct RegisteredVersion {
  std::uint64_t version = 0;
  Sha256Digest digest;
  CaseStatus status = CaseStatus::open;
  std::string purpose;
  std::optional<ScopeResolution> resolution;

  friend bool operator==(const RegisteredVersion&, const RegisteredVersion&) = default;
};

/// What the vault holds for one case identifier. `versions` is in ascending order and never empty.
struct RegisteredCase {
  std::string tenant_id;
  std::string case_id;
  std::vector<RegisteredVersion> versions;
  std::optional<std::string> open_conflict_id;

  friend bool operator==(const RegisteredCase&, const RegisteredCase&) = default;
};

enum class RegistrationAction : std::uint8_t {
  /// Append this version (and close the open conflict when the proposal resolves it).
  append,
  /// Append nothing; answer with the registered state again.
  acknowledge,
  /// Append a scope-conflict record with both digests, then refuse. From then on every read of
  /// the case is refused.
  record_conflict,
  /// Refuse; the scope history is unchanged.
  refuse,
};

[[nodiscard]] std::string_view to_string(RegistrationAction action) noexcept;

struct RegistrationDecision {
  RegistrationAction action = RegistrationAction::refuse;
  /// Set for record_conflict and refuse.
  std::optional<AccessRefusal> refusal;
  /// True only for a case identifier that belongs to another tenant: the vault writes the
  /// rejection log and alerts the operator. Nothing in the answer reveals it.
  bool operator_alert = false;

  friend bool operator==(const RegistrationDecision&, const RegistrationDecision&) = default;
};

/// Decides one registration. `existing` is the state held for this case identifier under any
/// tenant, or nullptr when there is none. `digest` is the vault's own digest of `proposed`.
[[nodiscard]] RegistrationDecision decide_registration(
    const RegisteredCase* existing, const CaseScope& proposed, const Sha256Digest& digest,
    const std::optional<ScopeResolution>& resolution);

/// The state after an appended version (append): closes the open conflict that it resolves.
[[nodiscard]] RegisteredCase with_version(const RegisteredCase* existing, const CaseScope& appended,
                                          const Sha256Digest& digest,
                                          const std::optional<ScopeResolution>& resolution);
/// The state after a scope-conflict record (record_conflict).
[[nodiscard]] RegisteredCase with_conflict(RegisteredCase existing, std::string conflict_id);

struct ScopeCheck {
  /// Unset when the request may proceed under the registered scope.
  std::optional<AccessRefusal> refusal;
  /// True when a scope-conflict record must be appended (registered version, other digest).
  bool record_conflict = false;

  friend bool operator==(const ScopeCheck&, const ScopeCheck&) = default;
};

/// Compares the scope a request was authorized against with the registered one. Served only on an
/// exact match, and only for the purpose the registered scope names (scope_outside_case otherwise).
/// A case of another tenant is answered exactly like an unknown case.
[[nodiscard]] ScopeCheck check_request_scope(const RegisteredCase* existing,
                                             std::string_view tenant_id, std::uint64_t version,
                                             const Sha256Digest& digest, std::string_view purpose);

}  // namespace agentforge::evidence::access
