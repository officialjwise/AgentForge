#include "agentforge/sensor/mock/wire_encoder.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <string_view>
#include <variant>

#include "agentforge/sensor/wire/raw_event_v1.h"

namespace agentforge::sensor::mock {
namespace {

template <std::size_t Size, std::size_t Capacity>
void copy_text(char (&field)[Size],  // NOLINT(*-avoid-c-arrays): wire field
               const wire::FixedText<Capacity>& text) noexcept {
  static_assert(Capacity < Size, "the field must keep room for the NUL terminator");
  const std::string_view view = text.view();
  std::memcpy(static_cast<char*>(field), view.data(), view.size());
}

template <typename Record>
RawRecord to_raw(const Record& record) noexcept {
  RawRecord raw;
  static_assert(sizeof(Record) <= sizeof(raw.bytes));
  std::memcpy(raw.bytes.data(), &record, sizeof(Record));
  raw.length = static_cast<std::uint32_t>(sizeof(Record));
  return raw;
}

af_raw_header header_for(const wire::ParsedEvent& event, std::uint8_t type,
                         std::size_t size) noexcept {
  af_raw_header header{};
  header.magic = wire::kMagic;
  header.version = wire::kVersion;
  header.type = type;
  header.size = static_cast<std::uint32_t>(size);
  header.kernel_seq = event.kernel_seq;
  header.monotonic_ns = event.monotonic_ns;
  header.cpu = event.cpu;
  return header;
}

template <typename Record>
void fill_common(Record& record, const wire::ParsedEvent& event) noexcept {
  record.pid = event.pid;
  record.tid = event.tid;
  record.uid = event.uid;
  record.start_time_ns = event.start_time_ns;
  record.cgroup_id = event.cgroup_id;
  copy_text(record.comm, event.comm);
}

std::uint32_t path_flags(const wire::ParsedPath& path, std::uint32_t truncated_bit,
                         std::uint32_t read_failed_bit) noexcept {
  return (path.truncated ? truncated_bit : 0U) | (path.read_failed ? read_failed_bit : 0U);
}

RawRecord encode_file(const wire::ParsedEvent& event, const wire::ParsedFile& file) noexcept {
  if (file.operation == wire::FileOperation::rename) {
    af_raw_file_rename record{};
    record.header = header_for(event, AF_RAW_TYPE_FILE_RENAME, sizeof(record));
    record.header.flags =
        path_flags(file.path, AF_RAW_FLAG_PATH_TRUNCATED, AF_RAW_FLAG_PATH_READ_FAILED) |
        path_flags(file.new_path, AF_RAW_FLAG_NEW_PATH_TRUNCATED, AF_RAW_FLAG_NEW_PATH_READ_FAILED);
    fill_common(record, event);
    record.dirfd = file.dirfd;
    record.new_dirfd = file.new_dirfd;
    record.result = file.result;
    record.flags = static_cast<std::uint32_t>(file.flags);
    record.path_len = static_cast<std::uint16_t>(file.path.text.size());
    record.new_path_len = static_cast<std::uint16_t>(file.new_path.text.size());
    record.abi = file.abi;
    copy_text(record.path, file.path.text);
    copy_text(record.new_path, file.new_path.text);
    return to_raw(record);
  }
  const bool is_open = file.operation == wire::FileOperation::open;
  af_raw_file_path record{};
  record.header =
      header_for(event, is_open ? AF_RAW_TYPE_FILE_OPEN : AF_RAW_TYPE_FILE_UNLINK, sizeof(record));
  record.header.flags =
      path_flags(file.path, AF_RAW_FLAG_PATH_TRUNCATED, AF_RAW_FLAG_PATH_READ_FAILED) |
      (file.how_read_failed ? AF_RAW_FLAG_HOW_READ_FAILED : 0U);
  fill_common(record, event);
  record.dirfd = file.dirfd;
  record.result = file.result;
  record.flags = file.flags;
  record.mode = file.mode;
  record.path_len = static_cast<std::uint16_t>(file.path.text.size());
  record.abi = file.abi;
  copy_text(record.path, file.path.text);
  return to_raw(record);
}

RawRecord encode_network(const wire::ParsedEvent& event,
                         const wire::ParsedNetwork& network) noexcept {
  std::uint8_t type = AF_RAW_TYPE_TCP_CONNECT;
  if (network.operation == wire::NetworkOperation::tcp_established) {
    type = AF_RAW_TYPE_TCP_ESTABLISHED;
  } else if (network.operation == wire::NetworkOperation::tcp_close) {
    type = AF_RAW_TYPE_TCP_CLOSE;
  }
  af_raw_tcp_state record{};
  record.header = header_for(event, type, sizeof(record));
  fill_common(record, event);
  std::memcpy(static_cast<std::uint8_t*>(record.src_addr), network.src_addr.data(),
              network.src_addr.size());
  std::memcpy(static_cast<std::uint8_t*>(record.dst_addr), network.dst_addr.data(),
              network.dst_addr.size());
  record.src_port = network.src_port;
  record.dst_port = network.dst_port;
  record.family = network.family;
  record.old_state = network.old_state;
  record.new_state = network.new_state;
  record.attribution = network.attribution;
  record.socket_cookie = network.socket_cookie;
  return to_raw(record);
}

}  // namespace

RawRecord encode(const wire::ParsedEvent& event) noexcept {
  if (const auto* file = std::get_if<wire::ParsedFile>(&event.detail)) {
    return encode_file(event, *file);
  }
  if (const auto* network = std::get_if<wire::ParsedNetwork>(&event.detail)) {
    return encode_network(event, *network);
  }
  if (event.type == EventType::process_exec) {
    af_raw_process_exec record{};
    record.header = header_for(event, AF_RAW_TYPE_PROCESS_EXEC, sizeof(record));
    record.header.flags = event.filename_truncated ? AF_RAW_FLAG_FILENAME_TRUNCATED : 0U;
    record.pid = event.pid;
    record.tid = event.tid;
    record.ppid = event.ppid;
    record.uid = event.uid;
    record.gid = event.gid;
    record.start_time_ns = event.start_time_ns;
    record.parent_start_time_ns = event.parent_start_time_ns;
    record.cgroup_id = event.cgroup_id;
    copy_text(record.comm, event.comm);
    record.filename_len = static_cast<std::uint16_t>(event.filename.size());
    copy_text(record.filename, event.filename);
    return to_raw(record);
  }
  af_raw_process_exit record{};
  record.header = header_for(event, AF_RAW_TYPE_PROCESS_EXIT, sizeof(record));
  record.pid = event.pid;
  record.tid = event.tid;
  record.ppid = event.ppid;
  record.uid = event.uid;
  record.exit_code = event.exit_code.value_or(0);
  record.start_time_ns = event.start_time_ns;
  record.parent_start_time_ns = event.parent_start_time_ns;
  record.cgroup_id = event.cgroup_id;
  copy_text(record.comm, event.comm);
  return to_raw(record);
}

Result<wire::ParsedEvent> to_wire_form(const ProcessEventV1& event, std::uint64_t kernel_seq,
                                       std::uint32_t cpu) {
  wire::ParsedEvent parsed;
  parsed.type = event.event_type;
  parsed.kernel_seq = kernel_seq;
  parsed.monotonic_ns = event.monotonic_ns;
  parsed.cpu = cpu;
  parsed.pid = event.process.pid;
  parsed.tid = event.process.pid;
  parsed.uid = event.process.uid;
  parsed.start_time_ns = event.process.start_time_ns;
  if (event.parent.has_value()) {
    parsed.ppid = event.parent->pid;
    parsed.parent_start_time_ns = event.parent->start_time_ns;
  }
  parsed.cgroup_id = event.cgroup_id.value_or(0);
  if (event.event_type == EventType::process_exit) {
    parsed.exit_code = event.exit_code.value_or(0);
  }
  if (event.process.comm.has_value()) {
    const auto comm = decltype(parsed.comm)::from(*event.process.comm);
    if (!comm.has_value()) {
      return fail<wire::ParsedEvent>(ErrorCode::invalid_argument,
                                     "comm is longer than the 15 bytes the wire field holds");
    }
    parsed.comm = *comm;
  }
  return Result<wire::ParsedEvent>::success(parsed);
}

}  // namespace agentforge::sensor::mock
