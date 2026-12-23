#pragma once

#include <memory>

#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/rejection_log.hpp"
#include "agentforge/forensics/vault.hpp"

namespace agentforge::forensics {

/// Opens the log of what was refused before a tenant was known. The caller holds
/// Vault::lock_unattributed().
[[nodiscard]] VaultResult<std::unique_ptr<RejectionLog>> open_unattributed(
    Vault& vault, RejectionLimits limits = {});

}  // namespace agentforge::forensics
