#pragma once

#include <array>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string_view>
#include <variant>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/wire/raw_event_v1.h"

/// Bounds-checked parser of raw wire records, version 1 (wire/raw_event_v1.h).
///
/// Everything that reaches the parser is untrusted: in Phase 1B it comes from a kernel program
/// through a ring buffer shared with the kernel. The parser reads only inside the given buffer,
/// copies bytes into local structures (never casts the buffer), rejects every malformed record
/// with a typed error, and allocates no heap memory.
namespace agentforge::sensor::wire {

static_assert(std::endian::native == std::endian::little,
              "raw_event_v1 supports little-endian hosts only");

inline constexpr std::size_t kHeaderBytes = sizeof(af_raw_header);
inline constexpr std::size_t kMaxRecordBytes = AF_RAW_MAX_RECORD_BYTES;
inline constexpr std::size_t kExecRecordBytes = sizeof(af_raw_process_exec);
inline constexpr std::size_t kExitRecordBytes = sizeof(af_raw_process_exit);
inline constexpr std::size_t kFilePathRecordBytes = sizeof(af_raw_file_path);
inline constexpr std::size_t kFileRenameRecordBytes = sizeof(af_raw_file_rename);
inline constexpr std::size_t kTcpStateRecordBytes = sizeof(af_raw_tcp_state);
inline constexpr std::uint16_t kMagic = AF_RAW_MAGIC;
inline constexpr std::uint8_t kVersion = AF_RAW_VERSION;

/// Why a record was rejected. Stable spelling in kParseErrorCodeNames; append only.
enum class ParseErrorCode : std::uint8_t {
  truncated_header,
  size_too_small,
  size_too_large,
  size_exceeds_buffer,
  bad_magic,
  unsupported_version,
  unknown_type,
  reserved_type,
  size_mismatch,
  unknown_flags,
  nonzero_padding,
  unterminated_comm,
  filename_length_out_of_range,
  unterminated_filename,
  /// Phase 1C. A field of a file or network record holds a value the layout does not allow (an
  /// unknown ABI, address family, TCP state or attribution code, a result that is not 0 or a
  /// negated errno, a state that contradicts the record type, and similar).
  invalid_field_value,
};

inline constexpr std::array<std::string_view, 15> kParseErrorCodeNames{
    "truncated_header",
    "size_too_small",
    "size_too_large",
    "size_exceeds_buffer",
    "bad_magic",
    "unsupported_version",
    "unknown_type",
    "reserved_type",
    "size_mismatch",
    "unknown_flags",
    "nonzero_padding",
    "unterminated_comm",
    "filename_length_out_of_range",
    "unterminated_filename",
    "invalid_field_value"};

[[nodiscard]] constexpr std::string_view to_string(ParseErrorCode code) noexcept {
  const auto index = static_cast<std::size_t>(code);
  return index < kParseErrorCodeNames.size() ? kParseErrorCodeNames[index]
                                             : std::string_view{"unknown"};
}

/// Text copied out of a fixed-size wire field: the bytes before the NUL, without allocation.
template <std::size_t Capacity>
class FixedText {
 public:
  FixedText() = default;

  /// Copies at most Capacity bytes of `text`; returns nullopt if it does not fit.
  [[nodiscard]] static std::optional<FixedText> from(std::string_view text) noexcept {
    if (text.size() > Capacity) {
      return std::nullopt;
    }
    FixedText result;
    for (std::size_t index = 0; index < text.size(); ++index) {
      result.bytes_[index] = text[index];
    }
    result.size_ = text.size();
    return result;
  }

  [[nodiscard]] std::string_view view() const noexcept { return {bytes_.data(), size_}; }
  [[nodiscard]] std::size_t size() const noexcept { return size_; }
  [[nodiscard]] bool empty() const noexcept { return size_ == 0; }

  friend bool operator==(const FixedText& left, const FixedText& right) noexcept {
    return left.view() == right.view();
  }

 private:
  std::array<char, Capacity> bytes_{};
  std::size_t size_{0};
};

/// Which family of record types a parsed record belongs to (Phase 1C).
enum class RecordClass : std::uint8_t { process, file, network };

enum class FileOperation : std::uint8_t { open, unlink, rename };
inline constexpr std::array<std::string_view, 3> kFileOperationNames{"open", "unlink", "rename"};

enum class NetworkOperation : std::uint8_t { tcp_connect, tcp_established, tcp_close };
inline constexpr std::array<std::string_view, 3> kNetworkOperationNames{
    "tcp_connect", "tcp_established", "tcp_close"};

[[nodiscard]] constexpr std::string_view to_string(FileOperation operation) noexcept {
  const auto index = static_cast<std::size_t>(operation);
  return index < kFileOperationNames.size() ? kFileOperationNames[index]
                                            : std::string_view{"unknown"};
}

[[nodiscard]] constexpr std::string_view to_string(NetworkOperation operation) noexcept {
  const auto index = static_cast<std::size_t>(operation);
  return index < kNetworkOperationNames.size() ? kNetworkOperationNames[index]
                                               : std::string_view{"unknown"};
}

/// A requested path as a file record carried it: the bytes before the NUL (at most 255), whether
/// the kernel program cut it, and whether it could not be read at all (then the text is empty and
/// the path is unknown). The bytes are untrusted and not yet checked as UTF-8.
struct ParsedPath {
  FixedText<AF_RAW_PATH_BYTES - 1> text;
  bool truncated{false};
  bool read_failed{false};

  friend bool operator==(const ParsedPath&, const ParsedPath&) = default;
};

/// The type-specific part of a file record (types 16 to 18).
struct ParsedFile {
  FileOperation operation{FileOperation::open};
  /// Directory descriptor the path is relative to; AF_RAW_DIRFD_CWD means the working directory.
  std::int32_t dirfd{AF_RAW_DIRFD_CWD};
  /// 0 on success, the negated errno on failure (-4095 to -1).
  std::int32_t result{0};
  /// Open flags (ABI in `abi`), unlinkat flags or renameat2 flags, as requested.
  std::uint64_t flags{0};
  /// Requested permission bits; 0 unless an open asked for creation.
  std::uint32_t mode{0};
  /// AF_RAW_ABI_*: which ABI the numeric open flags follow.
  std::uint8_t abi{AF_RAW_ABI_LINUX_GENERIC};
  /// file_open through openat2 only: the open_how structure could not be read.
  bool how_read_failed{false};
  ParsedPath path;
  /// Rename only: the directory descriptor and requested path of the new name.
  std::int32_t new_dirfd{AF_RAW_DIRFD_CWD};
  ParsedPath new_path;

  friend bool operator==(const ParsedFile&, const ParsedFile&) = default;
};

/// The type-specific part of a TCP state record (types 32 to 34).
struct ParsedNetwork {
  NetworkOperation operation{NetworkOperation::tcp_connect};
  /// AF_RAW_FAMILY_IPV4 or AF_RAW_FAMILY_IPV6.
  std::uint8_t family{AF_RAW_FAMILY_IPV4};
  /// Network byte order; IPv4 uses the first four bytes.
  std::array<std::uint8_t, AF_RAW_ADDR_BYTES> src_addr{};
  std::array<std::uint8_t, AF_RAW_ADDR_BYTES> dst_addr{};
  /// Host byte order; 0: not assigned.
  std::uint16_t src_port{0};
  std::uint16_t dst_port{0};
  /// AF_RAW_TCP_*.
  std::uint8_t old_state{AF_RAW_TCP_CLOSE};
  std::uint8_t new_state{AF_RAW_TCP_SYN_SENT};
  /// AF_RAW_ATTRIBUTION_*.
  std::uint8_t attribution{AF_RAW_ATTRIBUTION_PROCESS_CONTEXT};
  /// 0: unknown.
  std::uint64_t socket_cookie{0};

  friend bool operator==(const ParsedNetwork&, const ParsedNetwork&) = default;
};

/// A record that passed every check, in host types. Fields not carried by a record type are zero
/// (gid and filename for exit records) or nullopt (exit_code for exec records).
///
/// File and network records (Phase 1C) set record_class and carry their type-specific part in
/// `detail`; of the fields below they fill kernel_seq, monotonic_ns, cpu, flags, pid, tid, uid,
/// start_time_ns, cgroup_id and comm, and leave `type` at its default, which then means nothing.
struct ParsedEvent {
  RecordClass record_class{RecordClass::process};
  EventType type{EventType::process_exec};
  std::uint64_t kernel_seq{};
  std::uint64_t monotonic_ns{};
  std::uint32_t cpu{};
  std::uint32_t flags{};
  std::uint32_t pid{};
  std::uint32_t tid{};
  std::uint32_t ppid{};
  std::uint32_t uid{};
  std::uint32_t gid{};
  std::uint64_t start_time_ns{};
  std::uint64_t parent_start_time_ns{};
  std::uint64_t cgroup_id{};
  std::optional<std::int32_t> exit_code;
  /// Task name bytes before the NUL (at most 15); not yet checked as UTF-8.
  FixedText<AF_RAW_COMM_BYTES - 1> comm;
  /// Requested exec path bytes before the NUL (at most 255). Parsed and bounds-checked, but not
  /// emitted by the 1A normalizer (privacy review pending, see the 1A handoff).
  FixedText<AF_RAW_FILENAME_BYTES - 1> filename;
  bool filename_truncated{false};
  /// std::monostate for process records.
  std::variant<std::monostate, ParsedFile, ParsedNetwork> detail;

  friend bool operator==(const ParsedEvent&, const ParsedEvent&) = default;
};

using ParseResult = Result<ParsedEvent, ParseErrorCode>;

/// Parses the record at the start of `buffer`. The record's header.size bytes must lie inside the
/// buffer; bytes after the record are ignored. Never reads outside `buffer`, never allocates.
[[nodiscard]] ParseResult parse_raw_event(std::span<const std::byte> buffer) noexcept;

}  // namespace agentforge::sensor::wire
