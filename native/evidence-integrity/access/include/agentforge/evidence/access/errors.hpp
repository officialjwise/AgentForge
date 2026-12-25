#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace agentforge::evidence::access {

/// Error codes of the evidence access interface, in the order of
/// packages/contracts/schemas/evidence-access/error-codes.json. The spelling is the contract.
/// Append-only: never rename, remove or reorder.
enum class AccessErrorCode : std::uint8_t {
  not_found,
  request_invalid,
  request_expired,
  request_replayed,
  caller_not_authenticated,
  case_not_registered,
  scope_outside_case,
  scope_stale,
  scope_version_unregistered,
  scope_conflict,
  scope_revoked,
  reason_required,
  cursor_invalid,
  limit_exceeded,
  vault_format_unsupported,
  vault_unverified,
  custody_unavailable,
  lock_timeout,
  internal_error,
  operation_unsupported,
};

inline constexpr std::array<std::string_view, 20> kAccessErrorCodeNames{
    "not_found",
    "request_invalid",
    "request_expired",
    "request_replayed",
    "caller_not_authenticated",
    "case_not_registered",
    "scope_outside_case",
    "scope_stale",
    "scope_version_unregistered",
    "scope_conflict",
    "scope_revoked",
    "reason_required",
    "cursor_invalid",
    "limit_exceeded",
    "vault_format_unsupported",
    "vault_unverified",
    "custody_unavailable",
    "lock_timeout",
    "internal_error",
    "operation_unsupported",
};

[[nodiscard]] constexpr std::string_view to_string(AccessErrorCode code) noexcept {
  const auto index = static_cast<std::size_t>(code);
  return index < kAccessErrorCodeNames.size() ? kAccessErrorCodeNames[index]
                                              : std::string_view{"internal_error"};
}

/// A refusal: the code the caller receives, a bounded detail for the operator's log (it never
/// holds input text, key material or another tenant's identifiers) and, for the scope codes, the
/// version the vault has registered. The detail is not sent to the caller.
struct AccessRefusal {
  AccessErrorCode code{AccessErrorCode::internal_error};
  // A member that may be left out has an initializer, or compilers on Linux warn about it.
  // NOLINTBEGIN(readability-redundant-member-init)
  std::string detail{};
  std::optional<std::uint64_t> registered_scope_version{};
  // NOLINTEND(readability-redundant-member-init)

  friend bool operator==(const AccessRefusal&, const AccessRefusal&) = default;
};

}  // namespace agentforge::evidence::access
