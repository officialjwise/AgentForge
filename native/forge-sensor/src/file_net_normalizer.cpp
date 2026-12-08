#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <variant>

#include "agentforge/sensor/address_scope.hpp"
#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/kernel_names.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

namespace agentforge::sensor {
namespace {

EventPath to_event_path(RedactedPath decision, bool truncated) {
  EventPath path;
  path.text = std::move(decision.text);
  // A truncation flag on a path that is not written in full says nothing a reader can use, but
  // it is still what the kernel program reported, so it is kept as it is.
  path.truncated = truncated;
  path.redaction = decision.applied;
  return path;
}

// The detail of a file record, or nullopt when the redaction policy drops the event.
std::optional<FileDetail> file_detail(const PathRedactor& redactor, std::uint32_t tid,
                                      const wire::ParsedFile& file) {
  FileDetail detail;
  detail.operation = file.operation;
  detail.tid = tid;
  detail.dirfd = file.dirfd;
  auto path = redactor.apply(file.path.text.view(), file.path.truncated, !file.path.read_failed);
  if (path.drop_event) {
    return std::nullopt;
  }
  detail.path = to_event_path(std::move(path), file.path.truncated);
  if (file.operation == wire::FileOperation::rename) {
    auto new_path = redactor.apply(file.new_path.text.view(), file.new_path.truncated,
                                   !file.new_path.read_failed);
    if (new_path.drop_event) {
      return std::nullopt;
    }
    detail.new_dirfd = file.new_dirfd;
    detail.new_path = to_event_path(std::move(new_path), file.new_path.truncated);
  }
  detail.abi = file.abi;
  if (!file.how_read_failed) {
    detail.flags = file.flags;
    if (file.operation == wire::FileOperation::open && open_flags_create(file.flags)) {
      detail.mode = file.mode;
    }
  }
  detail.error_number = -file.result;
  detail.redaction_policy_version = redactor.policy_version();
  return detail;
}

NetworkDetail network_detail(std::uint32_t tid, const wire::ParsedNetwork& network) {
  NetworkDetail detail;
  detail.operation = network.operation;
  detail.tid = tid;
  detail.family = network.family;
  if (!is_unspecified_address(network.family, network.src_addr)) {
    detail.src_addr = format_address(network.family, network.src_addr);
  }
  if (!is_unspecified_address(network.family, network.dst_addr)) {
    detail.dst_addr = format_address(network.family, network.dst_addr);
  }
  if (network.src_port != 0) {
    detail.src_port = network.src_port;
  }
  if (network.dst_port != 0) {
    detail.dst_port = network.dst_port;
  }
  detail.old_state = network.old_state;
  detail.new_state = network.new_state;
  detail.addr_scope = classify_address(network.family, network.dst_addr);
  detail.attribution = network.attribution;
  if (network.socket_cookie != 0) {
    detail.socket_cookie = network.socket_cookie;
  }
  return detail;
}

}  // namespace

FileNetNormalizer::FileNetNormalizer(const Clock& clock, WorkloadResolver& resolver,
                                     std::optional<std::string> config_version,
                                     RedactionPolicy policy)
    : clock_(clock),
      resolver_(resolver),
      config_version_(config_version),
      process_(clock, resolver, std::move(config_version)),
      redactor_(std::move(policy)) {}

Result<NormalizedEvent> FileNetNormalizer::identity(const wire::ParsedEvent& parsed,
                                                    const NormalizationContext& context) {
  if (parsed.pid == 0) {
    return fail<NormalizedEvent>(ErrorCode::invalid_record, "pid 0 is not a process");
  }
  std::optional<CgroupId> cgroup;
  if (parsed.cgroup_id != 0) {
    cgroup = CgroupId{parsed.cgroup_id};
  }
  const ProcessKey key{parsed.pid, parsed.start_time_ns, context.boot_id};
  auto workload = resolver_.resolve(key, cgroup);
  if (!workload.has_value()) {
    return Result<NormalizedEvent>::failure(std::move(workload).error());
  }
  NormalizedEvent normalized;
  ProcessEventV1& event = normalized.event;
  event.schema_minor = 0;
  event.source_kind = context.source_kind;
  event.collector_id = std::string(context.collector_id);
  event.boot_id = context.boot_id;
  event.stream_epoch = context.stream_epoch;
  event.sequence = 0;
  event.monotonic_ns = parsed.monotonic_ns;
  if (const auto utc = map_monotonic_to_utc(clock_, parsed.monotonic_ns)) {
    event.observed_time_utc = format_rfc3339_utc(*utc);
  }
  event.process.pid = parsed.pid;
  event.process.start_time_ns = parsed.start_time_ns;
  event.process.uid = parsed.uid;
  if (const auto comm = parsed.comm.view(); !comm.empty() && is_valid_utf8(comm)) {
    event.process.comm = std::string(comm);
  }
  if (cgroup.has_value()) {
    event.cgroup_id = cgroup->value;
  }
  normalized.workload = std::move(workload).value();
  if (normalized.workload.synthetic) {
    event.synthetic_workload_id = normalized.workload.workload_id;
  }
  normalized.config_version = config_version_;
  normalized.time_uncertainty_ns = clock_.mapping_uncertainty().bound_ns;
  return Result<NormalizedEvent>::success(std::move(normalized));
}

Result<NormalizedEvent> FileNetNormalizer::normalize(const wire::ParsedEvent& parsed,
                                                     const NormalizationContext& context) {
  const auto* file = std::get_if<wire::ParsedFile>(&parsed.detail);
  const auto* network = std::get_if<wire::ParsedNetwork>(&parsed.detail);
  if (file == nullptr && network == nullptr) {
    return process_.normalize(parsed, context);
  }
  // Scope first: an out-of-scope record is filtered whatever its path says.
  auto normalized = identity(parsed, context);
  if (!normalized.has_value()) {
    return normalized;
  }
  if (network != nullptr) {
    normalized.value().detail = network_detail(parsed.tid, *network);
    return normalized;
  }
  auto detail = file_detail(redactor_, parsed.tid, *file);
  if (!detail.has_value()) {
    return fail<NormalizedEvent>(ErrorCode::dropped_by_policy,
                                 "the redaction policy drops this event");
  }
  normalized.value().detail = std::move(*detail);
  return normalized;
}

}  // namespace agentforge::sensor
