// Tests of the Phase 1C lab checker with SYNTHETIC inputs built here. They prove the checker's
// logic only; they are not lab evidence and say nothing about kernel behavior.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <variant>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "lab_check.hpp"
#include "lab_tools.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor::lab {
namespace {

using json = nlohmann::json;

constexpr std::uint64_t kCgroup = 4242;
constexpr std::uint64_t kControlCgroup = 77;
constexpr std::uint32_t kUid = 1000;
constexpr std::uint32_t kPid = 700;
constexpr std::uint32_t kParent = 650;
constexpr std::uint32_t kControlPid = 900;
constexpr std::uint64_t kStart = 7000;
constexpr const char* kBoot = "0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6";
constexpr const char* kComm = "af_lab_workload";
constexpr const char* kPolicy = "lab-file-net-1";
// The synthetic root is the directory of the harness's sample records, so that the raw capture
// tests can use them.
const std::string kRoot = "/srv/synthetic/work";
const std::string kMarker = "AF-MARKER-NAME-1c";

json identity(const std::string& schema, const std::string& version, std::uint64_t seq,
              std::uint32_t pid = kPid, std::uint64_t cgroup = kCgroup) {
  return json{
      {"schema", schema},
      {"schema_version", version},
      {"source_kind", "live_kernel"},
      {"collector_id", "lab"},
      {"boot_id", kBoot},
      {"stream_epoch", "1"},
      {"sequence", std::to_string(seq)},
      {"monotonic_ns", std::to_string(kStart + seq * 10)},
      {"observed_time_utc", nullptr},
      {"process",
       {{"pid", pid}, {"start_time_ns", std::to_string(kStart)}, {"uid", kUid}, {"comm", kComm}}},
      {"cgroup_id", std::to_string(cgroup)},
      {"synthetic_workload_id", "lab-file-net"}};
}

json process_event(std::uint64_t seq, const std::string& type, std::optional<int> exit_code) {
  json record = identity("agentforge.sensor.process_event", "1.1", seq);
  record["event_type"] = type;
  record["parent"] = {{"pid", kParent}, {"start_time_ns", "6000"}};
  record["exit_code"] = exit_code.has_value() ? json(*exit_code) : json(nullptr);
  return record;
}

struct FileSpec {
  std::string operation{"open"};
  json dirfd;  // null: the working directory
  json path;
  std::string redaction{"verbatim"};
  json new_path;
  std::string new_redaction;
  std::string flags{"0"};
  std::vector<std::string> names;
  json mode;
  int error{0};
  std::string result{"ok"};
};

json dirfd_object(const json& fd) {
  return fd.is_null() ? json{{"kind", "cwd"}, {"fd", nullptr}}
                      : json{{"kind", "descriptor"}, {"fd", fd}};
}

json file_event(std::uint64_t seq, const FileSpec& spec) {
  json record = identity("agentforge.sensor.file_event", "1.0", seq);
  const bool rename = spec.operation == "rename";
  record["tid"] = kPid;
  record["operation"] = spec.operation;
  record["dirfd"] = dirfd_object(spec.dirfd);
  record["path"] = spec.path;
  record["path_truncated"] = false;
  record["path_redaction"] = spec.redaction;
  record["path_resolution"] = "unresolved_requested";
  record["new_dirfd"] = rename ? dirfd_object(nullptr) : json(nullptr);
  record["new_path"] = rename ? spec.new_path : json(nullptr);
  record["new_path_truncated"] = rename ? json(false) : json(nullptr);
  record["new_path_redaction"] = rename ? json(spec.new_redaction) : json(nullptr);
  record["flags"] = {{"raw", spec.flags}, {"abi", "linux_arm"}, {"names", spec.names}};
  record["mode"] = spec.mode;
  record["result"] = spec.result;
  record["errno"] = spec.error == 0 ? json(nullptr) : json(spec.error);
  record["redaction_policy_version"] = kPolicy;
  return record;
}

/// The manifest entry af_lab_workload writes for the same call.
json file_step(const std::string& name, const FileSpec& spec, bool emitted = true) {
  const bool rename = spec.operation == "rename";
  return json{{"step", name},
              {"operation", spec.operation},
              {"via", rename ? "renameat2" : "openat"},
              {"emitted", emitted},
              {"tid", kPid},
              {"dirfd", spec.dirfd},
              {"path", emitted ? spec.path : json(nullptr)},
              {"path_redaction", emitted ? json(spec.redaction) : json(nullptr)},
              {"path_truncated", false},
              {"new_dirfd", nullptr},
              {"new_path", rename && emitted ? spec.new_path : json(nullptr)},
              {"new_path_redaction", rename && emitted ? json(spec.new_redaction) : json(nullptr)},
              {"flags", spec.flags},
              {"flag_names", spec.names},
              {"mode", spec.mode},
              {"errno", spec.error}};
}

json network_event(std::uint64_t seq, const std::string& operation, const std::string& cookie,
                   int dst_port, const json& src_port, const std::string& old_state,
                   const std::string& new_state) {
  json record = identity("agentforge.sensor.network_event", "1.0", seq);
  record["tid"] = kPid;
  record["operation"] = operation;
  record["family"] = "ipv4";
  record["protocol"] = "tcp";
  record["direction"] = "outbound";
  record["src_addr"] = "127.0.0.1";
  record["src_port"] = src_port;
  record["dst_addr"] = "127.0.0.1";
  record["dst_port"] = dst_port;
  record["old_state"] = old_state;
  record["new_state"] = new_state;
  record["addr_scope"] = "loopback";
  record["attribution"] = operation == "tcp_connect" ? "process_context" : "socket_map";
  record["socket_cookie"] = cookie;
  return record;
}

json workload_manifest(std::uint32_t pid, std::uint64_t cgroup, const std::string& root) {
  return json{{"schema", "agentforge.sensor.lab_file_net_manifest"},
              {"schema_version", "1.0"},
              {"pid", pid},
              {"ppid", kParent},
              {"uid", kUid},
              {"cgroup_id", std::to_string(cgroup)},
              {"comm", kComm},
              {"root", root},
              {"policy_version", kPolicy},
              {"file_ops", json::array()},
              {"dropped_by_policy", 0},
              {"tcp", json::array()},
              {"ipv6", "used"},
              {"burst", 0},
              {"done", true}};
}

json coverage() {
  json operations = json::array();
  const auto add = [&](const char* operation, const char* via, const char* status) {
    operations.push_back({{"operation", operation}, {"via", via}, {"status", status}});
  };
  add("process_exec", "sched_process_exec", "attached");
  add("process_exit", "sched_process_exit", "attached");
  add("file_open", "openat", "attached");
  add("file_open", "openat2", "attached");
  add("file_open", "open", "not_applicable");
  add("file_open", "creat", "not_applicable");
  add("file_unlink", "unlinkat", "attached");
  add("file_unlink", "unlink", "not_applicable");
  add("file_rename", "renameat", "attached");
  add("file_rename", "renameat2", "attached");
  add("file_rename", "rename", "not_applicable");
  add("tcp_connect", "inet_sock_set_state", "attached");
  add("tcp_established", "inet_sock_set_state", "attached");
  add("tcp_close", "inet_sock_set_state", "attached");
  return json{{"architecture", "aarch64"},
              {"file_open_mode", "all"},
              {"operations", operations},
              {"not_observed", {"file_content", "packet_payloads", "udp"}}};
}

struct Synthetic {
  std::vector<json> events;
  json summary;
  json report;
  json manifest;
  json control;
  std::string health;
};

json health_line(const std::string& state, const json& reasons = json::array()) {
  return json{{"schema_version", "1.2"},
              {"source_kind", "live_kernel"},
              {"state", state},
              {"degraded_reasons", reasons},
              {"kernel_counters", {{"seen", "1"}}},
              {"kernel_groups", {{"file", {{"emitted", "1"}}}, {"network", {{"emitted", "1"}}}}}};
}

// The workload's exec, one incidental redacted open, six reported file steps and one dropped
// step, an established connection, a refused connection and the exit.
Synthetic complete_run() {
  Synthetic run;
  run.manifest = workload_manifest(kPid, kCgroup, kRoot);
  run.control = workload_manifest(kControlPid, kControlCgroup, "/srv/synthetic/control");
  run.control["tcp"] = {{{"step", "ipv4_exchange"}}, {{"step", "ipv4_refused"}}};
  std::uint64_t seq = 0;
  const auto file = [&](const std::string& name, const FileSpec& spec) {
    run.events.push_back(file_event(++seq, spec));
    run.manifest["file_ops"].push_back(file_step(name, spec));
  };

  run.events.push_back(process_event(++seq, "process_exec", std::nullopt));
  // The dynamic loader's open: in scope, outside the root, so redacted. Not in the manifest.
  run.events.push_back(file_event(++seq, FileSpec{"open",
                                                  nullptr,
                                                  "<redacted>",
                                                  "redacted",
                                                  {},
                                                  "",
                                                  "524288",
                                                  {"O_RDONLY"},
                                                  nullptr,
                                                  0,
                                                  "ok"}));
  file("create", FileSpec{"open",
                          nullptr,
                          kRoot + "/a.txt",
                          "verbatim",
                          {},
                          "",
                          "524481",
                          {"O_WRONLY", "O_CREAT", "O_EXCL"},
                          416,
                          0,
                          "ok"});
  file("missing", FileSpec{"open",
                           nullptr,
                           kRoot + "/missing.txt",
                           "verbatim",
                           {},
                           "",
                           "524288",
                           {},
                           nullptr,
                           2,
                           "ENOENT"});
  file("relative",
       FileSpec{"open", 5, "<redacted>", "redacted", {}, "", "524353", {}, 384, 0, "ok"});
  file("private", FileSpec{"open",
                           nullptr,
                           kRoot + "/private/<redacted>",
                           "prefix_only",
                           {},
                           "",
                           "524353",
                           {},
                           384,
                           0,
                           "ok"});
  run.manifest["file_ops"].push_back(file_step(
      "secret", FileSpec{"open", nullptr, nullptr, "", {}, "", "524353", {}, 384, 0, "ok"}, false));
  run.manifest["dropped_by_policy"] = 1;
  file("bad_pointer",
       FileSpec{
           "open", nullptr, nullptr, "unavailable", {}, "", "524288", {}, nullptr, 14, "EFAULT"});
  file("rename_noreplace", FileSpec{"rename",
                                    nullptr,
                                    kRoot + "/a.txt",
                                    "verbatim",
                                    kRoot + "/c.txt",
                                    "verbatim",
                                    "1",
                                    {"RENAME_NOREPLACE"},
                                    nullptr,
                                    0,
                                    "ok"});

  run.events.push_back(
      network_event(++seq, "tcp_connect", "11", 18080, nullptr, "close", "syn_sent"));
  run.events.push_back(
      network_event(++seq, "tcp_established", "11", 18080, 40000, "syn_sent", "established"));
  run.events.push_back(network_event(++seq, "tcp_close", "11", 18080, 40000, "fin_wait2", "close"));
  run.events.push_back(
      network_event(++seq, "tcp_connect", "12", 18081, nullptr, "close", "syn_sent"));
  run.events.push_back(
      network_event(++seq, "tcp_close", "12", 18081, nullptr, "syn_sent", "close"));
  run.manifest["tcp"] = {{{"step", "ipv4_exchange"},
                          {"family", "ipv4"},
                          {"dst_addr", "127.0.0.1"},
                          {"dst_port", 18080},
                          {"src_port", 40000},
                          {"established", true}},
                         {{"step", "ipv4_refused"},
                          {"family", "ipv4"},
                          {"dst_addr", "127.0.0.1"},
                          {"dst_port", 18081},
                          {"src_port", nullptr},
                          {"established", false}}};
  run.events.push_back(process_event(++seq, "process_exit", 0));

  json hooks = json::array();
  for (const char* name : {"tp_btf/sched_process_exec", "tp_btf/sched_process_exit",
                           "tp_btf/sys_enter", "tp_btf/sys_exit", "tp_btf/inet_sock_set_state"}) {
    hooks.push_back({{"name", name}, {"status", "attached"}, {"detail", "required"}});
  }
  // 2 process, 8 file (7 events and the dropped step) and 5 network records were emitted.
  run.summary = json{
      {"schema", "agentforge.sensor.lab_smoke_summary"},
      {"result", "completed"},
      {"stop_reason", "SIGTERM"},
      {"architecture", "aarch64"},
      {"boot_id", kBoot},
      {"collector_id", "lab"},
      {"source_kind", "live_kernel"},
      {"effective_capabilities", {"cap_perfmon", "cap_bpf"}},
      {"hooks", hooks},
      {"hook_groups", {{"file", "required"}, {"network", "required"}}},
      {"redaction_policy_version", kPolicy},
      {"coverage", coverage()},
      {"kernel_counters",
       {{"seen", "40"},
        {"filtered", "38"},
        {"thread_exits_ignored", "0"},
        {"emitted", "2"},
        {"rb_reserve_failed", "0"},
        {"read_errors", "0"}}},
      {"kernel_groups",
       {{"seq_allocated", "15"},
        {"recursion_misses", "0"},
        {"file",
         {{"enter_seen", "60"},
          {"enter_filtered", "52"},
          {"stored", "8"},
          {"store_failed", "0"},
          {"exit_seen", "60"},
          {"exit_filtered", "52"},
          {"exit_without_enter", "0"},
          {"skipped_by_mode", "0"},
          {"emitted", "8"},
          {"rb_reserve_failed", "0"},
          {"read_errors", "1"},
          {"compat_ignored", "0"}}},
        {"network",
         {{"seen", "30"},
          {"filtered", "2"},
          {"unattributed_transitions", "15"},
          {"intermediate", "8"},
          {"emitted", "5"},
          {"rb_reserve_failed", "0"},
          {"track_failed", "0"},
          {"read_errors", "0"}}}}},
      {"kernel_seq_gaps", "0"},
      {"undelivered_at_stop", "0"},
      {"source_counters", {{"received", "15"}, {"dropped_at_source", "0"}, {"malformed", "0"}}},
      {"pipeline",
       {{"parser_accepted", "15"},
        {"parser_rejected", "0"},
        {"filtered", "0"},
        {"dropped_by_policy", "1"},
        {"normalize_failed", "0"}}},
      {"degraded_reasons", json::array()},
      {"reconciliation",
       {{"kernel", true},
        {"file_group", true},
        {"network_group", true},
        {"sequence_allocation", true},
        {"kernel_to_userspace", true},
        {"pipeline", true}}},
      {"raw_capture", nullptr},
      {"bpf_descriptors_after_stop", 0},
      {"cgroup_allowlist", {std::to_string(kCgroup)}}};
  run.report = json{{"schema", "agentforge.sensor.capability_report"},
                    {"schema_version", "1.1"},
                    {"start", "ok"},
                    {"coverage", coverage()}};
  run.health = health_line("running").dump() + "\n" + health_line("stopped").dump() + "\n";
  return run;
}

FileNetInputs inputs_for(const Synthetic& run, FileNetMode mode = FileNetMode::complete) {
  FileNetInputs inputs;
  inputs.mode = mode;
  for (const auto& record : run.events) {
    inputs.events_text += record.dump() + "\n";
  }
  inputs.summary_text = run.summary.dump();
  inputs.report_text = run.report.dump();
  inputs.health_text = run.health;
  inputs.manifest_text = run.manifest.dump();
  inputs.control_manifest_text = run.control.dump();
  inputs.expectations =
      FileNetExpectations{{"cap_perfmon", "cap_bpf"},
                          {"tp_btf/sched_process_exec", "tp_btf/sched_process_exit",
                           "tp_btf/sys_enter", "tp_btf/sys_exit", "tp_btf/inet_sock_set_state"},
                          {"file_content", "packet_payloads", "udp"}};
  inputs.forbidden_markers = {kMarker, "AF-MARKER-PAYLOAD-1c"};
  inputs.scanned = {{"events", inputs.events_text},
                    {"summary", inputs.summary_text},
                    {"health", inputs.health_text},
                    {"report", inputs.report_text}};
  return inputs;
}

bool failed_with(const LabCheckResult& result, const std::string& prefix) {
  return std::any_of(result.failed.begin(), result.failed.end(),
                     [&](const std::string& name) { return name.starts_with(prefix); });
}

void expect_ok(const LabCheckResult& result) {
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }
}

void renumber(Synthetic& run) {
  for (std::size_t index = 0; index < run.events.size(); ++index) {
    run.events[index]["sequence"] = std::to_string(index + 1);
  }
}

TEST(LabCheckFileNet, ACompleteSyntheticRunPasses) {
  const auto result = check_file_net_run(inputs_for(complete_run()));
  expect_ok(result);
  EXPECT_TRUE(result.notes.empty());
  EXPECT_GT(result.passed.size(), 40U);
}

TEST(LabCheckFileNet, AMissingFileStepFails) {
  Synthetic run = complete_run();
  run.events.erase(run.events.begin() + 3);  // the ENOENT open
  renumber(run);
  run.summary["kernel_groups"]["file"]["emitted"] = "7";
  const auto result = check_file_net_run(inputs_for(run));
  EXPECT_TRUE(failed_with(result, "file step missing"));
  EXPECT_FALSE(failed_with(result, "file step create"));
}

TEST(LabCheckFileNet, AStepReportedWithTheWrongResultFails) {
  Synthetic run = complete_run();
  run.events[3]["errno"] = nullptr;
  run.events[3]["result"] = "ok";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "file step missing"));
  run = complete_run();
  run.events[2]["mode"] = 420;
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "file step create"));
  run = complete_run();
  run.events[4]["dirfd"] = {{"kind", "cwd"}, {"fd", nullptr}};
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "file step relative"));
}

TEST(LabCheckFileNet, StepsMustAppearInTheOrderOfTheManifest) {
  Synthetic run = complete_run();
  std::swap(run.events[2], run.events[3]);  // create and missing
  renumber(run);
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "file step missing"));
}

TEST(LabCheckFileNet, APathWrittenInClearOutsideTheManifestFails) {
  Synthetic run = complete_run();
  run.events[1]["path"] = "/etc/hostname";
  run.events[1]["path_redaction"] = "verbatim";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "no path is written in clear"));
}

TEST(LabCheckFileNet, AnEventUnderTheDroppedDirectoryFails) {
  Synthetic run = complete_run();
  run.events[1]["path"] = kRoot + "/secret/s.txt";
  const auto result = check_file_net_run(inputs_for(run));
  EXPECT_TRUE(failed_with(result, "no event carries a path under the dropped directory"));
}

TEST(LabCheckFileNet, AnUncountedPolicyDropFails) {
  Synthetic run = complete_run();
  run.summary["pipeline"]["dropped_by_policy"] = "0";
  const auto result = check_file_net_run(inputs_for(run));
  EXPECT_TRUE(failed_with(result, "dropped_by_policy counts exactly"));
  EXPECT_TRUE(failed_with(result, "every emitted record became an event"));
}

TEST(LabCheckFileNet, AMarkerInAnyOutputFails) {
  FileNetInputs inputs = inputs_for(complete_run());
  inputs.scanned.emplace_back("stderr", "path=" + kRoot + "/private/p-" + kMarker + ".txt");
  EXPECT_TRUE(failed_with(check_file_net_run(inputs), "no argv, environment, file name"));
}

TEST(LabCheckFileNet, AnEventWithAnotherProcessKeyBreaksTheCorrelation) {
  Synthetic run = complete_run();
  run.events[2]["process"]["start_time_ns"] = "7001";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)),
                          "process-to-file and process-to-network correlation"));
  run = complete_run();
  run.events[9]["process"]["start_time_ns"] = "7001";  // the established event
  const auto result = check_file_net_run(inputs_for(run));
  EXPECT_TRUE(failed_with(result, "process-to-file and process-to-network correlation"));
  EXPECT_TRUE(failed_with(result, "TCP step ipv4_exchange"));
}

TEST(LabCheckFileNet, AMissingExecOrExitFails) {
  Synthetic run = complete_run();
  run.events.erase(run.events.begin());
  renumber(run);
  run.summary["kernel_counters"]["emitted"] = "1";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "the workload's exec is observed"));
  run = complete_run();
  run.events.back()["exit_code"] = 256;
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "the workload's exit is observed"));
}

TEST(LabCheckFileNet, AConnectionWithoutCloseOrWithAnotherSocketFails) {
  Synthetic run = complete_run();
  run.events[10]["socket_cookie"] = "99";  // the close of the first connection
  const auto result = check_file_net_run(inputs_for(run));
  EXPECT_TRUE(failed_with(result, "TCP step ipv4_exchange"));
  EXPECT_TRUE(failed_with(result, "the workload has no network event outside"));
  EXPECT_FALSE(failed_with(result, "TCP step ipv4_refused"));
}

TEST(LabCheckFileNet, ARefusedConnectMustNotBeReportedAsEstablished) {
  Synthetic run = complete_run();
  run.events[12]["old_state"] = "established";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "TCP step ipv4_refused"));
}

TEST(LabCheckFileNet, AWrongSourcePortOrAttributionFails) {
  Synthetic run = complete_run();
  run.events[9]["src_port"] = 40001;
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "TCP step ipv4_exchange"));
  run = complete_run();
  run.events[9]["attribution"] = "process_context";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "TCP step ipv4_exchange"));
}

TEST(LabCheckFileNet, AnEventOfTheControlWorkloadFails) {
  Synthetic run = complete_run();
  json leaked = file_event(
      run.events.size() + 1,
      FileSpec{"open", nullptr, "<redacted>", "redacted", {}, "", "0", {}, nullptr, 0, "ok"});
  leaked["process"]["pid"] = kControlPid;
  run.events.push_back(leaked);
  run.summary["kernel_groups"]["file"]["emitted"] = "9";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "negative test: no process, file"));

  run = complete_run();
  run.events[1]["cgroup_id"] = std::to_string(kControlCgroup);
  const auto result = check_file_net_run(inputs_for(run));
  EXPECT_TRUE(failed_with(result, "negative test: no process, file"));
  EXPECT_TRUE(failed_with(result, "every event is in an allowlisted cgroup"));
}

TEST(LabCheckFileNet, TheControlWorkloadMustBeFilteredInTheKernel) {
  Synthetic run = complete_run();
  run.summary["kernel_groups"]["network"]["filtered"] = "1";  // the control made two connects
  EXPECT_TRUE(
      failed_with(check_file_net_run(inputs_for(run)), "out-of-scope activity was counted"));
  FileNetInputs inputs = inputs_for(complete_run());
  inputs.control_manifest_text.reset();
  EXPECT_TRUE(failed_with(check_file_net_run(inputs), "the control workload's manifest"));
  inputs = inputs_for(complete_run());
  inputs.scanned.emplace_back("stderr", "open /srv/synthetic/control/a.txt");
  EXPECT_TRUE(failed_with(check_file_net_run(inputs), "negative test: the control workload's"));
}

TEST(LabCheckFileNet, AnyFailedReconciliationFails) {
  for (const char* key : {"kernel", "file_group", "network_group", "sequence_allocation",
                          "kernel_to_userspace", "pipeline"}) {
    Synthetic run = complete_run();
    run.summary["reconciliation"][key] = false;
    EXPECT_FALSE(check_file_net_run(inputs_for(run)).ok()) << key;
  }
}

TEST(LabCheckFileNet, LossFailsACompleteRunAndIsRequiredInAnOverflowRun) {
  Synthetic run = complete_run();
  run.summary["kernel_groups"]["file"]["rb_reserve_failed"] = "4";
  run.summary["kernel_seq_gaps"] = "3";
  run.summary["source_counters"]["dropped_at_source"] = "4";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "no ring buffer loss"));

  run.health =
      health_line("degraded", {"source_loss"}).dump() + "\n" + health_line("stopped").dump() + "\n";
  expect_ok(check_file_net_run(inputs_for(run, FileNetMode::overflow)));

  run.summary["kernel_seq_gaps"] = "5";  // more gaps than counted loss
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run, FileNetMode::overflow)),
                          "kernel_seq gaps never exceed"));
  run = complete_run();
  run.health =
      health_line("degraded", {"source_loss"}).dump() + "\n" + health_line("stopped").dump() + "\n";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run, FileNetMode::overflow)),
                          "the overflow run lost records"));
}

TEST(LabCheckFileNet, CoverageMustBeStatedAndComplete) {
  Synthetic run = complete_run();
  run.summary["coverage"]["operations"][3]["status"] = "failed";  // openat2
  const auto result = check_file_net_run(inputs_for(run));
  EXPECT_TRUE(failed_with(result, "coverage lists every observed operation"));
  EXPECT_TRUE(failed_with(result, "the capability report and the final health"));

  run = complete_run();
  run.summary["coverage"]["not_observed"] = {"file_content"};
  run.report["coverage"]["not_observed"] = {"file_content"};
  EXPECT_TRUE(
      failed_with(check_file_net_run(inputs_for(run)), "coverage lists what is never observed"));

  run = complete_run();
  run.report["schema_version"] = "1.0";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "capability report is contract"));
}

TEST(LabCheckFileNet, AnOptionalGroupOrAnotherPolicyFails) {
  Synthetic run = complete_run();
  run.summary["hook_groups"]["network"] = "optional";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "the file and network hook groups"));
  run = complete_run();
  run.summary["redaction_policy_version"] = "other";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "the run used the lab redaction"));
  run = complete_run();
  run.summary["hooks"][2]["status"] = "failed";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "hook tp_btf/sys_enter attached"));
}

TEST(LabCheckFileNet, HealthMustBeContract12WithGroupCounters) {
  Synthetic run = complete_run();
  json line = health_line("stopped");
  line["schema_version"] = "1.1";
  run.health = line.dump() + "\n";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "health lines are contract 1.2"));
  run = complete_run();
  line = health_line("stopped");
  line["kernel_groups"] = nullptr;
  run.health = line.dump() + "\n";
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "health carries the file"));
}

TEST(LabCheckFileNet, Phase1dMinorsPass) {
  // Process 1.2, file and network 1.1 and health 1.3 (Phase 1D) are accepted, as are the
  // Phase 1C minors.
  Synthetic run = complete_run();
  for (auto& record : run.events) {
    const bool process = record.value("schema", "") == "agentforge.sensor.process_event";
    record["schema_version"] = process ? "1.2" : "1.1";
  }
  std::string health;
  for (const std::string state : {"running", "stopped"}) {
    json line = health_line(state);
    line["schema_version"] = "1.3";
    health += line.dump() + "\n";
  }
  run.health = health;
  expect_ok(check_file_net_run(inputs_for(run)));
}

TEST(LabCheckFileNet, AnUnknownFileMinorFails) {
  Synthetic run = complete_run();
  for (auto& record : run.events) {
    if (record.value("schema", "") == "agentforge.sensor.file_event") {
      record["schema_version"] = "1.2";
      break;
    }
  }
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "every event is a live_kernel"));
}

// DC-VAL-004: the harness passes --workload-id in every run that produces events, with or without
// delivery, so the workload object is checked without lifecycle records too.
constexpr const char* kFileNetWorkload = "lab-file-net";

Synthetic attributed_run() {
  Synthetic run = complete_run();
  for (auto& record : run.events) {
    const bool process = record.value("schema", "") == "agentforge.sensor.process_event";
    record["schema_version"] = process ? "1.2" : "1.1";
    record["workload"] = {{"id", kFileNetWorkload},
                          {"resolution_method", "static_cgroup_map"},
                          {"attribution_method", "configured_cgroup"},
                          {"confidence", "high"},
                          {"workload_class", "synthetic_test"},
                          {"workspace_id", nullptr},
                          {"run_id", nullptr},
                          {"container_id", nullptr}};
  }
  return run;
}

FileNetInputs attributed_inputs(const Synthetic& run, FileNetMode mode = FileNetMode::complete) {
  FileNetInputs inputs = inputs_for(run, mode);
  inputs.workload_id = kFileNetWorkload;
  return inputs;
}

TEST(LabCheckFileNet, WithoutDeliveryEveryEventMustNameTheWorkload) {
  const FileNetInputs inputs = attributed_inputs(attributed_run());
  ASSERT_FALSE(inputs.lifecycle_text.has_value());
  expect_ok(check_file_net_run(inputs));

  // Each of the five fields, wrong on one network event, fails the line.
  const std::vector<std::pair<std::string, json>> defects{{"id", "another-workload"},
                                                          {"resolution_method", "none"},
                                                          {"attribution_method", "unknown"},
                                                          {"confidence", "low"},
                                                          {"workload_class", nullptr}};
  for (const auto& [field, value] : defects) {
    Synthetic run = attributed_run();
    run.events[9]["workload"][field] = value;
    EXPECT_TRUE(
        failed_with(check_file_net_run(attributed_inputs(run)), "every event names the workload"))
        << field;
  }
  // A process event without a workload object fails it.
  Synthetic run = attributed_run();
  run.events[0].erase("workload");
  EXPECT_TRUE(
      failed_with(check_file_net_run(attributed_inputs(run)), "every event names the workload"));
  // The run of another workload ID fails it.
  FileNetInputs other = attributed_inputs(attributed_run());
  other.workload_id = "lab-file-net-overflow";
  EXPECT_TRUE(failed_with(check_file_net_run(other), "every event names the workload"));
}

TEST(LabCheckFileNet, AnOverflowRunWithoutDeliveryChecksTheWorkloadToo) {
  Synthetic run = attributed_run();
  run.summary["kernel_groups"]["file"]["rb_reserve_failed"] = "4";
  run.summary["kernel_seq_gaps"] = "3";
  run.summary["source_counters"]["dropped_at_source"] = "4";
  run.health =
      health_line("degraded", {"source_loss"}).dump() + "\n" + health_line("stopped").dump() + "\n";
  expect_ok(check_file_net_run(attributed_inputs(run, FileNetMode::overflow)));
  run.events[2]["workload"]["confidence"] = "low";
  EXPECT_TRUE(failed_with(check_file_net_run(attributed_inputs(run, FileNetMode::overflow)),
                          "every event names the workload"));
}

TEST(LabCheckFileNet, AnIncompleteManifestFailsAndASkippedIpv6StepIsNoted) {
  Synthetic run = complete_run();
  run.manifest["done"] = false;
  EXPECT_TRUE(failed_with(check_file_net_run(inputs_for(run)), "the workload's manifest"));
  run = complete_run();
  run.manifest["ipv6"] = "unavailable";
  const auto result = check_file_net_run(inputs_for(run));
  expect_ok(result);
  ASSERT_EQ(result.notes.size(), 1U);
  EXPECT_TRUE(result.notes[0].starts_with("NOT RUN: the IPv6 loopback step"));
}

// ---- raw capture ----

std::string capture_of(const std::vector<wire::ParsedEvent>& events) {
  RedactionPolicy policy;
  policy.policy_version = kPolicy;
  policy.rules = {RedactionRule{kRoot, RedactionAction::verbatim}};
  auto clock = test::fixture_clock();
  StaticWorkloadResolver resolver({WorkloadMapping{CgroupId{kCgroup}, "lab-file-net", true}},
                                  std::vector<CgroupId>{CgroupId{kCgroup}});
  FileNetNormalizer normalizer(*clock, resolver, std::string{"lab"}, policy);
  const NormalizationContext context{"lab", test::boot(1), 1, SourceKind::synthetic_fixture};
  RawCapture capture(64);
  for (const auto& event : events) {
    const std::vector<RawRecord> batch{mock::encode(event)};
    capture.remember_batch(batch);
    const auto normalized = normalizer.normalize(event, context);
    if (normalized.has_value()) {
      capture.consider(event, normalized.value());
    }
  }
  return capture.to_json_lines();
}

FileNetInputs with_capture(const std::string& text, std::size_t records) {
  Synthetic run = complete_run();
  run.summary["raw_capture"] = {{"captured", records},
                                {"max_records", 64},
                                {"not_eligible", "0"},
                                {"over_limit", "0"},
                                {"not_found", "0"}};
  FileNetInputs inputs = inputs_for(run);
  inputs.raw_capture_text = text;
  return inputs;
}

TEST(LabCheckFileNet, AValidRawCapturePasses) {
  const std::string text = capture_of({test::sample_file_open(), test::sample_file_rename(),
                                       test::sample_tcp_connect(), test::sample_exit()});
  expect_ok(check_file_net_run(with_capture(text, 4)));
}

TEST(LabCheckFileNet, ARawCaptureMustMatchTheSummaryAndHoldBothKinds) {
  const std::string text = capture_of({test::sample_file_open(), test::sample_tcp_connect()});
  EXPECT_TRUE(failed_with(check_file_net_run(with_capture(text, 3)), "the capture is bounded"));
  const std::string files_only = capture_of({test::sample_file_open()});
  EXPECT_TRUE(failed_with(check_file_net_run(with_capture(files_only, 1)),
                          "the capture holds file and network records"));
  EXPECT_TRUE(failed_with(check_file_net_run(with_capture("garbage\n", 0)), "the raw capture"));
}

// Records that the capture would never keep, written by hand: the checker must still catch them.
std::string hand_made_capture(const std::vector<wire::ParsedEvent>& events) {
  std::string text;
  for (const auto& event : events) {
    const RawRecord record = mock::encode(event);
    std::string hex;
    for (const std::byte value : record.view()) {
      constexpr std::string_view kDigits = "0123456789abcdef";
      hex.push_back(kDigits[std::to_integer<unsigned>(value) >> 4U]);
      hex.push_back(kDigits[std::to_integer<unsigned>(value) & 0xfU]);
    }
    text += json{{"schema", "agentforge.sensor.lab_raw_capture"},
                 {"schema_version", "1.0"},
                 {"size", record.view().size()},
                 {"hex", hex}}
                .dump() +
            "\n";
  }
  return text;
}

TEST(LabCheckFileNet, ACapturedRecordOutsideTheRootOrTheWorkloadFails) {
  wire::ParsedEvent outside = test::sample_file_open();
  auto& file = std::get<wire::ParsedFile>(outside.detail);
  file.path.text = *decltype(file.path.text)::from("/home/user/notes.txt");
  auto result =
      check_file_net_run(with_capture(hand_made_capture({outside, test::sample_tcp_connect()}), 2));
  EXPECT_TRUE(failed_with(result, "captured file records carry only paths"));

  wire::ParsedEvent other_cgroup = test::sample_file_open();
  other_cgroup.cgroup_id = kControlCgroup;
  result = check_file_net_run(
      with_capture(hand_made_capture({other_cgroup, test::sample_tcp_connect()}), 2));
  EXPECT_TRUE(failed_with(result, "every captured record is of the synthetic workload"));

  result = check_file_net_run(
      with_capture(hand_made_capture(
                       {test::sample_exec(), test::sample_file_open(), test::sample_tcp_connect()}),
                   3));
  EXPECT_TRUE(failed_with(result, "captured file records carry only paths"));  // exec filename
}

TEST(LabCheckFileNet, MarkerBytesInACapturedRecordFail) {
  wire::ParsedEvent marked = test::sample_file_open();
  auto& file = std::get<wire::ParsedFile>(marked.detail);
  file.path.text = *decltype(file.path.text)::from(kRoot + "/" + kMarker);
  const auto result =
      check_file_net_run(with_capture(hand_made_capture({marked, test::sample_tcp_connect()}), 2));
  EXPECT_TRUE(failed_with(result, "no marker bytes in any captured record"));
}

// ---- Phase 1D delivery runs: lifecycle records and the export report's loss markers. ----

json lifecycle(std::uint64_t seq, const std::string& type) {
  const bool beat = type == "heartbeat" || type == "sensor_stop";
  const json zero = {
      {"kernel", "0"}, {"staging", "0"}, {"pipeline", "0"}, {"spool", "0"}, {"transport", "0"}};
  const json hooks = {{{"name", "tp_btf/sched_process_exec"}, {"status", "attached"}},
                      {{"name", "tp_btf/sched_process_exit"}, {"status", "attached"}}};
  return json{{"schema", "agentforge.sensor.lifecycle_event"},
              {"schema_version", "1.0"},
              {"lifecycle_type", type},
              {"source_kind", "live_kernel"},
              {"collector_id", "lab"},
              {"boot_id", kBoot},
              {"stream_epoch", "1"},
              {"sequence", std::to_string(seq)},
              {"monotonic_ns", std::to_string(kStart + seq * 10)},
              {"config_version", "lab-delivery-1"},
              {"hooks", type == "sensor_start" ? hooks : json(nullptr)},
              {"loss_marker", nullptr},
              {"loss", beat ? zero : json(nullptr)},
              {"uptime_ns", beat ? json(std::to_string(seq * 1000)) : json(nullptr)}};
}

struct DeliveryRun {
  Synthetic run;
  std::string lifecycle;
};

// The complete run as a delivery run stores it: sensor_start and config_loaded, the events, a
// heartbeat and sensor_stop, numbered together in stream epoch 1.
DeliveryRun delivery_run() {
  DeliveryRun delivery;
  delivery.run = complete_run();
  std::uint64_t seq = 0;
  std::vector<json> records{lifecycle(++seq, "sensor_start"), lifecycle(++seq, "config_loaded")};
  for (auto& event : delivery.run.events) {
    event["sequence"] = std::to_string(++seq);
  }
  records.push_back(lifecycle(++seq, "heartbeat"));
  records.push_back(lifecycle(++seq, "sensor_stop"));
  for (const auto& record : records) {
    delivery.lifecycle += record.dump() + "\n";
  }
  delivery.run.summary["schema_version"] = "1.2";
  delivery.run.summary["last_sequence"] = std::to_string(seq);
  delivery.run.summary["delivery"] = {
      {"stream",
       {{"boot_id", kBoot}, {"stream_epoch", "1"}, {"last_sequence", std::to_string(seq)}}}};
  return delivery;
}

FileNetInputs delivery_inputs(const DeliveryRun& delivery, FileNetMode mode,
                              const std::vector<json>& markers) {
  FileNetInputs inputs = inputs_for(delivery.run, mode);
  inputs.lifecycle_text = delivery.lifecycle;
  inputs.export_report_text =
      json{{"loss_markers", {{"count", markers.size()}, {"listed", markers}, {"truncated", false}}}}
          .dump();
  return inputs;
}

json marker(std::uint64_t from, std::uint64_t to, const std::string& stage) {
  return json{{"boot_id", kBoot},
              {"stream_epoch", "1"},
              {"from_sequence", std::to_string(from)},
              {"to_sequence", std::to_string(to)},
              {"stage", stage},
              {"reason", stage + "_loss"}};
}

TEST(LabCheckFileNet, ADeliveryRunPassesWithTheExportReportAndAMarkerFailsIt) {
  const DeliveryRun delivery = delivery_run();
  expect_ok(check_file_net_run(delivery_inputs(delivery, FileNetMode::complete, {})));
  // A complete run expects no loss: a marker of its stream fails it.
  const auto result =
      check_file_net_run(delivery_inputs(delivery, FileNetMode::complete, {marker(3, 3, "spool")}));
  EXPECT_TRUE(failed_with(result, "the export report lists no loss marker for the stream"));
}

TEST(LabCheckFileNet, AnOverflowDeliveryRunCountsItsMarkedSequencesInTheNumbering) {
  // The pipeline dropped the third event (marked, pipeline stage); the kernel lost records too.
  DeliveryRun delivery = delivery_run();
  const std::uint64_t dropped = std::stoull(delivery.run.events[2]["sequence"].get<std::string>());
  delivery.run.events.erase(delivery.run.events.begin() + 2);
  delivery.run.summary["kernel_groups"]["file"]["rb_reserve_failed"] = "4";
  delivery.run.summary["kernel_seq_gaps"] = "3";
  delivery.run.summary["source_counters"]["dropped_at_source"] = "4";
  delivery.run.health =
      health_line("degraded", {"source_loss"}).dump() + "\n" + health_line("stopped").dump() + "\n";
  const std::string numbering = "data events, lifecycle records and loss-marked sequences";
  const auto with_marker = check_file_net_run(
      delivery_inputs(delivery, FileNetMode::overflow, {marker(dropped, dropped, "pipeline")}));
  EXPECT_FALSE(failed_with(with_marker, numbering));
  EXPECT_TRUE(std::any_of(with_marker.passed.begin(), with_marker.passed.end(),
                          [&](const std::string& name) { return name.starts_with(numbering); }));
  EXPECT_TRUE(failed_with(check_file_net_run(delivery_inputs(delivery, FileNetMode::overflow, {})),
                          numbering));
}

TEST(LabCheckFileNet, ModesAndExpectationsParseStrictly) {
  EXPECT_EQ(parse_file_net_mode("file-net"), FileNetMode::complete);
  EXPECT_EQ(parse_file_net_mode("file-net-overflow"), FileNetMode::overflow);
  EXPECT_FALSE(parse_file_net_mode("smoke").has_value());
  EXPECT_FALSE(parse_file_net_expectations("{}").has_value());
  EXPECT_FALSE(parse_file_net_expectations(
                   R"({"schema":"agentforge.sensor.lab_file_net_expectations",)"
                   R"("schema_version":"1.0","effective_capabilities":[],"hooks":[],)"
                   R"("not_observed":["udp"]})")
                   .has_value());
  const auto parsed = parse_file_net_expectations(
      R"({"schema":"agentforge.sensor.lab_file_net_expectations","schema_version":"1.0",)"
      R"("effective_capabilities":["cap_perfmon","cap_bpf"],"hooks":["tp_btf/sys_enter"],)"
      R"("not_observed":["udp"]})");
  ASSERT_TRUE(parsed.has_value());
  EXPECT_EQ(parsed.value().hooks.size(), 1U);
}

}  // namespace
}  // namespace agentforge::sensor::lab
