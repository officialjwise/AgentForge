#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "agentforge/sensor/wire/raw_event_v1.h"

/// Address formatting and scope classification for network events (Phase 1C). Portable: no
/// socket API is used, so the text is the same on every platform.
namespace agentforge::sensor {

/// How far an address reaches. Contract spelling in kAddressScopeNames.
enum class AddressScope : std::uint8_t {
  /// 127.0.0.0/8, ::1.
  loopback,
  /// 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10, fc00::/7.
  private_network,
  /// 169.254.0.0/16, fe80::/10.
  link_local,
  /// Any other unicast address.
  public_network,
  /// Not classifiable as one of the above: unspecified, multicast, broadcast and reserved
  /// ranges, and the documentation ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24,
  /// 2001:db8::/32).
  unknown,
};

inline constexpr std::array<std::string_view, 5> kAddressScopeNames{
    "loopback", "private", "link_local", "public", "unknown"};

[[nodiscard]] std::string_view to_string(AddressScope scope) noexcept;

using AddressBytes = std::array<std::uint8_t, AF_RAW_ADDR_BYTES>;

/// Scope of an address in wire form (`family` is AF_RAW_FAMILY_IPV4 or AF_RAW_FAMILY_IPV6;
/// network byte order; IPv4 in the first four bytes). An IPv4-mapped IPv6 address has the scope
/// of its IPv4 address. Any other family is unknown.
[[nodiscard]] AddressScope classify_address(std::uint8_t family,
                                            const AddressBytes& address) noexcept;

/// True for 0.0.0.0 and ::, which mean "no address".
[[nodiscard]] bool is_unspecified_address(std::uint8_t family,
                                          const AddressBytes& address) noexcept;

/// Text form: dotted decimal for IPv4, RFC 5952 for IPv6 (lower case, longest run of zero groups
/// compressed, IPv4-mapped addresses as ::ffff:a.b.c.d). nullopt for an unknown family.
[[nodiscard]] std::optional<std::string> format_address(std::uint8_t family,
                                                        const AddressBytes& address);

}  // namespace agentforge::sensor
