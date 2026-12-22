#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::evidence {

/// Algorithm name of Ed25519 (RFC 8032, pure mode) in key records and signatures. Verification
/// policy v1 allows this name only.
inline constexpr std::string_view kAlgEd25519 = "ed25519";

inline constexpr std::size_t kEd25519KeySize = 32;
inline constexpr std::size_t kEd25519SignatureSize = 64;

using Ed25519Signature = std::array<std::uint8_t, kEd25519SignatureSize>;

/// An Ed25519 public key: 32 raw bytes (RFC 8032 section 5.1.5). A value type; verification builds
/// an OpenSSL key object per call, so const use is thread-safe.
class Ed25519PublicKey {
 public:
  /// An all-zero placeholder, so that records holding a key are ordinary value types. It is never
  /// produced by decoding; from_raw() is the only way to a key that verification uses.
  Ed25519PublicKey() = default;

  /// Fails with invalid_key unless the input is exactly 32 bytes that OpenSSL accepts.
  [[nodiscard]] static Result<Ed25519PublicKey> from_raw(ByteView raw);

  [[nodiscard]] const std::array<std::uint8_t, kEd25519KeySize>& raw() const noexcept {
    return raw_;
  }

  /// Pure Ed25519 verification of the exact message bytes. False for a wrong signature, a
  /// signature of the wrong length or a key OpenSSL rejects at use; an error only when OpenSSL
  /// fails unexpectedly (crypto_error).
  [[nodiscard]] Result<bool> verify(ByteView message, ByteView signature) const;

  friend bool operator==(const Ed25519PublicKey&, const Ed25519PublicKey&) = default;

 private:
  std::array<std::uint8_t, kEd25519KeySize> raw_{};
};

/// An Ed25519 private key held only inside an OpenSSL key object. Move-only; the seed is never
/// returned, logged or serialized by this library, and temporary copies are cleansed.
class Ed25519PrivateKey {
 public:
  /// From a 32-byte seed (RFC 8032 "secret key"). Used by tests with documented public seeds and by
  /// generate(); production collector keys come from enrollment (2C) or KMS (9B).
  [[nodiscard]] static Result<Ed25519PrivateKey> from_seed(ByteView seed);
  /// A new key from 32 bytes of the given randomness.
  [[nodiscard]] static Result<Ed25519PrivateKey> generate(RandomSource& random);

  Ed25519PrivateKey(Ed25519PrivateKey&&) noexcept;
  Ed25519PrivateKey& operator=(Ed25519PrivateKey&&) noexcept;
  Ed25519PrivateKey(const Ed25519PrivateKey&) = delete;
  Ed25519PrivateKey& operator=(const Ed25519PrivateKey&) = delete;
  ~Ed25519PrivateKey();

  [[nodiscard]] Result<Ed25519PublicKey> public_key() const;
  /// Pure Ed25519 signature of the exact message bytes (deterministic for a key and message).
  [[nodiscard]] Result<Ed25519Signature> sign(ByteView message) const;

 private:
  struct Handle;
  explicit Ed25519PrivateKey(std::unique_ptr<Handle> handle);
  std::unique_ptr<Handle> handle_;
};

/// Signs canonical bytes under a signature domain: the message is
/// framed_message(tag_string(tag), canonical) (hash.hpp), never the bare document.
[[nodiscard]] Result<Ed25519Signature> sign_in_domain(const Ed25519PrivateKey& key,
                                                      SignatureTag tag, std::string_view canonical);
[[nodiscard]] Result<bool> verify_in_domain(const Ed25519PublicKey& key, SignatureTag tag,
                                            std::string_view canonical, ByteView signature);

}  // namespace agentforge::evidence
