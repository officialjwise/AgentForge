#include "agentforge/evidence/encoding.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <string>
#include <string_view>

namespace agentforge::evidence {
namespace {

constexpr std::string_view kHex = "0123456789abcdef";
constexpr std::string_view kBase64Url =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

int hex_value(char c) noexcept {
  if (c >= '0' && c <= '9') {
    return c - '0';
  }
  if (c >= 'a' && c <= 'f') {
    return c - 'a' + 10;
  }
  return -1;
}

int base64url_value(char c) noexcept {
  if (c >= 'A' && c <= 'Z') {
    return c - 'A';
  }
  if (c >= 'a' && c <= 'z') {
    return c - 'a' + 26;
  }
  if (c >= '0' && c <= '9') {
    return c - '0' + 52;
  }
  if (c == '-') {
    return 62;
  }
  if (c == '_') {
    return 63;
  }
  return -1;
}

}  // namespace

ByteView as_bytes(std::string_view text) noexcept {
  return {reinterpret_cast<const std::uint8_t*>(text.data()),  // NOLINT(*-reinterpret-cast)
          text.size()};
}

std::string to_hex(ByteView bytes) {
  std::string out;
  out.reserve(bytes.size() * 2);
  for (const std::uint8_t byte : bytes) {
    out.push_back(kHex[byte >> 4U]);
    out.push_back(kHex[byte & 0x0FU]);
  }
  return out;
}

Result<Bytes> from_hex(std::string_view text) {
  if (text.size() % 2 != 0) {
    return fail<Bytes>(ErrorCode::invalid_hex, "odd length");
  }
  Bytes out;
  out.reserve(text.size() / 2);
  for (std::size_t index = 0; index < text.size(); index += 2) {
    const int high = hex_value(text[index]);
    const int low = hex_value(text[index + 1]);
    if (high < 0 || low < 0) {
      return fail<Bytes>(ErrorCode::invalid_hex, "at character " + std::to_string(index));
    }
    out.push_back(static_cast<std::uint8_t>((high << 4) | low));
  }
  return Result<Bytes>::success(std::move(out));
}

std::string to_base64url(ByteView bytes) {
  std::string out;
  out.reserve((bytes.size() * 4 + 2) / 3);
  std::size_t index = 0;
  for (; index + 3 <= bytes.size(); index += 3) {
    const std::uint32_t group = (static_cast<std::uint32_t>(bytes[index]) << 16U) |
                                (static_cast<std::uint32_t>(bytes[index + 1]) << 8U) |
                                static_cast<std::uint32_t>(bytes[index + 2]);
    out.push_back(kBase64Url[(group >> 18U) & 0x3FU]);
    out.push_back(kBase64Url[(group >> 12U) & 0x3FU]);
    out.push_back(kBase64Url[(group >> 6U) & 0x3FU]);
    out.push_back(kBase64Url[group & 0x3FU]);
  }
  const std::size_t rest = bytes.size() - index;
  if (rest == 1) {
    const std::uint32_t group = static_cast<std::uint32_t>(bytes[index]) << 16U;
    out.push_back(kBase64Url[(group >> 18U) & 0x3FU]);
    out.push_back(kBase64Url[(group >> 12U) & 0x3FU]);
  } else if (rest == 2) {
    const std::uint32_t group = (static_cast<std::uint32_t>(bytes[index]) << 16U) |
                                (static_cast<std::uint32_t>(bytes[index + 1]) << 8U);
    out.push_back(kBase64Url[(group >> 18U) & 0x3FU]);
    out.push_back(kBase64Url[(group >> 12U) & 0x3FU]);
    out.push_back(kBase64Url[(group >> 6U) & 0x3FU]);
  }
  return out;
}

Result<Bytes> from_base64url(std::string_view text) {
  if (text.size() % 4 == 1) {
    return fail<Bytes>(ErrorCode::invalid_base64url, "impossible length");
  }
  Bytes out;
  out.reserve(text.size() * 3 / 4);
  std::uint32_t buffer = 0;
  unsigned bits = 0;
  for (std::size_t index = 0; index < text.size(); ++index) {
    const int value = base64url_value(text[index]);
    if (value < 0) {
      return fail<Bytes>(ErrorCode::invalid_base64url, "at character " + std::to_string(index));
    }
    buffer = (buffer << 6U) | static_cast<std::uint32_t>(value);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push_back(static_cast<std::uint8_t>((buffer >> bits) & 0xFFU));
    }
  }
  // Leftover bits (2 or 4) must be zero, otherwise two texts would decode to the same bytes.
  if (bits > 0 && (buffer & ((1U << bits) - 1U)) != 0) {
    return fail<Bytes>(ErrorCode::invalid_base64url, "non-zero trailing bits");
  }
  return Result<Bytes>::success(std::move(out));
}

std::string to_decimal(std::uint64_t value) { return std::to_string(value); }

Result<std::uint64_t> parse_decimal_u64(std::string_view text) {
  if (text.empty() || text.size() > 20) {
    return fail<std::uint64_t>(ErrorCode::invalid_decimal_u64, "length");
  }
  if (text.size() > 1 && text.front() == '0') {
    return fail<std::uint64_t>(ErrorCode::invalid_decimal_u64, "leading zero");
  }
  std::uint64_t value = 0;
  constexpr std::uint64_t kMax = std::numeric_limits<std::uint64_t>::max();
  for (const char c : text) {
    if (c < '0' || c > '9') {
      return fail<std::uint64_t>(ErrorCode::invalid_decimal_u64, "not a digit");
    }
    const auto digit = static_cast<std::uint64_t>(c - '0');
    if (value > (kMax - digit) / 10) {
      return fail<std::uint64_t>(ErrorCode::invalid_decimal_u64, "above 2^64 - 1");
    }
    value = value * 10 + digit;
  }
  return Result<std::uint64_t>::success(value);
}

}  // namespace agentforge::evidence
