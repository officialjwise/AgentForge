#include "agentforge/sensor/lifecycle.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string_view>

#include "agentforge/sensor/digest.hpp"

namespace agentforge::sensor {

std::string_view to_string(LifecycleType type) noexcept {
  const auto index = static_cast<std::size_t>(type);
  return index < kLifecycleTypeNames.size() ? kLifecycleTypeNames.at(index)
                                            : std::string_view{"unknown"};
}

std::string_view to_string(LossStage stage) noexcept {
  const auto index = static_cast<std::size_t>(stage);
  return index < kLossStageNames.size() ? kLossStageNames.at(index) : std::string_view{"unknown"};
}

std::optional<std::uint64_t> LossByStage::at(LossStage stage) const noexcept {
  switch (stage) {
    case LossStage::kernel:
      return kernel;
    case LossStage::staging:
      return staging;
    case LossStage::pipeline:
      return pipeline;
    case LossStage::spool:
      return spool;
    case LossStage::transport:
      return transport;
  }
  return std::nullopt;
}

bool is_reason_name(std::string_view text) noexcept {
  constexpr std::size_t kMaxReasonLength = 64;
  return !text.empty() && text.size() <= kMaxReasonLength && text.front() >= 'a' &&
         text.front() <= 'z' && std::all_of(text.begin(), text.end(), [](char character) {
           return (character >= 'a' && character <= 'z') ||
                  (character >= '0' && character <= '9') || character == '_';
         });
}

bool is_build_token(std::string_view text) noexcept {
  constexpr std::size_t kMaxBuildTokenLength = 128;
  return !text.empty() && text.size() <= kMaxBuildTokenLength &&
         std::all_of(text.begin(), text.end(), [](char character) {
           return (character >= 'a' && character <= 'z') ||
                  (character >= 'A' && character <= 'Z') ||
                  (character >= '0' && character <= '9') || character == '.' || character == '_' ||
                  character == '+' || character == '~' || character == '-';
         });
}

bool is_valid_build_info(const SensorBuildInfo& info) noexcept {
  return (!info.binary_digest.has_value() || is_sha256_digest(*info.binary_digest)) &&
         (!info.kernel_release.has_value() || is_build_token(*info.kernel_release)) &&
         (!info.architecture.has_value() || is_build_token(*info.architecture));
}

}  // namespace agentforge::sensor
