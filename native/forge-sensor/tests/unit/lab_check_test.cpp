// Tests of the Phase 1B lab checker with SYNTHETIC inputs built here. They prove the checker's
// logic only; they are not lab evidence and say nothing about kernel behavior.

#include "lab_check.hpp"

#include <algorithm>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

namespace agentforge::sensor::lab {
namespace {

using json = nlohmann::json;

constexpr std::uint64_t kCgroup = 4242;
constexpr std::uint32_t kUid = 1000;
constexpr std::uint32_t kWorkload = 500;
constexpr std::uint64_t kWorkloadStart = 1'000;
constexpr const char* kBoot = "0f1e2d3c-4b5a-4968-8778-a1b2c3d4e5f6";

struct Synthetic {
  std::vector<json> events;
  json summary;
  std::string manifest;
  std::string health;
};

json event(std::uint64_t seq, const std::string& type, std::uint32_t pid, std::uint64_t start,
           const std::string& comm, std::uint32_t ppid, std::uint64_t pstart,
           std::optional<std::int32_t> code) {
  return json{
      {"schema", "agentforge.sensor.process_event"},
      {"schema_version", "1.1"},
      {"event_type", type},
      {"source_kind", "live_kernel"},
      {"collector_id", "lab"},
      {"boot_id", kBoot},
      {"stream_epoch", "1"},
      {"sequence", std::to_string(seq)},
      {"monotonic_ns", std::to_string(start + seq * 10)},
      {"observed_time_utc", nullptr},
      {"process",
       {{"pid", pid}, {"start_time_ns", std::to_string(start)}, {"uid", kUid}, {"comm", comm}}},
      {"parent", {{"pid", ppid}, {"start_time_ns", std::to_string(pstart)}}},
      {"cgroup_id", std::to_string(kCgroup)},
      {"exit_code", code.has_value() ? json(*code) : json(nullptr)},
      {"synthetic_workload_id", nullptr}};
}

LabExpectations expectations() {
  return LabExpectations{2, 7, 3, "true", "sh", {"cap_perfmon", "cap_bpf"}};
}

// Two true children, the exit-7 child, a nested shell with one grandchild, the workload's exit.
Synthetic complete_run() {
  Synthetic run;
  std::uint64_t seq = 0;
  auto add = [&](const std::string& type, std::uint32_t pid, std::uint64_t start,
                 const std::string& comm, std::uint32_t ppid, std::uint64_t pstart,
                 std::optional<std::int32_t> code) {
    run.events.push_back(event(++seq, type, pid, start, comm, ppid, pstart, code));
  };
  for (std::uint32_t pid : {501U, 502U}) {
    add("process_exec", pid, std::uint64_t{pid} * 10, "true", kWorkload, kWorkloadStart,
        std::nullopt);
    add("process_exit", pid, std::uint64_t{pid} * 10, "true", kWorkload, kWorkloadStart, 0);
  }
  add("process_exec", 503, 5030, "sh", kWorkload, kWorkloadStart, std::nullopt);
  add("process_exit", 503, 5030, "sh", kWorkload, kWorkloadStart, 7 << 8);
  add("process_exec", 504, 5040, "sh", kWorkload, kWorkloadStart, std::nullopt);
  add("process_exec", 505, 5050, "true", 504, 5040, std::nullopt);
  add("process_exit", 505, 5050, "true", 504, 5040, 0);
  add("process_exit", 504, 5040, "sh", kWorkload, kWorkloadStart, 3 << 8);
  add("process_exit", kWorkload, kWorkloadStart, "bash", 400, 900, 0);

  run.summary = json{
      {"schema", "agentforge.sensor.lab_smoke_summary"},
      {"result", "completed"},
      {"stop_reason", "SIGINT"},
      {"boot_id", kBoot},
      {"collector_id", "lab"},
      {"source_kind", "live_kernel"},
      {"effective_capabilities", {"cap_perfmon", "cap_bpf"}},
      {"hooks",
       {{{"name", "tp_btf/sched_process_exec"}, {"status", "attached"}, {"detail", "required"}},
        {{"name", "tp_btf/sched_process_exit"}, {"status", "attached"}, {"detail", "required"}}}},
      {"kernel_counters",
       {{"seen", "40"},
        {"filtered", "28"},
        {"thread_exits_ignored", "1"},
        {"emitted", std::to_string(seq)},
        {"rb_reserve_failed", "0"},
        {"read_errors", "0"}}},
      {"kernel_seq_gaps", "0"},
      {"undelivered_at_stop", "0"},
      {"source_counters",
       {{"received", std::to_string(seq)}, {"dropped_at_source", "0"}, {"malformed", "0"}}},
      {"degraded_reasons", json::array()},
      {"hook_groups", {{"file", "off"}, {"network", "off"}}},
      {"reconciliation",
       {{"kernel", true},
        {"file_group", true},
        {"network_group", true},
        {"sequence_allocation", true},
        {"kernel_to_userspace", true},
        {"pipeline", true}}},
      {"bpf_descriptors_after_stop", 0},
      {"cgroup_allowlist", {std::to_string(kCgroup)}}};
  run.manifest =
      "workload_pid=500\nuid=1000\nworkload_cgroup_id=4242\ntrue_pid=501\ntrue_pid=502\n"
      "exit_child_pid=503\nnested_pid=504\ncontrol_pid=900\ncontrol_cgroup_id=77\ndone=1\n";
  run.health = json{{"schema_version", "1.2"},
                    {"source_kind", "live_kernel"},
                    {"state", "running"},
                    {"degraded_reasons", json::array()},
                    {"kernel_counters", {{"seen", "1"}}}}
                   .dump() +
               "\n";
  return run;
}

LabInputs inputs_for(const Synthetic& run, LabMode mode = LabMode::smoke) {
  LabInputs inputs;
  inputs.mode = mode;
  for (const auto& record : run.events) {
    inputs.events_text += record.dump() + "\n";
  }
  inputs.summary_text = run.summary.dump();
  inputs.health_text = run.health;
  auto manifest = parse_manifest(run.manifest);
  EXPECT_TRUE(manifest.has_value());
  if (manifest.has_value()) {
    inputs.manifest = manifest.value();
  }
  inputs.expectations = expectations();
  inputs.forbidden_markers = {"AF_MARKER_ARGV_x1", "AF_MARKER_ENV_y2"};
  inputs.scanned = {{"events", inputs.events_text}, {"summary", inputs.summary_text}};
  return inputs;
}

bool failed_with(const LabCheckResult& result, const std::string& prefix) {
  return std::any_of(result.failed.begin(), result.failed.end(),
                     [&](const std::string& name) { return name.starts_with(prefix); });
}

TEST(LabCheck, ACompleteSyntheticRunPasses) {
  const auto result = check_lab_run(inputs_for(complete_run()));
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }
}

TEST(LabCheck, AMissingExitFails) {
  Synthetic run = complete_run();
  run.events.erase(run.events.begin() + 1);  // exit of the first true child
  for (std::size_t index = 0; index < run.events.size(); ++index) {
    run.events[index]["sequence"] = std::to_string(index + 1);
  }
  const auto result = check_lab_run(inputs_for(run));
  EXPECT_FALSE(result.ok());
  EXPECT_TRUE(failed_with(result, "each true child"));
}

TEST(LabCheck, ASequenceGapFails) {
  Synthetic run = complete_run();
  run.events.back()["sequence"] = "99";
  EXPECT_TRUE(failed_with(check_lab_run(inputs_for(run)), "sequence numbers run 1..n"));
}

TEST(LabCheck, AControlWorkloadEventFails) {
  Synthetic run = complete_run();
  run.events.push_back(
      event(run.events.size() + 1, "process_exec", 900, 9000, "true", 1, 1, std::nullopt));
  const auto result = check_lab_run(inputs_for(run));
  EXPECT_TRUE(failed_with(result, "no event from the control workload"));
  EXPECT_TRUE(failed_with(result, "exactly the expected events"));
}

TEST(LabCheck, APrivacyMarkerInAnyOutputFails) {
  LabInputs inputs = inputs_for(complete_run());
  inputs.scanned.emplace_back("stderr", "something AF_MARKER_ENV_y2 leaked");
  EXPECT_TRUE(failed_with(check_lab_run(inputs), "no argv or environment marker"));
}

TEST(LabCheck, ExtraCapabilitiesFail) {
  Synthetic run = complete_run();
  run.summary["effective_capabilities"] = {"cap_sys_admin", "cap_perfmon", "cap_bpf"};
  EXPECT_TRUE(failed_with(check_lab_run(inputs_for(run)), "loader effective capabilities"));
}

TEST(LabCheck, AProcessOnlyRunMustHaveTheHookGroupsOff) {
  Synthetic run = complete_run();
  run.summary["hook_groups"]["file"] = "required";
  EXPECT_TRUE(failed_with(check_lab_run(inputs_for(run)), "the file and network hook groups"));
  run = complete_run();
  run.summary["reconciliation"]["sequence_allocation"] = false;
  EXPECT_TRUE(failed_with(check_lab_run(inputs_for(run)), "hook group counters"));
}

TEST(LabCheck, AHealthLineOfAnOlderContractFails) {
  Synthetic run = complete_run();
  run.health = json{{"schema_version", "1.1"},
                    {"source_kind", "live_kernel"},
                    {"state", "running"},
                    {"degraded_reasons", json::array()},
                    {"kernel_counters", {{"seen", "1"}}}}
                   .dump() +
               "\n";
  EXPECT_TRUE(failed_with(check_lab_run(inputs_for(run)), "health lines are contract 1.2"));
}

TEST(LabCheck, Phase1dMinorsPass) {
  // Process contract 1.2 and health 1.3 (Phase 1D) are accepted next to the 1.1 and 1.2 runs.
  Synthetic run = complete_run();
  for (auto& record : run.events) {
    record["schema_version"] = "1.2";
    record["workload"] = {{"id", nullptr},
                          {"resolution_method", "none"},
                          {"attribution_method", "unknown"},
                          {"confidence", "none"}};
  }
  run.health = json{{"schema_version", "1.3"},
                    {"source_kind", "live_kernel"},
                    {"state", "running"},
                    {"degraded_reasons", json::array()},
                    {"kernel_counters", {{"seen", "1"}}}}
                   .dump() +
               "\n";
  const auto result = check_lab_run(inputs_for(run));
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }
}

TEST(LabCheck, AnUnknownProcessMinorFails) {
  Synthetic run = complete_run();
  run.events.front()["schema_version"] = "1.3";
  EXPECT_TRUE(failed_with(check_lab_run(inputs_for(run)), "every event is a contract 1.1 or 1.2"));
}

TEST(LabCheck, RemainingBpfDescriptorsFail) {
  Synthetic run = complete_run();
  run.summary["bpf_descriptors_after_stop"] = 3;
  EXPECT_TRUE(failed_with(check_lab_run(inputs_for(run)), "no BPF descriptor left"));
}

TEST(LabCheck, RingBufferLossFailsASmokeRunButIsRequiredInAnOverflowRun) {
  Synthetic run = complete_run();
  run.summary["kernel_counters"]["rb_reserve_failed"] = "5";
  run.summary["kernel_counters"]["seen"] = "45";
  run.summary["source_counters"]["dropped_at_source"] = "5";
  EXPECT_TRUE(failed_with(check_lab_run(inputs_for(run)), "no ring buffer loss"));

  run.health = json{{"schema_version", "1.2"},
                    {"source_kind", "live_kernel"},
                    {"state", "degraded"},
                    {"degraded_reasons", {"source_loss"}},
                    {"kernel_counters", {{"seen", "1"}}}}
                   .dump() +
               "\n";
  const auto overflow = check_lab_run(inputs_for(run, LabMode::overflow));
  EXPECT_TRUE(overflow.ok());
  for (const auto& failure : overflow.failed) {
    ADD_FAILURE() << failure;
  }
}

TEST(LabCheck, ARequiredHookFailureMustEmitNothing) {
  Synthetic run;
  run.summary = json{
      {"schema", "agentforge.sensor.lab_smoke_summary"},
      {"result", "start_failed"},
      {"hooks",
       {{{"name", "raw_tp/af_no_such_tracepoint"},
         {"status", "failed"},
         {"detail", "required test probe; attach failed: No such file or directory (errno 2)"}}}},
      {"bpf_descriptors_after_stop", 0}};
  run.health = json{{"schema_version", "1.2"},
                    {"source_kind", "live_kernel"},
                    {"state", "failed"},
                    {"degraded_reasons", json::array()},
                    {"kernel_counters", nullptr}}
                   .dump() +
               "\n";
  run.manifest = "workload_pid=500\nuid=1000\nworkload_cgroup_id=4242\n";
  LabInputs inputs = inputs_for(run, LabMode::attach_required);
  EXPECT_TRUE(check_lab_run(inputs).ok());
  inputs.events_text = event(1, "process_exec", 501, 1, "true", 500, 1, std::nullopt).dump() + "\n";
  EXPECT_TRUE(failed_with(check_lab_run(inputs), "no event at all after a failed start"));
}

// ---- Phase 1D delivery runs: what the test receiver stored, lifecycle records included. ----

constexpr const char* kWorkloadId = "lab-exec-exit-smoke";

json lifecycle(std::uint64_t seq, const std::string& type) {
  const bool beat = type == "heartbeat" || type == "sensor_stop";
  json loss = beat ? json{{"kernel", "0"},
                          {"staging", "0"},
                          {"pipeline", "0"},
                          {"spool", "0"},
                          {"transport", "0"}}
                   : json(nullptr);
  json hooks = type == "sensor_start" ? json{{{"name", "tp_btf/sched_process_exec"},
                                              {"status", "attached"},
                                              {"detail", "required"}},
                                             {{"name", "tp_btf/sched_process_exit"},
                                              {"status", "attached"},
                                              {"detail", "required"}}}
                                      : json(nullptr);
  return json{{"schema", "agentforge.sensor.lifecycle_event"},
              {"schema_version", "1.0"},
              {"lifecycle_type", type},
              {"source_kind", "live_kernel"},
              {"collector_id", "lab"},
              {"boot_id", kBoot},
              {"stream_epoch", "3"},
              {"sequence", std::to_string(seq)},
              {"monotonic_ns", std::to_string(seq * 1000)},
              {"observed_time_utc", nullptr},
              {"config_version", "lab-delivery-1"},
              {"build", nullptr},
              {"hooks", hooks},
              {"hook_change", nullptr},
              {"loss_marker", nullptr},
              {"loss", loss},
              {"uptime_ns", beat ? json(std::to_string(seq * 1000)) : json(nullptr)}};
}

struct DeliveryRun {
  Synthetic run;
  std::vector<json> lifecycle;
};

// The complete run as a delivery run stores it: sensor_start and config_loaded first, a heartbeat
// after the fourth data event, sensor_stop last; every event attributed to the workload.
DeliveryRun delivery_run() {
  DeliveryRun delivery;
  delivery.run = complete_run();
  std::uint64_t seq = 0;
  delivery.lifecycle.push_back(lifecycle(++seq, "sensor_start"));
  delivery.lifecycle.push_back(lifecycle(++seq, "config_loaded"));
  for (std::size_t index = 0; index < delivery.run.events.size(); ++index) {
    if (index == 4) {
      delivery.lifecycle.push_back(lifecycle(++seq, "heartbeat"));
    }
    json& record = delivery.run.events[index];
    record["schema_version"] = "1.2";
    record["sequence"] = std::to_string(++seq);
    record["workload"] = {{"id", kWorkloadId},
                          {"resolution_method", "static_cgroup_map"},
                          {"attribution_method", "configured_cgroup"},
                          {"confidence", "high"},
                          {"workload_class", "synthetic_test"},
                          {"workspace_id", nullptr},
                          {"run_id", nullptr},
                          {"container_id", nullptr}};
  }
  delivery.lifecycle.push_back(lifecycle(++seq, "sensor_stop"));
  delivery.run.summary["last_sequence"] = std::to_string(seq);
  delivery.run.summary["delivery"] = {
      {"stream", {{"boot_id", kBoot}, {"stream_epoch", 3}, {"last_sequence", seq}}}};
  return delivery;
}

LabInputs delivery_inputs(const DeliveryRun& delivery, LabMode mode = LabMode::smoke) {
  LabInputs inputs = inputs_for(delivery.run, mode);
  std::string text;
  for (const auto& record : delivery.lifecycle) {
    text += record.dump() + "\n";
  }
  inputs.lifecycle_text = text;
  inputs.workload_id = kWorkloadId;
  return inputs;
}

TEST(LabCheckDelivery, ACompleteDeliveryRunPasses) {
  const auto result = check_lab_run(delivery_inputs(delivery_run()));
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }
  EXPECT_TRUE(std::find(result.passed.begin(), result.passed.end(),
                        "data events and lifecycle records together number 1..n without gaps or "
                        "repeats") != result.passed.end());
}

TEST(LabCheckDelivery, WithoutTheLifecycleRecordsTheNumberingHasGaps) {
  // The data events alone skip the lifecycle sequence numbers: the old check must fail.
  LabInputs inputs = delivery_inputs(delivery_run());
  inputs.lifecycle_text.reset();
  EXPECT_TRUE(failed_with(check_lab_run(inputs), "sequence numbers run 1..n"));
}

TEST(LabCheckDelivery, AMissingRecordFailsTheNumbering) {
  DeliveryRun delivery = delivery_run();
  delivery.lifecycle.erase(delivery.lifecycle.begin() + 2);  // the heartbeat
  const auto result = check_lab_run(delivery_inputs(delivery));
  EXPECT_TRUE(failed_with(result, "data events and lifecycle records together number 1..n"));
  EXPECT_TRUE(failed_with(result, "the receiver holds the stream up to the loader's last"));
  EXPECT_TRUE(failed_with(result, "heartbeats were stored"));
}

TEST(LabCheckDelivery, AStreamWithoutSensorStopFails) {
  // What a crash leaves: the tail, sensor_stop included, never reached the receiver.
  DeliveryRun delivery = delivery_run();
  delivery.lifecycle.pop_back();
  delivery.run.summary["last_sequence"] =
      std::to_string(delivery.lifecycle.size() + delivery.run.events.size());
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)),
                          "the stream opens with sensor_start and config_loaded and closes"));
}

TEST(LabCheckDelivery, ALossMarkerOrAReportedLossFailsANoLossRun) {
  DeliveryRun delivery = delivery_run();
  delivery.lifecycle[2]["lifecycle_type"] = "loss_marker";
  delivery.lifecycle[2]["loss"] = nullptr;
  delivery.lifecycle[2]["uptime_ns"] = nullptr;
  delivery.lifecycle[2]["loss_marker"] = {{"stage", "spool"},
                                          {"from_sequence", nullptr},
                                          {"to_sequence", nullptr},
                                          {"count", "2"},
                                          {"reason", "spool_loss"}};
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)), "no loss marker"));

  delivery = delivery_run();
  delivery.lifecycle.back()["loss"]["transport"] = "1";
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)),
                          "every heartbeat and the sensor_stop report zero loss"));
  delivery = delivery_run();
  delivery.lifecycle.back()["loss"]["spool"] = nullptr;  // a stage that should exist
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)),
                          "every heartbeat and the sensor_stop report zero loss"));
}

TEST(LabCheckDelivery, ALifecycleRecordOfAnotherStreamFails) {
  DeliveryRun delivery = delivery_run();
  delivery.lifecycle[1]["stream_epoch"] = "2";
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)),
                          "every lifecycle record is a live_kernel record of this collector"));
  delivery = delivery_run();
  delivery.lifecycle[1]["collector_id"] = "someone-else";
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)),
                          "every lifecycle record is a live_kernel record of this collector"));
  delivery = delivery_run();
  delivery.lifecycle[1] = "not a record";
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)), "lifecycle records parse"));
}

TEST(LabCheckDelivery, ADuplicatedSequenceFails) {
  DeliveryRun delivery = delivery_run();
  delivery.lifecycle[2]["sequence"] = delivery.run.events[3]["sequence"];
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)),
                          "data events and lifecycle records together number 1..n"));
}

TEST(LabCheckDelivery, TheWorkloadAttributionIsChecked) {
  DeliveryRun delivery = delivery_run();
  delivery.run.events[2]["workload"]["confidence"] = "low";
  EXPECT_TRUE(
      failed_with(check_lab_run(delivery_inputs(delivery)), "every event names the workload"));
  delivery = delivery_run();
  delivery.run.events[2]["workload"]["id"] = "another-workload";
  EXPECT_TRUE(
      failed_with(check_lab_run(delivery_inputs(delivery)), "every event names the workload"));
  delivery = delivery_run();
  delivery.run.events[2]["workload"]["workload_class"] = nullptr;
  EXPECT_TRUE(
      failed_with(check_lab_run(delivery_inputs(delivery)), "every event names the workload"));
  // Without --workload-id the attribution is not checked (Phase 1B and 1C runs).
  LabInputs inputs = delivery_inputs(delivery);
  inputs.workload_id.reset();
  EXPECT_TRUE(check_lab_run(inputs).ok());
}

TEST(LabCheckDelivery, ADetachedProcessHookAtStartFails) {
  DeliveryRun delivery = delivery_run();
  delivery.lifecycle[0]["hooks"][1]["status"] = "failed";
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)),
                          "sensor_start reports both process hooks attached"));
}

TEST(LabCheck, ManifestParsingIsStrict) {
  EXPECT_FALSE(parse_manifest("workload_pid=1\nuid=1\n").has_value());
  EXPECT_FALSE(
      parse_manifest("workload_pid=1\nuid=1\nworkload_cgroup_id=2\nsurprise=1\n").has_value());
  EXPECT_FALSE(parse_manifest("workload_pid=x\nuid=1\nworkload_cgroup_id=2\n").has_value());
  EXPECT_FALSE(parse_manifest("workload_pid=0\nuid=1\nworkload_cgroup_id=2\n").has_value());
  EXPECT_TRUE(parse_manifest("workload_pid=1\nuid=0\nworkload_cgroup_id=2\n").has_value());
}

TEST(LabCheck, DecodesWaitStatuses) {
  EXPECT_EQ(decode_wait_status(0), "exited(0)");
  EXPECT_EQ(decode_wait_status(7 << 8), "exited(7)");
  EXPECT_EQ(decode_wait_status(9), "signaled(9)");
}

}  // namespace
}  // namespace agentforge::sensor::lab
