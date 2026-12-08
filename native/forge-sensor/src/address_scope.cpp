#include "agentforge/sensor/address_scope.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace agentforge::sensor {
namespace {

AddressScope classify_ipv4(std::uint8_t first, std::uint8_t second, std::uint8_t third) noexcept {
  if (first == 127) {
    return AddressScope::loopback;
  }
  if (first == 10 || (first == 172 && second >= 16 && second <= 31) ||
      (first == 192 && second == 168) || (first == 100 && second >= 64 && second <= 127)) {
    return AddressScope::private_network;
  }
  if (first == 169 && second == 254) {
    return AddressScope::link_local;
  }
  // "This network", multicast, reserved and broadcast, and the three documentation ranges.
  if (first == 0 || first >= 224 || (first == 192 && second == 0 && third == 2) ||
      (first == 198 && second == 51 && third == 100) ||
      (first == 203 && second == 0 && third == 113)) {
    return AddressScope::unknown;
  }
  return AddressScope::public_network;
}

bool is_ipv4_mapped(const AddressBytes& address) noexcept {
  return std::all_of(address.begin(), address.begin() + 10,
                     [](std::uint8_t byte) { return byte == 0; }) &&
         address[10] == 0xFF && address[11] == 0xFF;
}

std::string format_ipv4(const std::uint8_t* bytes) {
  std::string text;
  for (std::size_t index = 0; index < 4; ++index) {
    if (index > 0) {
      text.push_back('.');
    }
    text += std::to_string(bytes[index]);  // NOLINT(*-pointer-arithmetic): four checked bytes
  }
  return text;
}

void append_hex_group(std::string& text, std::uint16_t group) {
  constexpr std::string_view kHex = "0123456789abcdef";
  bool started = false;
  for (int shift = 12; shift >= 0; shift -= 4) {
    const auto digit = static_cast<std::size_t>((group >> static_cast<unsigned>(shift)) & 0xFU);
    if (digit != 0 || started || shift == 0) {
      text.push_back(kHex[digit]);
      started = true;
    }
  }
}

std::string format_ipv6(const AddressBytes& address) {
  if (is_ipv4_mapped(address)) {
    return "::ffff:" + format_ipv4(&address[12]);
  }
  std::array<std::uint16_t, 8> groups{};
  for (std::size_t index = 0; index < groups.size(); ++index) {
    groups[index] = static_cast<std::uint16_t>((address[index * 2] << 8U) | address[index * 2 + 1]);
  }
  // RFC 5952: compress the longest run of two or more zero groups, the first one on a tie.
  std::size_t best_start = groups.size();
  std::size_t best_length = 0;
  for (std::size_t index = 0; index < groups.size();) {
    if (groups[index] != 0) {
      ++index;
      continue;
    }
    std::size_t end = index;
    while (end < groups.size() && groups[end] == 0) {
      ++end;
    }
    if (end - index > best_length) {
      best_start = index;
      best_length = end - index;
    }
    index = end;
  }
  if (best_length < 2) {
    best_start = groups.size();
    best_length = 0;
  }
  std::string text;
  for (std::size_t index = 0; index < groups.size();) {
    if (index == best_start) {
      text += "::";
      index += best_length;
      continue;
    }
    if (!text.empty() && text.back() != ':') {
      text.push_back(':');
    }
    append_hex_group(text, groups[index]);
    ++index;
  }
  return text;
}

}  // namespace

std::string_view to_string(AddressScope scope) noexcept {
  const auto index = static_cast<std::size_t>(scope);
  return index < kAddressScopeNames.size() ? kAddressScopeNames[index]
                                           : std::string_view{"unknown"};
}

AddressScope classify_address(std::uint8_t family, const AddressBytes& address) noexcept {
  if (family == AF_RAW_FAMILY_IPV4) {
    return classify_ipv4(address[0], address[1], address[2]);
  }
  if (family != AF_RAW_FAMILY_IPV6) {
    return AddressScope::unknown;
  }
  if (is_ipv4_mapped(address)) {
    return classify_ipv4(address[12], address[13], address[14]);
  }
  const bool leading_zero = std::all_of(address.begin(), address.begin() + 15,
                                        [](std::uint8_t byte) { return byte == 0; });
  if (leading_zero) {
    return address[15] == 1 ? AddressScope::loopback : AddressScope::unknown;
  }
  if ((address[0] & 0xFEU) == 0xFCU) {
    return AddressScope::private_network;
  }
  if (address[0] == 0xFE && (address[1] & 0xC0U) == 0x80U) {
    return AddressScope::link_local;
  }
  const bool documentation =
      address[0] == 0x20 && address[1] == 0x01 && address[2] == 0x0D && address[3] == 0xB8;
  if (address[0] == 0xFF || documentation) {
    return AddressScope::unknown;
  }
  return AddressScope::public_network;
}

bool is_unspecified_address(std::uint8_t family, const AddressBytes& address) noexcept {
  const std::size_t length = family == AF_RAW_FAMILY_IPV4 ? 4 : address.size();
  return std::all_of(address.begin(), address.begin() + static_cast<std::ptrdiff_t>(length),
                     [](std::uint8_t byte) { return byte == 0; });
}

std::optional<std::string> format_address(std::uint8_t family, const AddressBytes& address) {
  if (family == AF_RAW_FAMILY_IPV4) {
    return format_ipv4(address.data());
  }
  if (family == AF_RAW_FAMILY_IPV6) {
    return format_ipv6(address);
  }
  return std::nullopt;
}

}  // namespace agentforge::sensor
