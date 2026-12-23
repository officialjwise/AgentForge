#include "agentforge/evidence/access/scope_registration.hpp"

#include <algorithm>
#include <string>
#include <utility>

namespace agentforge::evidence::access {
namespace {

using Code = AccessErrorCode;

RegistrationDecision refuse(Code code, const char* detail,
                            std::optional<std::uint64_t> registered = std::nullopt) {
  return {RegistrationAction::refuse, AccessRefusal{code, detail, registered}, false};
}

const RegisteredVersion* find_version(const RegisteredCase& existing, std::uint64_t version) {
  const auto found = std::ranges::find(existing.versions, version, &RegisteredVersion::version);
  return found == existing.versions.end() ? nullptr : &*found;
}

// The first registration of a case identifier.
RegistrationDecision decide_first(const CaseScope& proposed,
                                  const std::optional<ScopeResolution>& resolution) {
  if (proposed.scope_version != 1) {
    return refuse(Code::scope_version_unregistered, "the first version to register is 1");
  }
  if (resolution.has_value()) {
    return refuse(Code::request_invalid, "a resolution for a case without a recorded conflict");
  }
  return {RegistrationAction::append, std::nullopt, false};
}

// A version proposed while a conflict is open: only the exact resolution is accepted.
RegistrationDecision decide_resolution(const RegisteredCase& existing, std::uint64_t version,
                                       const std::optional<ScopeResolution>& resolution) {
  const std::uint64_t last = existing.versions.back().version;
  const auto still_open = [last](const char* detail) {
    return refuse(Code::scope_conflict, detail, last);
  };
  if (!resolution.has_value()) {
    return still_open("the case has an open scope conflict");
  }
  if (existing.open_conflict_id != resolution->conflict_id) {
    return still_open("the resolution names another conflict");
  }
  if (version <= last) {
    return still_open("a resolving version must be higher than the registered one");
  }
  const bool skips = version - last > 1;
  const auto expected =
      skips ? std::optional<VersionRange>(VersionRange{last + 1, version - 1}) : std::nullopt;
  if (resolution->superseded != expected) {
    return still_open("the resolution does not list exactly the versions it skips");
  }
  return {RegistrationAction::append, std::nullopt, false};
}

}  // namespace

std::string_view to_string(RegistrationAction action) noexcept {
  switch (action) {
    case RegistrationAction::append:
      return "append";
    case RegistrationAction::acknowledge:
      return "acknowledge";
    case RegistrationAction::record_conflict:
      return "record_conflict";
    case RegistrationAction::refuse:
      return "refuse";
  }
  return "unknown";
}

RegistrationDecision decide_registration(const RegisteredCase* existing, const CaseScope& proposed,
                                         const Sha256Digest& digest,
                                         const std::optional<ScopeResolution>& resolution) {
  if (existing == nullptr || existing->versions.empty()) {
    return decide_first(proposed, resolution);
  }
  if (existing->tenant_id != proposed.tenant_id) {
    auto decision = refuse(Code::not_found, "the case identifier belongs to another tenant");
    decision.operator_alert = true;
    return decision;
  }
  const RegisteredVersion& last = existing->versions.back();
  const RegisteredVersion* same = find_version(*existing, proposed.scope_version);
  // The same version with the same digest is a repeat; a stated resolution must be the stored one.
  const bool repeat = same != nullptr && same->digest == digest &&
                      (!resolution.has_value() || same->resolution == resolution);
  if (last.status == CaseStatus::revoked) {
    return repeat ? RegistrationDecision{RegistrationAction::acknowledge, std::nullopt, false}
                  : refuse(Code::scope_revoked, "no version follows a revocation", last.version);
  }
  if (existing->open_conflict_id.has_value()) {
    return decide_resolution(*existing, proposed.scope_version, resolution);
  }
  if (repeat) {
    return {RegistrationAction::acknowledge, std::nullopt, false};
  }
  if (same != nullptr && same->digest != digest) {
    return {RegistrationAction::record_conflict,
            AccessRefusal{Code::scope_conflict, "the version is registered with another digest",
                          last.version},
            false};
  }
  if (same != nullptr) {
    return refuse(Code::request_invalid, "a repeat with a different resolution", last.version);
  }
  if (proposed.scope_version < last.version) {
    return refuse(Code::scope_stale, "the version number was superseded by a resolution",
                  last.version);
  }
  if (proposed.scope_version - last.version > 1) {
    return refuse(Code::scope_version_unregistered, "earlier versions are missing", last.version);
  }
  if (resolution.has_value()) {
    return refuse(Code::request_invalid, "a resolution for a case without a recorded conflict",
                  last.version);
  }
  return {RegistrationAction::append, std::nullopt, false};
}

RegisteredCase with_version(const RegisteredCase* existing, const CaseScope& appended,
                            const Sha256Digest& digest,
                            const std::optional<ScopeResolution>& resolution) {
  RegisteredCase next =
      existing != nullptr ? *existing
                          : RegisteredCase{appended.tenant_id, appended.case_id, {}, std::nullopt};
  next.versions.push_back(
      {appended.scope_version, digest, appended.status, appended.purpose, resolution});
  next.open_conflict_id.reset();
  return next;
}

RegisteredCase with_conflict(RegisteredCase existing, std::string conflict_id) {
  existing.open_conflict_id = std::move(conflict_id);
  return existing;
}

ScopeCheck check_request_scope(const RegisteredCase* existing, std::string_view tenant_id,
                               std::uint64_t version, const Sha256Digest& digest,
                               std::string_view purpose) {
  const auto refused = [](Code code, const char* detail,
                          std::optional<std::uint64_t> registered = std::nullopt) {
    return ScopeCheck{AccessRefusal{code, detail, registered}, false};
  };
  if (existing == nullptr || existing->versions.empty() || existing->tenant_id != tenant_id) {
    return refused(Code::case_not_registered, "no such case for this tenant");
  }
  const RegisteredVersion& last = existing->versions.back();
  if (last.status == CaseStatus::revoked) {
    return refused(Code::scope_revoked, "the case's scope was revoked", last.version);
  }
  if (existing->open_conflict_id.has_value()) {
    return refused(Code::scope_conflict, "the case has an open scope conflict", last.version);
  }
  if (version < last.version) {
    return refused(Code::scope_stale, "an older scope version", last.version);
  }
  if (version > last.version) {
    return refused(Code::scope_version_unregistered, "a newer scope version", last.version);
  }
  if (digest != last.digest) {
    auto check =
        refused(Code::scope_conflict, "the registered version has another digest", last.version);
    check.record_conflict = true;
    return check;
  }
  if (purpose != last.purpose) {
    return refused(Code::scope_outside_case, "the stated purpose is not the case's", last.version);
  }
  return {};
}

}  // namespace agentforge::evidence::access
