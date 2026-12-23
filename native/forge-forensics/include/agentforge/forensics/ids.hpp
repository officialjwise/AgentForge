#pragma once

#include <cstddef>
#include <string>
#include <string_view>

#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"

namespace agentforge::forensics {

/// What the vault never takes from the environment by itself: time, randomness and identifiers.
/// Tests pass deterministic ones. The members outlive everything built with them.
struct Sources {
  evidence::Clock* clock = nullptr;
  evidence::RandomSource* random = nullptr;
  evidence::IdGenerator* ids = nullptr;
};

inline constexpr std::string_view kCustodyIdPrefix = "cus";
inline constexpr std::string_view kExportIdPrefix = "exp";
inline constexpr std::string_view kConflictIdPrefix = "cfl";

/// "<prefix>_<26 characters>".
[[nodiscard]] VaultResult<std::string> new_id(evidence::IdGenerator& ids, std::string_view prefix);
/// `bytes` random bytes as lowercase hex. The salt of a ledger body is 16 of them.
[[nodiscard]] VaultResult<std::string> random_hex(evidence::RandomSource& random,
                                                  std::size_t bytes);

/// The program that writes: the tool member of a custody record.
struct Tool {
  std::string name;
  std::string version;
};

}  // namespace agentforge::forensics
