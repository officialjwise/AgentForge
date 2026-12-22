#pragma once

#include <cstddef>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/result.hpp"

namespace agentforge::evidence {

using Bytes = std::vector<std::uint8_t>;
using ByteView = std::span<const std::uint8_t>;

/// The bytes of a text, without copying.
[[nodiscard]] ByteView as_bytes(std::string_view text) noexcept;

/// Lowercase hexadecimal.
[[nodiscard]] std::string to_hex(ByteView bytes);
/// Strict lowercase hexadecimal of an even length (uppercase is rejected: one spelling per value).
[[nodiscard]] Result<Bytes> from_hex(std::string_view text);

/// base64url (RFC 4648 section 5) without padding.
[[nodiscard]] std::string to_base64url(ByteView bytes);
/// Strict decoding: no padding, no whitespace, only the base64url alphabet, and the unused low
/// bits of the last character must be zero (so each byte string has exactly one encoding).
[[nodiscard]] Result<Bytes> from_base64url(std::string_view text);

/// Canonical decimal text of an unsigned 64-bit value (no sign, no leading zeros), the form the
/// contracts use for 64-bit fields (conventions section 3.2).
[[nodiscard]] std::string to_decimal(std::uint64_t value);
/// Parses canonical decimal text, rejecting signs, leading zeros, empty text and values above
/// 18446744073709551615 (invalid_decimal_u64).
[[nodiscard]] Result<std::uint64_t> parse_decimal_u64(std::string_view text);

}  // namespace agentforge::evidence
