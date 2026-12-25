#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>

#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"

/// The vault's own private keys, in a directory of their own (ADR-0040 section 11). A development
/// keystore: files that only their owner can read. Anyone with the same operating system account
/// can read them too. Production keys belong in a key management service (OD-07, Phase 9B).
namespace agentforge::forensics {

/// A private key with the identity its signatures carry.
struct VaultKey {
  std::string key_id;
  evidence::Ed25519PublicKey public_key;
  evidence::Ed25519PrivateKey private_key;
};

/// The three keys of a vault: one per purpose, so a signature made for one can never be used for
/// another.
struct Keystore {
  std::string vault_id;
  VaultKey checkpoint;
  VaultKey custody;
  VaultKey exports;
};

/// Creates the directory and three new keys. already_exists when the directory is there and not
/// empty: an existing key is never replaced.
[[nodiscard]] VaultResult<Keystore> create_keystore(VaultFileSystem& files,
                                                    const std::string& directory,
                                                    std::string_view vault_id,
                                                    evidence::RandomSource& random);

/// Loads the keys of this vault. keystore_invalid when a file is missing, malformed, belongs to
/// another vault or does not match its public key; unsafe_path when the directory or a file is
/// open to others or not owned by this user.
[[nodiscard]] VaultResult<Keystore> open_keystore(VaultFileSystem& files,
                                                  const std::string& directory,
                                                  std::string_view vault_id);

/// The key record of one of the vault's keys, for the registry log.
[[nodiscard]] VaultResult<evidence::KeyRecord> vault_key_record(const VaultKey& key,
                                                                evidence::KeyPurpose purpose,
                                                                std::string_view vault_id,
                                                                const evidence::UtcTime& from);

}  // namespace agentforge::forensics
