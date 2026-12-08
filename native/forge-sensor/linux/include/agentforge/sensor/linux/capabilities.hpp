#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/result.hpp"

/// Linux capability sets of the running process (Phase 1B, ADR-0014).
///
/// The loader logs its sets at start and refuses to continue with CAP_SYS_ADMIN unless a test
/// explicitly allows it, so a misconfigured privileged command cannot silently run with root
/// powers.
namespace agentforge::sensor::linux_adapter {

/// Capability numbers from <linux/capability.h> (stable kernel ABI).
inline constexpr unsigned kCapDacReadSearch = 2;
inline constexpr unsigned kCapSysAdmin = 21;
inline constexpr unsigned kCapPerfmon = 38;
inline constexpr unsigned kCapBpf = 39;

struct CapabilitySets {
  std::uint64_t inheritable{0};
  std::uint64_t permitted{0};
  std::uint64_t effective{0};
  std::uint64_t bounding{0};
  std::uint64_t ambient{0};

  friend bool operator==(const CapabilitySets&, const CapabilitySets&) = default;
};

[[nodiscard]] constexpr bool has_capability(std::uint64_t mask, unsigned capability) noexcept {
  return capability < 64 && (mask & (std::uint64_t{1} << capability)) != 0;
}

/// Parses the CapInh, CapPrm, CapEff, CapBnd and CapAmb lines of /proc/<pid>/status text. Every
/// one must be present exactly once with 1 to 16 hexadecimal digits.
[[nodiscard]] Result<CapabilitySets> parse_proc_status_capabilities(std::string_view status_text);

/// Reads /proc/self/status (at most 64 KiB) and parses it.
[[nodiscard]] Result<CapabilitySets> read_own_capabilities();

/// Lowercase names ("cap_bpf", ...) of the set bits, in bit order; unknown bits as "cap_<n>".
[[nodiscard]] std::vector<std::string> capability_names(std::uint64_t mask);

/// The effective set as it would be logged: comma-separated names, or "none".
[[nodiscard]] std::string describe_effective(const CapabilitySets& sets);

}  // namespace agentforge::sensor::linux_adapter
