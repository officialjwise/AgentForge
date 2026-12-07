#include "agentforge/sensor/event.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace agentforge::sensor {
namespace {

// Offsets of the dashes in the 8-4-4-4-12 text form, and the byte indexes they follow.
constexpr std::array<std::size_t, 4> kDashOffsets{8, 13, 18, 23};
constexpr std::array<std::size_t, 4> kDashAfterBytes{4, 6, 8, 10};
constexpr std::string_view kHexDigits = "0123456789abcdef";

constexpr std::optional<std::uint8_t> lowercase_hex_value(char digit) noexcept {
  if (digit >= '0' && digit <= '9') {
    return static_cast<std::uint8_t>(digit - '0');
  }
  if (digit >= 'a' && digit <= 'f') {
    return static_cast<std::uint8_t>(digit - 'a' + 10);
  }
  return std::nullopt;
}

template <typename Enum, std::size_t Size>
std::string_view name_of(Enum value, const std::array<std::string_view, Size>& names) noexcept {
  const auto index = static_cast<std::size_t>(value);
  return index < names.size() ? names[index] : std::string_view{"unknown"};
}

template <typename Enum, std::size_t Size>
std::optional<Enum> parse_name(std::string_view text,
                               const std::array<std::string_view, Size>& names) noexcept {
  for (std::size_t index = 0; index < names.size(); ++index) {
    if (names[index] == text) {
      return static_cast<Enum>(index);
    }
  }
  return std::nullopt;
}

}  // namespace

std::string_view to_string(EventType type) noexcept { return name_of(type, kEventTypeNames); }

std::string_view to_string(SourceKind kind) noexcept { return name_of(kind, kSourceKindNames); }

std::optional<EventType> parse_event_type(std::string_view text) noexcept {
  return parse_name<EventType>(text, kEventTypeNames);
}

std::optional<SourceKind> parse_source_kind(std::string_view text) noexcept {
  return parse_name<SourceKind>(text, kSourceKindNames);
}

std::optional<BootId> BootId::parse(std::string_view text) noexcept {
  if (text.size() != kTextLength) {
    return std::nullopt;
  }
  BootId id;
  std::size_t nibble = 0;
  for (std::size_t offset = 0; offset < text.size(); ++offset) {
    const char character = text[offset];
    if (std::find(kDashOffsets.begin(), kDashOffsets.end(), offset) != kDashOffsets.end()) {
      if (character != '-') {
        return std::nullopt;
      }
      continue;
    }
    const auto value = lowercase_hex_value(character);
    if (!value.has_value()) {
      return std::nullopt;
    }
    auto& byte = id.bytes_[nibble / 2];
    byte = nibble % 2 == 0 ? static_cast<std::uint8_t>(*value << 4U)
                           : static_cast<std::uint8_t>(byte | *value);
    ++nibble;
  }
  return id;
}

std::string BootId::to_string() const {
  std::string text;
  text.reserve(kTextLength);
  for (std::size_t index = 0; index < bytes_.size(); ++index) {
    if (std::find(kDashAfterBytes.begin(), kDashAfterBytes.end(), index) != kDashAfterBytes.end()) {
      text.push_back('-');
    }
    const std::uint8_t byte = bytes_[index];
    text.push_back(kHexDigits[static_cast<std::size_t>(byte >> 4U)]);
    text.push_back(kHexDigits[static_cast<std::size_t>(byte & 0x0FU)]);
  }
  return text;
}

}  // namespace agentforge::sensor
