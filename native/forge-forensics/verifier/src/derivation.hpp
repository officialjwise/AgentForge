#pragma once

#include <cstdint>
#include <string>
#include <string_view>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"

namespace agentforge::forensics::verifier {

/// The version of the vault's transformation that derive_problem() knows (ADR-0040 section 5).
inline constexpr std::string_view kKnownBuilderVersion = "1";

/// Compares what an original envelope says about its source, its workload, its clock and its
/// correlation with what follows from the signed record (register DC-EVD-016). The rules are
/// written here a second time and not taken from the vault: a mistake there must not confirm
/// itself. Empty when everything follows. Otherwise the first member that does not.
[[nodiscard]] std::string derive_problem(const evidence::JsonValue& envelope,
                                         const evidence::SourceRecord& record);

/// Compares the members that ingestion took from the batch, in an original or a redacted envelope,
/// with the signed manifest. Empty when they agree.
[[nodiscard]] std::string batch_problem(const evidence::JsonValue& envelope,
                                        const evidence::BatchManifest& manifest,
                                        std::uint64_t leaf_index);

}  // namespace agentforge::forensics::verifier
