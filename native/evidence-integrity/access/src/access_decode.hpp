#pragma once

// Decoding helpers shared by the access interface sources (not installed). They add to the
// library's own ObjectReader (src/decode.hpp) and follow its rules: errors never echo values.

#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/ids.hpp"
#include "decode.hpp"

namespace agentforge::evidence::access {

inline constexpr std::string_view kTenantIdPrefix = "tnt";
inline constexpr std::string_view kCaseIdPrefix = "case";
inline constexpr std::string_view kServiceIdPrefix = "svc";
inline constexpr std::string_view kUserIdPrefix = "usr";
inline constexpr std::string_view kDecisionIdPrefix = "pdc";
inline constexpr std::string_view kApprovalIdPrefix = "apr";
inline constexpr std::string_view kRequestIdPrefix = "req";
inline constexpr std::string_view kAccessIdPrefix = "acc";
inline constexpr std::string_view kConflictIdPrefix = "cfl";

[[nodiscard]] inline bool is_id(std::string_view prefix, std::string_view text) {
  return parse_id(prefix, text).has_value();
}

/// An array of strings (any length; the caller checks bounds and content).
[[nodiscard]] inline Result<std::vector<std::string>> string_array(const detail::ObjectReader& r,
                                                                   std::string_view name) {
  using Strings = std::vector<std::string>;
  const auto* items = r.member(name).if_array();
  if (items == nullptr) {
    return r.failure<Strings>(name, "an array of strings");
  }
  Strings values;
  values.reserve(items->size());
  for (const auto& item : *items) {
    const auto* text = item.if_string();
    if (text == nullptr) {
      return r.failure<Strings>(name, "an array of strings");
    }
    values.push_back(*text);
  }
  return Result<Strings>::success(std::move(values));
}

}  // namespace agentforge::evidence::access
