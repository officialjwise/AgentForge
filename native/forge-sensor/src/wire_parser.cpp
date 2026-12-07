#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iterator>
#include <optional>
#include <span>
#include <string_view>

#include "agentforge/sensor/wire/parser.hpp"

namespace agentforge::sensor::wire {
namespace {

// Copies sizeof(T) bytes from the start of `bytes` into a value of T. The caller has checked the
// length; this is the only way the parser reads structured data from the buffer.
template <typename T>
T copy_from(std::span<const std::byte> bytes) noexcept {
  T value{};
  std::memcpy(&value, bytes.data(), sizeof(T));
  return value;
}

template <std::size_t Size>
bool all_zero(const char (&bytes)[Size]) noexcept {  // NOLINT(*-avoid-c-arrays): wire field
  return std::all_of(std::begin(bytes), std::end(bytes), [](char byte) { return byte == 0; });
}

template <std::size_t Size>
bool all_zero(const std::uint8_t (&bytes)[Size]) noexcept {  // NOLINT(*-avoid-c-arrays)
  return std::all_of(std::begin(bytes), std::end(bytes),
                     [](std::uint8_t byte) { return byte == 0; });
}

// The bytes before the first NUL of a fixed-size field; nullopt if the field has no NUL.
template <std::size_t Size>
std::optional<std::string_view> terminated(const char (&field)[Size]) noexcept {  // NOLINT
  const auto* const end = std::find(std::begin(field), std::end(field), '\0');
  if (end == std::end(field)) {
    return std::nullopt;
  }
  return std::string_view(std::begin(field), static_cast<std::size_t>(end - std::begin(field)));
}

ParseResult fail(ParseErrorCode code) noexcept { return ParseResult::failure(code); }

ParseResult parse_exec(std::span<const std::byte> bytes, const af_raw_header& header) noexcept {
  const auto record = copy_from<af_raw_process_exec>(bytes);
  if ((header.flags & ~static_cast<std::uint32_t>(AF_RAW_EXEC_KNOWN_FLAGS)) != 0U) {
    return fail(ParseErrorCode::unknown_flags);
  }
  if (record.reserved0 != 0U || !all_zero(record.reserved1)) {
    return fail(ParseErrorCode::nonzero_padding);
  }
  const auto comm = terminated(record.comm);
  if (!comm.has_value()) {
    return fail(ParseErrorCode::unterminated_comm);
  }
  if (record.filename_len >= AF_RAW_FILENAME_BYTES) {
    return fail(ParseErrorCode::filename_length_out_of_range);
  }
  const auto filename = terminated(record.filename);
  if (!filename.has_value() || filename->size() != record.filename_len) {
    return fail(ParseErrorCode::unterminated_filename);
  }
  ParsedEvent event;
  event.type = EventType::process_exec;
  event.kernel_seq = header.kernel_seq;
  event.monotonic_ns = header.monotonic_ns;
  event.cpu = header.cpu;
  event.flags = header.flags;
  event.pid = record.pid;
  event.tid = record.tid;
  event.ppid = record.ppid;
  event.uid = record.uid;
  event.gid = record.gid;
  event.start_time_ns = record.start_time_ns;
  event.parent_start_time_ns = record.parent_start_time_ns;
  event.cgroup_id = record.cgroup_id;
  // Both fit (terminated() found a NUL inside the field), so value_or never applies.
  event.comm = decltype(event.comm)::from(*comm).value_or(decltype(event.comm){});
  event.filename = decltype(event.filename)::from(*filename).value_or(decltype(event.filename){});
  event.filename_truncated = (header.flags & AF_RAW_FLAG_FILENAME_TRUNCATED) != 0U;
  return ParseResult::success(event);
}

ParseResult parse_exit(std::span<const std::byte> bytes, const af_raw_header& header) noexcept {
  const auto record = copy_from<af_raw_process_exit>(bytes);
  if ((header.flags & ~static_cast<std::uint32_t>(AF_RAW_EXIT_KNOWN_FLAGS)) != 0U) {
    return fail(ParseErrorCode::unknown_flags);
  }
  if (record.reserved0 != 0U) {
    return fail(ParseErrorCode::nonzero_padding);
  }
  const auto comm = terminated(record.comm);
  if (!comm.has_value()) {
    return fail(ParseErrorCode::unterminated_comm);
  }
  ParsedEvent event;
  event.type = EventType::process_exit;
  event.kernel_seq = header.kernel_seq;
  event.monotonic_ns = header.monotonic_ns;
  event.cpu = header.cpu;
  event.flags = header.flags;
  event.pid = record.pid;
  event.tid = record.tid;
  event.ppid = record.ppid;
  event.uid = record.uid;
  event.start_time_ns = record.start_time_ns;
  event.parent_start_time_ns = record.parent_start_time_ns;
  event.cgroup_id = record.cgroup_id;
  event.exit_code = record.exit_code;
  event.comm = decltype(event.comm)::from(*comm).value_or(decltype(event.comm){});
  return ParseResult::success(event);
}

}  // namespace

ParseResult parse_raw_event(std::span<const std::byte> buffer) noexcept {
  if (buffer.size() < kHeaderBytes) {
    return fail(ParseErrorCode::truncated_header);
  }
  const auto header = copy_from<af_raw_header>(buffer);
  if (header.magic != kMagic) {
    return fail(ParseErrorCode::bad_magic);
  }
  if (header.version != kVersion) {
    return fail(ParseErrorCode::unsupported_version);
  }
  if (header.size < kHeaderBytes) {
    return fail(ParseErrorCode::size_too_small);
  }
  if (header.size > kMaxRecordBytes) {
    return fail(ParseErrorCode::size_too_large);
  }
  if (header.size > buffer.size()) {
    return fail(ParseErrorCode::size_exceeds_buffer);
  }
  std::size_t expected_size = 0;
  switch (header.type) {
    case AF_RAW_TYPE_PROCESS_EXEC:
      expected_size = kExecRecordBytes;
      break;
    case AF_RAW_TYPE_PROCESS_EXIT:
      expected_size = kExitRecordBytes;
      break;
    default:
      if ((header.type >= AF_RAW_TYPE_FILE_FIRST && header.type <= AF_RAW_TYPE_NETWORK_LAST) ||
          header.type == AF_RAW_TYPE_TEST) {
        return fail(ParseErrorCode::reserved_type);
      }
      return fail(ParseErrorCode::unknown_type);
  }
  if (header.size != expected_size) {
    return fail(ParseErrorCode::size_mismatch);
  }
  const auto record = buffer.first(header.size);
  return header.type == AF_RAW_TYPE_PROCESS_EXEC ? parse_exec(record, header)
                                                 : parse_exit(record, header);
}

}  // namespace agentforge::sensor::wire
