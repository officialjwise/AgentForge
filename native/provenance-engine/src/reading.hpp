#pragma once

// Internal: members of an event. The contract of an event was checked before it came here, or its
// record is not verified. So nothing fails loudly: what is missing or of another type reads as
// unset.

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"

namespace agentforge::provenance {

[[nodiscard]] inline std::optional<std::string> text_in(const evidence::JsonValue& value,
                                                        std::string_view name) {
  const auto* member = value.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::nullopt : std::optional(*text);
}

/// A 64-bit number, which the contracts write as decimal text.
[[nodiscard]] inline std::optional<std::uint64_t> decimal_in(const evidence::JsonValue& value,
                                                             std::string_view name) {
  const auto text = text_in(value, name);
  if (!text.has_value()) {
    return std::nullopt;
  }
  const auto number = evidence::parse_decimal_u64(*text);
  return number ? std::optional(number.value()) : std::nullopt;
}

[[nodiscard]] inline std::optional<std::int64_t> integer_in(const evidence::JsonValue& value,
                                                            std::string_view name) {
  const auto* member = value.find(name);
  const auto* number = member == nullptr ? nullptr : member->if_integer();
  return number == nullptr ? std::nullopt : std::optional(*number);
}

[[nodiscard]] inline bool is_true(const evidence::JsonValue& value, std::string_view name) {
  const auto* member = value.find(name);
  const auto* flag = member == nullptr ? nullptr : member->if_bool();
  return flag != nullptr && *flag;
}

/// The member when it is an object, and null otherwise.
[[nodiscard]] inline const evidence::JsonValue* object_in(const evidence::JsonValue& value,
                                                          std::string_view name) {
  const auto* member = value.find(name);
  return member == nullptr || member->if_object() == nullptr ? nullptr : member;
}

[[nodiscard]] inline evidence::JsonValue or_null(const std::optional<std::string>& text) {
  return text.has_value() ? evidence::JsonValue(*text) : evidence::JsonValue();
}
[[nodiscard]] inline evidence::JsonValue or_null(const std::optional<std::uint64_t>& number) {
  return number.has_value() ? evidence::JsonValue(evidence::to_decimal(*number))
                            : evidence::JsonValue();
}

}  // namespace agentforge::provenance
