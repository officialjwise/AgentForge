#pragma once

#include <optional>
#include <string>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"

namespace agentforge::forensics {

struct ServiceKeyRevocation {
  evidence::UtcTime revoked_at_utc;
  std::string reason;

  friend bool operator==(const ServiceKeyRevocation&, const ServiceKeyRevocation&) = default;
};

/// Service key record v1: a public key with which one service signs access requests, and nothing
/// else. Its key_id is derived from the key, never taken from the document.
struct ServiceKeyRecord {
  std::string key_id;
  evidence::Ed25519PublicKey public_key;
  std::string service_id;
  evidence::UtcTime valid_from_utc;
  std::optional<evidence::UtcTime> valid_until_utc;
  std::optional<ServiceKeyRevocation> revocation;
  bool test_only = false;
};

[[nodiscard]] VaultResult<ServiceKeyRecord> make_service_key(
    const evidence::Ed25519PublicKey& key, std::string service_id, evidence::UtcTime valid_from,
    std::optional<evidence::UtcTime> valid_until, bool test_only);
[[nodiscard]] evidence::JsonValue service_key_to_json(const ServiceKeyRecord& record);
/// Strict decoding, with every rule the schema states in words.
[[nodiscard]] VaultResult<ServiceKeyRecord> decode_service_key(const evidence::JsonValue& value);

}  // namespace agentforge::forensics
