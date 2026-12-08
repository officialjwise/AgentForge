#include "agentforge/sensor/normalized_event.hpp"

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "agentforge/sensor/address_scope.hpp"
#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/kernel_names.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "json_text.hpp"

namespace agentforge::sensor {
namespace {

// The workload block of every event contract: the 1.1 fields (id, resolution_method) and the
// Phase 1D attribution details (process 1.2, file and network 1.1). Every member is written;
// null means unknown.
void write_workload(detail::JsonObjectWriter& record, const WorkloadIdentity& workload) {
  detail::JsonObjectWriter writer(record.key("workload"));
  writer.optional_string("id", workload.workload_id);
  writer.string("resolution_method", to_string(workload.method));
  writer.string("attribution_method", to_string(workload.attribution));
  writer.string("confidence", to_string(workload.confidence));
  if (workload.workload_class.has_value()) {
    writer.string("workload_class", to_string(*workload.workload_class));
  } else {
    writer.null("workload_class");
  }
  writer.optional_string("workspace_id", workload.workspace_id);
  writer.optional_string("run_id", workload.run_id);
  writer.optional_string("container_id", workload.container_id);
  writer.finish();
}

void write_loss(detail::JsonObjectWriter& record, const LossByStage& loss) {
  detail::JsonObjectWriter writer(record.key("loss"));
  writer.optional_decimal("kernel", loss.kernel);
  writer.decimal("staging", loss.staging);
  writer.decimal("pipeline", loss.pipeline);
  writer.optional_decimal("spool", loss.spool);
  writer.optional_decimal("transport", loss.transport);
  writer.finish();
}

// Lifecycle event contract 1.0: the stream identity, then one member per type-specific part
// (null when it does not apply to the type).
std::string lifecycle_json_line(const NormalizedEvent& normalized,
                                const LifecycleDetail& lifecycle) {
  const ProcessEventV1& event = normalized.event;
  std::string out;
  out.reserve(512);
  detail::JsonObjectWriter record(out);
  record.string("schema", kLifecycleEventSchemaId);
  record.string("schema_version", kLifecycleEventSchemaVersion);
  record.string("lifecycle_type", to_string(lifecycle.type));
  record.string("source_kind", to_string(event.source_kind));
  record.string("collector_id", event.collector_id);
  record.string("boot_id", event.boot_id.to_string());
  record.decimal("stream_epoch", event.stream_epoch);
  record.decimal("sequence", event.sequence);
  record.decimal("monotonic_ns", event.monotonic_ns);
  record.optional_string("observed_time_utc", event.observed_time_utc);
  record.optional_string("config_version", normalized.config_version);
  if (lifecycle.build.has_value()) {
    detail::JsonObjectWriter build(record.key("build"));
    build.optional_string("binary_digest", lifecycle.build->binary_digest);
    build.optional_string("kernel_release", lifecycle.build->kernel_release);
    build.optional_string("architecture", lifecycle.build->architecture);
    build.finish();
  } else {
    record.null("build");
  }
  if (lifecycle.hooks.has_value()) {
    std::string& hooks = record.key("hooks");
    hooks.push_back('[');
    for (std::size_t index = 0; index < lifecycle.hooks->size(); ++index) {
      if (index > 0) {
        hooks.push_back(',');
      }
      const HookReport& report = (*lifecycle.hooks)[index];
      detail::JsonObjectWriter hook(hooks);
      hook.string("name", report.name);
      hook.string("status", to_string(report.status));
      hook.string("detail", report.detail);
      hook.finish();
    }
    hooks.push_back(']');
  } else {
    record.null("hooks");
  }
  if (lifecycle.hook_change.has_value()) {
    detail::JsonObjectWriter change(record.key("hook_change"));
    change.string("hook", lifecycle.hook_change->hook);
    change.string("previous_status", to_string(lifecycle.hook_change->previous));
    change.string("status", to_string(lifecycle.hook_change->status));
    change.finish();
  } else {
    record.null("hook_change");
  }
  if (lifecycle.loss_marker.has_value()) {
    const LossMarker& marker = *lifecycle.loss_marker;
    detail::JsonObjectWriter writer(record.key("loss_marker"));
    writer.string("stage", to_string(marker.stage));
    writer.optional_decimal("from_sequence", marker.from_sequence);
    writer.optional_decimal("to_sequence", marker.to_sequence);
    writer.optional_decimal("count", marker.count);
    writer.string("reason", marker.reason);
    writer.finish();
  } else {
    record.null("loss_marker");
  }
  if (lifecycle.loss.has_value()) {
    write_loss(record, *lifecycle.loss);
  } else {
    record.null("loss");
  }
  record.optional_decimal("uptime_ns", lifecycle.uptime_ns);
  record.finish();
  return out;
}

// The identity block the file and network contracts share with the process contract.
void write_identity(detail::JsonObjectWriter& record, const NormalizedEvent& normalized,
                    std::string_view schema, std::string_view version, std::uint32_t tid) {
  const ProcessEventV1& event = normalized.event;
  record.string("schema", schema);
  record.string("schema_version", version);
  record.string("source_kind", to_string(event.source_kind));
  record.string("collector_id", event.collector_id);
  record.string("boot_id", event.boot_id.to_string());
  record.decimal("stream_epoch", event.stream_epoch);
  record.decimal("sequence", event.sequence);
  record.decimal("monotonic_ns", event.monotonic_ns);
  record.optional_string("observed_time_utc", event.observed_time_utc);
  {
    detail::JsonObjectWriter process(record.key("process"));
    process.integer("pid", event.process.pid);
    process.decimal("start_time_ns", event.process.start_time_ns);
    process.integer("uid", event.process.uid);
    process.optional_string("comm", event.process.comm);
    process.finish();
  }
  record.integer("tid", tid);
  record.optional_decimal("cgroup_id", event.cgroup_id);
  record.optional_string("synthetic_workload_id", event.synthetic_workload_id);
  write_workload(record, normalized.workload);
  record.optional_string("config_version", normalized.config_version);
  record.optional_decimal("time_uncertainty_ns", normalized.time_uncertainty_ns);
}

void write_dirfd(detail::JsonObjectWriter& record, std::string_view name, std::int32_t dirfd) {
  detail::JsonObjectWriter writer(record.key(name));
  if (dirfd == AF_RAW_DIRFD_CWD) {
    writer.string("kind", "cwd");
    writer.null("fd");
  } else {
    writer.string("kind", "descriptor");
    writer.integer("fd", dirfd);
  }
  writer.finish();
}

void write_names(std::string& out, const std::vector<std::string>& names) {
  out.push_back('[');
  for (std::size_t index = 0; index < names.size(); ++index) {
    if (index > 0) {
      out.push_back(',');
    }
    detail::append_json_string(out, names[index]);
  }
  out.push_back(']');
}

std::string file_json_line(const NormalizedEvent& normalized, const FileDetail& file) {
  std::string out;
  out.reserve(1024);
  detail::JsonObjectWriter record(out);
  write_identity(record, normalized, kFileEventSchemaId, kFileEventSchemaVersion, file.tid);
  record.string("operation", wire::to_string(file.operation));
  write_dirfd(record, "dirfd", file.dirfd);
  record.optional_string("path", file.path.text);
  record.boolean("path_truncated", file.path.truncated);
  record.string("path_redaction", to_string(file.path.redaction));
  record.string("path_resolution", kPathResolutionUnresolved);
  if (file.new_dirfd.has_value()) {
    write_dirfd(record, "new_dirfd", *file.new_dirfd);
  } else {
    record.null("new_dirfd");
  }
  if (file.new_path.has_value()) {
    record.optional_string("new_path", file.new_path->text);
    record.boolean("new_path_truncated", file.new_path->truncated);
    record.string("new_path_redaction", to_string(file.new_path->redaction));
  } else {
    record.null("new_path");
    record.null("new_path_truncated");
    record.null("new_path_redaction");
  }
  if (file.flags.has_value()) {
    detail::JsonObjectWriter flags(record.key("flags"));
    flags.decimal("raw", *file.flags);
    std::vector<std::string> names;
    switch (file.operation) {
      case wire::FileOperation::open:
        flags.string("abi", abi_name(file.abi));
        names = open_flag_names(*file.flags, file.abi);
        break;
      case wire::FileOperation::unlink:
        flags.null("abi");
        names = unlink_flag_names(*file.flags);
        break;
      case wire::FileOperation::rename:
        flags.null("abi");
        names = rename_flag_names(*file.flags);
        break;
    }
    write_names(flags.key("names"), names);
    flags.finish();
  } else {
    record.null("flags");
  }
  if (file.mode.has_value()) {
    record.integer("mode", *file.mode);
  } else {
    record.null("mode");
  }
  if (file.error_number == 0) {
    record.string("result", "ok");
    record.null("errno");
  } else {
    record.string("result", errno_name(file.error_number));
    record.integer("errno", file.error_number);
  }
  record.string("redaction_policy_version", file.redaction_policy_version);
  record.finish();
  return out;
}

void optional_port(detail::JsonObjectWriter& record, std::string_view name,
                   const std::optional<std::uint16_t>& port) {
  if (port.has_value()) {
    record.integer(name, *port);
  } else {
    record.null(name);
  }
}

std::string network_json_line(const NormalizedEvent& normalized, const NetworkDetail& network) {
  std::string out;
  out.reserve(896);
  detail::JsonObjectWriter record(out);
  write_identity(record, normalized, kNetworkEventSchemaId, kNetworkEventSchemaVersion,
                 network.tid);
  record.string("operation", wire::to_string(network.operation));
  record.string("family", network.family == AF_RAW_FAMILY_IPV6 ? "ipv6" : "ipv4");
  record.string("protocol", "tcp");
  // Phase 1C tracks a socket from the connect call of an in-scope process only.
  record.string("direction", "outbound");
  record.optional_string("src_addr", network.src_addr);
  optional_port(record, "src_port", network.src_port);
  record.optional_string("dst_addr", network.dst_addr);
  optional_port(record, "dst_port", network.dst_port);
  record.string("old_state", tcp_state_name(network.old_state));
  record.string("new_state", tcp_state_name(network.new_state));
  record.string("addr_scope", to_string(network.addr_scope));
  record.string("attribution", attribution_name(network.attribution));
  record.optional_decimal("socket_cookie", network.socket_cookie);
  record.finish();
  return out;
}

}  // namespace

std::string to_json_line(const NormalizedEvent& normalized) {
  if (const auto* file = std::get_if<FileDetail>(&normalized.detail)) {
    return file_json_line(normalized, *file);
  }
  if (const auto* network = std::get_if<NetworkDetail>(&normalized.detail)) {
    return network_json_line(normalized, *network);
  }
  if (const auto* lifecycle = std::get_if<LifecycleDetail>(&normalized.detail)) {
    return lifecycle_json_line(normalized, *lifecycle);
  }
  const ProcessEventV1& event = normalized.event;
  std::string out;
  out.reserve(640);
  detail::JsonObjectWriter record(out);
  record.string("schema", kProcessEventSchemaId);
  record.string("schema_version",
                "1." + std::to_string(event.schema_minor == 0 ? 1U : event.schema_minor));
  record.string("event_type", to_string(event.event_type));
  record.string("source_kind", to_string(event.source_kind));
  record.string("collector_id", event.collector_id);
  record.string("boot_id", event.boot_id.to_string());
  record.decimal("stream_epoch", event.stream_epoch);
  record.decimal("sequence", event.sequence);
  record.decimal("monotonic_ns", event.monotonic_ns);
  record.optional_string("observed_time_utc", event.observed_time_utc);
  {
    detail::JsonObjectWriter process(record.key("process"));
    process.integer("pid", event.process.pid);
    process.decimal("start_time_ns", event.process.start_time_ns);
    process.integer("uid", event.process.uid);
    process.optional_string("comm", event.process.comm);
    process.finish();
  }
  if (event.parent.has_value()) {
    detail::JsonObjectWriter parent(record.key("parent"));
    parent.integer("pid", event.parent->pid);
    parent.decimal("start_time_ns", event.parent->start_time_ns);
    parent.finish();
  } else {
    record.null("parent");
  }
  record.optional_decimal("cgroup_id", event.cgroup_id);
  if (event.exit_code.has_value()) {
    record.integer("exit_code", *event.exit_code);
  } else {
    record.null("exit_code");
  }
  record.optional_string("synthetic_workload_id", event.synthetic_workload_id);
  write_workload(record, normalized.workload);
  record.optional_string("config_version", normalized.config_version);
  record.optional_decimal("time_uncertainty_ns", normalized.time_uncertainty_ns);
  record.finish();
  return out;
}

}  // namespace agentforge::sensor
