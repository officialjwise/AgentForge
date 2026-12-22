#pragma once

#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"

namespace agentforge::evidence {

/// Largest batch the library builds or accepts proofs for (2^20 records). Bounds work and the
/// proof path length (at most 20 entries for this size).
inline constexpr std::uint64_t kMaxBatchRecords = 1'048'576;
inline constexpr std::size_t kMaxProofPathLength = 64;

/// Merkle tree of a batch: the RFC 9162 section 2.1 shape (split at the largest power of two
/// smaller than n), with AgentForge's tagged hashes in place of RFC 9162's 0x00 and 0x01
/// prefixes:
///   leaf = H(merkle-leaf, the 32 bytes of the record's content_hash)
///   node = H(merkle-node, left || right)
/// A batch contains at least one record (empty_batch otherwise).
[[nodiscard]] Result<Sha256Digest> merkle_leaf_hash(const Sha256Digest& content_hash);
[[nodiscard]] Result<Sha256Digest> merkle_node_hash(const Sha256Digest& left,
                                                    const Sha256Digest& right);
[[nodiscard]] Result<Sha256Digest> merkle_root(std::span<const Sha256Digest> content_hashes);

/// An inclusion proof: RFC 9162 PATH(leaf_index, D[tree_size]), sibling digests from the leaf
/// upwards.
struct InclusionProof {
  std::uint64_t leaf_index = 0;
  std::uint64_t tree_size = 0;
  std::vector<Sha256Digest> path;

  friend bool operator==(const InclusionProof&, const InclusionProof&) = default;
};

[[nodiscard]] Result<InclusionProof> inclusion_proof(std::span<const Sha256Digest> content_hashes,
                                                     std::uint64_t leaf_index);

/// Verifies a proof with RFC 9162 section 2.1.3.2's algorithm. Returns false for any mismatch:
/// wrong root, index not below tree_size, a path that is too short or too long. Fails only when
/// OpenSSL fails (crypto_error).
[[nodiscard]] Result<bool> verify_inclusion(const Sha256Digest& content_hash,
                                            const InclusionProof& proof, const Sha256Digest& root);

/// JSON form used in fixtures and by 2B: {"proof_version":"1","leaf_index":n,"tree_size":n,
/// "path":["sha256:...",...]}. Decoding is strict: unknown members, wrong types, tree_size of 0
/// or above kMaxBatchRecords, or a path longer than kMaxProofPathLength are invalid_proof.
[[nodiscard]] JsonValue inclusion_proof_to_json(const InclusionProof& proof);
[[nodiscard]] Result<InclusionProof> decode_inclusion_proof(const JsonValue& value);

}  // namespace agentforge::evidence
