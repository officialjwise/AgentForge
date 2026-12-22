#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/result.hpp"

namespace agentforge::evidence {

/// A SHA-256 digest. Its text form is "sha256:" followed by 64 lowercase hex characters.
struct Sha256Digest {
  static constexpr std::size_t kSize = 32;
  std::array<std::uint8_t, kSize> bytes{};

  [[nodiscard]] std::string to_string() const;
  [[nodiscard]] ByteView view() const noexcept { return {bytes.data(), bytes.size()}; }

  friend bool operator==(const Sha256Digest&, const Sha256Digest&) = default;
  friend auto operator<=>(const Sha256Digest&, const Sha256Digest&) = default;
};

/// Parses "sha256:<64 lowercase hex>" (invalid_hash_string otherwise).
[[nodiscard]] Result<Sha256Digest> parse_hash_string(std::string_view text);

/// Hash domains (ADR-0024). Each names a versioned ASCII context string; a digest computed under
/// one tag can never be accepted as a digest under another.
enum class HashTag : std::uint8_t {
  source_record,    // canonical source record -> content_hash
  envelope,         // canonical envelope (2B ledger entries)
  merkle_leaf,      // the 32 content_hash bytes of one record
  merkle_node,      // left child digest followed by right child digest
  batch_manifest,   // canonical batch manifest -> manifest_hash
  checkpoint,       // canonical checkpoint -> checkpoint_hash
  raw_object,       // raw bytes as received (2B)
  ledger_entry,     // reserved for 2B
  custody_record,   // reserved for 2B
  export_manifest,  // reserved for 2B
  key_id,           // algorithm name, a zero byte, raw public key
};

/// Signature domains: the same framing, distinct context strings, never hashed by tagged_hash.
enum class SignatureTag : std::uint8_t {
  batch_manifest,
  checkpoint,
  custody_record,   // reserved for 2B
  export_manifest,  // reserved for 2B
};

/// The exact ASCII context string, for example "agentforge/evidence/v1/source-record".
[[nodiscard]] std::string_view tag_string(HashTag tag) noexcept;
[[nodiscard]] std::string_view tag_string(SignatureTag tag) noexcept;

/// The framed input u32be(len(tag)) || tag || u64be(len(message)) || message. Hashing this gives
/// the tagged hash; for signatures it is the exact message given to Ed25519.
[[nodiscard]] Bytes framed_message(std::string_view tag, ByteView message);

/// H(tag, m) = SHA-256(u32be(len(tag)) || tag || u64be(len(m)) || m), through OpenSSL EVP.
/// Fails only when OpenSSL fails (crypto_error).
[[nodiscard]] Result<Sha256Digest> tagged_hash(HashTag tag, ByteView message);
[[nodiscard]] Result<Sha256Digest> tagged_hash(HashTag tag, std::string_view message);

/// Incremental tagged hashing for large inputs (raw objects): the length is part of the framing,
/// so it is declared up front and finish() fails (invalid_argument) when the bytes supplied differ
/// from it. Move-only; owns an OpenSSL digest context.
class TaggedHasher {
 public:
  [[nodiscard]] static Result<TaggedHasher> start(HashTag tag, std::uint64_t message_length);

  TaggedHasher(TaggedHasher&&) noexcept;
  TaggedHasher& operator=(TaggedHasher&&) noexcept;
  TaggedHasher(const TaggedHasher&) = delete;
  TaggedHasher& operator=(const TaggedHasher&) = delete;
  ~TaggedHasher();

  [[nodiscard]] Result<void> update(ByteView bytes);
  [[nodiscard]] Result<Sha256Digest> finish();

 private:
  struct State;
  explicit TaggedHasher(std::unique_ptr<State> state);
  std::unique_ptr<State> state_;
};

}  // namespace agentforge::evidence
