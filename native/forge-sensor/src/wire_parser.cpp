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

// Reads one path field of a file record. `length` is the record's length field for it.
template <std::size_t Size>
Result<ParsedPath, ParseErrorCode> parse_path(const char (&field)[Size],  // NOLINT
                                              std::uint16_t length, bool truncated,
                                              bool read_failed) noexcept {
  using PathResult = Result<ParsedPath, ParseErrorCode>;
  if (length >= Size) {
    return PathResult::failure(ParseErrorCode::filename_length_out_of_range);
  }
  const auto text = terminated(field);
  if (!text.has_value() || text->size() != length) {
    return PathResult::failure(ParseErrorCode::unterminated_filename);
  }
  // A path that could not be read has no bytes and cannot also be truncated; a truncated path
  // fills the field.
  if (read_failed && (length != 0 || truncated)) {
    return PathResult::failure(ParseErrorCode::invalid_field_value);
  }
  if (truncated && length != Size - 1) {
    return PathResult::failure(ParseErrorCode::invalid_field_value);
  }
  ParsedPath path;
  path.text = decltype(path.text)::from(*text).value_or(decltype(path.text){});
  path.truncated = truncated;
  path.read_failed = read_failed;
  return PathResult::success(path);
}

bool valid_abi(std::uint8_t abi) noexcept {
  return abi == AF_RAW_ABI_LINUX_GENERIC || abi == AF_RAW_ABI_LINUX_ARM;
}

bool valid_result(std::int32_t result) noexcept {
  return result <= 0 && result >= AF_RAW_MIN_RESULT;
}

// Fills the fields every file and network record shares with process records.
template <typename Record>
ParsedEvent common_event(const af_raw_header& header, const Record& record,
                         std::string_view comm) noexcept {
  ParsedEvent event;
  event.kernel_seq = header.kernel_seq;
  event.monotonic_ns = header.monotonic_ns;
  event.cpu = header.cpu;
  event.flags = header.flags;
  event.pid = record.pid;
  event.tid = record.tid;
  event.uid = record.uid;
  event.start_time_ns = record.start_time_ns;
  event.cgroup_id = record.cgroup_id;
  event.comm = decltype(event.comm)::from(comm).value_or(decltype(event.comm){});
  return event;
}

ParseResult parse_file_path(std::span<const std::byte> bytes,
                            const af_raw_header& header) noexcept {
  const auto record = copy_from<af_raw_file_path>(bytes);
  const bool is_open = header.type == AF_RAW_TYPE_FILE_OPEN;
  const std::uint32_t known =
      is_open ? AF_RAW_FILE_OPEN_KNOWN_FLAGS : AF_RAW_FILE_UNLINK_KNOWN_FLAGS;
  if ((header.flags & ~known) != 0U) {
    return fail(ParseErrorCode::unknown_flags);
  }
  if (record.reserved0 != 0U || record.reserved1 != 0U) {
    return fail(ParseErrorCode::nonzero_padding);
  }
  const auto comm = terminated(record.comm);
  if (!comm.has_value()) {
    return fail(ParseErrorCode::unterminated_comm);
  }
  const auto path =
      parse_path(record.path, record.path_len, (header.flags & AF_RAW_FLAG_PATH_TRUNCATED) != 0U,
                 (header.flags & AF_RAW_FLAG_PATH_READ_FAILED) != 0U);
  if (!path.has_value()) {
    return fail(path.error());
  }
  const bool how_read_failed = (header.flags & AF_RAW_FLAG_HOW_READ_FAILED) != 0U;
  if (!valid_abi(record.abi) || !valid_result(record.result) ||
      (record.mode & ~static_cast<std::uint32_t>(AF_RAW_MODE_MASK)) != 0U) {
    return fail(ParseErrorCode::invalid_field_value);
  }
  // An unlink has no mode and 32-bit flags; an open whose flags could not be read carries zeros.
  if (!is_open && (record.mode != 0U || (record.flags >> 32U) != 0U)) {
    return fail(ParseErrorCode::invalid_field_value);
  }
  if (how_read_failed && (record.flags != 0U || record.mode != 0U)) {
    return fail(ParseErrorCode::invalid_field_value);
  }
  ParsedEvent event = common_event(header, record, *comm);
  event.record_class = RecordClass::file;
  ParsedFile file;
  file.operation = is_open ? FileOperation::open : FileOperation::unlink;
  file.dirfd = record.dirfd;
  file.result = record.result;
  file.flags = record.flags;
  file.mode = record.mode;
  file.abi = record.abi;
  file.how_read_failed = how_read_failed;
  file.path = path.value();
  event.detail = file;
  return ParseResult::success(event);
}

ParseResult parse_file_rename(std::span<const std::byte> bytes,
                              const af_raw_header& header) noexcept {
  const auto record = copy_from<af_raw_file_rename>(bytes);
  if ((header.flags & ~static_cast<std::uint32_t>(AF_RAW_FILE_RENAME_KNOWN_FLAGS)) != 0U) {
    return fail(ParseErrorCode::unknown_flags);
  }
  if (record.reserved0 != 0U || !all_zero(record.reserved1)) {
    return fail(ParseErrorCode::nonzero_padding);
  }
  const auto comm = terminated(record.comm);
  if (!comm.has_value()) {
    return fail(ParseErrorCode::unterminated_comm);
  }
  const auto path =
      parse_path(record.path, record.path_len, (header.flags & AF_RAW_FLAG_PATH_TRUNCATED) != 0U,
                 (header.flags & AF_RAW_FLAG_PATH_READ_FAILED) != 0U);
  if (!path.has_value()) {
    return fail(path.error());
  }
  const auto new_path = parse_path(record.new_path, record.new_path_len,
                                   (header.flags & AF_RAW_FLAG_NEW_PATH_TRUNCATED) != 0U,
                                   (header.flags & AF_RAW_FLAG_NEW_PATH_READ_FAILED) != 0U);
  if (!new_path.has_value()) {
    return fail(new_path.error());
  }
  if (!valid_abi(record.abi) || !valid_result(record.result)) {
    return fail(ParseErrorCode::invalid_field_value);
  }
  ParsedEvent event = common_event(header, record, *comm);
  event.record_class = RecordClass::file;
  ParsedFile file;
  file.operation = FileOperation::rename;
  file.dirfd = record.dirfd;
  file.new_dirfd = record.new_dirfd;
  file.result = record.result;
  file.flags = record.flags;
  file.abi = record.abi;
  file.path = path.value();
  file.new_path = new_path.value();
  event.detail = file;
  return ParseResult::success(event);
}

bool valid_tcp_state(std::uint8_t state) noexcept {
  return state >= AF_RAW_TCP_STATE_FIRST && state <= AF_RAW_TCP_STATE_LAST;
}

// An IPv4 address uses the first four bytes of the field; the other twelve must be zero.
bool ipv4_tail_is_zero(const std::uint8_t (&address)[AF_RAW_ADDR_BYTES]) noexcept {  // NOLINT
  return std::ranges::all_of(std::span<const std::uint8_t, AF_RAW_ADDR_BYTES>(address).subspan(4),
                             [](std::uint8_t byte) { return byte == 0; });
}

ParseResult parse_tcp_state(std::span<const std::byte> bytes,
                            const af_raw_header& header) noexcept {
  const auto record = copy_from<af_raw_tcp_state>(bytes);
  if ((header.flags & ~static_cast<std::uint32_t>(AF_RAW_TCP_KNOWN_FLAGS)) != 0U) {
    return fail(ParseErrorCode::unknown_flags);
  }
  if (record.reserved0 != 0U) {
    return fail(ParseErrorCode::nonzero_padding);
  }
  const auto comm = terminated(record.comm);
  if (!comm.has_value()) {
    return fail(ParseErrorCode::unterminated_comm);
  }
  if (record.family != AF_RAW_FAMILY_IPV4 && record.family != AF_RAW_FAMILY_IPV6) {
    return fail(ParseErrorCode::invalid_field_value);
  }
  if (record.family == AF_RAW_FAMILY_IPV4 &&
      (!ipv4_tail_is_zero(record.src_addr) || !ipv4_tail_is_zero(record.dst_addr))) {
    return fail(ParseErrorCode::nonzero_padding);
  }
  if (!valid_tcp_state(record.old_state) || !valid_tcp_state(record.new_state) ||
      record.old_state == record.new_state) {
    return fail(ParseErrorCode::invalid_field_value);
  }
  if (record.attribution != AF_RAW_ATTRIBUTION_PROCESS_CONTEXT &&
      record.attribution != AF_RAW_ATTRIBUTION_SOCKET_MAP) {
    return fail(ParseErrorCode::invalid_field_value);
  }
  // The record type states the transition's new state; a record that disagrees is malformed.
  NetworkOperation operation = NetworkOperation::tcp_connect;
  std::uint8_t required_new_state = AF_RAW_TCP_SYN_SENT;
  if (header.type == AF_RAW_TYPE_TCP_ESTABLISHED) {
    operation = NetworkOperation::tcp_established;
    required_new_state = AF_RAW_TCP_ESTABLISHED;
  } else if (header.type == AF_RAW_TYPE_TCP_CLOSE) {
    operation = NetworkOperation::tcp_close;
    required_new_state = AF_RAW_TCP_CLOSE;
  }
  if (record.new_state != required_new_state) {
    return fail(ParseErrorCode::invalid_field_value);
  }
  ParsedEvent event = common_event(header, record, *comm);
  event.record_class = RecordClass::network;
  ParsedNetwork network;
  network.operation = operation;
  network.family = record.family;
  std::copy(std::begin(record.src_addr), std::end(record.src_addr), network.src_addr.begin());
  std::copy(std::begin(record.dst_addr), std::end(record.dst_addr), network.dst_addr.begin());
  network.src_port = record.src_port;
  network.dst_port = record.dst_port;
  network.old_state = record.old_state;
  network.new_state = record.new_state;
  network.attribution = record.attribution;
  network.socket_cookie = record.socket_cookie;
  event.detail = network;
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
    case AF_RAW_TYPE_FILE_OPEN:
    case AF_RAW_TYPE_FILE_UNLINK:
      expected_size = kFilePathRecordBytes;
      break;
    case AF_RAW_TYPE_FILE_RENAME:
      expected_size = kFileRenameRecordBytes;
      break;
    case AF_RAW_TYPE_TCP_CONNECT:
    case AF_RAW_TYPE_TCP_ESTABLISHED:
    case AF_RAW_TYPE_TCP_CLOSE:
      expected_size = kTcpStateRecordBytes;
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
  switch (header.type) {
    case AF_RAW_TYPE_PROCESS_EXEC:
      return parse_exec(record, header);
    case AF_RAW_TYPE_PROCESS_EXIT:
      return parse_exit(record, header);
    case AF_RAW_TYPE_FILE_OPEN:
    case AF_RAW_TYPE_FILE_UNLINK:
      return parse_file_path(record, header);
    case AF_RAW_TYPE_FILE_RENAME:
      return parse_file_rename(record, header);
    default:
      return parse_tcp_state(record, header);
  }
}

}  // namespace agentforge::sensor::wire
