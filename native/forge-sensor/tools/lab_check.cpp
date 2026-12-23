#include "lab_check.hpp"

#include <algorithm>
#include <array>
#include <charconv>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <map>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "lab_check_internal.hpp"

namespace agentforge::sensor::lab {
namespace {

using detail::allowlist_of;
using detail::Checker;
using detail::decimal_field;
using detail::hook_status;
using detail::join;
using detail::json;
using detail::lines_of;
using detail::to_integer;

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
  /// Empty when the record carries no stream epoch string.
  std::string stream_epoch;
  std::uint64_t sequence{0};
  std::uint64_t monotonic_ns{0};
  std::uint32_t pid{0};
  std::uint64_t start_time_ns{0};
  std::uint32_t uid{0};
  std::optional<std::string> comm;
  std::optional<ParentRef> parent;
  std::optional<std::uint64_t> cgroup_id;
  std::optional<std::int32_t> exit_code;
  /// The workload block (null when the record has none).
  json workload;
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
    if (const auto epoch = record.find("stream_epoch");
        epoch != record.end() && epoch->is_string()) {
      event.stream_epoch = epoch->get<std::string>();
    }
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
    if (const auto workload = record.find("workload"); workload != record.end()) {
      event.workload = *workload;
    }
    return event;
  } catch (const std::exception&) {
    return std::nullopt;
  }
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
      // Health 1.2 (Phase 1C runs) or 1.3 (Phase 1D additions).
      const std::string version = snapshot.value("schema_version", "");
      all_valid = all_valid && (version == "1.2" || version == "1.3") &&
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
  check.expect(all_valid, "health lines are contract 1.2 or 1.3 and labeled live_kernel");
  if (expect_failed_state) {
    check.expect(any_failed, "health reports the failed start");
  } else {
    check.expect(any_kernel_counters, "health carries kernel counters");
  }
  if (expect_degraded_source_loss) {
    check.expect(any_source_loss, "health shows degraded with source_loss during the overflow");
  }
}

// ---- Manifest parsing: one small setter per key. ----

std::optional<std::uint32_t> nonzero_pid(std::string_view value) {
  const auto pid = to_integer<std::uint32_t>(value);
  if (!pid.has_value() || *pid == 0) {
    return std::nullopt;
  }
  return pid;
}

std::optional<std::uint64_t> nonzero_id(std::string_view value) {
  const auto id = to_integer<std::uint64_t>(value);
  if (!id.has_value() || *id == 0) {
    return std::nullopt;
  }
  return id;
}

template <typename Value>
bool assign(const std::optional<Value>& parsed, Value& target) {
  if (!parsed.has_value()) {
    return false;
  }
  target = parsed.value();
  return true;
}

template <typename Value>
bool assign_optional(const std::optional<Value>& parsed, std::optional<Value>& target) {
  if (!parsed.has_value()) {
    return false;
  }
  target = parsed;
  return true;
}

template <typename Value>
bool append(const std::optional<Value>& parsed, std::vector<Value>& target) {
  if (!parsed.has_value()) {
    return false;
  }
  target.push_back(parsed.value());
  return true;
}

using ManifestSetter = bool (*)(LabManifest&, std::string_view);

constexpr std::array<std::pair<std::string_view, ManifestSetter>, 9> kManifestKeys{{
    {"workload_pid",
     [](LabManifest& m, std::string_view v) { return assign(nonzero_pid(v), m.workload_pid); }},
    {"uid", [](LabManifest& m,
               std::string_view v) { return assign(to_integer<std::uint32_t>(v), m.uid); }},
    {"workload_cgroup_id",
     [](LabManifest& m, std::string_view v) {
       return assign(nonzero_id(v), m.workload_cgroup_id);
     }},
    {"true_pid",
     [](LabManifest& m, std::string_view v) { return append(nonzero_pid(v), m.true_pids); }},
    {"exit_child_pid",
     [](LabManifest& m, std::string_view v) {
       return assign_optional(nonzero_pid(v), m.exit_child_pid);
     }},
    {"nested_pid",
     [](LabManifest& m, std::string_view v) {
       return assign_optional(nonzero_pid(v), m.nested_pid);
     }},
    {"control_pid",
     [](LabManifest& m, std::string_view v) { return append(nonzero_pid(v), m.control_pids); }},
    {"control_cgroup_id",
     [](LabManifest& m, std::string_view v) {
       return assign_optional(nonzero_id(v), m.control_cgroup_id);
     }},
    {"done",
     [](LabManifest& m, std::string_view v) {
       m.done = v == "1";
       return m.done;
     }},
}};

// ---- Run checks. ----

/// The kernel and delivery counters of a completed run, all present.
struct KernelView {
  std::uint64_t rb_reserve_failed{0};
  std::uint64_t emitted{0};
  std::uint64_t filtered{0};
  std::uint64_t read_errors{0};
  std::uint64_t seq_gaps{0};
  std::uint64_t undelivered_at_stop{0};
};

std::optional<KernelView> kernel_view(const json& summary) {
  const json kernel = summary.value("kernel_counters", json());
  if (!kernel.is_object()) {
    return std::nullopt;
  }
  const auto rb_failed = decimal_field(kernel, "rb_reserve_failed");
  const auto emitted = decimal_field(kernel, "emitted");
  const auto filtered = decimal_field(kernel, "filtered");
  const auto read_errors = decimal_field(kernel, "read_errors");
  const auto gaps = decimal_field(summary, "kernel_seq_gaps");
  const auto undelivered = decimal_field(summary, "undelivered_at_stop");
  if (!rb_failed || !emitted || !filtered || !read_errors || !gaps || !undelivered) {
    return std::nullopt;
  }
  return KernelView{*rb_failed, *emitted, *filtered, *read_errors, *gaps, *undelivered};
}

std::vector<Event> parse_events(std::string_view text, bool& all_parse) {
  std::vector<Event> events;
  all_parse = true;
  for (const auto line : lines_of(text)) {
    if (auto event = parse_event(line); event.has_value()) {
      events.push_back(std::move(*event));
    } else {
      all_parse = false;
    }
  }
  return events;
}

/// Result, labels, hooks, capabilities and reconciliation of a run that started.
void check_completed_run(Checker& check, const json& summary, const LabInputs& inputs) {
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
  check.expect(reconciliation.value("file_group", false) &&
                   reconciliation.value("network_group", false) &&
                   reconciliation.value("sequence_allocation", false),
               "hook group counters and the shared sequence allocation reconcile");
  const json groups = summary.value("hook_groups", json::object());
  check.expect(groups.value("file", "") == "off" && groups.value("network", "") == "off",
               "the file and network hook groups are off in this process-only run");
}

/// What a delivery run's stream may report as lost: the overflow run's loss is checked elsewhere;
/// a spool-full run expects the spool's loss only; every other run expects none.
detail::LossExpectation loss_expectation(const LabInputs& inputs) {
  if (inputs.mode == LabMode::overflow) {
    return detail::LossExpectation::any;
  }
  return inputs.expect_spool_loss ? detail::LossExpectation::spool : detail::LossExpectation::none;
}

/// Labels, sequence, scope, boot and workload of every delivered event. In a Phase 1D delivery run
/// the lifecycle records share the sequence, so the numbering is checked over both.
void check_delivered(Checker& check, const json& summary, const std::vector<Event>& events,
                     bool events_parse, const LabInputs& inputs) {
  const std::string boot = summary.value("boot_id", "");
  const std::string collector = summary.value("collector_id", "");
  const std::set<std::uint64_t> allowlist = allowlist_of(summary);
  check.expect(events_parse && !events.empty(), "events parse and at least one was observed");
  bool labels = true;
  bool contiguous = true;
  bool increasing = true;
  bool scoped = true;
  bool attributed = true;
  bool same_boot = boot.size() == 36 && boot != "00000000-0000-0000-0000-000000000000";
  std::vector<std::uint64_t> sequences;
  for (std::size_t index = 0; index < events.size(); ++index) {
    const Event& event = events[index];
    // Process contract 1.1 (Phase 1B and 1C runs) or 1.2 (Phase 1D workload attribution).
    const bool known = event.schema_version == "1.1" || event.schema_version == "1.2";
    labels =
        labels && event.source_kind == "live_kernel" && known && event.collector_id == collector;
    contiguous = contiguous && event.sequence == index + 1;
    increasing = increasing && (index == 0 || event.sequence > events[index - 1].sequence);
    scoped = scoped && event.cgroup_id.has_value() && allowlist.contains(*event.cgroup_id);
    same_boot = same_boot && event.boot_id == boot;
    attributed =
        attributed && (!inputs.workload_id.has_value() ||
                       detail::workload_is_configured(event.workload, *inputs.workload_id));
    sequences.push_back(event.sequence);
  }
  check.expect(labels, "every event is a contract 1.1 or 1.2 live_kernel record of this collector");
  if (inputs.lifecycle_text.has_value()) {
    check.expect(increasing, "events are stored in increasing sequence order");
    detail::check_lifecycle_stream(check, summary, *inputs.lifecycle_text,
                                   inputs.export_report_text, std::move(sequences),
                                   loss_expectation(inputs));
  } else {
    check.expect(contiguous, "sequence numbers run 1..n without gaps");
  }
  check.expect(scoped, "every event is in an allowlisted cgroup");
  check.expect(same_boot, "every event carries the run's non-zero boot ID");
  if (inputs.workload_id.has_value()) {
    check.expect(attributed,
                 "every event names the workload " + *inputs.workload_id +
                     ", from the configured cgroup with high confidence (synthetic test)");
  }
}

void check_overflow(Checker& check, const json& summary, const KernelView& kernel,
                    const LabInputs& inputs) {
  check.expect(kernel.rb_reserve_failed > 0,
               "the overflow run lost records at the ring buffer (counted)");
  check.expect(kernel.seq_gaps <= kernel.rb_reserve_failed,
               "kernel_seq gaps never exceed the counted reservation failures");
  const json source = summary.value("source_counters", json::object());
  const auto dropped = decimal_field(source, "dropped_at_source");
  check.expect(dropped.has_value() &&
                   dropped.value() == kernel.rb_reserve_failed + kernel.undelivered_at_stop,
               "dropped_at_source = rb_reserve_failed + undelivered_at_stop");
  check_health(check, inputs, true, false);
}

void check_no_loss(Checker& check, const KernelView& kernel, std::size_t event_count) {
  check.expect(kernel.rb_reserve_failed == 0 && kernel.seq_gaps == 0, "no ring buffer loss",
               "rb_reserve_failed=" + std::to_string(kernel.rb_reserve_failed));
  check.expect(kernel.undelivered_at_stop == 0, "nothing left undelivered at stop",
               std::to_string(kernel.undelivered_at_stop));
  check.expect(
      kernel.emitted == event_count, "every emitted record became an event",
      std::to_string(kernel.emitted) + " emitted, " + std::to_string(event_count) + " events");
}

/// Looks up events by type and PID and checks a child's exec and exit pair.
class EventIndex {
 public:
  explicit EventIndex(std::span<const Event> events) : events_(events) {}

  [[nodiscard]] std::vector<const Event*> find(std::string_view type, std::uint32_t pid) const {
    std::vector<const Event*> found;
    for (const auto& event : events_) {
      if (event.event_type == type && event.pid == pid) {
        found.push_back(&event);
      }
    }
    return found;
  }

  /// A child that `parent` started: one exec and one exit with the same process key, the expected
  /// command name and status, in order. Returns the child's process key.
  [[nodiscard]] std::optional<ParentRef> child(std::uint32_t pid, const ParentRef& parent,
                                               const std::string& comm, std::int32_t status) const {
    const auto execs = find("process_exec", pid);
    const auto exits = find("process_exit", pid);
    if (execs.size() != 1 || exits.size() != 1) {
      return std::nullopt;
    }
    const Event& exec = *execs[0];
    const Event& exit = *exits[0];
    const bool linked = exec.comm == comm && exec.parent.has_value() &&
                        exec.parent->pid == parent.pid &&
                        exec.parent->start_time_ns == parent.start_time_ns &&
                        exit.start_time_ns == exec.start_time_ns;
    const bool ordered = exec.start_time_ns <= exec.monotonic_ns &&
                         exec.monotonic_ns <= exit.monotonic_ns && exec.sequence < exit.sequence;
    const bool exited = !exec.exit_code.has_value() && exit.exit_code.has_value() &&
                        exited_code(*exit.exit_code) == status;
    if (!linked || !ordered || !exited) {
      return std::nullopt;
    }
    return ParentRef{pid, exec.start_time_ns};
  }

  /// Children of `parent` (by process key) that pass child().
  [[nodiscard]] std::size_t children_of(const ParentRef& parent, const std::string& comm,
                                        std::int32_t status) const {
    std::size_t count = 0;
    for (const auto& event : events_) {
      if (event.event_type == "process_exec" && event.parent.has_value() &&
          event.parent->pid == parent.pid && event.parent->start_time_ns == parent.start_time_ns) {
        count += child(event.pid, parent, comm, status).has_value() ? 1U : 0U;
      }
    }
    return count;
  }

 private:
  std::span<const Event> events_;
};

/// The workload's own exit, its children, the nested grandchild and the exact total.
void check_workload_events(Checker& check, const std::vector<Event>& events,
                           const LabManifest& manifest, const LabExpectations& expect) {
  const EventIndex index(events);
  const auto workload_exits = index.find("process_exit", manifest.workload_pid);
  const Event* workload_exit = workload_exits.size() == 1 ? workload_exits.front() : nullptr;
  const std::optional<std::int32_t> workload_code =
      workload_exit != nullptr ? workload_exit->exit_code : std::nullopt;
  const bool workload_ok = workload_code.has_value() && exited_code(*workload_code) == 0;
  check.expect(workload_ok, "the workload's own exit is observed with status 0");
  if (!workload_ok || workload_exit == nullptr) {
    return;
  }
  const ParentRef workload{manifest.workload_pid, workload_exit->start_time_ns};

  std::size_t true_ok = 0;
  for (const auto pid : manifest.true_pids) {
    true_ok += index.child(pid, workload, expect.true_comm, 0).has_value() ? 1U : 0U;
  }
  check.expect(true_ok == manifest.true_pids.size(),
               "each " + expect.true_comm +
                   " child: exec and exit with matching PID, parent, "
                   "start time, comm and status 0",
               std::to_string(true_ok) + " of " + std::to_string(manifest.true_pids.size()));
  const bool exit_child_ok =
      manifest.exit_child_pid.has_value() &&
      index.child(*manifest.exit_child_pid, workload, expect.shell_comm, expect.exit_child_status)
          .has_value();
  check.expect(exit_child_ok, "the exit-code child is observed with status " +
                                  std::to_string(expect.exit_child_status));
  std::optional<ParentRef> nested;
  if (manifest.nested_pid.has_value()) {
    nested = index.child(*manifest.nested_pid, workload, expect.shell_comm, expect.nested_status);
  }
  check.expect(nested.has_value(),
               "the nested shell is observed with status " + std::to_string(expect.nested_status));
  const std::size_t grandchildren =
      nested.has_value() ? index.children_of(*nested, expect.true_comm, 0) : 0;
  check.expect(grandchildren == 1, "the nested grandchild links to the nested shell's process key");

  const std::size_t expected_total = 2 * static_cast<std::size_t>(expect.true_runs) + 7;
  check.expect(
      events.size() == expected_total, "exactly the expected events, nothing incidental",
      std::to_string(events.size()) + " events, expected " + std::to_string(expected_total));
}

void check_control_absent(Checker& check, const std::vector<Event>& events,
                          const LabManifest& manifest) {
  const auto from_control = [&](const Event& event) {
    const bool control_pid = std::find(manifest.control_pids.begin(), manifest.control_pids.end(),
                                       event.pid) != manifest.control_pids.end();
    return control_pid || (manifest.control_cgroup_id.has_value() &&
                           event.cgroup_id == manifest.control_cgroup_id);
  };
  check.expect(!manifest.control_pids.empty(), "the control workload ran");
  check.expect(std::none_of(events.begin(), events.end(), from_control),
               "no event from the control workload outside the allowlist");
}

/// The workload manifest is complete and ran the expected children. Returns the manifest, or null
/// when there is none.
const LabManifest* check_manifest(Checker& check, const LabInputs& inputs) {
  check.expect(inputs.manifest.has_value() && inputs.manifest->done, "workload manifest complete");
  if (!inputs.manifest.has_value()) {
    return nullptr;
  }
  check.expect(inputs.manifest->true_pids.size() == inputs.expectations.true_runs,
               "workload ran the expected children");
  return &*inputs.manifest;
}

/// Every event is the workload's, every expected workload event is there exactly as expected,
/// nothing else is, and the control workload is absent.
void check_workload_set(Checker& check, const std::vector<Event>& events,
                        const LabManifest& manifest, const LabExpectations& expectations) {
  check.expect(std::all_of(events.begin(), events.end(),
                           [&](const Event& event) {
                             return event.uid == manifest.uid &&
                                    event.cgroup_id == manifest.workload_cgroup_id;
                           }),
               "every event has the workload's UID and cgroup");
  check_workload_events(check, events, manifest, expectations);
  check_control_absent(check, events, manifest);
}

/// smoke, signal and attach_optional: the complete expected event set.
void check_complete_set(Checker& check, const json& summary, const std::vector<Event>& events,
                        const KernelView& kernel, const LabInputs& inputs) {
  if (inputs.mode == LabMode::attach_optional) {
    check.expect(probe_hook_failed(summary, "optional"), "the failed optional hook is reported");
    const auto reasons = summary.value("degraded_reasons", std::vector<std::string>{});
    check.expect(std::find(reasons.begin(), reasons.end(), "hook_unavailable") != reasons.end(),
                 "an optional hook failure degrades the sensor (hook_unavailable)");
  }
  const LabManifest* manifest = check_manifest(check, inputs);
  if (manifest == nullptr) {
    return;
  }
  check.expect(allowlist_of(summary) == std::set<std::uint64_t>{manifest->workload_cgroup_id},
               "the allowlist is exactly the workload's cgroup");
  check.expect(kernel.filtered > 0, "out-of-scope activity was filtered in the kernel");
  check_workload_set(check, events, *manifest, inputs.expectations);
  check_health(check, inputs, false, false);
}

// ---- Killed mode (Phase 1D restart run, DC-SEN-043). ----

/// The stages of a loss account (heartbeat and health `loss` objects).
constexpr std::array<std::string_view, 5> kLossStages{"kernel", "staging", "pipeline", "spool",
                                                      "transport"};

/// True when LOSS is an object with a zero at every stage.
bool zero_loss_at_every_stage(const json& loss) {
  return loss.is_object() && std::ranges::all_of(kLossStages, [&](std::string_view stage) {
           return decimal_field(loss, stage) == std::optional<std::uint64_t>{0};
         });
}

/// One lifecycle record of the stored stream, as far as the killed-mode checks read it.
struct StoredLifecycle {
  std::string type;
  std::string epoch;
  std::string boot_id;
  std::string collector_id;
  std::string source_kind;
  std::uint64_t sequence{0};
  json hooks;
  json loss;
};

/// The capability report the killed run wrote at start: it started, both process hooks attached,
/// exactly the documented capabilities, a process-only run, and one allowlisted cgroup.
void check_killed_report(Checker& check, const json& report, const LabInputs& inputs) {
  check.expect(report.value("schema", "") == "agentforge.sensor.capability_report" &&
                   report.value("start", "") == "ok" &&
                   report.value("source_kind", "") == "live_kernel",
               "the killed run started (capability report: start ok, live_kernel)");
  check.expect(hook_status(report, "tp_btf/sched_process_exec", "attached") &&
                   hook_status(report, "tp_btf/sched_process_exit", "attached"),
               "both process hooks attached at start (capability report)");
  const json capabilities = report.value("capabilities", json::object());
  const auto effective = capabilities.is_object()
                             ? capabilities.value("effective", std::vector<std::string>{})
                             : std::vector<std::string>{};
  check.expect(effective == inputs.expectations.effective_capabilities,
               "loader effective capabilities are exactly the documented set (capability report)",
               "got [" + join(effective) + "]");
  const json groups = report.value("hook_groups", json::object());
  check.expect(groups.is_object() && groups.value("file", "") == "off" &&
                   groups.value("network", "") == "off",
               "the file and network hook groups are off in this process-only run");
  check.expect(report.value("cgroup_allowlist_size", 0) == 1,
               "exactly one cgroup is allowlisted (capability report)");
}

/// The killed stream's lifecycle records: sensor_start at 1, config_loaded at 2, both process hooks
/// attached, no loss reported, and no sensor_stop (none can be written after SIGKILL).
void check_killed_lifecycle(Checker& check, const std::vector<StoredLifecycle>& records,
                            const json& report) {
  const auto at = [&](std::uint64_t sequence) -> const StoredLifecycle* {
    const auto found = std::find_if(records.begin(), records.end(), [&](const auto& record) {
      return record.sequence == sequence;
    });
    return found == records.end() ? nullptr : &*found;
  };
  const StoredLifecycle* start = at(1);
  const bool started = start != nullptr && start->type == "sensor_start";
  check.expect(
      started && start->collector_id == report.value("collector_id", "") &&
          start->boot_id == report.value("boot_id", ""),
      "the killed stream starts with sensor_start at sequence 1, of the collector and boot "
      "in the capability report");
  check.expect(at(2) != nullptr && at(2)->type == "config_loaded",
               "config_loaded follows at sequence 2");
  check.expect(
      started &&
          hook_status(json{{"hooks", start->hooks}}, "tp_btf/sched_process_exec", "attached") &&
          hook_status(json{{"hooks", start->hooks}}, "tp_btf/sched_process_exit", "attached"),
      "sensor_start reports both process hooks attached");
  const std::string boot = started ? start->boot_id : std::string{};
  const std::string collector = started ? start->collector_id : std::string{};
  check.expect(std::all_of(records.begin(), records.end(),
                           [&](const auto& record) {
                             return record.source_kind == "live_kernel" && record.boot_id == boot &&
                                    record.collector_id == collector;
                           }),
               "every lifecycle record of the killed stream is a live_kernel record of its "
               "collector and boot");
  check.expect(std::none_of(records.begin(), records.end(),
                            [](const auto& record) { return record.type == "sensor_stop"; }),
               "the killed stream has no sensor_stop (none can be written after SIGKILL)");
  check.expect(
      std::all_of(records.begin(), records.end(),
                  [](const auto& record) {
                    return record.type != "loss_marker" &&
                           (record.type != "heartbeat" || zero_loss_at_every_stage(record.loss));
                  }),
      "no loss reported in the killed stream (no loss_marker record; zero loss in every "
      "heartbeat)");
}

/// The last health report the killed run wrote: no loss of any kind up to it, out-of-scope
/// activity filtered, and every record the kernel had emitted by then stored.
void check_killed_last_health(Checker& check, const LabInputs& inputs, std::size_t stored_events,
                              std::uint64_t highest_stored) {
  json last;
  for (const auto line : lines_of(inputs.health_text)) {
    // An unreadable line is skipped here; check_health reports it.
    const json snapshot = json::parse(line, nullptr, /*allow_exceptions=*/false);
    if (snapshot.is_object() && snapshot.value("kernel_counters", json()).is_object()) {
      last = snapshot;
    }
  }
  const json kernel = last.is_object() ? last.value("kernel_counters", json()) : json();
  const auto rb_failed = decimal_field(kernel, "rb_reserve_failed");
  const auto read_errors = decimal_field(kernel, "read_errors");
  const auto filtered = decimal_field(kernel, "filtered");
  const auto emitted = decimal_field(kernel, "emitted");
  const auto reported_sequence = decimal_field(last, "last_sequence");
  check.expect(last.is_object() && last.value("stream_epoch", "") == inputs.killed_epoch &&
                   last.value("state", "") != "failed",
               "the last health report is the killed stream's and not failed");
  check.expect(rb_failed == std::optional<std::uint64_t>{0} &&
                   read_errors == std::optional<std::uint64_t>{0},
               "no ring buffer loss and no read error up to the last health report");
  check.expect(last.is_object() && zero_loss_at_every_stage(last.value("loss", json())),
               "no loss at any stage up to the last health report");
  check.expect(filtered.value_or(0) > 0,
               "out-of-scope activity was filtered in the kernel (by the last health report)");
  check.expect(emitted.has_value() && emitted.value_or(0) <= stored_events,
               "the stored events account for every record the kernel had emitted by the last "
               "health report",
               (emitted.has_value() ? std::to_string(emitted.value_or(0)) : std::string{"?"}) +
                   " emitted, " + std::to_string(stored_events) + " stored");
  check.expect(reported_sequence.has_value() && reported_sequence.value_or(0) <= highest_stored,
               "the stream is stored at least up to the last health report's sequence");
}

LabCheckResult check_killed_run(const LabInputs& inputs) {
  Checker check;
  detail::check_markers(check, inputs.forbidden_markers, inputs.scanned,
                        "no argv or environment marker in any output");
  const std::string epoch = inputs.killed_epoch.value_or("");
  check.expect(detail::canonical_decimal(epoch).has_value(),
               "the killed stream's epoch is a canonical decimal string", epoch);
  json report;
  try {
    report = json::parse(inputs.report_text.value_or(""));
  } catch (const std::exception&) {
    report = json::object();
  }
  check_killed_report(check, report, inputs);

  std::vector<StoredLifecycle> lifecycle;
  bool lifecycle_parse = inputs.lifecycle_text.has_value();
  // A named copy: lines_of returns views into the text, which must outlive the loop.
  const std::string lifecycle_text = inputs.lifecycle_text.value_or("");
  for (const auto line : lines_of(lifecycle_text)) {
    try {
      const json record = json::parse(line);
      const auto sequence = decimal_field(record, "sequence");
      if (!sequence || !record.at("stream_epoch").is_string()) {
        lifecycle_parse = false;
        continue;
      }
      if (record.at("stream_epoch").get<std::string>() != epoch) {
        continue;  // the restarted run's stream
      }
      lifecycle.push_back(StoredLifecycle{
          record.at("lifecycle_type").get<std::string>(), epoch,
          record.at("boot_id").get<std::string>(), record.at("collector_id").get<std::string>(),
          record.at("source_kind").get<std::string>(), *sequence, record.value("hooks", json()),
          record.value("loss", json())});
    } catch (const std::exception&) {
      lifecycle_parse = false;
    }
  }
  check.expect(lifecycle_parse && !lifecycle.empty(),
               "lifecycle records parse and the killed stream has at least one");
  check_killed_lifecycle(check, lifecycle, report);

  bool events_parse = true;
  const std::vector<Event> events = parse_events(inputs.events_text, events_parse);
  check.expect(events_parse && !events.empty(), "events parse and at least one was stored");
  const std::string boot = report.value("boot_id", "");
  const std::string collector = report.value("collector_id", "");
  bool labels = true;
  bool increasing = true;
  bool attributed = true;
  std::vector<std::uint64_t> sequences;
  for (std::size_t index = 0; index < events.size(); ++index) {
    const Event& event = events[index];
    const bool known = event.schema_version == "1.1" || event.schema_version == "1.2";
    labels = labels && known && event.source_kind == "live_kernel" &&
             event.collector_id == collector && event.boot_id == boot &&
             event.stream_epoch == epoch;
    increasing = increasing && (index == 0 || event.sequence > events[index - 1].sequence);
    attributed =
        attributed && (!inputs.workload_id.has_value() ||
                       detail::workload_is_configured(event.workload, *inputs.workload_id));
    sequences.push_back(event.sequence);
  }
  check.expect(labels,
               "every stored data event is a contract 1.1 or 1.2 live_kernel record of the killed "
               "stream (the restarted run observes no workload event)");
  check.expect(increasing, "events are stored in increasing sequence order");
  for (const auto& record : lifecycle) {
    sequences.push_back(record.sequence);
  }
  std::sort(sequences.begin(), sequences.end());
  bool numbered = !sequences.empty();
  for (std::size_t index = 0; index < sequences.size(); ++index) {
    numbered = numbered && sequences[index] == index + 1;
  }
  check.expect(numbered,
               "the killed stream's data events and lifecycle records together number 1..n "
               "without gaps or repeats");
  if (inputs.workload_id.has_value()) {
    check.expect(attributed,
                 "every event names the workload " + *inputs.workload_id +
                     ", from the configured cgroup with high confidence (synthetic test)");
  }

  if (const LabManifest* manifest = check_manifest(check, inputs); manifest != nullptr) {
    check_workload_set(check, events, *manifest, inputs.expectations);
  }
  check_health(check, inputs, false, false);
  check_killed_last_health(check, inputs, events.size(), sequences.empty() ? 0 : sequences.back());
  check.note(
      "killed run: no summary and no sensor_stop exist after SIGKILL, so these are not judged: the "
      "final kernel, userspace and pipeline reconciliation; records emitted after the last health "
      "report and lost at the kill (DC-SEN-035); undelivered_at_stop; the loader's BPF descriptors "
      "at stop (the harness's bpftool detach check covers the kernel side); the stop reason (the "
      "harness checks exit status 137)");
  return check.result();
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
  if (text == "killed") {
    return LabMode::killed;
  }
  return std::nullopt;
}

Result<LabManifest> parse_manifest(std::string_view text) {
  LabManifest manifest;
  std::set<std::string_view> seen;
  for (const auto line : lines_of(text)) {
    const std::size_t equals = line.find('=');
    if (equals == std::string_view::npos) {
      return fail<LabManifest>(ErrorCode::invalid_record, "manifest line without '='");
    }
    const std::string_view key = line.substr(0, equals);
    // A loop rather than std::find_if: std::array iterators are pointers in libstdc++ and libc++
    // but not in MSVC's library, so the iterator type is not portable (W-1, ADR-0033).
    const std::pair<std::string_view, ManifestSetter>* entry = nullptr;
    for (const auto& candidate : kManifestKeys) {
      if (candidate.first == key) {
        entry = &candidate;
        break;
      }
    }
    if (entry == nullptr) {
      return fail<LabManifest>(ErrorCode::invalid_record,
                               "unknown manifest key " + std::string{key});
    }
    if (!entry->second(manifest, line.substr(equals + 1))) {
      return fail<LabManifest>(ErrorCode::invalid_record,
                               "malformed manifest value for " + std::string{key});
    }
    seen.insert(entry->first);
  }
  if (!seen.contains("workload_pid") || !seen.contains("uid") ||
      !seen.contains("workload_cgroup_id")) {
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
  if (inputs.mode == LabMode::killed) {
    return check_killed_run(inputs);
  }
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
  detail::check_markers(check, inputs.forbidden_markers, inputs.scanned,
                        "no argv or environment marker in any output");
  bool events_parse = true;
  const std::vector<Event> events = parse_events(inputs.events_text, events_parse);

  if (inputs.mode == LabMode::attach_required) {
    check.expect(summary.value("result", "") == "start_failed",
                 "a required hook failure fails the start closed");
    check.expect(probe_hook_failed(summary, "required"), "the failed required hook is reported");
    check.expect(inputs.events_text.empty() && events.empty(),
                 "no event at all after a failed start (no synthetic substitution)");
    check_health(check, inputs, false, true);
    return check.result();
  }

  check_completed_run(check, summary, inputs);
  const auto kernel = kernel_view(summary);
  check.expect(kernel.has_value(), "summary carries kernel counters");
  if (!kernel.has_value()) {
    return check.result();
  }
  check.expect(kernel->read_errors == 0, "no kernel read errors",
               std::to_string(kernel->read_errors));
  check_delivered(check, summary, events, events_parse, inputs);

  switch (inputs.mode) {
    case LabMode::overflow:
      check_overflow(check, summary, *kernel, inputs);
      break;
    case LabMode::signal:
      check_no_loss(check, *kernel, events.size());
      check.expect(summary.value("stop_reason", "") == "SIGTERM", "stopped by SIGTERM");
      check_complete_set(check, summary, events, *kernel, inputs);
      break;
    case LabMode::smoke:
    case LabMode::attach_optional:
    case LabMode::attach_required:
    case LabMode::killed:
      check_no_loss(check, *kernel, events.size());
      check_complete_set(check, summary, events, *kernel, inputs);
      break;
  }
  return check.result();
}

}  // namespace agentforge::sensor::lab
