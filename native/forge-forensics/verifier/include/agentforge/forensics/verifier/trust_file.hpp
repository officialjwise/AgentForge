#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/result.hpp"

namespace agentforge::forensics::verifier {

/// A checkpoint the reader has from an independent copy.
struct PinnedCheckpoint {
  std::string ledger_id;
  std::uint64_t position = 0;
  evidence::Sha256Digest checkpoint_hash;
};

/// Trust file v1 (packages/contracts/schemas/evidence/trust.v1.schema.json): everything a reader
/// trusts, from the reader and never from a bundle.
struct TrustFile {
  std::optional<std::string> expected_tenant_id;
  evidence::KeyRegistry keys;
  std::vector<PinnedCheckpoint> pinned_checkpoints;
  /// The one export the reader expects. Unset when the reader does not know its hash.
  std::optional<evidence::Sha256Digest> expected_export_manifest_hash;
  /// H(raw-object, the bytes of the file), so that a report names what it rests on.
  evidence::Sha256Digest file_hash;
};

/// Strict. The text need not be canonical: people write this file.
[[nodiscard]] evidence::Result<TrustFile> read_trust_file(std::string_view text);

}  // namespace agentforge::forensics::verifier
