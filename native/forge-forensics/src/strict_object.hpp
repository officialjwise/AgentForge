#pragma once

// Internal: strict reading of the vault's own JSON documents. Every reader first checks that an
// object has exactly the members it knows. Errors name the member and never repeat its value.

#include <cstdint>
#include <initializer_list>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"

namespace agentforge::forensics::detail {

/// Reads members one after another and remembers the first problem, so that a decoder states each
/// member once and checks for an error once.
class StrictObject {
 public:
  StrictObject(const evidence::JsonValue& value, std::string context, VaultErrorCode code,
               std::initializer_list<std::string_view> names)
      : value_(&value), context_(std::move(context)), code_(code) {
    const auto* object = value.if_object();
    if (object == nullptr) {
      problem("not an object");
      return;
    }
    if (object->size() != names.size()) {
      problem("unexpected or missing members");
      return;
    }
    for (const auto name : names) {
      if (value.find(name) == nullptr) {
        problem(std::string(name) + " missing");
        return;
      }
    }
  }

  [[nodiscard]] bool ok() const noexcept { return !error_.has_value(); }
  [[nodiscard]] VaultError error() const {
    return error_.value_or(VaultError{VaultErrorCode::internal_error, context_});
  }
  template <typename T>
  [[nodiscard]] VaultResult<T> failure() const {
    return VaultResult<T>::failure(error());
  }

  void problem(std::string_view what) {
    if (!error_.has_value()) {
      error_ = VaultError{code_, context_ + ": " + std::string(what)};
    }
  }

  [[nodiscard]] const evidence::JsonValue& member(std::string_view name) const {
    static const evidence::JsonValue kNull;
    const auto* found = value_->find(name);
    return found != nullptr ? *found : kNull;
  }

  [[nodiscard]] std::string string(std::string_view name) {
    const auto* text = member(name).if_string();
    if (text == nullptr) {
      wrong(name, "a string");
      return {};
    }
    return *text;
  }
  [[nodiscard]] std::optional<std::string> nullable_string(std::string_view name) {
    if (member(name).is_null()) {
      return std::nullopt;
    }
    return string(name);
  }
  void constant(std::string_view name, std::string_view expected) {
    const auto* text = member(name).if_string();
    if (text == nullptr || *text != expected) {
      wrong(name, expected);
    }
  }
  [[nodiscard]] bool boolean(std::string_view name) {
    const auto* flag = member(name).if_bool();
    if (flag == nullptr) {
      wrong(name, "a boolean");
      return false;
    }
    return *flag;
  }
  [[nodiscard]] std::int64_t integer(std::string_view name, std::int64_t minimum,
                                     std::int64_t maximum) {
    const auto* number = member(name).if_integer();
    if (number == nullptr || *number < minimum || *number > maximum) {
      wrong(name, "an integer in range");
      return minimum;
    }
    return *number;
  }
  [[nodiscard]] std::uint64_t decimal(std::string_view name) {
    const auto* text = member(name).if_string();
    if (text != nullptr) {
      if (const auto number = evidence::parse_decimal_u64(*text)) {
        return number.value();
      }
    }
    wrong(name, "a decimal number in a string");
    return 0;
  }
  [[nodiscard]] std::optional<std::uint64_t> nullable_decimal(std::string_view name) {
    if (member(name).is_null()) {
      return std::nullopt;
    }
    return decimal(name);
  }
  [[nodiscard]] evidence::UtcTime time(std::string_view name) {
    const auto* text = member(name).if_string();
    if (text != nullptr) {
      const auto parsed = evidence::parse_utc(*text);
      if (parsed && evidence::format_utc(parsed.value()) == *text) {
        return parsed.value();
      }
    }
    wrong(name, "a canonical UTC time");
    return {};
  }
  [[nodiscard]] std::optional<evidence::UtcTime> nullable_time(std::string_view name) {
    if (member(name).is_null()) {
      return std::nullopt;
    }
    return time(name);
  }
  [[nodiscard]] evidence::Sha256Digest digest(std::string_view name) {
    const auto* text = member(name).if_string();
    if (text != nullptr) {
      if (const auto parsed = evidence::parse_hash_string(*text)) {
        return parsed.value();
      }
    }
    wrong(name, "a hash");
    return {};
  }
  [[nodiscard]] std::optional<evidence::Sha256Digest> nullable_digest(std::string_view name) {
    if (member(name).is_null()) {
      return std::nullopt;
    }
    return digest(name);
  }

 private:
  void wrong(std::string_view name, std::string_view expected) {
    problem(std::string(name) + " is not " + std::string(expected));
  }

  const evidence::JsonValue* value_;
  std::string context_;
  VaultErrorCode code_;
  std::optional<VaultError> error_;
};

}  // namespace agentforge::forensics::detail
