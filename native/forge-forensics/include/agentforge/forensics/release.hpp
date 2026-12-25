#pragma once

#include <cstdint>
#include <string_view>

#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/error.hpp"

/// How a release of evidence ended (ADR-0040 section 12.4). An access and an export begin with a
/// release_attempted record, and each of them gets one record of its outcome.
namespace agentforge::forensics {

class TenantStore;

/// A release without an outcome after this time has been abandoned. A development value.
inline constexpr std::int64_t kReleaseDeadlineSeconds = 30;

inline constexpr std::string_view kReleaseCompleted = "release_completed";
inline constexpr std::string_view kReleaseFailed = "release_failed";
inline constexpr std::string_view kOutcomeIndeterminate = "outcome_indeterminate";

/// Appends the outcome of the release that the custody record at `position` began. The caller
/// holds the tenant's lock and has refreshed. already_exists when the release has an outcome.
[[nodiscard]] VaultResult<void> record_outcome(TenantStore& store, std::uint64_t position,
                                               std::string_view phase, std::string_view code,
                                               const Actor& actor);

/// Records outcome_indeterminate for every release older than the deadline: whoever began it
/// stopped before it could say how it ended. Gives their number. The caller holds the tenant's
/// lock and has refreshed.
[[nodiscard]] VaultResult<std::uint64_t> close_abandoned_releases(
    TenantStore& store, const evidence::UtcTime& now,
    std::int64_t deadline_seconds = kReleaseDeadlineSeconds);

}  // namespace agentforge::forensics
