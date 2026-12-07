#pragma once

#include <array>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string_view>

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
};

inline constexpr std::array<std::string_view, 14> kParseErrorCodeNames{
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
    "unterminated_filename"};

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

/// A record that passed every check, in host types. Fields not carried by a record type are zero
/// (gid and filename for exit records) or nullopt (exit_code for exec records).
struct ParsedEvent {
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

  friend bool operator==(const ParsedEvent&, const ParsedEvent&) = default;
};

using ParseResult = Result<ParsedEvent, ParseErrorCode>;

/// Parses the record at the start of `buffer`. The record's header.size bytes must lie inside the
/// buffer; bytes after the record are ignored. Never reads outside `buffer`, never allocates.
[[nodiscard]] ParseResult parse_raw_event(std::span<const std::byte> buffer) noexcept;

}  // namespace agentforge::sensor::wire
