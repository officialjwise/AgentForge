#pragma once

// Internal: strict JSON reading and field validators shared by the protocol and the receiver's
// stream state. Not part of the public interface.

#include <algorithm>
#include <cstdint>
#include <exception>
#include <functional>
#include <limits>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/protocol_error.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::transport::detail {

using Json = nlohmann::ordered_json;

constexpr std::size_t kMaxIdentifierBytes = 128;
constexpr std::size_t kSha256HexChars = 64;
constexpr std::size_t kRandomIdHexChars = 32;
constexpr std::size_t kMaxReasonBytes = 64;
constexpr std::size_t kMaxVersionComponentDigits = 9;
constexpr std::size_t kMaxDecimalU64Digits = 20;
constexpr std::string_view kSha256Prefix = "sha256:";

[[nodiscard]] inline ProtocolError malformed(std::string message) {
  return ProtocolError{ProtocolErrorCode::malformed_message, std::move(message)};
}

[[nodiscard]] inline bool is_identifier(std::string_view text) noexcept {
  if (text.empty() || text.size() > kMaxIdentifierBytes) {
    return false;
  }
  return std::all_of(text.begin(), text.end(), [](char character) {
    return (character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z') ||
           (character >= '0' && character <= '9') || character == '.' || character == '_' ||
           character == '-';
  });
}

[[nodiscard]] inline bool is_lower_hex(std::string_view text, std::size_t length) noexcept {
  return text.size() == length && std::all_of(text.begin(), text.end(), [](char character) {
           return (character >= '0' && character <= '9') || (character >= 'a' && character <= 'f');
         });
}

[[nodiscard]] inline bool is_reason(std::string_view text) noexcept {
  if (text.empty() || text.size() > kMaxReasonBytes || text.front() < 'a' || text.front() > 'z') {
    return false;
  }
  return std::all_of(text.begin(), text.end(), [](char character) {
    return (character >= 'a' && character <= 'z') || (character >= '0' && character <= '9') ||
           character == '_';
  });
}

[[nodiscard]] inline bool is_detail(std::string_view text) noexcept {
  return text.size() <= kMaxErrorDetailBytes &&
         std::all_of(text.begin(), text.end(),
                     [](char character) { return character >= 0x20 && character <= 0x7E; });
}

// Canonical decimal string of an unsigned 64-bit value: no sign, no leading zero, at most 2^64-1.
[[nodiscard]] inline std::optional<std::uint64_t> parse_decimal_u64(
    std::string_view text) noexcept {
  if (text.empty() || text.size() > kMaxDecimalU64Digits || (text.size() > 1 && text[0] == '0')) {
    return std::nullopt;
  }
  std::uint64_t value = 0;
  for (const char character : text) {
    if (character < '0' || character > '9') {
      return std::nullopt;
    }
    const auto digit = static_cast<std::uint64_t>(character - '0');
    if (value > (std::numeric_limits<std::uint64_t>::max() - digit) / 10U) {
      return std::nullopt;
    }
    value = value * 10U + digit;
  }
  return value;
}

[[nodiscard]] inline std::optional<std::uint32_t> parse_version_component(
    std::string_view text) noexcept {
  if (text.empty() || text.size() > kMaxVersionComponentDigits ||
      (text.size() > 1 && text[0] == '0')) {
    return std::nullopt;
  }
  std::uint32_t value = 0;
  for (const char character : text) {
    if (character < '0' || character > '9') {
      return std::nullopt;
    }
    value = value * 10U + static_cast<std::uint32_t>(character - '0');
  }
  return value;
}

[[nodiscard]] inline std::optional<ProtocolVersion> parse_version(std::string_view text) noexcept {
  const auto dot = text.find('.');
  if (dot == std::string_view::npos) {
    return std::nullopt;
  }
  const auto major = parse_version_component(text.substr(0, dot));
  const auto minor = parse_version_component(text.substr(dot + 1));
  if (!major.has_value() || !minor.has_value() || *major == 0) {
    return std::nullopt;
  }
  return ProtocolVersion{*major, *minor};
}

template <typename Names>
[[nodiscard]] std::optional<std::size_t> index_of(const Names& names, std::string_view text) {
  const auto found = std::find(names.begin(), names.end(), text);
  if (found == names.end()) {
    return std::nullopt;
  }
  return static_cast<std::size_t>(found - names.begin());
}

// ----- strict parsing -----

// Rejects duplicate keys (nlohmann-json keeps the last value silently).
class DuplicateKeys {
 public:
  bool on_event(Json::parse_event_t event, const Json& parsed) {
    switch (event) {
      case Json::parse_event_t::object_start:
        frames_.push_back(Frame{true, {}});
        break;
      case Json::parse_event_t::array_start:
        frames_.push_back(Frame{false, {}});
        break;
      case Json::parse_event_t::object_end:
      case Json::parse_event_t::array_end:
        if (!frames_.empty()) {
          frames_.pop_back();
        }
        break;
      case Json::parse_event_t::key:
        if (const auto* key = parsed.get_ptr<const Json::string_t*>();
            key != nullptr && !frames_.empty() && frames_.back().is_object &&
            !frames_.back().keys.insert(*key).second) {
          duplicate_ = true;
        }
        break;
      case Json::parse_event_t::value:
        break;
    }
    return true;
  }
  [[nodiscard]] bool found() const noexcept { return duplicate_; }

 private:
  struct Frame {
    bool is_object;
    std::set<std::string, std::less<>> keys;
  };
  std::vector<Frame> frames_;
  bool duplicate_{false};
};

[[nodiscard]] inline Result<Json, ProtocolError> parse_object(std::string_view text) {
  DuplicateKeys duplicates;
  Json parsed;
  try {
    parsed = Json::parse(
        text,
        [&duplicates](int /*depth*/, Json::parse_event_t event, Json& value) {
          return duplicates.on_event(event, value);
        },
        /*allow_exceptions=*/false);
  } catch (const std::exception&) {
    return Result<Json, ProtocolError>::failure(malformed("payload is not valid JSON"));
  }
  if (parsed.is_discarded()) {
    return Result<Json, ProtocolError>::failure(malformed("payload is not valid JSON"));
  }
  if (duplicates.found()) {
    return Result<Json, ProtocolError>::failure(malformed("duplicate key"));
  }
  if (!parsed.is_object()) {
    return Result<Json, ProtocolError>::failure(malformed("payload is not a JSON object"));
  }
  return Result<Json, ProtocolError>::success(std::move(parsed));
}

// Reads the members of one object, remembering the first violation. Every member must be read
// exactly through this class; finish() rejects missing and unknown members.
class Fields {
 public:
  Fields(const Json& object, std::string context) : object_(&object), context_(std::move(context)) {
    if (!object_->is_object()) {
      fail("is not an object");
    }
  }

  [[nodiscard]] bool ok() const noexcept { return !error_.has_value(); }
  [[nodiscard]] ProtocolError error() const { return malformed(error_.value_or("")); }

  // The member, or nullptr after recording "missing".
  const Json* member(std::string_view name) {
    expected_.emplace(name);
    if (!ok()) {
      return nullptr;
    }
    const auto found = object_->find(name);
    if (found == object_->end()) {
      fail(std::string(name) + " is missing");
      return nullptr;
    }
    return &*found;
  }

  std::string string(std::string_view name, bool (*valid)(std::string_view)) {
    const Json* value = member(name);
    if (value == nullptr) {
      return {};
    }
    const auto* text = value->get_ptr<const Json::string_t*>();
    if (text == nullptr || !valid(*text)) {
      fail(std::string(name) + " is not valid");
      return {};
    }
    return *text;
  }

  std::optional<std::string> nullable_string(std::string_view name,
                                             bool (*valid)(std::string_view)) {
    const Json* value = member(name);
    if (value == nullptr || value->is_null()) {
      return std::nullopt;
    }
    const auto* text = value->get_ptr<const Json::string_t*>();
    if (text == nullptr || !valid(*text)) {
      fail(std::string(name) + " is not valid");
      return std::nullopt;
    }
    return *text;
  }

  std::uint64_t decimal(std::string_view name) {
    const Json* value = member(name);
    if (value == nullptr) {
      return 0;
    }
    return decimal_value(name, *value).value_or(0);
  }

  std::optional<std::uint64_t> nullable_decimal(std::string_view name) {
    const Json* value = member(name);
    if (value == nullptr || value->is_null()) {
      return std::nullopt;
    }
    return decimal_value(name, *value);
  }

  std::uint64_t integer(std::string_view name, std::uint64_t minimum, std::uint64_t maximum) {
    const Json* value = member(name);
    if (value == nullptr) {
      return 0;
    }
    if (!value->is_number_unsigned() && !value->is_number_integer()) {
      fail(std::string(name) + " is not an integer");
      return 0;
    }
    if (value->is_number_integer() && !value->is_number_unsigned()) {
      fail(std::string(name) + " is negative");
      return 0;
    }
    const auto number = value->get<std::uint64_t>();
    if (number < minimum || number > maximum) {
      fail(std::string(name) + " is out of range");
      return 0;
    }
    return number;
  }

  bool boolean(std::string_view name) {
    const Json* value = member(name);
    if (value == nullptr) {
      return false;
    }
    if (!value->is_boolean()) {
      fail(std::string(name) + " is not a boolean");
      return false;
    }
    return value->get<bool>();
  }

  void constant(std::string_view name, std::string_view expected) {
    const Json* value = member(name);
    if (value == nullptr) {
      return;
    }
    const auto* text = value->get_ptr<const Json::string_t*>();
    if (text == nullptr || *text != expected) {
      fail(std::string(name) + " does not match the frame type");
    }
  }

  // Unknown members, after every expected member was read.
  void finish() {
    if (!ok()) {
      return;
    }
    for (const auto& item : object_->items()) {
      if (!expected_.contains(item.key())) {
        fail("unknown field " + item.key());
        return;
      }
    }
  }

  void fail(std::string message) {
    if (!error_.has_value()) {
      error_ = context_.empty() ? std::move(message) : context_ + "." + message;
    }
  }

 private:
  std::optional<std::uint64_t> decimal_value(std::string_view name, const Json& value) {
    const auto* text = value.get_ptr<const Json::string_t*>();
    const auto parsed = text == nullptr ? std::nullopt : parse_decimal_u64(*text);
    if (!parsed.has_value()) {
      fail(std::string(name) + " is not a canonical decimal string");
    }
    return parsed;
  }

  const Json* object_;
  std::string context_;
  std::set<std::string, std::less<>> expected_;
  std::optional<std::string> error_;
};

[[nodiscard]] inline bool valid_identifier(std::string_view text) { return is_identifier(text); }
[[nodiscard]] inline bool valid_digest(std::string_view text) {
  return text.starts_with(kSha256Prefix) &&
         is_lower_hex(text.substr(kSha256Prefix.size()), kSha256HexChars);
}
[[nodiscard]] inline bool valid_boot_id(std::string_view text) {
  return BootId::parse(text).has_value();
}
[[nodiscard]] inline bool valid_random_id(std::string_view text) {
  return is_lower_hex(text, kRandomIdHexChars);
}
[[nodiscard]] inline bool valid_version(std::string_view text) {
  return parse_version(text).has_value();
}
[[nodiscard]] inline bool valid_reason(std::string_view text) { return is_reason(text); }
[[nodiscard]] inline bool valid_detail(std::string_view text) { return is_detail(text); }
[[nodiscard]] inline bool any_string(std::string_view /*text*/) { return true; }

}  // namespace agentforge::sensor::transport::detail
