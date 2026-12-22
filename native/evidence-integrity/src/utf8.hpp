#pragma once

// Internal UTF-8 helpers (not installed). Strict decoding per RFC 3629: no overlong forms, no
// encoded surrogates (U+D800 to U+DFFF), nothing above U+10FFFF, no truncated sequences.

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace agentforge::evidence::detail {

/// Decodes one scalar value starting at text[pos] and advances pos past it. Returns nullopt, with
/// pos unchanged, for an invalid or truncated sequence.
[[nodiscard]] inline std::optional<char32_t> decode_utf8(std::string_view text,
                                                         std::size_t& pos) noexcept {
  if (pos >= text.size()) {
    return std::nullopt;
  }
  const auto byte_at = [&](std::size_t index) noexcept {
    return static_cast<std::uint8_t>(text[index]);
  };
  const std::uint8_t lead = byte_at(pos);
  if (lead < 0x80U) {
    ++pos;
    return static_cast<char32_t>(lead);
  }
  std::size_t length = 0;
  char32_t value = 0;
  char32_t minimum = 0;
  if (lead >= 0xC2U && lead <= 0xDFU) {
    length = 2;
    value = lead & 0x1FU;
    minimum = 0x80;
  } else if (lead >= 0xE0U && lead <= 0xEFU) {
    length = 3;
    value = lead & 0x0FU;
    minimum = 0x800;
  } else if (lead >= 0xF0U && lead <= 0xF4U) {
    length = 4;
    value = lead & 0x07U;
    minimum = 0x10000;
  } else {
    return std::nullopt;  // Continuation byte as lead, C0/C1 overlong leads, or F5..FF.
  }
  if (text.size() - pos < length) {
    return std::nullopt;
  }
  for (std::size_t index = 1; index < length; ++index) {
    const std::uint8_t continuation = byte_at(pos + index);
    if ((continuation & 0xC0U) != 0x80U) {
      return std::nullopt;
    }
    value = (value << 6U) | (continuation & 0x3FU);
  }
  if (value < minimum || value > 0x10FFFFU || (value >= 0xD800U && value <= 0xDFFFU)) {
    return std::nullopt;
  }
  pos += length;
  return value;
}

/// Appends the UTF-8 encoding of a scalar value (the caller guarantees it is not a surrogate and
/// not above U+10FFFF).
inline void append_utf8(std::string& out, char32_t value) {
  const auto push = [&](std::uint32_t byte) { out.push_back(static_cast<char>(byte)); };
  const auto code = static_cast<std::uint32_t>(value);
  if (code < 0x80U) {
    push(code);
  } else if (code < 0x800U) {
    push(0xC0U | (code >> 6U));
    push(0x80U | (code & 0x3FU));
  } else if (code < 0x10000U) {
    push(0xE0U | (code >> 12U));
    push(0x80U | ((code >> 6U) & 0x3FU));
    push(0x80U | (code & 0x3FU));
  } else {
    push(0xF0U | (code >> 18U));
    push(0x80U | ((code >> 12U) & 0x3FU));
    push(0x80U | ((code >> 6U) & 0x3FU));
    push(0x80U | (code & 0x3FU));
  }
}

/// True when the whole text is valid UTF-8.
[[nodiscard]] inline bool is_valid_utf8(std::string_view text) noexcept {
  std::size_t pos = 0;
  while (pos < text.size()) {
    if (!decode_utf8(text, pos).has_value()) {
      return false;
    }
  }
  return true;
}

/// The UTF-16 code units of valid UTF-8 text (RFC 8785 sorts member names by these).
[[nodiscard]] inline std::u16string to_utf16(std::string_view text) {
  std::u16string out;
  out.reserve(text.size());
  std::size_t pos = 0;
  while (pos < text.size()) {
    const auto value = decode_utf8(text, pos);
    if (!value.has_value()) {
      break;  // Callers validate first; stop rather than loop on invalid input.
    }
    const auto code = static_cast<std::uint32_t>(*value);
    if (code < 0x10000U) {
      out.push_back(static_cast<char16_t>(code));
    } else {
      const std::uint32_t offset = code - 0x10000U;
      out.push_back(static_cast<char16_t>(0xD800U + (offset >> 10U)));
      out.push_back(static_cast<char16_t>(0xDC00U + (offset & 0x3FFU)));
    }
  }
  return out;
}

}  // namespace agentforge::evidence::detail
