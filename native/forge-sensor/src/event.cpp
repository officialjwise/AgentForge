#include "agentforge/sensor/event.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string_view>

namespace agentforge::sensor {
namespace {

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

}  // namespace agentforge::sensor
