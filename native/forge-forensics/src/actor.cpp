#include "agentforge/forensics/actor.hpp"

#include <algorithm>
#include <cstddef>
#include <optional>
#include <string>
#include <string_view>

namespace agentforge::forensics {
namespace {

constexpr std::size_t kMaxReasonBytes = 512;
constexpr std::size_t kMaxIdentifierLength = 128;

}  // namespace

std::string_view to_string(ActorType type) noexcept {
  switch (type) {
    case ActorType::user:
      return "user";
    case ActorType::service:
      return "service";
    case ActorType::vault:
      return "vault";
  }
  return "unknown";
}

Actor development_actor(std::string_view actor_id) {
  return Actor{.type = ActorType::user,
               .id = std::string(actor_id),
               .authentication = std::string(kDevLocalUnauthenticated)};
}

Actor vault_actor(std::string_view vault_id) {
  return Actor{.type = ActorType::vault,
               .id = std::string(vault_id),
               .authentication = std::string(kVaultInternal)};
}

evidence::JsonValue actor_to_json(const Actor& actor) {
  return evidence::JsonValue::object({{"type", to_string(actor.type)},
                                      {"id", actor.id},
                                      {"authentication", actor.authentication}});
}

std::optional<Actor> actor_from_json(const evidence::JsonValue& value) {
  const auto text = [&value](std::string_view name) {
    const auto* member = value.find(name);
    return member == nullptr ? nullptr : member->if_string();
  };
  const auto* type = text("type");
  const auto* actor_id = text("id");
  const auto* authentication = text("authentication");
  if (type == nullptr || actor_id == nullptr || authentication == nullptr) {
    return std::nullopt;
  }
  for (const auto known : {ActorType::user, ActorType::service, ActorType::vault}) {
    if (*type == to_string(known)) {
      return Actor{.type = known, .id = *actor_id, .authentication = *authentication};
    }
  }
  return std::nullopt;
}

bool is_valid_reason(std::string_view reason) noexcept {
  constexpr unsigned char kFirstPrintable = 0x20;
  constexpr unsigned char kDelete = 0x7F;
  return !reason.empty() && reason.size() <= kMaxReasonBytes &&
         std::ranges::none_of(reason, [](char character) {
           const auto byte = static_cast<unsigned char>(character);
           return byte < kFirstPrintable || byte == kDelete;
         });
}

bool is_identifier(std::string_view text) noexcept {
  return !text.empty() && text.size() <= kMaxIdentifierLength &&
         std::ranges::all_of(text, [](char character) {
           return (character >= 'A' && character <= 'Z') ||
                  (character >= 'a' && character <= 'z') ||
                  (character >= '0' && character <= '9') || character == '.' || character == '_' ||
                  character == ':' || character == '-';
         });
}

}  // namespace agentforge::forensics
