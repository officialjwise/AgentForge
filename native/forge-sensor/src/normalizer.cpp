#include "agentforge/sensor/normalizer.hpp"

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/workload_resolver.hpp"

namespace agentforge::sensor {

bool is_valid_utf8(std::string_view text) noexcept {
  std::size_t index = 0;
  while (index < text.size()) {
    const auto lead = static_cast<unsigned char>(text[index]);
    std::size_t length = 0;
    std::uint32_t minimum = 0;
    std::uint32_t code_point = 0;
    if (lead < 0x80U) {
      ++index;
      continue;
    }
    if ((lead & 0xE0U) == 0xC0U) {
      length = 2;
      minimum = 0x80;
      code_point = lead & 0x1FU;
    } else if ((lead & 0xF0U) == 0xE0U) {
      length = 3;
      minimum = 0x800;
      code_point = lead & 0x0FU;
    } else if ((lead & 0xF8U) == 0xF0U) {
      length = 4;
      minimum = 0x10000;
      code_point = lead & 0x07U;
    } else {
      return false;
    }
    if (text.size() - index < length) {
      return false;
    }
    for (std::size_t offset = 1; offset < length; ++offset) {
      const auto continuation = static_cast<unsigned char>(text[index + offset]);
      if ((continuation & 0xC0U) != 0x80U) {
        return false;
      }
      code_point = (code_point << 6U) | (continuation & 0x3FU);
    }
    if (code_point < minimum || code_point > 0x10FFFFU ||
        (code_point >= 0xD800U && code_point <= 0xDFFFU)) {
      return false;
    }
    index += length;
  }
  return true;
}

StaticWorkloadResolver::StaticWorkloadResolver(
    const std::vector<WorkloadMapping>& mappings,
    std::optional<std::vector<CgroupId>> cgroup_allowlist) {
  for (const auto& mapping : mappings) {
    mappings_.emplace(mapping.cgroup, mapping);
  }
  if (cgroup_allowlist.has_value()) {
    allowlist_.emplace(cgroup_allowlist->begin(), cgroup_allowlist->end());
  }
}

Result<WorkloadIdentity> StaticWorkloadResolver::resolve(const ProcessKey& /*process*/,
                                                         std::optional<CgroupId> cgroup) {
  if (allowlist_.has_value() && (!cgroup.has_value() || !allowlist_->contains(*cgroup))) {
    return fail<WorkloadIdentity>(ErrorCode::out_of_scope, "cgroup is not in the allowlist");
  }
  if (!cgroup.has_value()) {
    return Result<WorkloadIdentity>::success(WorkloadIdentity::unknown());
  }
  const auto found = mappings_.find(*cgroup);
  if (found == mappings_.end()) {
    return Result<WorkloadIdentity>::success(WorkloadIdentity::unknown());
  }
  return Result<WorkloadIdentity>::success(WorkloadIdentity{
      found->second.workload_id, ResolutionMethod::static_cgroup_map, found->second.synthetic});
}

ProcessNormalizer::ProcessNormalizer(const Clock& clock, WorkloadResolver& resolver,
                                     std::optional<std::string> config_version) noexcept
    : clock_(clock), resolver_(resolver), config_version_(std::move(config_version)) {}

Result<NormalizedEvent> ProcessNormalizer::normalize(const wire::ParsedEvent& parsed,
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
  event.schema_minor = 1;
  event.event_type = parsed.type;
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
  if (parsed.ppid != 0 && parsed.parent_start_time_ns != 0) {
    event.parent = ProcessRef{parsed.ppid, parsed.parent_start_time_ns};
  }
  if (cgroup.has_value()) {
    event.cgroup_id = cgroup->value;
  }
  if (parsed.type == EventType::process_exit) {
    event.exit_code = parsed.exit_code;
  }
  normalized.workload = std::move(workload).value();
  if (normalized.workload.synthetic) {
    event.synthetic_workload_id = normalized.workload.workload_id;
  }
  normalized.config_version = config_version_;
  normalized.time_uncertainty_ns = clock_.mapping_uncertainty().bound_ns;
  return Result<NormalizedEvent>::success(std::move(normalized));
}

}  // namespace agentforge::sensor
