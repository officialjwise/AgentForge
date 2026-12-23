#pragma once

#include <array>
#include <compare>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>

/// Identity value types that the transport protocol carries.
namespace agentforge::transport {

/// Canonical decimal text of an unsigned 64-bit value, as the JSON contracts write 64-bit values.
[[nodiscard]] std::string to_decimal(std::uint64_t value);

/// Kernel boot identifier: a UUID whose text form is canonical lowercase 8-4-4-4-12.
class BootId {
 public:
  static constexpr std::size_t kTextLength = 36;
  static constexpr std::size_t kByteLength = 16;

  /// The all-zero identifier.
  BootId() = default;
  explicit constexpr BootId(const std::array<std::uint8_t, kByteLength>& bytes) noexcept
      : bytes_(bytes) {}

  /// Accepts only the canonical lowercase text form.
  [[nodiscard]] static std::optional<BootId> parse(std::string_view text) noexcept;
  [[nodiscard]] std::string to_string() const;
  [[nodiscard]] const std::array<std::uint8_t, kByteLength>& bytes() const noexcept {
    return bytes_;
  }

  friend auto operator<=>(const BootId&, const BootId&) = default;

 private:
  std::array<std::uint8_t, kByteLength> bytes_{};
};

}  // namespace agentforge::transport

template <>
struct std::hash<agentforge::transport::BootId> {
  [[nodiscard]] std::size_t operator()(const agentforge::transport::BootId& id) const noexcept;
};
