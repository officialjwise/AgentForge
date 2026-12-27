#include "agentforge/forensics/keystore.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <openssl/crypto.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::KeyPurpose;

constexpr std::string_view kKeystoreVersion = "1";
constexpr std::string_view kIndexFile = "keystore.json";
constexpr std::size_t kMaxIndexBytes = 16'384;
constexpr std::uint32_t kOthersMask = 077;
constexpr std::array<KeyPurpose, 3> kPurposes{
    KeyPurpose::checkpoint_signing, KeyPurpose::custody_signing, KeyPurpose::export_signing};

[[nodiscard]] std::string key_file(KeyPurpose purpose) {
  return std::string(evidence::to_string(purpose)) + ".seed";
}

// Secret bytes that are overwritten when they leave scope.
class SecretBytes {
 public:
  explicit SecretBytes(evidence::Bytes bytes) : bytes_(std::move(bytes)) {}
  SecretBytes(const SecretBytes&) = delete;
  SecretBytes& operator=(const SecretBytes&) = delete;
  SecretBytes(SecretBytes&&) = delete;
  SecretBytes& operator=(SecretBytes&&) = delete;
  ~SecretBytes() { OPENSSL_cleanse(bytes_.data(), bytes_.size()); }
  [[nodiscard]] std::span<std::uint8_t> span() noexcept { return bytes_; }
  [[nodiscard]] evidence::ByteView view() const noexcept { return bytes_; }

 private:
  evidence::Bytes bytes_;
};

[[nodiscard]] VaultResult<VaultKey> make_key(evidence::ByteView seed) {
  auto private_key = evidence::Ed25519PrivateKey::from_seed(seed);
  if (!private_key) {
    return VaultResult<VaultKey>::failure(
        vault_error(VaultErrorCode::keystore_invalid, "private key", private_key.error()));
  }
  auto public_key = private_key.value().public_key();
  if (!public_key) {
    return VaultResult<VaultKey>::failure(
        vault_error(VaultErrorCode::keystore_invalid, "public key", public_key.error()));
  }
  auto key_id = evidence::derive_key_id(evidence::kAlgEd25519, public_key.value());
  if (!key_id) {
    return VaultResult<VaultKey>::failure(
        vault_error(VaultErrorCode::keystore_invalid, "key identifier", key_id.error()));
  }
  return VaultResult<VaultKey>::success(VaultKey{.key_id = std::move(key_id).value(),
                                                 .public_key = public_key.value(),
                                                 .private_key = std::move(private_key).value()});
}

[[nodiscard]] VaultResult<Keystore> assemble(std::string_view vault_id,
                                             std::vector<VaultKey> keys) {
  return VaultResult<Keystore>::success(Keystore{.vault_id = std::string(vault_id),
                                                 .checkpoint = std::move(keys[0]),
                                                 .custody = std::move(keys[1]),
                                                 .exports = std::move(keys[2])});
}

// The public half of the keystore: which key belongs to which purpose, and to which vault.
[[nodiscard]] JsonValue index_to_json(std::string_view vault_id,
                                      const std::vector<VaultKey>& keys) {
  evidence::JsonObject purposes;
  for (std::size_t index = 0; index < kPurposes.size(); ++index) {
    purposes.push_back(
        {std::string(evidence::to_string(kPurposes[index])), JsonValue(keys[index].key_id)});
  }
  return JsonValue::object({{"keystore_version", kKeystoreVersion},
                            {"vault_id", vault_id},
                            {"key_ids", JsonValue(std::move(purposes))}});
}

[[nodiscard]] VaultResult<void> check_key_file(VaultFileSystem& files, const std::string& path) {
  auto status = files.status(path);
  if (!status) {
    return VaultResult<void>::failure(std::move(status).error());
  }
  if (!status.value().exists) {
    return vault_fail<void>(VaultErrorCode::keystore_invalid, "a key file is missing");
  }
  if (!status.value().is_regular || !status.value().owned_by_process_user ||
      (status.value().permissions & kOthersMask) != 0) {
    return vault_fail<void>(VaultErrorCode::unsafe_path,
                            "a key file is open to other users or not a regular file");
  }
  return VaultResult<void>::success();
}

[[nodiscard]] VaultResult<VaultKey> load_key(VaultFileSystem& files, const std::string& directory,
                                             KeyPurpose purpose) {
  const std::string path = directory + "/" + key_file(purpose);
  if (auto safe = check_key_file(files, path); !safe) {
    return VaultResult<VaultKey>::failure(std::move(safe).error());
  }
  auto content = read_file(files, path, evidence::kEd25519KeySize);
  if (!content) {
    return VaultResult<VaultKey>::failure(std::move(content).error());
  }
  const SecretBytes seed(std::move(content).value());
  return make_key(seed.view());
}

}  // namespace

VaultResult<Keystore> create_keystore(VaultFileSystem& files, const std::string& directory,
                                      std::string_view vault_id, evidence::RandomSource& random) {
  using Failure = VaultResult<Keystore>;
  auto status = files.status(directory);
  if (!status) {
    return Failure::failure(std::move(status).error());
  }
  if (status.value().exists) {
    if (auto safe = check_private_directory(files, directory); !safe) {
      return Failure::failure(std::move(safe).error());
    }
    auto names = files.list(directory);
    if (!names) {
      return Failure::failure(std::move(names).error());
    }
    if (!names.value().empty()) {
      return vault_fail<Keystore>(VaultErrorCode::already_exists,
                                  "the keystore directory is not empty");
    }
  } else if (auto created = files.create_directory(directory); !created) {
    return Failure::failure(std::move(created).error());
  }

  std::vector<VaultKey> keys;
  keys.reserve(kPurposes.size());
  for (const auto purpose : kPurposes) {
    SecretBytes seed{evidence::Bytes(evidence::kEd25519KeySize)};
    if (auto filled = random.fill(seed.span()); !filled) {
      return Failure::failure(
          vault_error(VaultErrorCode::internal_error, "randomness", filled.error()));
    }
    auto key = make_key(seed.view());
    if (!key) {
      return Failure::failure(std::move(key).error());
    }
    keys.push_back(std::move(key).value());
    const std::string name = key_file(purpose);
    std::string path = directory;
    path.append("/").append(name);
    if (auto written = write_new_file(files, directory, name, seed.view()); !written) {
      return Failure::failure(std::move(written).error());
    }
    if (auto sealed = files.seal(path); !sealed) {
      return Failure::failure(std::move(sealed).error());
    }
  }
  const auto index = evidence::canonicalize(index_to_json(vault_id, keys));
  if (!index) {
    return Failure::failure(
        vault_error(VaultErrorCode::internal_error, "keystore index", index.error()));
  }
  if (auto written = write_new_file(files, directory, std::string(kIndexFile),
                                    evidence::as_bytes(index.value()));
      !written) {
    return Failure::failure(std::move(written).error());
  }
  return assemble(vault_id, std::move(keys));
}

VaultResult<Keystore> open_keystore(VaultFileSystem& files, const std::string& directory,
                                    std::string_view vault_id) {
  using Failure = VaultResult<Keystore>;
  if (auto safe = check_private_directory(files, directory); !safe) {
    return Failure::failure(std::move(safe).error());
  }
  auto content = read_file_or(files, directory + "/" + std::string(kIndexFile), kMaxIndexBytes,
                              VaultErrorCode::keystore_invalid, "keystore.json is unreadable");
  if (!content) {
    return Failure::failure(std::move(content).error());
  }
  const std::string text(content.value().begin(), content.value().end());
  const auto index = evidence::parse_json(text);
  if (!index) {
    return Failure::failure(
        vault_error(VaultErrorCode::keystore_invalid, "keystore.json", index.error()));
  }
  detail::StrictObject object(index.value(), "keystore.json", VaultErrorCode::keystore_invalid,
                              {"keystore_version", "vault_id", "key_ids"});
  object.constant("keystore_version", kKeystoreVersion);
  object.constant("vault_id", vault_id);
  if (!object.ok()) {
    return object.failure<Keystore>();
  }
  std::vector<VaultKey> keys;
  keys.reserve(kPurposes.size());
  for (const auto purpose : kPurposes) {
    auto key = load_key(files, directory, purpose);
    if (!key) {
      return Failure::failure(std::move(key).error());
    }
    keys.push_back(std::move(key).value());
  }
  const auto expected = evidence::canonicalize(index_to_json(vault_id, keys));
  if (!expected || expected.value() != text) {
    return vault_fail<Keystore>(VaultErrorCode::keystore_invalid,
                                "a key does not match its identifier");
  }
  return assemble(vault_id, std::move(keys));
}

VaultResult<evidence::KeyRecord> vault_key_record(const VaultKey& key, KeyPurpose purpose,
                                                  std::string_view vault_id,
                                                  const evidence::UtcTime& from) {
  auto record =
      evidence::make_key_record(key.public_key, purpose, evidence::KeyOwnerType::vault,
                                std::string(vault_id), from, std::nullopt, /*test_only=*/false);
  if (!record) {
    return VaultResult<evidence::KeyRecord>::failure(
        vault_error(VaultErrorCode::internal_error, "key record", record.error()));
  }
  return VaultResult<evidence::KeyRecord>::success(std::move(record).value());
}

}  // namespace agentforge::forensics
