#include "agentforge/sensor/ids.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <string_view>

namespace agentforge::sensor {
namespace {

// 64-bit FNV-1a step, used to combine hash inputs deterministically.
constexpr std::uint64_t kFnvPrime = 0x100000001b3ULL;

constexpr std::uint64_t fnv_mix(std::uint64_t hash, std::uint64_t value) noexcept {
  for (unsigned shift = 0; shift < 64U; shift += 8U) {
    hash ^= (value >> shift) & 0xFFU;
    hash *= kFnvPrime;
  }
  return hash;
}

}  // namespace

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

}  // namespace agentforge::sensor

std::size_t std::hash<agentforge::sensor::ProcessKey>::operator()(
    const agentforge::sensor::ProcessKey& key) const noexcept {
  std::uint64_t digest = std::hash<agentforge::sensor::BootId>{}(key.boot_id);
  digest = agentforge::sensor::fnv_mix(digest, key.pid);
  digest = agentforge::sensor::fnv_mix(digest, key.start_time_ns);
  return static_cast<std::size_t>(digest);
}
