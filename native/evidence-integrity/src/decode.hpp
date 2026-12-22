#pragma once

// Internal helpers for strict decoding of contract documents (not installed). Every decoder first
// checks that an object has exactly the contract's member names, so a typed getter afterwards
// only checks the member's type. Errors are invalid_record with "<context>.<member>" and never
// echo values.

#include <algorithm>
#include <cstdint>
#include <initializer_list>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::evidence::detail {

class ObjectReader {
 public:
  ObjectReader(const JsonValue& value, std::string context)
      : value_(&value), context_(std::move(context)) {}

  /// The value is an object with exactly these member names.
  [[nodiscard]] Result<void> expect_members(std::initializer_list<std::string_view> names) const {
    const auto* object = value_->if_object();
    if (object == nullptr) {
      return Result<void>::failure(Error{ErrorCode::invalid_record, context_ + ": not an object"});
    }
    for (const auto& member : *object) {
      bool known = false;
      for (const auto name : names) {
        known = known || member.name == name;
      }
      if (!known) {
        return Result<void>::failure(
            Error{ErrorCode::invalid_record, context_ + ": unknown member"});
      }
    }
    for (const auto name : names) {
      if (value_->find(name) == nullptr) {
        return Result<void>::failure(
            Error{ErrorCode::invalid_record, context_ + "." + std::string(name) + ": missing"});
      }
    }
    return Result<void>::success();
  }

  [[nodiscard]] const JsonValue& member(std::string_view name) const {
    const auto* found = value_->find(name);
    static const JsonValue kNull;
    return found != nullptr ? *found : kNull;
  }

  [[nodiscard]] Error error(std::string_view name, std::string_view expected) const {
    return Error{ErrorCode::invalid_record,
                 context_ + "." + std::string(name) + ": expected " + std::string(expected)};
  }

  template <typename T>
  [[nodiscard]] Result<T> failure(std::string_view name, std::string_view expected) const {
    return Result<T>::failure(error(name, expected));
  }

  [[nodiscard]] Result<std::string> string(std::string_view name) const {
    const auto* text = member(name).if_string();
    if (text == nullptr) {
      return failure<std::string>(name, "a string");
    }
    return Result<std::string>::success(*text);
  }

  [[nodiscard]] Result<std::optional<std::string>> nullable_string(std::string_view name) const {
    const auto& value = member(name);
    if (value.is_null()) {
      return Result<std::optional<std::string>>::success(std::nullopt);
    }
    const auto* text = value.if_string();
    if (text == nullptr) {
      return failure<std::optional<std::string>>(name, "a string or null");
    }
    return Result<std::optional<std::string>>::success(*text);
  }

  [[nodiscard]] Result<bool> boolean(std::string_view name) const {
    const auto* flag = member(name).if_bool();
    if (flag == nullptr) {
      return failure<bool>(name, "a boolean");
    }
    return Result<bool>::success(*flag);
  }

  [[nodiscard]] Result<std::int64_t> integer(std::string_view name, std::int64_t minimum,
                                             std::int64_t maximum) const {
    const auto* number = member(name).if_integer();
    if (number == nullptr || *number < minimum || *number > maximum) {
      return failure<std::int64_t>(name, "an integer in range");
    }
    return Result<std::int64_t>::success(*number);
  }

  [[nodiscard]] Result<std::uint64_t> decimal_u64(std::string_view name) const {
    const auto* text = member(name).if_string();
    if (text == nullptr) {
      return failure<std::uint64_t>(name, "a decimal string");
    }
    auto value = parse_decimal_u64(*text);
    if (!value) {
      return failure<std::uint64_t>(name, "a canonical unsigned 64-bit decimal string");
    }
    return value;
  }

  [[nodiscard]] Result<std::optional<std::uint64_t>> nullable_decimal_u64(
      std::string_view name) const {
    if (member(name).is_null()) {
      return Result<std::optional<std::uint64_t>>::success(std::nullopt);
    }
    auto value = decimal_u64(name);
    if (!value) {
      return Result<std::optional<std::uint64_t>>::failure(std::move(value).error());
    }
    return Result<std::optional<std::uint64_t>>::success(value.value());
  }

  /// A time the library itself writes: RFC 3339 UTC in canonical form (the shortest fraction,
  /// none for whole seconds), so that decoding and re-encoding give the same bytes.
  [[nodiscard]] Result<UtcTime> time(std::string_view name) const {
    const auto* text = member(name).if_string();
    if (text == nullptr) {
      return failure<UtcTime>(name, "an RFC 3339 UTC time");
    }
    auto value = parse_utc(*text);
    if (!value || format_utc(value.value()) != *text) {
      return failure<UtcTime>(name, "a canonical RFC 3339 UTC time");
    }
    return value;
  }

  [[nodiscard]] Result<std::optional<UtcTime>> nullable_time(std::string_view name) const {
    if (member(name).is_null()) {
      return Result<std::optional<UtcTime>>::success(std::nullopt);
    }
    auto value = time(name);
    if (!value) {
      return Result<std::optional<UtcTime>>::failure(std::move(value).error());
    }
    return Result<std::optional<UtcTime>>::success(value.value());
  }

  [[nodiscard]] Result<Sha256Digest> hash(std::string_view name) const {
    const auto* text = member(name).if_string();
    if (text == nullptr) {
      return failure<Sha256Digest>(name, "a sha256 hash string");
    }
    auto value = parse_hash_string(*text);
    if (!value) {
      return failure<Sha256Digest>(name, "a sha256 hash string");
    }
    return value;
  }

  [[nodiscard]] Result<std::optional<Sha256Digest>> nullable_hash(std::string_view name) const {
    if (member(name).is_null()) {
      return Result<std::optional<Sha256Digest>>::success(std::nullopt);
    }
    auto value = hash(name);
    if (!value) {
      return Result<std::optional<Sha256Digest>>::failure(std::move(value).error());
    }
    return Result<std::optional<Sha256Digest>>::success(value.value());
  }

  [[nodiscard]] const std::string& context() const noexcept { return context_; }

 private:
  const JsonValue* value_;  // not owned; the reader is a short-lived view of the value
  std::string context_;
};

/// A simple identifier: 1 to 128 characters of [A-Za-z0-9._:-].
[[nodiscard]] inline bool is_simple_id(std::string_view text) noexcept {
  if (text.empty() || text.size() > 128) {
    return false;
  }
  return std::ranges::all_of(text, [](char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' ||
           c == '_' || c == ':' || c == '-';
  });
}

/// A snake_case name: [a-z][a-z0-9_]{0,63}.
[[nodiscard]] inline bool is_snake_name(std::string_view text) noexcept {
  if (text.empty() || text.size() > 64 || text.front() < 'a' || text.front() > 'z') {
    return false;
  }
  return std::ranges::all_of(
      text, [](char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_'; });
}

[[nodiscard]] inline JsonValue nullable(const std::optional<std::string>& value) {
  return value.has_value() ? JsonValue(*value) : JsonValue(nullptr);
}

[[nodiscard]] inline JsonValue nullable_hash_json(const std::optional<Sha256Digest>& value) {
  return value.has_value() ? JsonValue(value->to_string()) : JsonValue(nullptr);
}

[[nodiscard]] inline JsonValue nullable_time_json(const std::optional<UtcTime>& value) {
  return value.has_value() ? JsonValue(format_utc(*value)) : JsonValue(nullptr);
}

[[nodiscard]] inline JsonValue nullable_decimal(const std::optional<std::uint64_t>& value) {
  return value.has_value() ? JsonValue(to_decimal(*value)) : JsonValue(nullptr);
}

}  // namespace agentforge::evidence::detail
