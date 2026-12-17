#pragma once

#include <cstdint>
#include <filesystem>
#include <string>
#include <string_view>

#include "agentforge/sensor/result.hpp"

namespace agentforge::sensor {

/// Upper bound on the file sha256_file() reads (a sensor binary is far smaller).
inline constexpr std::uintmax_t kMaxDigestFileBytes = std::uintmax_t{1} << 30;

/// SHA-256 of a file's bytes through OpenSSL EVP, as "sha256:" followed by 64 lowercase
/// hexadecimal digits (the binary_digest of health 1.3 and of lifecycle events). Reads in bounded
/// chunks. On Linux the caller passes /proc/self/exe for the running binary's digest. Errors:
/// io_error (cannot open or read), capacity_exceeded (larger than kMaxDigestFileBytes),
/// internal_error (OpenSSL failure).
[[nodiscard]] Result<std::string> sha256_file(const std::filesystem::path& path);

/// The same digest of bytes in memory (for tests and small inputs).
[[nodiscard]] Result<std::string> sha256_bytes(std::string_view bytes);

/// True for "sha256:" followed by 64 lowercase hexadecimal digits.
[[nodiscard]] bool is_sha256_digest(std::string_view text) noexcept;

}  // namespace agentforge::sensor
