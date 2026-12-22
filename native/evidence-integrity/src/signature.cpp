#include "agentforge/evidence/signature.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <utility>

#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/evp.h>

namespace agentforge::evidence {
namespace {

struct KeyDeleter {
  void operator()(EVP_PKEY* key) const noexcept { EVP_PKEY_free(key); }
};
using KeyPointer = std::unique_ptr<EVP_PKEY, KeyDeleter>;

struct DigestContextDeleter {
  void operator()(EVP_MD_CTX* context) const noexcept { EVP_MD_CTX_free(context); }
};
using DigestContext = std::unique_ptr<EVP_MD_CTX, DigestContextDeleter>;

// Cleanses a fixed buffer of secret bytes when it leaves scope.
template <std::size_t Size>
struct SecretBuffer {
  std::array<std::uint8_t, Size> bytes{};
  SecretBuffer() = default;
  SecretBuffer(const SecretBuffer&) = delete;
  SecretBuffer& operator=(const SecretBuffer&) = delete;
  SecretBuffer(SecretBuffer&&) = delete;
  SecretBuffer& operator=(SecretBuffer&&) = delete;
  ~SecretBuffer() { OPENSSL_cleanse(bytes.data(), bytes.size()); }
};

}  // namespace

Result<Ed25519PublicKey> Ed25519PublicKey::from_raw(ByteView raw) {
  if (raw.size() != kEd25519KeySize) {
    return fail<Ed25519PublicKey>(ErrorCode::invalid_key, "an Ed25519 public key is 32 bytes");
  }
  const KeyPointer key(
      EVP_PKEY_new_raw_public_key(EVP_PKEY_ED25519, nullptr, raw.data(), raw.size()));
  if (key == nullptr) {
    return fail<Ed25519PublicKey>(ErrorCode::invalid_key, "OpenSSL rejected the public key");
  }
  Ed25519PublicKey result;
  std::copy(raw.begin(), raw.end(), result.raw_.begin());
  return Result<Ed25519PublicKey>::success(result);
}

Result<bool> Ed25519PublicKey::verify(ByteView message, ByteView signature) const {
  if (signature.size() != kEd25519SignatureSize) {
    return Result<bool>::success(false);
  }
  const KeyPointer key(
      EVP_PKEY_new_raw_public_key(EVP_PKEY_ED25519, nullptr, raw_.data(), raw_.size()));
  const DigestContext context(EVP_MD_CTX_new());
  if (key == nullptr || context == nullptr) {
    return fail<bool>(ErrorCode::crypto_error, "OpenSSL key or context allocation failed");
  }
  if (EVP_DigestVerifyInit(context.get(), nullptr, nullptr, nullptr, key.get()) != 1) {
    return fail<bool>(ErrorCode::crypto_error, "EVP_DigestVerifyInit failed");
  }
  // Pure Ed25519: one-shot verification, no prehash. 1 = valid, 0 = invalid, other = error; an
  // invalid signature encoding is reported by OpenSSL as a failure, which is "not valid" here.
  const int verified = EVP_DigestVerify(context.get(), signature.data(), signature.size(),
                                        message.data(), message.size());
  if (verified != 1) {
    ERR_clear_error();  // A rejected signature leaves entries on OpenSSL's thread error queue.
  }
  return Result<bool>::success(verified == 1);
}

struct Ed25519PrivateKey::Handle {
  KeyPointer key;
};

Ed25519PrivateKey::Ed25519PrivateKey(std::unique_ptr<Handle> handle) : handle_(std::move(handle)) {}
Ed25519PrivateKey::Ed25519PrivateKey(Ed25519PrivateKey&&) noexcept = default;
Ed25519PrivateKey& Ed25519PrivateKey::operator=(Ed25519PrivateKey&&) noexcept = default;
Ed25519PrivateKey::~Ed25519PrivateKey() = default;

Result<Ed25519PrivateKey> Ed25519PrivateKey::from_seed(ByteView seed) {
  if (seed.size() != kEd25519KeySize) {
    return fail<Ed25519PrivateKey>(ErrorCode::invalid_key, "an Ed25519 seed is 32 bytes");
  }
  auto handle = std::make_unique<Handle>();
  handle->key.reset(
      EVP_PKEY_new_raw_private_key(EVP_PKEY_ED25519, nullptr, seed.data(), seed.size()));
  if (handle->key == nullptr) {
    return fail<Ed25519PrivateKey>(ErrorCode::invalid_key, "OpenSSL rejected the seed");
  }
  return Result<Ed25519PrivateKey>::success(Ed25519PrivateKey(std::move(handle)));
}

Result<Ed25519PrivateKey> Ed25519PrivateKey::generate(RandomSource& random) {
  SecretBuffer<kEd25519KeySize> seed;
  auto filled = random.fill(seed.bytes);
  if (!filled) {
    return Result<Ed25519PrivateKey>::failure(std::move(filled).error());
  }
  return from_seed(ByteView{seed.bytes.data(), seed.bytes.size()});
}

Result<Ed25519PublicKey> Ed25519PrivateKey::public_key() const {
  if (handle_ == nullptr) {
    return fail<Ed25519PublicKey>(ErrorCode::invalid_key, "moved-from private key");
  }
  std::array<std::uint8_t, kEd25519KeySize> raw{};
  std::size_t length = raw.size();
  if (EVP_PKEY_get_raw_public_key(handle_->key.get(), raw.data(), &length) != 1 ||
      length != raw.size()) {
    return fail<Ed25519PublicKey>(ErrorCode::crypto_error, "public key extraction failed");
  }
  return Ed25519PublicKey::from_raw(ByteView{raw.data(), raw.size()});
}

Result<Ed25519Signature> Ed25519PrivateKey::sign(ByteView message) const {
  if (handle_ == nullptr) {
    return fail<Ed25519Signature>(ErrorCode::invalid_key, "moved-from private key");
  }
  const DigestContext context(EVP_MD_CTX_new());
  if (context == nullptr ||
      EVP_DigestSignInit(context.get(), nullptr, nullptr, nullptr, handle_->key.get()) != 1) {
    return fail<Ed25519Signature>(ErrorCode::crypto_error, "EVP_DigestSignInit failed");
  }
  Ed25519Signature signature{};
  std::size_t length = signature.size();
  if (EVP_DigestSign(context.get(), signature.data(), &length, message.data(), message.size()) !=
          1 ||
      length != signature.size()) {
    return fail<Ed25519Signature>(ErrorCode::crypto_error, "EVP_DigestSign failed");
  }
  return Result<Ed25519Signature>::success(signature);
}

Result<Ed25519Signature> sign_in_domain(const Ed25519PrivateKey& key, SignatureTag tag,
                                        std::string_view canonical) {
  const Bytes message = framed_message(tag_string(tag), as_bytes(canonical));
  return key.sign(message);
}

Result<bool> verify_in_domain(const Ed25519PublicKey& key, SignatureTag tag,
                              std::string_view canonical, ByteView signature) {
  const Bytes message = framed_message(tag_string(tag), as_bytes(canonical));
  return key.verify(message, signature);
}

}  // namespace agentforge::evidence
