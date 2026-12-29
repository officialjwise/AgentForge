// Checker of the Phase 1C lab run: file and network metadata of the synthetic workload
// af_lab_workload, as forge_sensor_smoke reported it. Portable: it only reads text.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <map>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <nlohmann/json.hpp>

#include "agentforge/sensor/wire/parser.hpp"
#include "lab_check.hpp"
#include "lab_check_internal.hpp"
#include "lab_tools.hpp"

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

constexpr std::string_view kProcessSchema = "agentforge.sensor.process_event";
constexpr std::string_view kFileSchema = "agentforge.sensor.file_event";
constexpr std::string_view kNetworkSchema = "agentforge.sensor.network_event";
constexpr std::string_view kManifestSchema = "agentforge.sensor.lab_file_net_manifest";
constexpr std::string_view kExpectationsSchema = "agentforge.sensor.lab_file_net_expectations";

/// The identity block the three event contracts share, plus the whole record.
struct Event {
  std::string schema;
  std::string schema_version;
  std::string source_kind;
  std::string collector_id;
  std::string boot_id;
  std::uint64_t sequence{0};
  std::uint32_t pid{0};
  std::uint64_t start_time_ns{0};
  std::uint32_t uid{0};
  std::optional<std::string> comm;
  std::optional<std::uint64_t> cgroup_id;
  json record;

  [[nodiscard]] bool is_file() const { return schema == kFileSchema; }
  [[nodiscard]] bool is_network() const { return schema == kNetworkSchema; }
  [[nodiscard]] bool is_process() const { return schema == kProcessSchema; }
  [[nodiscard]] std::string text(std::string_view key) const {
    const auto found = record.find(key);
    return found != record.end() && found->is_string() ? found->get<std::string>() : std::string{};
  }
};

std::optional<Event> parse_event(std::string_view line) {
  try {
    Event event;
    event.record = json::parse(line);
    const json& record = event.record;
    event.schema = record.at("schema").get<std::string>();
    event.schema_version = record.at("schema_version").get<std::string>();
    event.source_kind = record.at("source_kind").get<std::string>();
    event.collector_id = record.at("collector_id").get<std::string>();
    event.boot_id = record.at("boot_id").get<std::string>();
    const json& process = record.at("process");
    const auto sequence = decimal_field(record, "sequence");
    const auto start = decimal_field(process, "start_time_ns");
    if (!sequence || !start) {
      return std::nullopt;
    }
    event.sequence = *sequence;
    event.start_time_ns = *start;
    event.pid = process.at("pid").get<std::uint32_t>();
    event.uid = process.at("uid").get<std::uint32_t>();
    if (process.at("comm").is_string()) {
      event.comm = process.at("comm").get<std::string>();
    }
    if (record.at("cgroup_id").is_string()) {
      event.cgroup_id = decimal_field(record, "cgroup_id");
    }
    return event;
  } catch (const std::exception&) {
    return std::nullopt;
  }
}

/// What af_lab_workload wrote about itself.
struct Manifest {
  std::uint32_t pid{0};
  std::uint32_t ppid{0};
  std::uint32_t uid{0};
  std::uint64_t cgroup_id{0};
  std::string comm;
  std::string root;
  std::string policy_version;
  json file_ops;
  json tcp;
  std::uint64_t dropped_by_policy{0};
  std::string ipv6;
  bool done{false};
};

std::optional<Manifest> parse_workload_manifest(std::string_view text) {
  try {
    const json document = json::parse(text);
    if (document.at("schema").get<std::string>() != kManifestSchema ||
        document.at("schema_version").get<std::string>() != "1.0") {
      return std::nullopt;
    }
    Manifest manifest;
    manifest.pid = document.at("pid").get<std::uint32_t>();
    manifest.ppid = document.at("ppid").get<std::uint32_t>();
    manifest.uid = document.at("uid").get<std::uint32_t>();
    const auto cgroup = decimal_field(document, "cgroup_id");
    if (!cgroup.has_value() || *cgroup == 0 || manifest.pid == 0) {
      return std::nullopt;
    }
    manifest.cgroup_id = *cgroup;
    manifest.comm = document.at("comm").get<std::string>();
    manifest.root = document.at("root").get<std::string>();
    manifest.policy_version = document.at("policy_version").get<std::string>();
    manifest.file_ops = document.at("file_ops");
    manifest.tcp = document.at("tcp");
    manifest.dropped_by_policy = document.at("dropped_by_policy").get<std::uint64_t>();
    manifest.ipv6 = document.at("ipv6").get<std::string>();
    manifest.done = document.at("done").get<bool>();
    if (!manifest.file_ops.is_array() || !manifest.tcp.is_array()) {
      return std::nullopt;
    }
    return manifest;
  } catch (const std::exception&) {
    return std::nullopt;
  }
}

/// Totals over the three hook groups of a summary; nullopt when a counter is missing.
struct KernelView {
  std::uint64_t emitted{0};
  std::uint64_t rb_reserve_failed{0};
  std::uint64_t process_filtered{0};
  std::uint64_t file_enter_filtered{0};
  std::uint64_t file_read_errors{0};
  std::uint64_t file_compat_ignored{0};
  std::uint64_t file_exit_without_enter{0};
  std::uint64_t file_store_failed{0};
  std::uint64_t network_filtered{0};
  std::uint64_t network_unattributed{0};
  std::uint64_t network_track_failed{0};
  std::uint64_t recursion_misses{0};
  std::uint64_t seq_gaps{0};
  std::uint64_t undelivered{0};
};

std::optional<KernelView> kernel_view(const json& summary) {
  const json process = summary.value("kernel_counters", json());
  const json groups = summary.value("kernel_groups", json());
  if (!process.is_object() || !groups.is_object()) {
    return std::nullopt;
  }
  const json file = groups.value("file", json());
  const json network = groups.value("network", json());
  KernelView view;
  bool complete = true;
  const auto read = [&](const json& object, std::string_view key) {
    const auto value = decimal_field(object, key);
    complete = complete && value.has_value();
    return value.value_or(0);
  };
  view.emitted = read(process, "emitted") + read(file, "emitted") + read(network, "emitted");
  view.rb_reserve_failed = read(process, "rb_reserve_failed") + read(file, "rb_reserve_failed") +
                           read(network, "rb_reserve_failed");
  view.process_filtered = read(process, "filtered");
  view.file_enter_filtered = read(file, "enter_filtered");
  view.file_read_errors = read(file, "read_errors");
  view.file_compat_ignored = read(file, "compat_ignored");
  view.file_exit_without_enter = read(file, "exit_without_enter");
  view.file_store_failed = read(file, "store_failed");
  view.network_filtered = read(network, "filtered");
  view.network_unattributed = read(network, "unattributed_transitions");
  view.network_track_failed = read(network, "track_failed");
  view.recursion_misses = read(groups, "recursion_misses");
  view.seq_gaps = read(summary, "kernel_seq_gaps");
  view.undelivered = read(summary, "undelivered_at_stop");
  if (!complete) {
    return std::nullopt;
  }
  return view;
}

bool is_null(const json& object, std::string_view key) {
  const auto found = object.find(key);
  return found != object.end() && found->is_null();
}

/// A string member, or nullopt when it is null or missing.
std::optional<std::string> optional_text(const json& object, std::string_view key) {
  const auto found = object.find(key);
  if (found == object.end() || !found->is_string()) {
    return std::nullopt;
  }
  return found->get<std::string>();
}

std::optional<std::int64_t> optional_number(const json& object, std::string_view key) {
  const auto found = object.find(key);
  if (found == object.end() || !found->is_number_integer()) {
    return std::nullopt;
  }
  return found->get<std::int64_t>();
}

/// A manifest descriptor (null: the working directory) against an event's dirfd object.
bool dirfd_matches(const json& expected, const json& actual) {
  if (!actual.is_object()) {
    return false;
  }
  if (expected.is_null()) {
    return actual.value("kind", "") == "cwd" && is_null(actual, "fd");
  }
  return actual.value("kind", "") == "descriptor" &&
         optional_number(actual, "fd") == expected.get<std::int64_t>();
}

bool flags_match(const json& step, const json& actual) {
  if (!actual.is_object() || actual.value("raw", "") != step.value("flags", "?")) {
    return false;
  }
  const auto names = actual.value("names", std::vector<std::string>{});
  const auto wanted = step.value("flag_names", std::vector<std::string>{});
  return std::ranges::all_of(wanted, [&names](const std::string& name) {
    return std::ranges::find(names, name) != names.end();
  });
}

bool result_matches(const json& step, const json& record) {
  const std::int64_t error = step.value("errno", std::int64_t{-1});
  if (error == 0) {
    return record.value("result", "") == "ok" && is_null(record, "errno");
  }
  const std::string result = record.value("result", "");
  return optional_number(record, "errno") == error && !result.empty() && result != "ok";
}

/// True when the file event is what the manifest step says the sensor must write.
bool file_step_matches(const json& step, const Event& event, const std::string& policy_version) {
  const json& record = event.record;
  const bool rename = step.value("operation", "") == "rename";
  const bool second_path =
      rename
          ? optional_text(record, "new_path") == optional_text(step, "new_path") &&
                record.value("new_path_redaction", "") == step.value("new_path_redaction", "?") &&
                dirfd_matches(step.at("new_dirfd"), record.value("new_dirfd", json()))
          : is_null(record, "new_path") && is_null(record, "new_dirfd");
  return record.value("operation", "") == step.value("operation", "?") &&
         optional_number(record, "tid") == optional_number(step, "tid") &&
         dirfd_matches(step.at("dirfd"), record.value("dirfd", json())) &&
         optional_text(record, "path") == optional_text(step, "path") &&
         record.value("path_redaction", "") == step.value("path_redaction", "?") &&
         record.value("path_truncated", false) == step.value("path_truncated", false) &&
         record.value("path_resolution", "") == "unresolved_requested" && second_path &&
         flags_match(step, record.value("flags", json())) &&
         optional_number(record, "mode") == optional_number(step, "mode") &&
         result_matches(step, record) &&
         record.value("redaction_policy_version", "") == policy_version;
}

/// Everything the checks need about one run.
struct Run {
  json summary;
  std::vector<Event> events;
  Manifest manifest;
  /// Start time of the workload process, from its exec event; 0 when that was not found.
  std::uint64_t workload_start{0};
};

void check_summary(Checker& check, const Run& run, const FileNetInputs& inputs) {
  const json& summary = run.summary;
  check.expect(summary.value("result", "") == "completed", "run completed",
               summary.value("result", "?"));
  check.expect(summary.value("source_kind", "") == "live_kernel", "source is live_kernel");
  for (const auto& hook : inputs.expectations.hooks) {
    check.expect(hook_status(summary, hook, "attached"), "hook " + hook + " attached");
  }
  const auto effective = summary.value("effective_capabilities", std::vector<std::string>{});
  check.expect(effective == inputs.expectations.effective_capabilities,
               "loader effective capabilities are exactly the documented set",
               "got [" + join(effective) + "]");
  const json groups = summary.value("hook_groups", json::object());
  check.expect(groups.value("file", "") == "required" && groups.value("network", "") == "required",
               "the file and network hook groups were required (fail closed)");
  check.expect(summary.value("redaction_policy_version", "") == run.manifest.policy_version,
               "the run used the lab redaction policy", run.manifest.policy_version);
  const json reconciliation = summary.value("reconciliation", json::object());
  check.expect(reconciliation.value("kernel", false), "process group counters reconcile");
  check.expect(reconciliation.value("file_group", false),
               "file group counters reconcile (enter and exit halves)");
  check.expect(reconciliation.value("network_group", false),
               "network group counters reconcile (seen = filtered + unattributed + intermediate + "
               "emitted + rb_reserve_failed)");
  check.expect(reconciliation.value("sequence_allocation", false),
               "shared sequence allocation reconciles (seq_allocated = emitted + "
               "rb_reserve_failed over all groups)");
  check.expect(reconciliation.value("kernel_to_userspace", false),
               "kernel to userspace reconciles (emitted = received + malformed + "
               "undelivered_at_stop)");
  check.expect(reconciliation.value("pipeline", false),
               "pipeline stage counters reconcile, policy drops included");
}

/// Labels, sequence, scope, boot and workload of every delivered event. In a Phase 1D delivery run
/// the lifecycle records share the sequence, so the numbering is checked over both.
void check_delivered(Checker& check, const Run& run, bool events_parse,
                     const FileNetInputs& inputs) {
  const std::string boot = run.summary.value("boot_id", "");
  const std::string collector = run.summary.value("collector_id", "");
  const std::set<std::uint64_t> allowlist = allowlist_of(run.summary);
  check.expect(events_parse && !run.events.empty(), "events parse and at least one was observed");
  bool labels = true;
  bool contiguous = true;
  bool increasing = true;
  bool scoped = true;
  bool attributed = true;
  bool same_boot = boot.size() == 36 && boot != "00000000-0000-0000-0000-000000000000";
  std::vector<std::uint64_t> sequences;
  for (std::size_t index = 0; index < run.events.size(); ++index) {
    const Event& event = run.events[index];
    // Phase 1C runs wrote process 1.1, file and network 1.0; Phase 1D adds the workload
    // attribution minors (process 1.2, file and network 1.1).
    const bool process_known = event.schema_version == "1.1" || event.schema_version == "1.2";
    const bool file_net_known = event.schema_version == "1.0" || event.schema_version == "1.1";
    const bool known = (event.is_process() && process_known) ||
                       ((event.is_file() || event.is_network()) && file_net_known);
    labels =
        labels && known && event.source_kind == "live_kernel" && event.collector_id == collector;
    contiguous = contiguous && event.sequence == index + 1;
    increasing = increasing && (index == 0 || event.sequence > run.events[index - 1].sequence);
    scoped = scoped && event.cgroup_id.has_value() && allowlist.contains(*event.cgroup_id);
    same_boot = same_boot && event.boot_id == boot;
    attributed = attributed && (!inputs.workload_id.has_value() ||
                                detail::workload_is_configured(
                                    event.record.value("workload", json()), *inputs.workload_id));
    sequences.push_back(event.sequence);
  }
  check.expect(labels,
               "every event is a live_kernel record of this collector in a known contract "
               "(process 1.1 or 1.2, file and network 1.0 or 1.1)");
  if (inputs.lifecycle_text.has_value()) {
    check.expect(increasing, "events are stored in increasing sequence order");
    detail::check_lifecycle_stream(
        check, run.summary, *inputs.lifecycle_text, inputs.export_report_text, std::move(sequences),
        inputs.mode == FileNetMode::overflow ? detail::LossExpectation::any
                                             : detail::LossExpectation::none);
  } else {
    check.expect(contiguous, "one sequence numbers process, file and network events 1..n");
  }
  check.expect(scoped, "every event is in an allowlisted cgroup");
  check.expect(same_boot, "every event carries the run's non-zero boot ID");
  if (inputs.workload_id.has_value()) {
    check.expect(attributed,
                 "every event names the workload " + *inputs.workload_id +
                     ", from the configured cgroup with high confidence (synthetic test)");
  }
}

/// The workload's exec and exit, and the process key on every one of its events.
void check_process_correlation(Checker& check, Run& run) {
  const Manifest& manifest = run.manifest;
  const Event* exec = nullptr;
  const Event* exit = nullptr;
  std::size_t execs = 0;
  for (const auto& event : run.events) {
    if (!event.is_process() || event.pid != manifest.pid) {
      continue;
    }
    if (event.text("event_type") == "process_exec") {
      exec = &event;
      ++execs;
    } else if (event.text("event_type") == "process_exit") {
      exit = &event;
    }
  }
  const bool exec_ok = execs == 1 && exec != nullptr && exec->comm == manifest.comm &&
                       exec->record.value("parent", json()).is_object() &&
                       exec->record["parent"].value("pid", std::uint32_t{0}) == manifest.ppid;
  check.expect(exec_ok, "the workload's exec is observed with its command name and parent");
  if (exec == nullptr) {
    return;
  }
  run.workload_start = exec->start_time_ns;
  const bool exit_ok = exit != nullptr && exit->start_time_ns == run.workload_start &&
                       exit->sequence > exec->sequence &&
                       optional_number(exit->record, "exit_code") == 0;
  check.expect(exit_ok, "the workload's exit is observed with status 0 and the same process key");

  std::size_t file_events = 0;
  std::size_t network_events = 0;
  bool same_key = true;
  bool between = true;
  for (const auto& event : run.events) {
    if (event.is_process() || event.pid != manifest.pid) {
      continue;
    }
    file_events += event.is_file() ? 1U : 0U;
    network_events += event.is_network() ? 1U : 0U;
    same_key = same_key && event.start_time_ns == run.workload_start && event.uid == manifest.uid &&
               event.cgroup_id == manifest.cgroup_id;
    between = between && event.sequence > exec->sequence;
  }
  check.expect(file_events > 0 && network_events > 0,
               "the workload process has file and network events");
  check.expect(same_key,
               "process-to-file and process-to-network correlation: every file and network event "
               "of the workload carries the process key (PID, start time, boot), UID and cgroup of "
               "its exec event");
  check.expect(between, "the workload's file and network events follow its exec in sequence");
}

/// What the manifest's file steps amount to: the events that matched a step, and how many steps
/// the policy must have dropped or the kernel could not read.
struct FileStepMatches {
  std::set<std::uint64_t> matched;
  std::size_t expected_dropped{0};
  std::size_t expected_unreadable{0};
};

std::string file_step_title(const json& step) {
  std::string title = "file step ";
  title += step.value("step", "?");
  title += " (";
  title += step.value("via", "?");
  title += ", ";
  if (const int error = step.value("errno", 0); error == 0) {
    title += "succeeded";
  } else {
    title += "failed with errno ";
    title += std::to_string(error);
  }
  title += ", path ";
  title += step.value("path_redaction", "?");
  title += ") is reported";
  return title;
}

/// Each manifest step that must be reported is found, in order.
FileStepMatches match_file_steps(Checker& check, const Run& run) {
  const Manifest& manifest = run.manifest;
  std::vector<const Event*> files;
  for (const auto& event : run.events) {
    if (event.is_file() && event.pid == manifest.pid) {
      files.push_back(&event);
    }
  }
  FileStepMatches result;
  std::size_t cursor = 0;
  for (const auto& step : manifest.file_ops) {
    if (!step.value("emitted", false)) {
      ++result.expected_dropped;
      continue;
    }
    result.expected_unreadable += step.value("path_redaction", "") == "unavailable" ? 1U : 0U;
    const auto first = files.begin() + static_cast<std::ptrdiff_t>(cursor);
    const auto found = std::find_if(first, files.end(), [&](const Event* event) {
      return file_step_matches(step, *event, manifest.policy_version);
    });
    if (found != files.end()) {
      result.matched.insert((*found)->sequence);
      cursor = static_cast<std::size_t>(found - files.begin()) + 1;
    }
    check.expect(found != files.end(), file_step_title(step));
  }
  check.expect(!manifest.file_ops.empty() && result.expected_dropped > 0,
               "the manifest has file steps, one of them under the dropped directory");
  return result;
}

/// Nothing but the matched steps is written in clear; nothing below the dropped directory is
/// written at all.
void check_other_paths(Checker& check, const Run& run, const std::set<std::uint64_t>& matched) {
  bool nothing_else_clear = true;
  bool secret_absent = true;
  const std::string secret = run.manifest.root + "/secret";
  for (const auto& event : run.events) {
    if (!event.is_file()) {
      continue;
    }
    for (const auto* key : {"path", "new_path"}) {
      const json redaction = event.record.value(std::string{key} + "_redaction", json());
      const bool clear = redaction == "verbatim" || redaction == "prefix_only";
      const std::string text = optional_text(event.record, key).value_or("");
      nothing_else_clear = nothing_else_clear && (!clear || matched.contains(event.sequence));
      secret_absent = secret_absent && !text.starts_with(secret);
    }
  }
  check.expect(nothing_else_clear,
               "no path is written in clear or by prefix except the manifest's steps: every other "
               "path is <redacted>");
  check.expect(secret_absent, "no event carries a path under the dropped directory");
}

void check_file_steps(Checker& check, const Run& run) {
  const Manifest& manifest = run.manifest;
  const FileStepMatches steps = match_file_steps(check, run);
  const std::size_t expected_dropped = steps.expected_dropped;
  const std::size_t expected_unreadable = steps.expected_unreadable;
  check_other_paths(check, run, steps.matched);
  const json pipeline = run.summary.value("pipeline", json::object());
  const auto dropped = decimal_field(pipeline, "dropped_by_policy");
  check.expect(
      dropped == manifest.dropped_by_policy && manifest.dropped_by_policy == expected_dropped,
      "dropped_by_policy counts exactly the steps under the dropped directory",
      "counted " + std::to_string(dropped.value_or(0)) + ", manifest " +
          std::to_string(manifest.dropped_by_policy));
  const json file = run.summary.value("kernel_groups", json::object()).value("file", json());
  const auto read_errors = decimal_field(file, "read_errors");
  check.expect(
      read_errors.has_value() && *read_errors >= expected_unreadable && expected_unreadable > 0,
      "the unreadable path is counted as a kernel read error and reported without a path",
      std::to_string(read_errors.value_or(0)));
}

/// One connection of the manifest: connect, established (when it connected) and close, all with
/// one socket cookie and the workload's process key.
bool connection_matches(const json& step, const std::vector<const Event*>& events, const Run& run) {
  const bool established = step.value("established", false);
  const std::size_t expected_events = established ? 3 : 2;
  if (events.size() != expected_events) {
    return false;
  }
  const auto src_port = optional_number(step, "src_port");
  bool ok = true;
  for (std::size_t index = 0; index < events.size(); ++index) {
    const Event& event = *events[index];
    const json& record = event.record;
    ok = ok && event.start_time_ns == run.workload_start &&
         event.cgroup_id == run.manifest.cgroup_id &&
         record.value("family", "") == step.value("family", "?") &&
         record.value("protocol", "") == "tcp" && record.value("direction", "") == "outbound" &&
         record.value("dst_addr", "") == step.value("dst_addr", "?") &&
         optional_number(record, "dst_port") == optional_number(step, "dst_port") &&
         record.value("addr_scope", "") == "loopback" &&
         (index == 0 || event.sequence > events[index - 1]->sequence);
  }
  const json& connect = events.front()->record;
  ok = ok && connect.value("operation", "") == "tcp_connect" &&
       connect.value("old_state", "") == "close" && connect.value("new_state", "") == "syn_sent" &&
       connect.value("attribution", "") == "process_context" &&
       optional_number(connect, "tid") == std::int64_t{run.manifest.pid};
  const json& close = events.back()->record;
  ok = ok && close.value("operation", "") == "tcp_close" &&
       close.value("new_state", "") == "close" && close.value("attribution", "") == "socket_map";
  if (established) {
    const json& middle = events[1]->record;
    ok = ok && middle.value("operation", "") == "tcp_established" &&
         middle.value("old_state", "") == "syn_sent" &&
         middle.value("new_state", "") == "established" &&
         middle.value("attribution", "") == "socket_map" &&
         (!src_port.has_value() || optional_number(middle, "src_port") == src_port);
  } else {
    ok = ok && close.value("old_state", "") == "syn_sent";
  }
  return ok;
}

void check_tcp_steps(Checker& check, const Run& run) {
  const Manifest& manifest = run.manifest;
  // Events of the workload by socket cookie, in sequence order.
  std::map<std::string, std::vector<const Event*>> by_socket;
  bool all_have_socket = true;
  for (const auto& event : run.events) {
    if (!event.is_network() || event.pid != manifest.pid) {
      continue;
    }
    const auto cookie = optional_text(event.record, "socket_cookie");
    all_have_socket = all_have_socket && cookie.has_value();
    by_socket[cookie.value_or("?")].push_back(&event);
  }
  check.expect(all_have_socket, "every network event carries the kernel's socket identifier");
  check.expect(!manifest.tcp.empty(), "the manifest has TCP steps");
  std::set<std::string> used;
  for (const auto& step : manifest.tcp) {
    const std::string name = step.value("step", "?");
    bool found = false;
    for (const auto& [cookie, events] : by_socket) {
      if (!used.contains(cookie) && connection_matches(step, events, run)) {
        used.insert(cookie);
        found = true;
        break;
      }
    }
    check.expect(found, step.value("established", false)
                            ? "TCP step " + name +
                                  ": connect, established and close are reported for one socket "
                                  "and attributed to the workload"
                            : "TCP step " + name +
                                  ": a refused connect is reported as connect then close, "
                                  "without established");
  }
  check.expect(
      used.size() == by_socket.size(),
      "the workload has no network event outside the manifest's connections",
      std::to_string(by_socket.size()) + " sockets, " + std::to_string(used.size()) + " expected");
  if (manifest.ipv6 != "used") {
    check.note("NOT RUN: the IPv6 loopback step (the workload reported ipv6=" + manifest.ipv6 +
               ")");
  }
}

void check_control_absent(Checker& check, const Run& run, const FileNetInputs& inputs,
                          const KernelView& kernel) {
  if (!inputs.control_manifest_text.has_value()) {
    check.expect(false, "the control workload's manifest was supplied");
    return;
  }
  const auto control = parse_workload_manifest(*inputs.control_manifest_text);
  check.expect(control.has_value() && control->done, "the out-of-scope control workload ran");
  if (!control.has_value()) {
    return;
  }
  check.expect(control->cgroup_id != run.manifest.cgroup_id && control->pid != run.manifest.pid,
               "the control workload ran in another cgroup than the allowlisted one");
  const bool absent = std::none_of(run.events.begin(), run.events.end(), [&](const Event& event) {
    return event.pid == control->pid || event.cgroup_id == control->cgroup_id;
  });
  check.expect(absent,
               "negative test: no process, file or network event of the out-of-scope workload");
  bool no_control_path = true;
  for (const auto& [name, text] : inputs.scanned) {
    no_control_path = no_control_path && text.find(control->root) == std::string::npos;
  }
  check.expect(control->root != run.manifest.root && no_control_path,
               "negative test: the control workload's directory appears in no sensor output");
  check.expect(kernel.process_filtered > 0 && kernel.file_enter_filtered > 0 &&
                   kernel.network_filtered >= control->tcp.size() && !control->tcp.empty(),
               "out-of-scope activity was counted as filtered in the kernel by every hook group",
               "process " + std::to_string(kernel.process_filtered) + ", file " +
                   std::to_string(kernel.file_enter_filtered) + ", network " +
                   std::to_string(kernel.network_filtered));
}

/// Coverage as the summary and the capability report state it.
void check_coverage(Checker& check, const Run& run, const FileNetInputs& inputs) {
  json report;
  try {
    report = json::parse(inputs.report_text);
  } catch (const std::exception&) {
    check.expect(false, "capability report is JSON");
    return;
  }
  // Contract 1.1, or 1.2 (DEC-1D-122 D3: the hook state members) from the current writer.
  const std::string report_version = report.value("schema_version", "");
  check.expect(report.value("schema", "") == "agentforge.sensor.capability_report" &&
                   (report_version == "1.1" || report_version == "1.2") &&
                   report.value("start", "") == "ok",
               "capability report is contract 1.1 or 1.2 and reports a successful start");
  const json coverage = run.summary.value("coverage", json());
  check.expect(coverage.is_object() && report.value("coverage", json()) == coverage,
               "the capability report and the final health state the same coverage");
  if (!coverage.is_object()) {
    return;
  }
  check.expect(coverage.value("architecture", "") == run.summary.value("architecture", "?"),
               "coverage names the host architecture", coverage.value("architecture", "?"));
  const json operations = coverage.value("operations", json::array());
  const auto status = [&](std::string_view operation, std::string_view via) {
    for (const auto& entry : operations) {
      if (entry.value("operation", "") == operation && entry.value("via", "") == via) {
        return entry.value("status", "");
      }
    }
    return std::string{"missing"};
  };
  bool attached = true;
  for (const auto& [operation, via] : std::vector<std::pair<std::string_view, std::string_view>>{
           {"process_exec", "sched_process_exec"},
           {"process_exit", "sched_process_exit"},
           {"file_open", "openat"},
           {"file_open", "openat2"},
           {"file_unlink", "unlinkat"},
           {"file_rename", "renameat"},
           {"file_rename", "renameat2"},
           {"tcp_connect", "inet_sock_set_state"},
           {"tcp_established", "inet_sock_set_state"},
           {"tcp_close", "inet_sock_set_state"}}) {
    attached = attached && status(operation, via) == "attached";
  }
  check.expect(attached, "coverage lists every observed operation as attached");
  const std::string legacy =
      coverage.value("architecture", "") == "aarch64" ? "not_applicable" : "attached";
  check.expect(status("file_open", "open") == legacy && status("file_unlink", "unlink") == legacy &&
                   status("file_rename", "rename") == legacy,
               "coverage states the legacy path calls as " + legacy + " on this architecture");
  const auto not_observed = coverage.value("not_observed", std::vector<std::string>{});
  bool listed = !inputs.expectations.not_observed.empty();
  for (const auto& name : inputs.expectations.not_observed) {
    listed =
        listed && std::find(not_observed.begin(), not_observed.end(), name) != not_observed.end();
  }
  check.expect(listed, "coverage lists what is never observed (" +
                           join(inputs.expectations.not_observed) + ")");
}

void check_health(Checker& check, const FileNetInputs& inputs, bool expect_source_loss) {
  const auto lines = lines_of(inputs.health_text);
  bool all_valid = !lines.empty();
  bool any_groups = false;
  bool any_source_loss = false;
  std::string last_state;
  for (const auto line : lines) {
    try {
      const json snapshot = json::parse(line);
      // Health 1.2 (Phase 1C runs), 1.3 (Phase 1D additions) or 1.4 (DEC-1D-122, DEC-1D-123).
      const std::string version = snapshot.value("schema_version", "");
      all_valid = all_valid && (version == "1.2" || version == "1.3" || version == "1.4") &&
                  snapshot.value("source_kind", "") == "live_kernel";
      const json groups = snapshot.value("kernel_groups", json());
      any_groups = any_groups || (groups.is_object() && groups.value("file", json()).is_object() &&
                                  groups.value("network", json()).is_object());
      last_state = snapshot.value("state", "");
      for (const auto& reason : snapshot.at("degraded_reasons")) {
        any_source_loss = any_source_loss || (snapshot.value("state", "") == "degraded" &&
                                              reason.get<std::string>() == "source_loss");
      }
    } catch (const std::exception&) {
      all_valid = false;
    }
  }
  check.expect(all_valid, "health lines are contract 1.2 or 1.3 and labeled live_kernel");
  check.expect(any_groups, "health carries the file and network group counters");
  check.expect(last_state == "stopped", "the last health record is stopped", last_state);
  if (expect_source_loss) {
    check.expect(any_source_loss, "health shows degraded with source_loss during the overflow");
  }
}

bool contains_bytes(std::span<const std::byte> haystack, std::string_view needle) {
  if (needle.empty() || needle.size() > haystack.size()) {
    return false;
  }
  const auto matches = [](std::byte left, char right) {
    return left == static_cast<std::byte>(static_cast<unsigned char>(right));
  };
  return std::search(haystack.begin(), haystack.end(), needle.begin(), needle.end(), matches) !=
         haystack.end();
}

/// The raw capture holds parseable records of the workload's cgroup only, file records only
/// with paths below the verbatim root, and no marker bytes.
void check_raw_capture(Checker& check, const Run& run, const FileNetInputs& inputs) {
  if (!inputs.raw_capture_text.has_value()) {
    return;
  }
  const auto records = parse_raw_capture(*inputs.raw_capture_text);
  check.expect(records.has_value(), "the raw capture parses");
  if (!records.has_value()) {
    return;
  }
  const json capture = run.summary.value("raw_capture", json());
  const std::size_t stated = capture.is_object() ? capture.value("captured", std::size_t{0}) : 0;
  const std::size_t limit = capture.is_object() ? capture.value("max_records", std::size_t{0}) : 0;
  check.expect(records.value().size() == stated && stated <= limit && limit <= kRawCaptureLimit &&
                   decimal_field(capture, "not_found") == 0U,
               "the capture is bounded and holds as many records as the summary states",
               std::to_string(records.value().size()) + " records, limit " + std::to_string(limit));
  bool parse = true;
  bool scoped = true;
  bool paths_allowed = true;
  bool no_markers = true;
  std::size_t files = 0;
  std::size_t networks = 0;
  const std::string below_root = run.manifest.root + "/";
  const auto path_allowed = [&](const wire::ParsedPath& path) {
    const std::string_view text = path.text.view();
    return text.empty() || text == run.manifest.root || text.starts_with(below_root);
  };
  for (const auto& bytes : records.value()) {
    const auto parsed = wire::parse_raw_event(bytes);
    if (!parsed.has_value()) {
      parse = false;
      continue;
    }
    scoped = scoped && parsed.value().cgroup_id == run.manifest.cgroup_id;
    if (const auto* file = std::get_if<wire::ParsedFile>(&parsed.value().detail)) {
      ++files;
      paths_allowed = paths_allowed && path_allowed(file->path) && path_allowed(file->new_path);
    }
    networks += std::holds_alternative<wire::ParsedNetwork>(parsed.value().detail) ? 1U : 0U;
    paths_allowed = paths_allowed && parsed.value().filename.empty();
    for (const auto& marker : inputs.forbidden_markers) {
      no_markers = no_markers && !contains_bytes(bytes, marker);
    }
  }
  check.expect(parse, "every captured record passes the parser");
  check.expect(scoped, "every captured record is of the synthetic workload's cgroup");
  check.expect(paths_allowed,
               "captured file records carry only paths the policy writes in full, and no exec "
               "filename");
  check.expect(no_markers, "no marker bytes in any captured record");
  check.expect(files > 0 && networks > 0, "the capture holds file and network records",
               std::to_string(files) + " file, " + std::to_string(networks) + " network");
}

void check_no_loss(Checker& check, const Run& run, const KernelView& kernel) {
  check.expect(kernel.rb_reserve_failed == 0 && kernel.seq_gaps == 0, "no ring buffer loss",
               "rb_reserve_failed=" + std::to_string(kernel.rb_reserve_failed));
  check.expect(kernel.undelivered == 0, "nothing left undelivered at stop",
               std::to_string(kernel.undelivered));
  const json pipeline = run.summary.value("pipeline", json::object());
  const auto dropped = decimal_field(pipeline, "dropped_by_policy");
  const auto filtered = decimal_field(pipeline, "filtered");
  const auto rejected = decimal_field(pipeline, "parser_rejected");
  const auto failed = decimal_field(pipeline, "normalize_failed");
  const bool known = dropped && filtered && rejected && failed;
  check.expect(known && *rejected == 0 && *failed == 0,
               "no record was rejected by the parser or failed to normalize");
  check.expect(known && kernel.emitted == run.events.size() + *dropped + *filtered,
               "every emitted record became an event or was dropped by policy",
               std::to_string(kernel.emitted) + " emitted, " + std::to_string(run.events.size()) +
                   " events");
  check.expect(kernel.file_compat_ignored == 0 && kernel.file_store_failed == 0 &&
                   kernel.network_track_failed == 0,
               "no 32-bit system call was ignored and no map insert failed");
  if (kernel.recursion_misses != 0 || kernel.file_exit_without_enter != 0) {
    check.note("recursion_misses=" + std::to_string(kernel.recursion_misses) +
               " exit_without_enter=" + std::to_string(kernel.file_exit_without_enter) +
               " (counted visibility gaps; see the summary)");
  }
}

void check_overflow(Checker& check, const Run& run, const KernelView& kernel,
                    const FileNetInputs& inputs) {
  check.expect(kernel.rb_reserve_failed > 0,
               "the overflow run lost records at the ring buffer (counted)");
  check.expect(kernel.seq_gaps <= kernel.rb_reserve_failed + kernel.undelivered,
               "kernel_seq gaps never exceed the counted loss (reservation failures plus records "
               "left in the ring buffer)",
               std::to_string(kernel.seq_gaps) + " gaps");
  const json source = run.summary.value("source_counters", json::object());
  const auto dropped = decimal_field(source, "dropped_at_source");
  check.expect(dropped.has_value() && *dropped == kernel.rb_reserve_failed + kernel.undelivered,
               "dropped_at_source = rb_reserve_failed of all groups + undelivered_at_stop");
  check_health(check, inputs, true);
}

}  // namespace

std::optional<FileNetMode> parse_file_net_mode(std::string_view text) noexcept {
  if (text == "file-net") {
    return FileNetMode::complete;
  }
  if (text == "file-net-overflow") {
    return FileNetMode::overflow;
  }
  return std::nullopt;
}

Result<FileNetExpectations> parse_file_net_expectations(std::string_view text) {
  try {
    const json document = json::parse(text);
    if (document.at("schema").get<std::string>() != kExpectationsSchema ||
        document.at("schema_version").get<std::string>() != "1.0") {
      return fail<FileNetExpectations>(ErrorCode::invalid_record,
                                       "not file and network lab expectations 1.0");
    }
    FileNetExpectations expectations;
    expectations.effective_capabilities =
        document.at("effective_capabilities").get<std::vector<std::string>>();
    expectations.hooks = document.at("hooks").get<std::vector<std::string>>();
    expectations.not_observed = document.at("not_observed").get<std::vector<std::string>>();
    if (expectations.hooks.empty() || expectations.not_observed.empty()) {
      return fail<FileNetExpectations>(ErrorCode::invalid_record,
                                       "hooks and not_observed must not be empty");
    }
    return Result<FileNetExpectations>::success(std::move(expectations));
  } catch (const std::exception& error) {
    return fail<FileNetExpectations>(ErrorCode::invalid_record,
                                     std::string{"invalid expectations: "} + error.what());
  }
}

LabCheckResult check_file_net_run(const FileNetInputs& inputs) {
  Checker check;
  Run run;
  try {
    run.summary = json::parse(inputs.summary_text);
  } catch (const std::exception&) {
    check.expect(false, "summary is JSON");
    return check.result();
  }
  check.expect(run.summary.value("schema", "") == "agentforge.sensor.lab_smoke_summary",
               "summary schema");
  const auto descriptors = run.summary.find("bpf_descriptors_after_stop");
  check.expect(descriptors != run.summary.end() && descriptors->is_number_unsigned() &&
                   descriptors->get<std::uint64_t>() == 0,
               "no BPF descriptor left in the loader after stop");
  detail::check_markers(check, inputs.forbidden_markers, inputs.scanned,
                        "no argv, environment, file name, file content or payload marker in any "
                        "output");
  const auto manifest = parse_workload_manifest(inputs.manifest_text);
  check.expect(manifest.has_value() && manifest->done,
               "the workload's manifest is complete: every call behaved as its sequence expects");
  if (!manifest.has_value()) {
    return check.result();
  }
  run.manifest = *manifest;

  bool events_parse = true;
  for (const auto line : lines_of(inputs.events_text)) {
    if (auto event = parse_event(line); event.has_value()) {
      run.events.push_back(std::move(*event));
    } else {
      events_parse = false;
    }
  }

  check_summary(check, run, inputs);
  const auto kernel = kernel_view(run.summary);
  check.expect(kernel.has_value(), "summary carries the counters of every hook group");
  if (!kernel.has_value()) {
    return check.result();
  }
  check_delivered(check, run, events_parse, inputs);
  check.expect(allowlist_of(run.summary) == std::set<std::uint64_t>{run.manifest.cgroup_id},
               "the allowlist is exactly the workload's cgroup");
  check_coverage(check, run, inputs);

  if (inputs.mode == FileNetMode::overflow) {
    check_overflow(check, run, *kernel, inputs);
    return check.result();
  }
  check_no_loss(check, run, *kernel);
  check_process_correlation(check, run);
  check_file_steps(check, run);
  check_tcp_steps(check, run);
  check_control_absent(check, run, inputs, *kernel);
  check_health(check, inputs, false);
  check_raw_capture(check, run, inputs);
  return check.result();
}

}  // namespace agentforge::sensor::lab
