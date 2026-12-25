#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/errors.hpp"
#include "agentforge/evidence/result.hpp"

namespace agentforge::forensics {

/// Stable error codes of the development vault (Phase 2B, ADR-0040).
///
/// The spelling in kVaultErrorCodeNames is the contract: the command-line tool prints these names
/// and scripts compare them. Never rename or reorder; add at the end. A refused submission is not
/// an error: it is a rejection with a reason from rejection-reasons.json.
enum class VaultErrorCode : std::uint8_t {
  invalid_argument,
  internal_error,
  // The file system.
  io_error,
  out_of_space,
  not_found,
  already_exists,
  /// A symbolic link, a foreign owner, permissions that let others in, or overlapping directories.
  unsafe_path,
  /// A network or user-space file system, or one the vault cannot identify as local.
  file_system_unsupported,
  /// The configured flush does not work on this volume. Never answered by a weaker one.
  sync_unavailable,
  lock_timeout,
  // The vault as a whole.
  vault_incomplete,
  vault_format_invalid,
  vault_format_unsupported,
  config_invalid,
  keystore_invalid,
  // The chained logs.
  /// An entry before the end does not verify, or a signature does not.
  log_corrupt,
  /// The log ends before an entry that a checkpoint or another log names. No crash explains that.
  log_truncated,
  /// The last line is damaged. Start-up recovery decides what it means.
  log_tail_damaged,
  /// Another process replaced or shortened a log while this one had it open.
  log_changed,
  /// An earlier write or flush failed. Nothing is written before recovery has run.
  writer_stopped,
  // The registry.
  registry_invalid,
  already_registered,
  not_registered,
  /// A writer stopped half-way. Start-up recovery completes or aborts what it left.
  recovery_needed,
  // The anchor.
  /// An anchored checkpoint is altered, or is not one of this vault's.
  anchor_invalid,
  /// The anchor took no checkpoint now. Evidence is stored all the same, and it is tried again.
  anchor_failed,
  // Again the file system.
  /// A flush failed. What was written may be lost, and the system may still show it: the machine is
  /// restarted before the vault is opened again (recovery.hpp).
  flush_failed,
};

inline constexpr std::array<std::string_view, 27> kVaultErrorCodeNames{
    "invalid_argument",
    "internal_error",
    "io_error",
    "out_of_space",
    "not_found",
    "already_exists",
    "unsafe_path",
    "file_system_unsupported",
    "sync_unavailable",
    "lock_timeout",
    "vault_incomplete",
    "vault_format_invalid",
    "vault_format_unsupported",
    "config_invalid",
    "keystore_invalid",
    "log_corrupt",
    "log_truncated",
    "log_tail_damaged",
    "log_changed",
    "writer_stopped",
    "registry_invalid",
    "already_registered",
    "not_registered",
    "recovery_needed",
    "anchor_invalid",
    "anchor_failed",
    "flush_failed",
};

[[nodiscard]] constexpr std::string_view to_string(VaultErrorCode code) noexcept {
  const auto index = static_cast<std::size_t>(code);
  return index < kVaultErrorCodeNames.size() ? kVaultErrorCodeNames[index]
                                             : std::string_view{"unknown"};
}

/// A stable code and a bounded detail for people. A detail names a step, a file of the vault or a
/// position. It never holds record contents, key material or text a submitter chose.
struct VaultError {
  VaultErrorCode code{VaultErrorCode::internal_error};
  std::string detail;

  friend bool operator==(const VaultError&, const VaultError&) = default;
};

template <typename T>
using VaultResult = evidence::Result<T, VaultError>;

template <typename T>
[[nodiscard]] VaultResult<T> vault_fail(VaultErrorCode code, std::string detail) {
  return VaultResult<T>::failure(VaultError{code, std::move(detail)});
}

/// An error of the evidence library, seen from the vault: `code` says what it means here, the
/// detail keeps the library's own code.
[[nodiscard]] inline VaultError vault_error(VaultErrorCode code, std::string_view step,
                                            const evidence::Error& cause) {
  std::string detail(step);
  detail += ": ";
  detail += evidence::to_string(cause.code);
  return VaultError{code, std::move(detail)};
}

}  // namespace agentforge::forensics
