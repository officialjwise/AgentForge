#include "agentforge/evidence/merkle.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <span>
#include <string>
#include <utility>
#include <vector>

namespace agentforge::evidence {
namespace {

// Largest power of two strictly smaller than n (n > 1).
std::size_t split_point(std::size_t n) noexcept {
  std::size_t k = 1;
  while (k * 2 < n) {
    k *= 2;
  }
  return k;
}

// MTH over already computed leaf hashes.
Result<Sha256Digest> subtree_root(std::span<const Sha256Digest> leaves) {
  if (leaves.size() == 1) {
    return Result<Sha256Digest>::success(leaves.front());
  }
  const std::size_t k = split_point(leaves.size());
  auto left = subtree_root(leaves.first(k));
  if (!left) {
    return left;
  }
  auto right = subtree_root(leaves.subspan(k));
  if (!right) {
    return right;
  }
  return merkle_node_hash(left.value(), right.value());
}

Result<void> subtree_path(std::span<const Sha256Digest> leaves, std::size_t index,
                          std::vector<Sha256Digest>& path) {
  if (leaves.size() == 1) {
    return Result<void>::success();
  }
  const std::size_t k = split_point(leaves.size());
  if (index < k) {
    auto inner = subtree_path(leaves.first(k), index, path);
    if (!inner) {
      return inner;
    }
    auto sibling = subtree_root(leaves.subspan(k));
    if (!sibling) {
      return Result<void>::failure(std::move(sibling).error());
    }
    path.push_back(sibling.value());
  } else {
    auto inner = subtree_path(leaves.subspan(k), index - k, path);
    if (!inner) {
      return inner;
    }
    auto sibling = subtree_root(leaves.first(k));
    if (!sibling) {
      return Result<void>::failure(std::move(sibling).error());
    }
    path.push_back(sibling.value());
  }
  return Result<void>::success();
}

Result<std::vector<Sha256Digest>> leaf_hashes(std::span<const Sha256Digest> content_hashes) {
  if (content_hashes.empty()) {
    return fail<std::vector<Sha256Digest>>(ErrorCode::empty_batch, "a batch has no records");
  }
  if (content_hashes.size() > kMaxBatchRecords) {
    return fail<std::vector<Sha256Digest>>(ErrorCode::invalid_argument,
                                           "more records than kMaxBatchRecords");
  }
  std::vector<Sha256Digest> leaves;
  leaves.reserve(content_hashes.size());
  for (const auto& content_hash : content_hashes) {
    auto leaf = merkle_leaf_hash(content_hash);
    if (!leaf) {
      return Result<std::vector<Sha256Digest>>::failure(std::move(leaf).error());
    }
    leaves.push_back(leaf.value());
  }
  return Result<std::vector<Sha256Digest>>::success(std::move(leaves));
}

Result<InclusionProof> proof_failure(const char* detail) {
  return fail<InclusionProof>(ErrorCode::invalid_proof, detail);
}

}  // namespace

Result<Sha256Digest> merkle_leaf_hash(const Sha256Digest& content_hash) {
  return tagged_hash(HashTag::merkle_leaf, content_hash.view());
}

Result<Sha256Digest> merkle_node_hash(const Sha256Digest& left, const Sha256Digest& right) {
  std::array<std::uint8_t, 2 * Sha256Digest::kSize> both{};
  std::copy(left.bytes.begin(), left.bytes.end(), both.begin());
  std::copy(right.bytes.begin(), right.bytes.end(),
            both.begin() + static_cast<std::ptrdiff_t>(Sha256Digest::kSize));
  return tagged_hash(HashTag::merkle_node, ByteView{both.data(), both.size()});
}

Result<Sha256Digest> merkle_root(std::span<const Sha256Digest> content_hashes) {
  auto leaves = leaf_hashes(content_hashes);
  if (!leaves) {
    return Result<Sha256Digest>::failure(std::move(leaves).error());
  }
  return subtree_root(leaves.value());
}

Result<InclusionProof> inclusion_proof(std::span<const Sha256Digest> content_hashes,
                                       std::uint64_t leaf_index) {
  auto leaves = leaf_hashes(content_hashes);
  if (!leaves) {
    return Result<InclusionProof>::failure(std::move(leaves).error());
  }
  if (leaf_index >= content_hashes.size()) {
    return fail<InclusionProof>(ErrorCode::index_out_of_range, "leaf index beyond the batch");
  }
  InclusionProof proof;
  proof.leaf_index = leaf_index;
  proof.tree_size = content_hashes.size();
  auto built = subtree_path(leaves.value(), static_cast<std::size_t>(leaf_index), proof.path);
  if (!built) {
    return Result<InclusionProof>::failure(std::move(built).error());
  }
  return Result<InclusionProof>::success(std::move(proof));
}

Result<bool> verify_inclusion(const Sha256Digest& content_hash, const InclusionProof& proof,
                              const Sha256Digest& root) {
  if (proof.tree_size == 0 || proof.leaf_index >= proof.tree_size ||
      proof.path.size() > kMaxProofPathLength) {
    return Result<bool>::success(false);
  }
  std::uint64_t fn = proof.leaf_index;
  std::uint64_t sn = proof.tree_size - 1;
  auto leaf = merkle_leaf_hash(content_hash);
  if (!leaf) {
    return Result<bool>::failure(std::move(leaf).error());
  }
  Sha256Digest r = leaf.value();
  for (const auto& p : proof.path) {
    if (sn == 0) {
      return Result<bool>::success(false);
    }
    if ((fn & 1U) != 0 || fn == sn) {
      auto node = merkle_node_hash(p, r);
      if (!node) {
        return Result<bool>::failure(std::move(node).error());
      }
      r = node.value();
      if ((fn & 1U) == 0) {
        while ((fn & 1U) == 0 && fn != 0) {
          fn >>= 1U;
          sn >>= 1U;
        }
      }
    } else {
      auto node = merkle_node_hash(r, p);
      if (!node) {
        return Result<bool>::failure(std::move(node).error());
      }
      r = node.value();
    }
    fn >>= 1U;
    sn >>= 1U;
  }
  return Result<bool>::success(sn == 0 && r == root);
}

JsonValue inclusion_proof_to_json(const InclusionProof& proof) {
  JsonArray path;
  path.reserve(proof.path.size());
  for (const auto& digest : proof.path) {
    path.emplace_back(digest.to_string());
  }
  return JsonValue::object({
      {"proof_version", "1"},
      {"leaf_index", static_cast<std::int64_t>(proof.leaf_index)},
      {"tree_size", static_cast<std::int64_t>(proof.tree_size)},
      {"path", JsonValue(std::move(path))},
  });
}

Result<InclusionProof> decode_inclusion_proof(const JsonValue& value) {
  const auto* object = value.if_object();
  if (object == nullptr) {
    return proof_failure("not an object");
  }
  if (object->size() != 4) {
    return proof_failure("expected exactly proof_version, leaf_index, tree_size and path");
  }
  const auto* version = value.find("proof_version");
  const auto* leaf_index = value.find("leaf_index");
  const auto* tree_size = value.find("tree_size");
  const auto* path = value.find("path");
  if (version == nullptr || leaf_index == nullptr || tree_size == nullptr || path == nullptr) {
    return proof_failure("missing member");
  }
  if (version->if_string() == nullptr || *version->if_string() != "1") {
    return proof_failure("proof_version must be \"1\"");
  }
  const auto* index_value = leaf_index->if_integer();
  const auto* size_value = tree_size->if_integer();
  const auto* path_items = path->if_array();
  if (index_value == nullptr || size_value == nullptr || path_items == nullptr) {
    return proof_failure("wrong member type");
  }
  if (*size_value < 1 || static_cast<std::uint64_t>(*size_value) > kMaxBatchRecords) {
    return proof_failure("tree_size out of range");
  }
  if (*index_value < 0 || *index_value >= *size_value) {
    return proof_failure("leaf_index out of range");
  }
  if (path_items->size() > kMaxProofPathLength) {
    return proof_failure("path too long");
  }
  InclusionProof proof;
  proof.leaf_index = static_cast<std::uint64_t>(*index_value);
  proof.tree_size = static_cast<std::uint64_t>(*size_value);
  proof.path.reserve(path_items->size());
  for (const auto& item : *path_items) {
    const auto* text = item.if_string();
    if (text == nullptr) {
      return proof_failure("path entry is not a string");
    }
    auto digest = parse_hash_string(*text);
    if (!digest) {
      return proof_failure("path entry is not a hash string");
    }
    proof.path.push_back(digest.value());
  }
  return Result<InclusionProof>::success(std::move(proof));
}

}  // namespace agentforge::evidence
