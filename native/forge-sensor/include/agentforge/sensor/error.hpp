#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <string_view>

namespace agentforge::sensor {

/// Stable error codes of the sensor library's public interfaces (Phase 1A).
///
/// The spelling in kErrorCodeNames is the contract (health output and logs use it); never rename
/// or reorder, add at the end. Parser, fixture and configuration errors have their own, more
/// specific code sets (wire/parser.hpp, fixture_loader.hpp, config.hpp).
enum class ErrorCode : std::uint8_t {
  invalid_argument,
  invalid_state,
  not_supported,
  start_failed,
  timeout,
  cancelled,
  closed,
  capacity_exceeded,
  out_of_scope,
  sequence_exhausted,
  invalid_record,
  io_error,
  internal_error,
  /// Phase 1C: the redaction policy says the event must not be emitted. Not loss: counted as
  /// dropped_by_policy.
  dropped_by_policy,
};

inline constexpr std::array<std::string_view, 14> kErrorCodeNames{
    "invalid_argument", "invalid_state",      "not_supported",  "start_failed",
    "timeout",          "cancelled",          "closed",         "capacity_exceeded",
    "out_of_scope",     "sequence_exhausted", "invalid_record", "io_error",
    "internal_error",   "dropped_by_policy"};

[[nodiscard]] constexpr std::string_view to_string(ErrorCode code) noexcept {
  const auto index = static_cast<std::size_t>(code);
  return index < kErrorCodeNames.size() ? kErrorCodeNames[index] : std::string_view{"unknown"};
}

/// An error at a public boundary: a stable code plus a message for people.
///
/// Messages never contain event payloads, paths from events, or secrets; tests compare codes only.
struct Error {
  ErrorCode code{ErrorCode::internal_error};
  std::string message;

  friend bool operator==(const Error&, const Error&) = default;
};

}  // namespace agentforge::sensor
