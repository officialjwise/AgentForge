#pragma once

// Internal file helpers of the receiver library over spool::SpoolFileSystem. Not public.

#include <cstdint>
#include <span>
#include <string>
#include <string_view>

#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"

namespace agentforge::sensor::receiver::detail {

/// Suffix of the temporary file of an atomic write.
inline constexpr std::string_view kTemporarySuffix = ".tmp";

/// Permission bits that must be clear on a private file or directory (group and others).
inline constexpr std::uint32_t kGroupAndOtherPermissions = 077;

[[nodiscard]] std::span<const std::uint8_t> bytes_of(std::string_view text) noexcept;
[[nodiscard]] std::string_view text_of(std::span<const std::uint8_t> bytes) noexcept;

/// The directory part of a path: "." for a bare name, "/" for a name in the root.
[[nodiscard]] std::string parent_directory(const std::string& path);

/// Joins a directory and a name with one '/'.
[[nodiscard]] std::string join(std::string_view directory, std::string_view name);

/// Fails with invalid_state unless `status` is an existing directory (or regular file) owned by
/// the process user with no group or other permissions.
[[nodiscard]] Result<void> check_private(const spool::FileStatus& status, const std::string& path,
                                         bool directory);

/// Writes `content` to `path` atomically and durably: `path` + ".tmp" (mode 0600), fsync, rename,
/// fsync of the directory. A crash leaves the old file or the new one, never a mixture.
[[nodiscard]] Result<void> write_file_atomically(spool::SpoolFileSystem& file_system,
                                                 const std::string& path, std::string_view content);

/// Reads a whole regular file of at most `max_bytes` as text.
[[nodiscard]] Result<std::string> read_text_file(spool::SpoolFileSystem& file_system,
                                                 const std::string& path, std::uint64_t max_bytes);

}  // namespace agentforge::sensor::receiver::detail
