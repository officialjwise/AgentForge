#include "lab_tools.hpp"

#include <algorithm>
#include <array>
#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <exception>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <variant>
#include <vector>

#include <nlohmann/json.hpp>

#include "agentforge/sensor/address_scope.hpp"
#include "agentforge/sensor/ids.hpp"
#include "agentforge/sensor/kernel_names.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "agentforge/sensor/wire/raw_event_v1.h"

namespace agentforge::sensor::lab {
namespace {

using json = nlohmann::ordered_json;

std::string in_base(std::uint64_t value, int base) {
  std::array<char, 24> buffer{};
  const auto [end, error] =
      std::to_chars(buffer.data(), std::to_address(buffer.end()), value, base);
  return error == std::errc{} ? std::string{buffer.data(), end} : std::string{"?"};
}

std::string decode_status(std::int32_t raw) {
  const auto status = static_cast<std::uint32_t>(raw);
  if ((status & 0x7fU) == 0) {
    return "exited(" + std::to_string((status >> 8U) & 0xffU) + ")";
  }
  return "signaled(" + std::to_string(status & 0x7fU) + ((status & 0x80U) != 0 ? ",core)" : ")");
}

std::string joined(const std::vector<std::string>& names) {
  std::string text;
  for (const auto& name : names) {
    text += (text.empty() ? "" : "|") + name;
  }
  return text;
}

/// "pid=.. [tid=..] uid=.. comm=..": who did it.
std::string who(const ProcessEventV1& event, std::optional<std::uint32_t> tid) {
  std::string text = " pid=" + std::to_string(event.process.pid);
  if (tid.has_value()) {
    text += " tid=" + std::to_string(*tid);
  }
  text += " uid=" + std::to_string(event.process.uid) + " comm=" + event.process.comm.value_or("?");
  return text;
}

/// Cgroup, process start, kernel time and UTC: the same tail on every line.
std::string tail(const NormalizedEvent& normalized) {
  const ProcessEventV1& event = normalized.event;
  std::string text =
      " cgroup=" + (event.cgroup_id.has_value() ? to_decimal(*event.cgroup_id) : std::string{"?"}) +
      " start_ns=" + to_decimal(event.process.start_time_ns) +
      " mono_ns=" + to_decimal(event.monotonic_ns) +
      " utc=" + event.observed_time_utc.value_or("unknown");
  if (normalized.time_uncertainty_ns.has_value()) {
    text += " (+/-" + to_decimal(*normalized.time_uncertainty_ns / 1000) + "us)";
  }
  return text;
}

std::string head(const NormalizedEvent& normalized, std::string_view what) {
  return "[" + std::string{to_string(normalized.event.source_kind)} + "] #" +
         to_decimal(normalized.event.sequence) + " " + std::string{what};
}

std::string directory(std::int32_t dirfd) {
  return dirfd == AF_RAW_DIRFD_CWD ? std::string{"cwd"} : "fd:" + std::to_string(dirfd);
}

std::string path_text(const EventPath& path) {
  std::string text = path.text.has_value() ? "\"" + *path.text + "\"" : std::string{"?"};
  text += " (" + std::string{to_string(path.redaction)} + (path.truncated ? ",truncated)" : ")");
  return text;
}

std::string file_line(const NormalizedEvent& normalized, const FileDetail& file) {
  std::string_view what = "OPEN";
  std::vector<std::string> names;
  if (file.operation == wire::FileOperation::unlink) {
    what = "UNLINK";
  } else if (file.operation == wire::FileOperation::rename) {
    what = "RENAME";
  }
  std::string line = head(normalized, what) + who(normalized.event, file.tid) +
                     " dir=" + directory(file.dirfd) + " path=" + path_text(file.path);
  if (file.new_path.has_value()) {
    line += " -> dir=" + directory(file.new_dirfd.value_or(AF_RAW_DIRFD_CWD)) +
            " path=" + path_text(*file.new_path);
  }
  if (file.flags.has_value()) {
    if (file.operation == wire::FileOperation::open) {
      names = open_flag_names(*file.flags, file.abi);
    } else if (file.operation == wire::FileOperation::unlink) {
      names = unlink_flag_names(*file.flags);
    } else {
      names = rename_flag_names(*file.flags);
    }
    line += " flags=0x" + in_base(*file.flags, 16);
    if (!names.empty()) {
      line += "(" + joined(names) + ")";
    }
  } else {
    line += " flags=?";
  }
  if (file.mode.has_value()) {
    line += " mode=0" + in_base(*file.mode, 8);
  }
  line += " result=" + (file.error_number == 0 ? std::string{"ok"} : errno_name(file.error_number));
  return line + tail(normalized);
}

std::string endpoint(const std::optional<std::string>& address, std::optional<std::uint16_t> port,
                     std::uint8_t family) {
  std::string text = address.value_or("?");
  if (family == AF_RAW_FAMILY_IPV6) {
    text = "[" + text + "]";
  }
  return text + ":" + (port.has_value() ? std::to_string(*port) : std::string{"?"});
}

std::string network_line(const NormalizedEvent& normalized, const NetworkDetail& network) {
  std::string_view what = "TCP_CONNECT";
  if (network.operation == wire::NetworkOperation::tcp_established) {
    what = "TCP_ESTABLISHED";
  } else if (network.operation == wire::NetworkOperation::tcp_close) {
    what = "TCP_CLOSE";
  }
  std::string line =
      head(normalized, what) + who(normalized.event, network.tid) + " " +
      endpoint(network.src_addr, network.src_port, network.family) + " -> " +
      endpoint(network.dst_addr, network.dst_port, network.family) +
      " scope=" + std::string{to_string(network.addr_scope)} +
      " state=" + std::string{tcp_state_name(network.old_state)} + "->" +
      std::string{tcp_state_name(network.new_state)} +
      " by=" + std::string{attribution_name(network.attribution)} + " socket=" +
      (network.socket_cookie.has_value() ? to_decimal(*network.socket_cookie) : std::string{"?"});
  return line + tail(normalized);
}

std::string process_line(const NormalizedEvent& normalized) {
  const ProcessEventV1& event = normalized.event;
  std::string line =
      head(normalized, event.event_type == EventType::process_exec ? "EXEC" : "EXIT") +
      " pid=" + std::to_string(event.process.pid) +
      " ppid=" + (event.parent.has_value() ? std::to_string(event.parent->pid) : std::string{"?"}) +
      " uid=" + std::to_string(event.process.uid) + " comm=" + event.process.comm.value_or("?");
  if (event.exit_code.has_value()) {
    line += " status=" + decode_status(*event.exit_code);
  }
  return line + tail(normalized);
}

/// Index of a wire record type in the per-type shares of a capture.
std::optional<std::size_t> type_index(std::uint8_t type) noexcept {
  constexpr std::array<std::uint8_t, kRawCaptureTypes> kTypes{
      AF_RAW_TYPE_PROCESS_EXEC,    AF_RAW_TYPE_PROCESS_EXIT, AF_RAW_TYPE_FILE_OPEN,
      AF_RAW_TYPE_FILE_UNLINK,     AF_RAW_TYPE_FILE_RENAME,  AF_RAW_TYPE_TCP_CONNECT,
      AF_RAW_TYPE_TCP_ESTABLISHED, AF_RAW_TYPE_TCP_CLOSE};
  // An index loop rather than std::find: std::array iterators are pointers in libstdc++ and
  // libc++ but not in MSVC's library (W-1, ADR-0033).
  for (std::size_t index = 0; index < kTypes.size(); ++index) {
    if (kTypes[index] == type) {
      return index;
    }
  }
  return std::nullopt;
}

std::optional<af_raw_header> header_of(const RawRecord& record) noexcept {
  const auto view = record.view();
  if (view.size() < sizeof(af_raw_header)) {
    return std::nullopt;
  }
  af_raw_header header{};
  std::memcpy(&header, view.data(), sizeof(header));
  return header;
}

/// A path may be captured when the policy wrote it in full, or when the record holds no path
/// bytes at all because the kernel program could not read them.
bool path_capturable(const EventPath& written, const wire::ParsedPath& raw) noexcept {
  return written.redaction == PathRedaction::verbatim || (raw.read_failed && raw.text.empty());
}

bool eligible(const wire::ParsedEvent& parsed, const NormalizedEvent& normalized) noexcept {
  if (!normalized.event.synthetic_workload_id.has_value()) {
    return false;
  }
  if (const auto* file = std::get_if<FileDetail>(&normalized.detail)) {
    const auto* raw = std::get_if<wire::ParsedFile>(&parsed.detail);
    if (raw == nullptr || !path_capturable(file->path, raw->path)) {
      return false;
    }
    if (file->new_path.has_value()) {
      return path_capturable(*file->new_path, raw->new_path);
    }
    // Not a rename: the record's second path field must be empty.
    return raw->new_path.text.empty();
  }
  if (std::holds_alternative<NetworkDetail>(normalized.detail)) {
    return std::holds_alternative<wire::ParsedNetwork>(parsed.detail);
  }
  return parsed.record_class == wire::RecordClass::process && parsed.filename.empty();
}

std::string to_hex(std::span<const std::byte> bytes) {
  constexpr std::string_view kDigits = "0123456789abcdef";
  std::string text;
  text.reserve(bytes.size() * 2);
  for (const std::byte value : bytes) {
    const auto number = std::to_integer<unsigned>(value);
    text.push_back(kDigits[number >> 4U]);
    text.push_back(kDigits[number & 0xfU]);
  }
  return text;
}

std::optional<unsigned> hex_digit(char digit) noexcept {
  if (digit >= '0' && digit <= '9') {
    return static_cast<unsigned>(digit - '0');
  }
  if (digit >= 'a' && digit <= 'f') {
    return static_cast<unsigned>(digit - 'a') + 10U;
  }
  return std::nullopt;
}

std::optional<std::vector<std::byte>> from_hex(std::string_view text) {
  if (text.size() % 2 != 0) {
    return std::nullopt;
  }
  std::vector<std::byte> bytes;
  bytes.reserve(text.size() / 2);
  for (std::size_t index = 0; index < text.size(); index += 2) {
    const auto high = hex_digit(text[index]);
    const auto low = hex_digit(text[index + 1]);
    if (!high.has_value() || !low.has_value()) {
      return std::nullopt;
    }
    bytes.push_back(static_cast<std::byte>((*high << 4U) | *low));
  }
  return bytes;
}

}  // namespace

std::string pretty_event_line(const NormalizedEvent& normalized) {
  if (const auto* file = std::get_if<FileDetail>(&normalized.detail)) {
    return file_line(normalized, *file);
  }
  if (const auto* network = std::get_if<NetworkDetail>(&normalized.detail)) {
    return network_line(normalized, *network);
  }
  return process_line(normalized);
}

KernelTotals kernel_totals(const std::optional<KernelCounters>& process,
                           const std::optional<KernelGroupCounters>& groups) noexcept {
  KernelTotals totals;
  if (process.has_value()) {
    totals.emitted += process->emitted;
    totals.rb_reserve_failed += process->rb_reserve_failed;
  }
  if (groups.has_value() && groups->file.has_value()) {
    totals.emitted += groups->file->emitted;
    totals.rb_reserve_failed += groups->file->rb_reserve_failed;
  }
  if (groups.has_value() && groups->network.has_value()) {
    totals.emitted += groups->network->emitted;
    totals.rb_reserve_failed += groups->network->rb_reserve_failed;
  }
  return totals;
}

RunReconciliation reconcile_run(const std::optional<KernelCounters>& process,
                                const std::optional<KernelGroupCounters>& groups,
                                const StageCounters& stages,
                                std::uint64_t undelivered_at_stop) noexcept {
  RunReconciliation result;
  const KernelTotals totals = kernel_totals(process, groups);
  result.process_group = process.has_value() && process->reconciles();
  result.file_group =
      !groups.has_value() || !groups->file.has_value() || groups->file->reconciles();
  result.network_group =
      !groups.has_value() || !groups->network.has_value() || groups->network->reconciles();
  result.sequence_allocation =
      !groups.has_value() || groups->seq_allocated == totals.emitted + totals.rb_reserve_failed;
  result.kernel_to_userspace =
      process.has_value() &&
      totals.emitted == stages.source.received + stages.source.malformed + undelivered_at_stop;
  result.pipeline =
      stages.source.received == stages.parser.rejected + stages.parser.accepted &&
      stages.parser.accepted == stages.normalizer.filtered + stages.normalizer.dropped_by_policy +
                                    stages.normalizer.failed + stages.normalizer.normalized &&
      // Health 1.3: lifecycle records are sequenced like data events (0 with them off).
      stages.normalizer.normalized + stages.lifecycle_generated ==
          stages.sequenced + stages.sequence_exhausted_drops &&
      stages.queue.popped == stages.sink.submitted &&
      stages.sink.submitted == stages.sink.accepted + stages.sink.rejected;
  return result;
}

RawCapture::RawCapture(std::size_t max_records)
    : max_records_(std::clamp<std::size_t>(max_records, 1, kRawCaptureLimit)),
      per_type_(std::max<std::size_t>(1, max_records_ / kRawCaptureTypes)) {
  records_.reserve(max_records_);
}

void RawCapture::remember_batch(std::span<const RawRecord> batch) {
  batch_.assign(batch.begin(), batch.end());
}

void RawCapture::consider(const wire::ParsedEvent& parsed, const NormalizedEvent& normalized) {
  if (!eligible(parsed, normalized)) {
    ++not_eligible_;
    return;
  }
  const RawRecord* found = nullptr;
  std::optional<af_raw_header> header;
  for (const RawRecord& record : batch_) {
    header = header_of(record);
    if (header.has_value() && header->kernel_seq == parsed.kernel_seq &&
        header->cpu == parsed.cpu) {
      found = &record;
      break;
    }
  }
  if (found == nullptr || !header.has_value()) {
    ++not_found_;
    return;
  }
  const auto index = type_index(header->type);
  if (!index.has_value()) {
    ++not_eligible_;
    return;
  }
  if (records_.size() >= max_records_ || by_type_.at(*index) >= per_type_) {
    ++over_limit_;
    return;
  }
  const auto view = found->view();
  ++by_type_.at(*index);
  records_.push_back(Captured{header->type, header->cpu, header->kernel_seq,
                              std::vector<std::byte>(view.begin(), view.end())});
}

std::string RawCapture::to_json_lines() const {
  std::string text;
  for (const auto& record : records_) {
    const json line{{"schema", kRawCaptureSchema},
                    {"schema_version", "1.0"},
                    {"record_type", record.type},
                    {"cpu", record.cpu},
                    {"kernel_seq", to_decimal(record.kernel_seq)},
                    {"size", record.bytes.size()},
                    {"hex", to_hex(record.bytes)}};
    text += line.dump() + "\n";
  }
  return text;
}

Result<std::vector<std::vector<std::byte>>> parse_raw_capture(std::string_view text) {
  using Records = std::vector<std::vector<std::byte>>;
  Records records;
  while (!text.empty()) {
    const std::size_t end = text.find('\n');
    const std::string_view line = text.substr(0, end);
    text = end == std::string_view::npos ? std::string_view{} : text.substr(end + 1);
    if (line.empty()) {
      continue;
    }
    try {
      const json record = json::parse(line);
      if (record.at("schema").get<std::string>() != kRawCaptureSchema ||
          record.at("schema_version").get<std::string>() != "1.0") {
        return fail<Records>(ErrorCode::invalid_record, "not a raw capture 1.0 line");
      }
      auto bytes = from_hex(record.at("hex").get<std::string>());
      if (!bytes.has_value() || bytes->size() != record.at("size").get<std::size_t>() ||
          bytes->size() > AF_RAW_MAX_RECORD_BYTES) {
        return fail<Records>(ErrorCode::invalid_record, "raw capture line with invalid bytes");
      }
      records.push_back(std::move(*bytes));
    } catch (const std::exception&) {
      return fail<Records>(ErrorCode::invalid_record, "raw capture line is not valid JSON");
    }
  }
  return Result<Records>::success(std::move(records));
}

Result<std::size_t> CapturingSource::poll(std::span<RawRecord> out,
                                          std::chrono::milliseconds timeout) {
  auto polled = inner_.poll(out, timeout);
  if (polled.has_value()) {
    capture_.remember_batch(out.first(std::min(polled.value(), out.size())));
  }
  return polled;
}

Result<NormalizedEvent> CapturingNormalizer::normalize(const wire::ParsedEvent& parsed,
                                                       const NormalizationContext& context) {
  auto normalized = inner_.normalize(parsed, context);
  if (normalized.has_value()) {
    capture_.consider(parsed, normalized.value());
  }
  return normalized;
}

}  // namespace agentforge::sensor::lab
