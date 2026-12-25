#include "merkle_paths.hpp"

#include <cstddef>
#include <cstdint>
#include <span>
#include <utility>
#include <vector>

namespace agentforge::forensics {

using evidence::Sha256Digest;

evidence::Result<MerklePaths> MerklePaths::build(std::span<const Sha256Digest> content_hashes) {
  using Built = evidence::Result<MerklePaths>;
  std::vector<std::vector<Sha256Digest>> levels(1);
  levels.front().reserve(content_hashes.size());
  for (const auto& content_hash : content_hashes) {
    const auto leaf = evidence::merkle_leaf_hash(content_hash);
    if (!leaf) {
      return Built::failure(leaf.error());
    }
    levels.front().push_back(leaf.value());
  }
  while (levels.back().size() > 1) {
    const auto& below = levels.back();
    std::vector<Sha256Digest> level;
    level.reserve((below.size() + 1) / 2);
    for (std::size_t index = 0; index + 1 < below.size(); index += 2) {
      const auto node = evidence::merkle_node_hash(below[index], below[index + 1]);
      if (!node) {
        return Built::failure(node.error());
      }
      level.push_back(node.value());
    }
    if (below.size() % 2 == 1) {
      level.push_back(below.back());
    }
    levels.push_back(std::move(level));
  }
  return Built::success(MerklePaths(std::move(levels)));
}

evidence::InclusionProof MerklePaths::proof(std::uint64_t leaf_index) const {
  evidence::InclusionProof proof{
      .leaf_index = leaf_index, .tree_size = levels_.front().size(), .path = {}};
  auto index = static_cast<std::size_t>(leaf_index);
  for (const auto& level : levels_) {
    const auto neighbour = index % 2 == 0 ? index + 1 : index - 1;
    if (neighbour < level.size()) {
      proof.path.push_back(level[neighbour]);
    }
    index /= 2;
  }
  return proof;
}

}  // namespace agentforge::forensics
