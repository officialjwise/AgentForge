#include "lab_check.hpp"

#include <algorithm>
#include <charconv>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

namespace agentforge::sensor::lab {
namespace {

using json = nlohmann::json;

template <typename Integer>
std::optional<Integer> to_integer(std::string_view text) {
  Integer value{};
  const char* end = text.data() + text.size();
  const auto [pointer, error] = std::from_chars(text.data(), end, value);
  if (text.empty() || error != std::errc{} || pointer != end) {
    return std::nullopt;
  }
  return value;
}

std::optional<std::uint64_t> decimal_field(const json& object, std::string_view key) {
  const auto found = object.find(key);
  if (found == object.end() || !found->is_string()) {
    return std::nullopt;
  }
  return to_integer<std::uint64_t>(found->get<std::string>());
}

std::vector<std::string_view> lines_of(std::string_view text) {
  std::vector<std::string_view> lines;
  while (!text.empty()) {
    const std::size_t end = text.find('\n');
    const std::string_view line = text.substr(0, end);
    if (!line.empty()) {
      lines.push_back(line);
    }
    text = end == std::string_view::npos ? std::string_view{} : text.substr(end + 1);
  }
  return lines;
}

struct ParentRef {
  std::uint32_t pid{0};
  std::uint64_t start_time_ns{0};
};

struct Event {
  std::string schema_version;
  std::string event_type;
  std::string source_kind;
  std::string collector_id;
  std::string boot_id;
  std::uint64_t sequence{0};
  std::uint64_t monotonic_ns{0};
  std::uint32_t pid{0};
  std::uint64_t start_time_ns{0};
  std::uint32_t uid{0};
  std::optional<std::string> comm;
  std::optional<ParentRef> parent;
  std::optional<std::uint64_t> cgroup_id;
  std::optional<std::int32_t> exit_code;
};

std::optional<Event> parse_event(std::string_view line) {
  try {
    const json record = json::parse(line);
    Event event;
    event.schema_version = record.at("schema_version").get<std::string>();
    event.event_type = record.at("event_type").get<std::string>();
    event.source_kind = record.at("source_kind").get<std::string>();
    event.collector_id = record.at("collector_id").get<std::string>();
    event.boot_id = record.at("boot_id").get<std::string>();
    const auto sequence = decimal_field(record, "sequence");
    const auto monotonic = decimal_field(record, "monotonic_ns");
    const json& process = record.at("process");
    const auto start = decimal_field(process, "start_time_ns");
    if (!sequence || !monotonic || !start) {
      return std::nullopt;
    }
    event.sequence = *sequence;
    event.monotonic_ns = *monotonic;
    event.start_time_ns = *start;
    event.pid = process.at("pid").get<std::uint32_t>();
    event.uid = process.at("uid").get<std::uint32_t>();
    if (process.at("comm").is_string()) {
      event.comm = process.at("comm").get<std::string>();
    }
    if (const json& parent = record.at("parent"); parent.is_object()) {
      const auto parent_start = decimal_field(parent, "start_time_ns");
      if (!parent_start) {
        return std::nullopt;
      }
      event.parent = ParentRef{parent.at("pid").get<std::uint32_t>(), *parent_start};
    }
    if (record.at("cgroup_id").is_string()) {
      event.cgroup_id = decimal_field(record, "cgroup_id");
    }
    if (record.at("exit_code").is_number_integer()) {
      event.exit_code = record.at("exit_code").get<std::int32_t>();
    }
    return event;
  } catch (const std::exception&) {
    return std::nullopt;
  }
}

class Checker {
 public:
  void expect(bool condition, const std::string& name, const std::string& detail = {}) {
    if (condition) {
      result_.passed.push_back(name);
    } else {
      result_.failed.push_back(detail.empty() ? name : name + ": " + detail);
    }
  }
  [[nodiscard]] LabCheckResult result() const { return result_; }

 private:
  LabCheckResult result_;
};

std::string join(const std::vector<std::string>& values) {
  std::string text;
  for (const auto& value : values) {
    text += (text.empty() ? "" : ",") + value;
  }
  return text;
}

bool hook_status(const json& summary, std::string_view name, std::string_view status) {
  const auto hooks = summary.find("hooks");
  if (hooks == summary.end() || !hooks->is_array()) {
    return false;
  }
  return std::any_of(hooks->begin(), hooks->end(), [&](const json& hook) {
    return hook.value("name", "") == name && hook.value("status", "") == status;
  });
}

bool probe_hook_failed(const json& summary, std::string_view role) {
  const auto hooks = summary.find("hooks");
  if (hooks == summary.end() || !hooks->is_array()) {
    return false;
  }
  return std::any_of(hooks->begin(), hooks->end(), [&](const json& hook) {
    return hook.value("status", "") == "failed" &&
           hook.value("detail", "").find(std::string{role} + " test probe") != std::string::npos;
  });
}

std::optional<std::int32_t> exited_code(std::int32_t raw) {
  const auto status = static_cast<std::uint32_t>(raw);
  if ((status & 0x7fU) != 0) {
    return std::nullopt;
  }
  return static_cast<std::int32_t>((status >> 8U) & 0xffU);
}

void check_privacy(Checker& check, const LabInputs& inputs) {
  bool clean = true;
  std::string where;
  for (const auto& marker : inputs.forbidden_markers) {
    for (const auto& [name, text] : inputs.scanned) {
      if (!marker.empty() && text.find(marker) != std::string::npos) {
        clean = false;
        where += (where.empty() ? "" : ", ") + name;
      }
    }
  }
  check.expect(!inputs.forbidden_markers.empty(), "privacy markers were supplied");
  check.expect(clean, "no argv or environment marker in any output", "found in " + where);
}

void check_health(Checker& check, const LabInputs& inputs, bool expect_degraded_source_loss,
                  bool expect_failed_state) {
  const auto lines = lines_of(inputs.health_text);
  bool all_valid = !lines.empty();
  bool any_kernel_counters = false;
  bool any_source_loss = false;
  bool any_failed = false;
  for (const auto line : lines) {
    try {
      const json snapshot = json::parse(line);
      all_valid = all_valid && snapshot.value("schema_version", "") == "1.1" &&
                  snapshot.value("source_kind", "") == "live_kernel";
      any_kernel_counters = any_kernel_counters || snapshot.at("kernel_counters").is_object();
      any_failed = any_failed || snapshot.value("state", "") == "failed";
      for (const auto& reason : snapshot.at("degraded_reasons")) {
        any_source_loss = any_source_loss || (snapshot.value("state", "") == "degraded" &&
                                              reason.get<std::string>() == "source_loss");
      }
    } catch (const std::exception&) {
      all_valid = false;
    }
  }
  check.expect(all_valid, "health lines are contract 1.1 and labeled live_kernel");
  if (expect_failed_state) {
    check.expect(any_failed, "health reports the failed start");
  } else {
    check.expect(any_kernel_counters, "health carries kernel counters");
  }
  if (expect_degraded_source_loss) {
    check.expect(any_source_loss, "health shows degraded with source_loss during the overflow");
  }
}

}  // namespace

std::string decode_wait_status(std::int32_t raw) {
  const auto status = static_cast<std::uint32_t>(raw);
  if ((status & 0x7fU) == 0) {
    return "exited(" + std::to_string((status >> 8U) & 0xffU) + ")";
  }
  return "signaled(" + std::to_string(status & 0x7fU) + ")";
}

std::optional<LabMode> parse_mode(std::string_view text) noexcept {
  if (text == "smoke") {
    return LabMode::smoke;
  }
  if (text == "overflow") {
    return LabMode::overflow;
  }
  if (text == "signal") {
    return LabMode::signal;
  }
  if (text == "attach-optional") {
    return LabMode::attach_optional;
  }
  if (text == "attach-required") {
    return LabMode::attach_required;
  }
  return std::nullopt;
}

Result<LabManifest> parse_manifest(std::string_view text) {
  LabManifest manifest;
  bool have_workload = false;
  bool have_uid = false;
  bool have_cgroup = false;
  for (const auto line : lines_of(text)) {
    const std::size_t equals = line.find('=');
    if (equals == std::string_view::npos) {
      return fail<LabManifest>(ErrorCode::invalid_record, "manifest line without '='");
    }
    const std::string_view key = line.substr(0, equals);
    const std::string_view value = line.substr(equals + 1);
    const auto pid = to_integer<std::uint32_t>(value);
    const auto id = to_integer<std::uint64_t>(value);
    auto bad = [&] {
      return fail<LabManifest>(ErrorCode::invalid_record,
                               "malformed manifest value for " + std::string{key});
    };
    if (key == "workload_pid") {
      if (!pid || *pid == 0) {
        return bad();
      }
      manifest.workload_pid = *pid;
      have_workload = true;
    } else if (key == "uid") {
      if (!pid) {
        return bad();
      }
      manifest.uid = *pid;
      have_uid = true;
    } else if (key == "workload_cgroup_id") {
      if (!id || *id == 0) {
        return bad();
      }
      manifest.workload_cgroup_id = *id;
      have_cgroup = true;
    } else if (key == "true_pid") {
      if (!pid || *pid == 0) {
        return bad();
      }
      manifest.true_pids.push_back(*pid);
    } else if (key == "exit_child_pid") {
      if (!pid || *pid == 0) {
        return bad();
      }
      manifest.exit_child_pid = *pid;
    } else if (key == "nested_pid") {
      if (!pid || *pid == 0) {
        return bad();
      }
      manifest.nested_pid = *pid;
    } else if (key == "control_pid") {
      if (!pid || *pid == 0) {
        return bad();
      }
      manifest.control_pids.push_back(*pid);
    } else if (key == "control_cgroup_id") {
      if (!id || *id == 0) {
        return bad();
      }
      manifest.control_cgroup_id = *id;
    } else if (key == "done") {
      if (value != "1") {
        return bad();
      }
      manifest.done = true;
    } else {
      return fail<LabManifest>(ErrorCode::invalid_record,
                               "unknown manifest key " + std::string{key});
    }
  }
  if (!have_workload || !have_uid || !have_cgroup) {
    return fail<LabManifest>(ErrorCode::invalid_record,
                             "manifest needs workload_pid, uid and workload_cgroup_id");
  }
  return Result<LabManifest>::success(manifest);
}

Result<LabExpectations> parse_expectations(std::string_view text) {
  try {
    const json document = json::parse(text);
    if (document.at("schema").get<std::string>() != "agentforge.sensor.lab_expectations" ||
        document.at("schema_version").get<std::string>() != "1.0") {
      return fail<LabExpectations>(ErrorCode::invalid_record, "not lab expectations 1.0");
    }
    LabExpectations expectations;
    expectations.true_runs = document.at("true_runs").get<std::uint32_t>();
    expectations.exit_child_status = document.at("exit_child_status").get<std::int32_t>();
    expectations.nested_status = document.at("nested_status").get<std::int32_t>();
    expectations.true_comm = document.at("true_comm").get<std::string>();
    expectations.shell_comm = document.at("shell_comm").get<std::string>();
    expectations.effective_capabilities =
        document.at("effective_capabilities").get<std::vector<std::string>>();
    if (expectations.true_runs == 0 || expectations.true_runs > 1000) {
      return fail<LabExpectations>(ErrorCode::invalid_record, "true_runs must be 1 to 1000");
    }
    return Result<LabExpectations>::success(std::move(expectations));
  } catch (const std::exception& error) {
    return fail<LabExpectations>(ErrorCode::invalid_record,
                                 std::string{"invalid expectations: "} + error.what());
  }
}

LabCheckResult check_lab_run(const LabInputs& inputs) {
  Checker check;
  json summary;
  try {
    summary = json::parse(inputs.summary_text);
  } catch (const std::exception&) {
    check.expect(false, "summary is JSON");
    return check.result();
  }
  check.expect(summary.value("schema", "") == "agentforge.sensor.lab_smoke_summary",
               "summary schema");
  const auto descriptors = summary.find("bpf_descriptors_after_stop");
  check.expect(descriptors != summary.end() && descriptors->is_number_unsigned() &&
                   descriptors->get<std::uint64_t>() == 0,
               "no BPF descriptor left in the loader after stop");
  check_privacy(check, inputs);

  // Events.
  std::vector<Event> events;
  bool events_parse = true;
  for (const auto line : lines_of(inputs.events_text)) {
    if (auto event = parse_event(line); event.has_value()) {
      events.push_back(std::move(*event));
    } else {
      events_parse = false;
    }
  }

  if (inputs.mode == LabMode::attach_required) {
    check.expect(summary.value("result", "") == "start_failed",
                 "a required hook failure fails the start closed");
    check.expect(probe_hook_failed(summary, "required"), "the failed required hook is reported");
    check.expect(inputs.events_text.empty() && events.empty(),
                 "no event at all after a failed start (no synthetic substitution)");
    check_health(check, inputs, false, true);
    return check.result();
  }

  check.expect(summary.value("result", "") == "completed", "run completed",
               summary.value("result", "?"));
  check.expect(summary.value("source_kind", "") == "live_kernel", "source is live_kernel");
  check.expect(hook_status(summary, "tp_btf/sched_process_exec", "attached") &&
                   hook_status(summary, "tp_btf/sched_process_exit", "attached"),
               "both process hooks attached");
  const auto effective = summary.value("effective_capabilities", std::vector<std::string>{});
  check.expect(effective == inputs.expectations.effective_capabilities,
               "loader effective capabilities are exactly the documented set",
               "got [" + join(effective) + "]");
  const json reconciliation = summary.value("reconciliation", json::object());
  check.expect(reconciliation.value("kernel", false),
               "kernel counters reconcile (seen = filtered + thread_exits_ignored + emitted + "
               "rb_reserve_failed)");
  check.expect(reconciliation.value("kernel_to_userspace", false),
               "kernel to userspace reconciles (emitted = received + malformed + "
               "undelivered_at_stop)");
  check.expect(reconciliation.value("pipeline", false), "pipeline stage counters reconcile");

  const json kernel = summary.value("kernel_counters", json());
  const auto rb_failed =
      kernel.is_object() ? decimal_field(kernel, "rb_reserve_failed") : std::nullopt;
  const auto emitted = kernel.is_object() ? decimal_field(kernel, "emitted") : std::nullopt;
  const auto filtered = kernel.is_object() ? decimal_field(kernel, "filtered") : std::nullopt;
  const auto read_errors = kernel.is_object() ? decimal_field(kernel, "read_errors") : std::nullopt;
  const auto gaps = decimal_field(summary, "kernel_seq_gaps");
  const auto undelivered = decimal_field(summary, "undelivered_at_stop");
  check.expect(rb_failed && emitted && filtered && read_errors && gaps && undelivered,
               "summary carries kernel counters");
  if (!(rb_failed && emitted && filtered && read_errors && gaps && undelivered)) {
    return check.result();
  }
  check.expect(*read_errors == 0, "no kernel read errors", std::to_string(*read_errors));

  // Every delivered event.
  const std::string boot = summary.value("boot_id", "");
  std::set<std::uint64_t> allowlist;
  for (const auto& id : summary.value("cgroup_allowlist", std::vector<std::string>{})) {
    if (const auto value = to_integer<std::uint64_t>(id)) {
      allowlist.insert(*value);
    }
  }
  check.expect(events_parse && !events.empty(), "events parse and at least one was observed");
  bool labels = true;
  bool contiguous = true;
  bool scoped = true;
  bool same_boot = boot.size() == 36 && boot != "00000000-0000-0000-0000-000000000000";
  for (std::size_t index = 0; index < events.size(); ++index) {
    const Event& event = events[index];
    labels = labels && event.source_kind == "live_kernel" && event.schema_version == "1.1" &&
             event.collector_id == summary.value("collector_id", "");
    contiguous = contiguous && event.sequence == index + 1;
    scoped = scoped && event.cgroup_id.has_value() && allowlist.contains(*event.cgroup_id);
    same_boot = same_boot && event.boot_id == boot;
  }
  check.expect(labels, "every event is a contract 1.1 live_kernel record of this collector");
  check.expect(contiguous, "sequence numbers run 1..n without gaps");
  check.expect(scoped, "every event is in an allowlisted cgroup");
  check.expect(same_boot, "every event carries the run's non-zero boot ID");

  if (inputs.mode == LabMode::overflow) {
    check.expect(*rb_failed > 0, "the overflow run lost records at the ring buffer (counted)");
    check.expect(*gaps <= *rb_failed,
                 "kernel_seq gaps never exceed the counted reservation failures");
    const json source = summary.value("source_counters", json::object());
    const auto dropped = decimal_field(source, "dropped_at_source");
    check.expect(dropped && *dropped == *rb_failed + *undelivered,
                 "dropped_at_source = rb_reserve_failed + undelivered_at_stop");
    check_health(check, inputs, true, false);
    return check.result();
  }
  check.expect(*rb_failed == 0 && *gaps == 0, "no ring buffer loss",
               "rb_reserve_failed=" + std::to_string(*rb_failed));
  check.expect(*undelivered == 0, "nothing left undelivered at stop", std::to_string(*undelivered));
  check.expect(*emitted == events.size(), "every emitted record became an event",
               std::to_string(*emitted) + " emitted, " + std::to_string(events.size()) + " events");

  if (inputs.mode == LabMode::signal) {
    check.expect(summary.value("stop_reason", "") == "SIGTERM", "stopped by SIGTERM");
    check_health(check, inputs, false, false);
    return check.result();
  }

  // smoke and attach_optional: the complete expected event set.
  if (inputs.mode == LabMode::attach_optional) {
    check.expect(probe_hook_failed(summary, "optional"), "the failed optional hook is reported");
    const auto reasons = summary.value("degraded_reasons", std::vector<std::string>{});
    check.expect(std::find(reasons.begin(), reasons.end(), "hook_unavailable") != reasons.end(),
                 "an optional hook failure degrades the sensor (hook_unavailable)");
  }
  check.expect(inputs.manifest.has_value() && inputs.manifest->done, "workload manifest complete");
  if (!inputs.manifest.has_value()) {
    return check.result();
  }
  const LabManifest& manifest = *inputs.manifest;
  const LabExpectations& expect = inputs.expectations;
  check.expect(manifest.true_pids.size() == expect.true_runs, "workload ran the expected children");
  check.expect(allowlist == std::set<std::uint64_t>{manifest.workload_cgroup_id},
               "the allowlist is exactly the workload's cgroup");
  check.expect(*filtered > 0, "out-of-scope activity was filtered in the kernel");

  bool uid_ok = true;
  for (const auto& event : events) {
    uid_ok = uid_ok && event.uid == manifest.uid && event.cgroup_id == manifest.workload_cgroup_id;
  }
  check.expect(uid_ok, "every event has the workload's UID and cgroup");

  auto find = [&](std::string_view type, std::uint32_t pid) {
    std::vector<const Event*> found;
    for (const auto& event : events) {
      if (event.event_type == type && event.pid == pid) {
        found.push_back(&event);
      }
    }
    return found;
  };

  const auto workload_exits = find("process_exit", manifest.workload_pid);
  const bool workload_ok = workload_exits.size() == 1 && workload_exits[0]->exit_code.has_value() &&
                           exited_code(*workload_exits[0]->exit_code) == 0;
  check.expect(workload_ok, "the workload's own exit is observed with status 0");
  if (!workload_ok) {
    return check.result();
  }
  const ParentRef workload{manifest.workload_pid, workload_exits[0]->start_time_ns};

  // A child that the workload started: one exec, one exit, the same process key.
  auto child_ok = [&](std::uint32_t pid, const ParentRef& parent, const std::string& comm,
                      std::int32_t status) -> std::optional<ParentRef> {
    const auto execs = find("process_exec", pid);
    const auto exits = find("process_exit", pid);
    if (execs.size() != 1 || exits.size() != 1) {
      return std::nullopt;
    }
    const Event& exec = *execs[0];
    const Event& exit = *exits[0];
    const bool ok =
        exec.comm == comm && exec.parent.has_value() && exec.parent->pid == parent.pid &&
        exec.parent->start_time_ns == parent.start_time_ns &&
        exit.start_time_ns == exec.start_time_ns && exec.start_time_ns <= exec.monotonic_ns &&
        exec.monotonic_ns <= exit.monotonic_ns && exec.sequence < exit.sequence &&
        exit.exit_code.has_value() && exited_code(*exit.exit_code) == status &&
        !exec.exit_code.has_value();
    if (!ok) {
      return std::nullopt;
    }
    return ParentRef{pid, exec.start_time_ns};
  };

  std::size_t true_ok = 0;
  for (const auto pid : manifest.true_pids) {
    true_ok += child_ok(pid, workload, expect.true_comm, 0).has_value() ? 1U : 0U;
  }
  check.expect(true_ok == manifest.true_pids.size(),
               "each " + expect.true_comm +
                   " child: exec and exit with matching PID, parent, "
                   "start time, comm and status 0",
               std::to_string(true_ok) + " of " + std::to_string(manifest.true_pids.size()));
  check.expect(
      manifest.exit_child_pid.has_value() &&
          child_ok(*manifest.exit_child_pid, workload, expect.shell_comm, expect.exit_child_status)
              .has_value(),
      "the exit-code child is observed with status " + std::to_string(expect.exit_child_status));
  std::optional<ParentRef> nested;
  if (manifest.nested_pid.has_value()) {
    nested = child_ok(*manifest.nested_pid, workload, expect.shell_comm, expect.nested_status);
  }
  check.expect(nested.has_value(),
               "the nested shell is observed with status " + std::to_string(expect.nested_status));
  std::size_t grandchildren = 0;
  if (nested.has_value()) {
    for (const auto& event : events) {
      if (event.event_type == "process_exec" && event.parent.has_value() &&
          event.parent->pid == nested->pid &&
          event.parent->start_time_ns == nested->start_time_ns) {
        grandchildren += child_ok(event.pid, *nested, expect.true_comm, 0).has_value() ? 1U : 0U;
      }
    }
  }
  check.expect(grandchildren == 1, "the nested grandchild links to the nested shell's process key");

  const std::size_t expected_total = 2 * static_cast<std::size_t>(expect.true_runs) + 7;
  check.expect(
      events.size() == expected_total, "exactly the expected events, nothing incidental",
      std::to_string(events.size()) + " events, expected " + std::to_string(expected_total));

  bool control_absent = true;
  for (const auto& event : events) {
    control_absent =
        control_absent &&
        std::find(manifest.control_pids.begin(), manifest.control_pids.end(), event.pid) ==
            manifest.control_pids.end() &&
        (!manifest.control_cgroup_id.has_value() || event.cgroup_id != manifest.control_cgroup_id);
  }
  check.expect(!manifest.control_pids.empty(), "the control workload ran");
  check.expect(control_absent, "no event from the control workload outside the allowlist");
  check_health(check, inputs, false, false);
  return check.result();
}

}  // namespace agentforge::sensor::lab
