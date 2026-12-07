#include "agentforge/sensor/normalized_event.hpp"

#include <string>

#include "agentforge/sensor/event.hpp"
#include "json_text.hpp"

namespace agentforge::sensor {

std::string to_json_line(const NormalizedEvent& normalized) {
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
  {
    detail::JsonObjectWriter workload(record.key("workload"));
    workload.optional_string("id", normalized.workload.workload_id);
    workload.string("resolution_method", to_string(normalized.workload.method));
    workload.finish();
  }
  record.optional_string("config_version", normalized.config_version);
  record.optional_decimal("time_uncertainty_ns", normalized.time_uncertainty_ns);
  record.finish();
  return out;
}

}  // namespace agentforge::sensor
