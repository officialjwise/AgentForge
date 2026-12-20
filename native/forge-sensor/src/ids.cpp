#include "agentforge/sensor/ids.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <functional>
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

// 64-bit FNV-1a step, used to combine hash inputs deterministically.
constexpr std::uint64_t kFnvOffset = 0xcbf29ce484222325ULL;
constexpr std::uint64_t kFnvPrime = 0x100000001b3ULL;

constexpr std::uint64_t fnv_mix(std::uint64_t hash, std::uint64_t value) noexcept {
  for (unsigned shift = 0; shift < 64U; shift += 8U) {
    hash ^= (value >> shift) & 0xFFU;
    hash *= kFnvPrime;
  }
  return hash;
}

}  // namespace

std::string to_decimal(std::uint64_t value) {
  std::array<char, 20> digits{};
  std::size_t count = 0;
  digits[count++] = static_cast<char>('0' + (value % 10U));
  value /= 10U;
  while (value != 0U) {
    digits[count++] = static_cast<char>('0' + (value % 10U));
    value /= 10U;
  }
  std::string text;
  text.reserve(count);
  while (count > 0) {
    text.push_back(digits[--count]);
  }
  return text;
}

std::string_view to_string(ResolutionMethod method) noexcept {
  const auto index = static_cast<std::size_t>(method);
  return index < kResolutionMethodNames.size() ? kResolutionMethodNames[index]
                                               : std::string_view{"none"};
}

std::string_view to_string(AttributionMethod method) noexcept {
  const auto index = static_cast<std::size_t>(method);
  return index < kAttributionMethodNames.size() ? kAttributionMethodNames[index]
                                                : std::string_view{"unknown"};
}

std::string_view to_string(Confidence confidence) noexcept {
  const auto index = static_cast<std::size_t>(confidence);
  return index < kConfidenceNames.size() ? kConfidenceNames[index] : std::string_view{"none"};
}

std::string_view to_string(WorkloadClass workload_class) noexcept {
  const auto index = static_cast<std::size_t>(workload_class);
  return index < kWorkloadClassNames.size() ? kWorkloadClassNames[index]
                                            : std::string_view{"unknown"};
}

std::optional<WorkloadClass> parse_workload_class(std::string_view text) noexcept {
  for (std::size_t index = 0; index < kWorkloadClassNames.size(); ++index) {
    if (kWorkloadClassNames[index] == text) {
      return static_cast<WorkloadClass>(index);
    }
  }
  return std::nullopt;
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

std::size_t std::hash<agentforge::sensor::BootId>::operator()(
    const agentforge::sensor::BootId& id) const noexcept {
  // Not named "hash": GCC's -Wshadow flags a local that shadows the enclosing std::hash.
  std::uint64_t digest = agentforge::sensor::kFnvOffset;
  for (const auto byte : id.bytes()) {
    digest = agentforge::sensor::fnv_mix(digest, byte);
  }
  return static_cast<std::size_t>(digest);
}

std::size_t std::hash<agentforge::sensor::ProcessKey>::operator()(
    const agentforge::sensor::ProcessKey& key) const noexcept {
  std::uint64_t digest = std::hash<agentforge::sensor::BootId>{}(key.boot_id);
  digest = agentforge::sensor::fnv_mix(digest, key.pid);
  digest = agentforge::sensor::fnv_mix(digest, key.start_time_ns);
  return static_cast<std::size_t>(digest);
}
