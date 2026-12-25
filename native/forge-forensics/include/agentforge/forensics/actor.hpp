#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/evidence/json.hpp"

namespace agentforge::forensics {

enum class ActorType : std::uint8_t { user, service, vault };
[[nodiscard]] std::string_view to_string(ActorType type) noexcept;

/// How the vault knows an actor. 2B writes only the first two.
inline constexpr std::string_view kDevLocalUnauthenticated = "dev_local_unauthenticated";
inline constexpr std::string_view kVaultInternal = "vault_internal";
inline constexpr std::string_view kControlPlaneAttested = "control_plane_attested";

/// Who did something, as the registry log and the custody ledger record it. The identifier is
/// opaque: never a name or an email address.
struct Actor {
  ActorType type = ActorType::vault;
  std::string id;
  std::string authentication;

  friend bool operator==(const Actor&, const Actor&) = default;
};

/// Whoever runs the development tool. Nothing has checked the identifier, and every record says so.
[[nodiscard]] Actor development_actor(std::string_view actor_id);
/// The vault itself, for what it does without a person: ingestion, recovery, checkpoints.
[[nodiscard]] Actor vault_actor(std::string_view vault_id);

[[nodiscard]] evidence::JsonValue actor_to_json(const Actor& actor);
/// nullopt when the value is not an actor.
[[nodiscard]] std::optional<Actor> actor_from_json(const evidence::JsonValue& value);

/// Why something was done, and what allowed it. Both are stated by the actor.
struct Justification {
  /// At most 512 bytes of UTF-8 without control characters. Empty: none stated.
  std::string reason;
  /// An approval or decision identifier. Empty: none.
  std::string change_ref;
};
/// True for a text the registry log and the custody ledger accept as a reason.
[[nodiscard]] bool is_valid_reason(std::string_view reason) noexcept;
/// [A-Za-z0-9._:-], 1 to 128 characters: the identifiers of the contracts.
[[nodiscard]] bool is_identifier(std::string_view text) noexcept;

}  // namespace agentforge::forensics
