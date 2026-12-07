#include "agentforge/sensor/mock/wire_encoder.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <string_view>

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

}  // namespace

RawRecord encode(const wire::ParsedEvent& event) noexcept {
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
