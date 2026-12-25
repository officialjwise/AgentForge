#pragma once

#include <cstdint>
#include <string>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"

namespace agentforge::forensics {

/// The configuration of a vault, config/vault.json. It is written once, by `vault init`. The first
/// event of the registry log names its hash, and a vault whose file no longer has that hash is
/// refused, so a changed setting cannot go unnoticed. Retention, quotas and capacity thresholds are
/// not here: they are policies, versioned in the registry log (ADR-0040 section 9.2).
struct VaultConfig {
  std::string vault_id;
  evidence::UtcTime created_at_utc;
  /// The usr_ identifier the development tool states for whoever runs it. Nothing checks it, and
  /// every record that names it says dev_local_unauthenticated.
  std::string development_actor_id;
  /// Absolute paths outside the vault and outside each other.
  std::string keystore_directory;
  std::string anchor_directory;

  SyncMode sync_mode = SyncMode::full;
  /// Accept batches without a signature. Their envelopes say `unverified`. Off by default.
  bool accept_unsigned = false;
  /// Accept keys marked test_only. For tests and fixtures. Off by default.
  bool allow_test_keys = false;

  /// A segment that has reached this size is sealed before the next append.
  std::uint64_t segment_bytes = 64ULL * 1024 * 1024;
  /// A checkpoint is due after this many entries of a ledger, or this many seconds of activity.
  std::uint32_t checkpoint_entries = 1'000;
  std::uint32_t checkpoint_seconds = 60;

  /// Development bounds (ADR-0040 section 13).
  std::uint32_t writer_queue_batches = 64;
  std::uint32_t max_sessions = 16;
};

/// Checks every rule of the configuration, the paths among them.
[[nodiscard]] VaultResult<void> validate_config(const VaultConfig& config);
[[nodiscard]] evidence::JsonValue config_to_json(const VaultConfig& config);
/// Strict: exactly the members of config_version 1, each valid.
[[nodiscard]] VaultResult<VaultConfig> decode_config(const evidence::JsonValue& value);
/// The bytes of config/vault.json: the canonical form and a newline.
[[nodiscard]] VaultResult<std::string> encode_config(const VaultConfig& config);
/// H(raw-object, canonical(configuration)): what the registry's first event names.
[[nodiscard]] VaultResult<evidence::Sha256Digest> config_hash(const VaultConfig& config);

}  // namespace agentforge::forensics
