#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/wire/parser.hpp"

/// Names of the Linux numbers file and network events carry (Phase 1C): open flags, unlinkat and
/// renameat2 flags, errno values and TCP states. Portable tables; nothing is read from the
/// build host's headers, so a macOS build decodes Linux records the same way a Linux build does.
namespace agentforge::sensor {

/// Contract spelling of AF_RAW_ABI_*: "linux_generic" or "linux_arm"; "unknown" otherwise.
[[nodiscard]] std::string_view abi_name(std::uint8_t abi) noexcept;

/// Names of the bits set in open flags, for the given ABI (O_DIRECT, O_LARGEFILE, O_DIRECTORY
/// and O_NOFOLLOW differ between arm/arm64 and the generic ABI). The access mode comes first
/// (O_RDONLY, O_WRONLY, O_RDWR, or O_ACCMODE for the value 3); the other names follow in
/// ascending bit order. O_SYNC and O_TMPFILE are reported when both of their bits are set. Bits
/// without a name here are left out; the raw value always accompanies the names.
[[nodiscard]] std::vector<std::string> open_flag_names(std::uint64_t flags, std::uint8_t abi);

/// True when open flags ask for creation (O_CREAT or O_TMPFILE), which is when the mode argument
/// of the call means something.
[[nodiscard]] bool open_flags_create(std::uint64_t flags) noexcept;

/// True when open flags show an intent to write: O_WRONLY, O_RDWR, O_CREAT, O_TRUNC or O_APPEND
/// (the same values in every Linux ABI). The kernel program applies the same test for
/// file_open_mode = write_intent_only.
[[nodiscard]] bool open_flags_write_intent(std::uint64_t flags) noexcept;

/// AT_REMOVEDIR, when set.
[[nodiscard]] std::vector<std::string> unlink_flag_names(std::uint64_t flags);

/// RENAME_NOREPLACE, RENAME_EXCHANGE, RENAME_WHITEOUT, when set.
[[nodiscard]] std::vector<std::string> rename_flag_names(std::uint64_t flags);

/// Name of a Linux errno value (the positive number): "ENOENT" for 2. The values 1 to 40 and a
/// few later ones that file operations return are named (they are the same on arm64 and x86-64);
/// any other value is written as "errno_<number>".
[[nodiscard]] std::string errno_name(std::int32_t error_number);

/// Contract spelling of a TCP state (AF_RAW_TCP_*): "syn_sent", "established", "close", ...;
/// "unknown" for a value outside the range.
[[nodiscard]] std::string_view tcp_state_name(std::uint8_t state) noexcept;

/// "process_context" or "socket_map"; "unknown" otherwise.
[[nodiscard]] std::string_view attribution_name(std::uint8_t attribution) noexcept;

}  // namespace agentforge::sensor
