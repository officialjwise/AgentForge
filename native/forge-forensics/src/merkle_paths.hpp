#pragma once

#include <cstdint>
#include <span>
#include <utility>
#include <vector>

#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/result.hpp"

namespace agentforge::forensics {

/// The inclusion proofs of one batch. evidence::inclusion_proof() hashes the whole batch for every
/// proof; this hashes it once. Joining neighbours level by level, and carrying a last one without a
/// neighbour up as it is, gives the tree of RFC 9162.
class MerklePaths {
 public:
  [[nodiscard]] static evidence::Result<MerklePaths> build(
      std::span<const evidence::Sha256Digest> content_hashes);

  /// `leaf_index` is below the number of records.
  [[nodiscard]] evidence::InclusionProof proof(std::uint64_t leaf_index) const;

 private:
  explicit MerklePaths(std::vector<std::vector<evidence::Sha256Digest>> levels)
      : levels_(std::move(levels)) {}

  /// The leaves first, the root last.
  std::vector<std::vector<evidence::Sha256Digest>> levels_;
};

}  // namespace agentforge::forensics
