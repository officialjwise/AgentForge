// Fuzz harness: inclusion proof decoder and verifier. Decodes a proof from JSON and verifies it
// against a fixed eight-leaf tree; a decoded proof must re-encode to an equal value, and
// verification must never crash. A proof that verifies must be the real proof for its index.

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/merkle.hpp"

namespace {

const std::vector<agentforge::evidence::Sha256Digest>& leaves() {
  static const auto hashes = [] {
    std::vector<agentforge::evidence::Sha256Digest> out;
    out.reserve(8);
    for (int index = 0; index < 8; ++index) {
      out.push_back(agentforge::evidence::tagged_hash(agentforge::evidence::HashTag::raw_object,
                                                      "fuzz-leaf-" + std::to_string(index))
                        .value());
    }
    return out;
  }();
  return hashes;
}

}  // namespace

// NOLINTNEXTLINE(readability-identifier-naming): libFuzzer entry point.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  using namespace agentforge::evidence;  // NOLINT(google-build-using-namespace)
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as text.
  const std::string_view text(reinterpret_cast<const char*>(data), size);
  auto parsed = parse_json(text);
  if (!parsed) {
    return 0;
  }
  auto proof = decode_inclusion_proof(parsed.value());
  if (!proof) {
    return 0;
  }
  auto again = decode_inclusion_proof(inclusion_proof_to_json(proof.value()));
  if (!again || !(again.value() == proof.value())) {
    std::abort();
  }
  const auto& hashes = leaves();
  static const Sha256Digest root = merkle_root(hashes).value();
  for (std::size_t index = 0; index < hashes.size(); ++index) {
    auto verified = verify_inclusion(hashes[index], proof.value(), root);
    if (!verified) {
      std::abort();
    }
    if (verified.value() && proof.value().tree_size == hashes.size()) {
      auto real = inclusion_proof(hashes, index);
      if (!real || proof.value().leaf_index != index ||
          !(real.value().path == proof.value().path)) {
        std::abort();  // A different path reached the root: a second preimage of the tree.
      }
    }
  }
  return 0;
}
