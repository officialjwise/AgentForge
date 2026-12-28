#pragma once

// Internal: members of JSON values whose contract was checked or is being checked. Nothing here
// fails loudly: a member that is missing or of another type reads as empty.

#include <algorithm>
#include <cstdint>
#include <initializer_list>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::forensics::verifier {

/// Exactly these members and no other.
[[nodiscard]] inline bool has_members(const evidence::JsonValue& value,
                                      std::initializer_list<std::string_view> names) {
  const auto* object = value.if_object();
  return object != nullptr && object->size() == names.size() &&
         std::ranges::all_of(names,
                             [&](std::string_view name) { return value.find(name) != nullptr; });
}

[[nodiscard]] inline std::string text_of(const evidence::JsonValue& value, std::string_view name) {
  const auto* member = value.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string() : *text;
}

[[nodiscard]] inline std::optional<std::string> optional_text_of(const evidence::JsonValue& value,
                                                                 std::string_view name) {
  const auto* member = value.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::nullopt : std::optional(*text);
}

[[nodiscard]] inline const evidence::JsonArray* array_of(const evidence::JsonValue& value,
                                                         std::string_view name) {
  const auto* member = value.find(name);
  return member == nullptr ? nullptr : member->if_array();
}

/// A 64-bit number, which the contracts write as decimal text.
[[nodiscard]] inline std::optional<std::uint64_t> decimal_of(const evidence::JsonValue& value,
                                                             std::string_view name) {
  const auto number = evidence::parse_decimal_u64(text_of(value, name));
  return number ? std::optional(number.value()) : std::nullopt;
}

[[nodiscard]] inline std::optional<std::uint64_t> count_of(const evidence::JsonValue& value,
                                                           std::string_view name) {
  const auto* member = value.find(name);
  const auto* number = member == nullptr ? nullptr : member->if_integer();
  return number == nullptr || *number < 0 ? std::nullopt
                                          : std::optional(static_cast<std::uint64_t>(*number));
}

[[nodiscard]] inline bool is_true(const evidence::JsonValue& value, std::string_view name) {
  const auto* member = value.find(name);
  const auto* flag = member == nullptr ? nullptr : member->if_bool();
  return flag != nullptr && *flag;
}

[[nodiscard]] inline std::optional<evidence::Sha256Digest> hash_of(const evidence::JsonValue& value,
                                                                   std::string_view name) {
  const auto hash = evidence::parse_hash_string(text_of(value, name));
  return hash ? std::optional(hash.value()) : std::nullopt;
}

[[nodiscard]] inline std::optional<evidence::UtcTime> time_of(const evidence::JsonValue& value,
                                                              std::string_view name) {
  const auto time = evidence::parse_utc(text_of(value, name));
  return time ? std::optional(time.value()) : std::nullopt;
}

}  // namespace agentforge::forensics::verifier
