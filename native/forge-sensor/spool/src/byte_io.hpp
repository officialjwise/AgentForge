#pragma once

// Big-endian byte helpers of the spool format. Internal to the spool library.

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <span>
#include <string_view>
#include <utility>
#include <vector>

namespace agentforge::sensor::spool {

inline void store_be32(std::span<std::uint8_t, 4> out, std::uint32_t value) noexcept {
  for (std::size_t index = 0; index < out.size(); ++index) {
    out[index] = static_cast<std::uint8_t>(value >> (8U * (out.size() - 1 - index)));
  }
}

inline void store_be64(std::span<std::uint8_t, 8> out, std::uint64_t value) noexcept {
  for (std::size_t index = 0; index < out.size(); ++index) {
    out[index] = static_cast<std::uint8_t>(value >> (8U * (out.size() - 1 - index)));
  }
}

inline std::uint32_t load_be32(std::span<const std::uint8_t, 4> in) noexcept {
  std::uint32_t value = 0;
  for (const auto byte : in) {
    value = (value << 8U) | byte;
  }
  return value;
}

inline std::uint64_t load_be64(std::span<const std::uint8_t, 8> in) noexcept {
  std::uint64_t value = 0;
  for (const auto byte : in) {
    value = (value << 8U) | byte;
  }
  return value;
}

/// Appends big-endian fields to a growing buffer.
class ByteWriter {
 public:
  void u8(std::uint8_t value) { bytes_.push_back(value); }
  void u16(std::uint16_t value) {
    bytes_.push_back(static_cast<std::uint8_t>(value >> 8U));
    bytes_.push_back(static_cast<std::uint8_t>(value & 0xFFU));
  }
  void u32(std::uint32_t value) {
    std::array<std::uint8_t, 4> bytes{};
    store_be32(bytes, value);
    raw(bytes);
  }
  void u64(std::uint64_t value) {
    std::array<std::uint8_t, 8> bytes{};
    store_be64(bytes, value);
    raw(bytes);
  }
  void raw(std::span<const std::uint8_t> data) {
    bytes_.insert(bytes_.end(), data.begin(), data.end());
  }
  /// ASCII text, one byte per character.
  void text(std::string_view value) {
    for (const char character : value) {
      bytes_.push_back(static_cast<std::uint8_t>(character));
    }
  }
  [[nodiscard]] std::vector<std::uint8_t> take() && { return std::move(bytes_); }

 private:
  std::vector<std::uint8_t> bytes_;
};

/// Reads big-endian fields; after the first read past the end every read returns zero and ok()
/// is false.
class ByteReader {
 public:
  explicit ByteReader(std::span<const std::uint8_t> bytes) noexcept : bytes_(bytes) {}

  [[nodiscard]] std::span<const std::uint8_t> take(std::size_t count) noexcept {
    if (!ok_ || bytes_.size() - offset_ < count) {
      ok_ = false;
      return {};
    }
    const auto taken = bytes_.subspan(offset_, count);
    offset_ += count;
    return taken;
  }
  [[nodiscard]] std::uint8_t u8() noexcept {
    const auto bytes = take(1);
    return bytes.empty() ? 0 : bytes[0];
  }
  [[nodiscard]] std::uint16_t u16() noexcept {
    const auto bytes = take(2);
    return bytes.empty() ? 0 : static_cast<std::uint16_t>((bytes[0] << 8U) | bytes[1]);
  }
  [[nodiscard]] std::uint32_t u32() noexcept {
    const auto bytes = take(4);
    return bytes.empty() ? 0 : load_be32(bytes.first<4>());
  }
  [[nodiscard]] std::uint64_t u64() noexcept {
    const auto bytes = take(8);
    return bytes.empty() ? 0 : load_be64(bytes.first<8>());
  }
  template <std::size_t Size>
  [[nodiscard]] std::array<std::uint8_t, Size> array() noexcept {
    std::array<std::uint8_t, Size> out{};
    const auto bytes = take(Size);
    if (!bytes.empty()) {
      std::copy(bytes.begin(), bytes.end(), out.begin());
    }
    return out;
  }
  [[nodiscard]] std::span<const std::uint8_t> rest() noexcept { return take(remaining()); }
  [[nodiscard]] std::size_t remaining() const noexcept { return ok_ ? bytes_.size() - offset_ : 0; }
  [[nodiscard]] std::size_t consumed() const noexcept { return offset_; }
  [[nodiscard]] bool ok() const noexcept { return ok_; }

 private:
  std::span<const std::uint8_t> bytes_;
  std::size_t offset_{0};
  bool ok_{true};
};

}  // namespace agentforge::sensor::spool
