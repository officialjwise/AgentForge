#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>

namespace agentforge::evidence {

/// Stable error codes of the evidence-integrity library (Phase 2A).
///
/// The spelling in kErrorCodeNames is the contract: negative golden vectors name these codes in
/// `expected_error`, and later components (2B ingestion, 2C verifier) report them. Never rename or
/// reorder; add at the end. Verification outcomes are not errors: they are VerificationItems with
/// a ReasonCode (verification.hpp).
enum class ErrorCode : std::uint8_t {
  // General.
  invalid_argument,
  internal_error,
  // Strict JSON parser (agentforge-jcs-1 profile, json.hpp).
  json_unexpected_end,
  json_invalid_syntax,
  json_byte_order_mark,
  json_invalid_utf8,
  json_control_character,
  json_invalid_escape,
  json_lone_surrogate,
  json_duplicate_key,
  json_invalid_number,
  json_number_fraction,
  json_number_exponent,
  json_number_out_of_range,
  json_depth_exceeded,
  json_string_too_long,
  json_document_too_large,
  json_trailing_data,
  // Text encodings and typed values.
  invalid_hex,
  invalid_base64url,
  invalid_hash_string,
  invalid_time,
  invalid_decimal_u64,
  invalid_id,
  // Contract structure (a decoded document does not match its v1 contract).
  invalid_record,
  tenant_field_forbidden,
  // Cryptography and Merkle trees.
  crypto_error,
  invalid_key,
  empty_batch,
  index_out_of_range,
  invalid_proof,
  // Randomness, clocks and anchors.
  randomness_unavailable,
  io_error,
  anchor_rejected,
};

inline constexpr std::array<std::string_view, 34> kErrorCodeNames{
    "invalid_argument",
    "internal_error",
    "json_unexpected_end",
    "json_invalid_syntax",
    "json_byte_order_mark",
    "json_invalid_utf8",
    "json_control_character",
    "json_invalid_escape",
    "json_lone_surrogate",
    "json_duplicate_key",
    "json_invalid_number",
    "json_number_fraction",
    "json_number_exponent",
    "json_number_out_of_range",
    "json_depth_exceeded",
    "json_string_too_long",
    "json_document_too_large",
    "json_trailing_data",
    "invalid_hex",
    "invalid_base64url",
    "invalid_hash_string",
    "invalid_time",
    "invalid_decimal_u64",
    "invalid_id",
    "invalid_record",
    "tenant_field_forbidden",
    "crypto_error",
    "invalid_key",
    "empty_batch",
    "index_out_of_range",
    "invalid_proof",
    "randomness_unavailable",
    "io_error",
    "anchor_rejected",
};

[[nodiscard]] constexpr std::string_view to_string(ErrorCode code) noexcept {
  const auto index = static_cast<std::size_t>(code);
  return index < kErrorCodeNames.size() ? kErrorCodeNames[index] : std::string_view{"unknown"};
}

/// An error at a public boundary: a stable code plus a bounded detail for people.
///
/// Details never contain key material, signature or record contents, or input text: at most a
/// byte offset, a field name from the contract, or a count. Tests compare codes only.
struct Error {
  ErrorCode code{ErrorCode::internal_error};
  std::string detail;

  friend bool operator==(const Error&, const Error&) = default;
};

}  // namespace agentforge::evidence
