#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "export_plan.hpp"

/// The files of an export bundle, in memory (ADR-0040 section 10A). Internal to the library. The
/// caller holds the tenant's lock, and every exported entry is covered by a checkpoint.
namespace agentforge::forensics {

inline constexpr std::string_view kManifestName = "export-manifest.json";
/// The one directory in a bundle.
inline constexpr std::string_view kAcquiredDirectory = "acquired";
/// What one custody record can name.
inline constexpr std::size_t kMaxOriginals = 1'024;
/// For all reasons together: with this many names the manifest stays below 1 MiB.
inline constexpr std::size_t kMaxWithheld = 16'384;
static_assert(kMaxWithheld <= evidence::exports::kMaxWithheldBatchIds);

struct BundleFile {
  evidence::exports::ExportFile entry;
  std::string content;
};

struct BundleContents {
  /// By path, as the manifest lists them.
  std::vector<BundleFile> files;
  LedgerExcerpts excerpts;
  /// Only for a full export.
  std::vector<evidence::exports::WithheldBatches> withheld;
  /// The batches whose bytes are in the bundle.
  std::vector<evidence::Sha256Digest> originals;

  /// What a redacted export derived, and by which rules. Set when it holds a record.
  struct Derived {
    evidence::Sha256Digest file_hash;
    evidence::JsonValue transformation;
  };
  std::optional<Derived> derived;
  std::optional<evidence::exports::RedactionPolicyRef> redaction_policy;
};

/// nullopt: more than `room` bytes, more originals than one custody record can name, or more
/// withheld batches than the manifest can.
[[nodiscard]] VaultResult<std::optional<BundleContents>> build_contents(
    const ExportedRecords& records, std::uint64_t room);

}  // namespace agentforge::forensics
