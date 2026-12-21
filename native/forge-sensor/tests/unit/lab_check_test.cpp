// Tests of the Phase 1B lab checker with SYNTHETIC inputs built here. They prove the checker's
// logic only; they are not lab evidence and say nothing about kernel behavior.

#include "lab_check.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <limits>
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
  delivery.run.summary["schema_version"] = "1.2";
  delivery.run.summary["last_sequence"] = std::to_string(seq);
  delivery.run.summary["delivery"] = {
      {"stream",
       {{"boot_id", kBoot}, {"stream_epoch", "3"}, {"last_sequence", std::to_string(seq)}}}};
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

// DC-SEN-038: lab summary 1.2 writes the delivery member's 64-bit values as decimal strings; 1.1,
// the form of the preserved Phase 1D runs, wrote JSON numbers and is still read. A value in the
// other version's form, or an unknown version, is refused.
TEST(LabCheckDelivery, ReadsBothSummaryFormsAndRefusesAMixedOne) {
  constexpr std::string_view kLabels =
      "every lifecycle record is a live_kernel record of this collector";
  DeliveryRun legacy = delivery_run();
  legacy.run.summary["schema_version"] = "1.1";
  legacy.run.summary["delivery"]["stream"]["stream_epoch"] = 3;
  legacy.run.summary["delivery"]["stream"]["last_sequence"] =
      std::stoull(legacy.run.summary["last_sequence"].get<std::string>());
  const auto result = check_lab_run(delivery_inputs(legacy));
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }

  DeliveryRun mixed = delivery_run();
  mixed.run.summary["delivery"]["stream"]["stream_epoch"] = 3;  // a number in 1.2
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(mixed)), std::string(kLabels)));
  mixed = legacy;
  mixed.run.summary["delivery"]["stream"]["stream_epoch"] = "3";  // a string in 1.1
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(mixed)), std::string(kLabels)));
  mixed = delivery_run();
  mixed.run.summary["schema_version"] = "1.3";
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(mixed)), std::string(kLabels)));
  for (const char* bad : {"03", "", "-3", "3.0", "18446744073709551616"}) {
    mixed = delivery_run();
    mixed.run.summary["delivery"]["stream"]["stream_epoch"] = bad;
    EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(mixed)), std::string(kLabels))) << bad;
  }
}

// DC-SEN-038 precision boundary: epochs that differ only above 2^53 - 1 are told apart, and the
// largest 64-bit epoch is read exactly.
TEST(LabCheckDelivery, EpochsAboveTwoToThe53AreComparedExactly) {
  constexpr std::string_view kLabels =
      "every lifecycle record is a live_kernel record of this collector, boot and stream epoch";
  for (const std::string epoch : {"9007199254740993", "18446744073709551615"}) {
    DeliveryRun delivery = delivery_run();
    for (auto& record : delivery.lifecycle) {
      record["stream_epoch"] = epoch;
    }
    delivery.run.summary["delivery"]["stream"]["stream_epoch"] = epoch;
    const auto result = check_lab_run(delivery_inputs(delivery));
    EXPECT_NE(std::find(result.passed.begin(), result.passed.end(), std::string(kLabels)),
              result.passed.end())
        << epoch;
  }
  // 2^53 + 1 in the summary against 2^53 in the records: equal as doubles, different here.
  DeliveryRun delivery = delivery_run();
  for (auto& record : delivery.lifecycle) {
    record["stream_epoch"] = "9007199254740992";
  }
  delivery.run.summary["delivery"]["stream"]["stream_epoch"] = "9007199254740993";
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)), std::string(kLabels)));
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

// DC-VAL-004: the harness passes --workload-id in every run that produces events, with or without
// delivery, so the workload object is checked without lifecycle records too.
TEST(LabCheck, WithoutDeliveryEveryEventMustNameTheWorkload) {
  const auto attributed = [] {
    Synthetic run = delivery_run().run;
    std::uint64_t seq = 0;
    for (auto& record : run.events) {
      record["sequence"] = std::to_string(++seq);  // no lifecycle records: 1..n
    }
    return run;
  };
  const auto inputs_of = [](const Synthetic& run) {
    LabInputs inputs = inputs_for(run);
    inputs.workload_id = kWorkloadId;
    return inputs;
  };
  const LabInputs inputs = inputs_of(attributed());
  ASSERT_FALSE(inputs.lifecycle_text.has_value());
  const auto result = check_lab_run(inputs);
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }

  // Each of the five fields, wrong on one event, fails the line.
  const std::vector<std::pair<std::string, json>> defects{{"id", "another-workload"},
                                                          {"resolution_method", "none"},
                                                          {"attribution_method", "unknown"},
                                                          {"confidence", "low"},
                                                          {"workload_class", nullptr}};
  for (const auto& [field, value] : defects) {
    Synthetic run = attributed();
    run.events[2]["workload"][field] = value;
    EXPECT_TRUE(failed_with(check_lab_run(inputs_of(run)), "every event names the workload"))
        << field;
  }
  // An event without a workload object fails it.
  Synthetic run = attributed();
  run.events.back().erase("workload");
  EXPECT_TRUE(failed_with(check_lab_run(inputs_of(run)), "every event names the workload"));
  // The run of another workload ID fails it.
  LabInputs other = inputs_of(attributed());
  other.workload_id = "lab-exec-exit-signal";
  EXPECT_TRUE(failed_with(check_lab_run(other), "every event names the workload"));
}

TEST(LabCheckDelivery, ADetachedProcessHookAtStartFails) {
  DeliveryRun delivery = delivery_run();
  delivery.lifecycle[0]["hooks"][1]["status"] = "failed";
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery)),
                          "sensor_start reports both process hooks attached"));
}

// ---- Phase 1D spool-full runs: the export report's loss markers and the expected spool loss. ----

constexpr std::uint64_t kSpoolLost = 4;

json marker(std::uint64_t from, std::uint64_t to, const std::string& stage = "spool",
            const std::string& epoch = "3") {
  return json{{"boot_id", kBoot},
              {"stream_epoch", epoch},
              {"from_sequence", std::to_string(from)},
              {"to_sequence", std::to_string(to)},
              {"stage", stage},
              {"reason", stage == "spool" ? "spool_budget" : "pipeline_loss"}};
}

// The export report's loss markers (forge-sensor-receiver-export --report-out).
json export_report(const std::vector<json>& listed, bool truncated = false) {
  return json{
      {"format", "agentforge.sensor.receiver_export"},
      {"loss_markers", {{"count", listed.size()}, {"listed", listed}, {"truncated", truncated}}}};
}

json loss_marker_record(std::uint64_t seq, std::uint64_t count,
                        const std::string& stage = "spool") {
  json record = lifecycle(seq, "loss_marker");
  record["loss_marker"] = {{"stage", stage},
                           {"from_sequence", nullptr},
                           {"to_sequence", nullptr},
                           {"count", std::to_string(count)},
                           {"reason", stage + "_loss"}};
  return record;
}

json with_spool_loss(json record, std::uint64_t lost) {
  record["loss"]["spool"] = std::to_string(lost);
  return record;
}

struct SpoolFullRun {
  DeliveryRun delivery;
  json report;
};

// A run as the lab's --spool-full stores it: every workload event delivered; then, while the
// receiver was down, the spool dropped four records (heartbeats and the loss_marker records before
// them); once it had room again, a loss_marker record, a heartbeat and sensor_stop report the loss.
SpoolFullRun spool_full_run() {
  SpoolFullRun run;
  run.delivery = delivery_run();
  std::vector<json>& records = run.delivery.lifecycle;
  records.pop_back();  // sensor_stop comes after the loss
  std::uint64_t seq = records.size() + run.delivery.run.events.size();
  const std::uint64_t from = seq + 1;
  seq += kSpoolLost;
  run.report = export_report({marker(from, seq)});
  records.push_back(loss_marker_record(++seq, kSpoolLost));
  records.push_back(with_spool_loss(lifecycle(++seq, "heartbeat"), kSpoolLost));
  records.push_back(with_spool_loss(lifecycle(++seq, "sensor_stop"), kSpoolLost));
  json& summary = run.delivery.run.summary;
  summary["last_sequence"] = std::to_string(seq);
  summary["delivery"]["stream"]["last_sequence"] = std::to_string(seq);
  summary["delivery"]["spool_loss"] = std::to_string(kSpoolLost);
  return run;
}

LabInputs spool_full_inputs(const SpoolFullRun& run) {
  LabInputs inputs = delivery_inputs(run.delivery);
  inputs.export_report_text = run.report.dump();
  inputs.expect_spool_loss = true;
  return inputs;
}

bool passed(const LabCheckResult& result, const std::string& name) {
  return std::find(result.passed.begin(), result.passed.end(), name) != result.passed.end();
}

TEST(LabCheckSpoolFull, ASpoolFullRunPassesWithTheExportReport) {
  const auto result = check_lab_run(spool_full_inputs(spool_full_run()));
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }
  EXPECT_TRUE(passed(result,
                     "data events, lifecycle records and loss-marked sequences together number "
                     "1..n without gaps or repeats"));
  EXPECT_TRUE(
      passed(result, "the export report lists every loss marker of the stream, well formed"));
  EXPECT_TRUE(passed(result, "the stream's loss markers are the spool's"));
  EXPECT_TRUE(passed(
      result, "the spool's markers cover exactly the records the loader reports lost there"));
  EXPECT_TRUE(passed(result, "sensor_stop reports the loader's spool loss"));
}

TEST(LabCheckSpoolFull, WithoutTheExportReportTheLossIsAGapAndFails) {
  const SpoolFullRun run = spool_full_run();
  LabInputs inputs = spool_full_inputs(run);
  inputs.export_report_text.reset();
  auto result = check_lab_run(inputs);
  EXPECT_TRUE(failed_with(result, "data events and lifecycle records together number 1..n"));
  EXPECT_TRUE(failed_with(result, "the spool's loss is checked against the export report"));
  // Nor does the run pass as a run without loss.
  inputs.expect_spool_loss = false;
  result = check_lab_run(inputs);
  EXPECT_TRUE(failed_with(result, "no loss marker in the stream"));
  EXPECT_TRUE(failed_with(result, "every heartbeat and the sensor_stop report zero loss"));
  inputs.export_report_text = run.report.dump();
  EXPECT_TRUE(
      failed_with(check_lab_run(inputs), "the export report lists no loss marker for the stream"));
}

TEST(LabCheckSpoolFull, ALossAtAnotherStageFails) {
  SpoolFullRun run = spool_full_run();
  run.report["loss_markers"]["listed"][0]["stage"] = "pipeline";
  auto result = check_lab_run(spool_full_inputs(run));
  EXPECT_TRUE(failed_with(result, "the stream's loss markers are the spool's"));
  EXPECT_TRUE(failed_with(result, "the spool's markers cover exactly"));

  run = spool_full_run();
  const std::size_t marker_index = run.delivery.lifecycle.size() - 3;
  run.delivery.lifecycle[marker_index]["loss_marker"]["stage"] = "pipeline";
  EXPECT_TRUE(failed_with(check_lab_run(spool_full_inputs(run)),
                          "the stream reports the loss in loss_marker records, every one of the "
                          "spool stage"));

  run = spool_full_run();
  run.delivery.lifecycle[run.delivery.lifecycle.size() - 2]["loss"]["transport"] = "1";
  EXPECT_TRUE(failed_with(check_lab_run(spool_full_inputs(run)),
                          "every heartbeat and the sensor_stop report zero loss at every stage but "
                          "the spool"));
}

TEST(LabCheckSpoolFull, TheSpoolLossMustBeMarkedAndReportedExactly) {
  SpoolFullRun run = spool_full_run();
  run.delivery.run.summary["delivery"]["spool_loss"] = std::to_string(kSpoolLost + 1);
  auto result = check_lab_run(spool_full_inputs(run));
  EXPECT_TRUE(failed_with(result, "the spool's markers cover exactly"));
  EXPECT_TRUE(failed_with(result, "sensor_stop reports the loader's spool loss"));

  run = spool_full_run();
  run.delivery.lifecycle.back()["loss"]["spool"] = "3";
  EXPECT_TRUE(failed_with(check_lab_run(spool_full_inputs(run)),
                          "sensor_stop reports the loader's spool loss"));

  // The loss reported only in heartbeats, never in a loss_marker record.
  run = spool_full_run();
  json& reported = run.delivery.lifecycle[run.delivery.lifecycle.size() - 3];
  reported = with_spool_loss(
      lifecycle(std::stoull(reported["sequence"].get<std::string>()), "heartbeat"), kSpoolLost);
  EXPECT_TRUE(failed_with(check_lab_run(spool_full_inputs(run)),
                          "the stream reports the loss in loss_marker records"));

  // A spool-full run in which nothing was lost.
  DeliveryRun delivery = delivery_run();
  delivery.run.summary["delivery"]["spool_loss"] = "0";
  LabInputs inputs = delivery_inputs(delivery);
  inputs.export_report_text = export_report({}).dump();
  inputs.expect_spool_loss = true;
  result = check_lab_run(inputs);
  EXPECT_TRUE(failed_with(result, "the stream's loss markers are the spool's"));
  EXPECT_TRUE(failed_with(result, "sensor_stop reports the loader's spool loss"));
}

TEST(LabCheckSpoolFull, TheExportReportMustListEveryMarkerWellFormed) {
  SpoolFullRun run = spool_full_run();
  run.report["loss_markers"]["truncated"] = true;
  EXPECT_TRUE(failed_with(check_lab_run(spool_full_inputs(run)),
                          "the export report lists every loss marker of the stream, well formed"));

  run = spool_full_run();
  json& listed = run.report["loss_markers"]["listed"][0];
  listed["to_sequence"] =
      std::to_string(std::stoull(listed["from_sequence"].get<std::string>()) - 1);
  auto result = check_lab_run(spool_full_inputs(run));
  EXPECT_TRUE(failed_with(result, "the export report lists every loss marker"));
  EXPECT_TRUE(failed_with(result, "data events, lifecycle records and loss-marked sequences"));

  run = spool_full_run();
  run.report = json{{"loss_markers", "not an object"}};
  EXPECT_TRUE(failed_with(check_lab_run(spool_full_inputs(run)),
                          "the export report lists every loss marker"));
  LabInputs inputs = spool_full_inputs(spool_full_run());
  inputs.export_report_text = "{not json";
  EXPECT_TRUE(failed_with(check_lab_run(inputs), "the export report lists every loss marker"));
}

TEST(LabCheckSpoolFull, MarkersOfAnotherStreamAreIgnoredAndHugeMarkersFailClosed) {
  // A marker of another stream epoch neither fills the gap nor counts as this stream's loss.
  SpoolFullRun run = spool_full_run();
  run.report["loss_markers"]["listed"][0]["stream_epoch"] = "2";
  auto result = check_lab_run(spool_full_inputs(run));
  EXPECT_TRUE(failed_with(result, "data events, lifecycle records and loss-marked sequences"));
  EXPECT_TRUE(failed_with(result, "the stream's loss markers are the spool's"));

  // More marked sequences than the check expands: it fails closed without expanding them.
  run = spool_full_run();
  run.report["loss_markers"]["listed"].push_back(
      marker(1'000'000, 1'000'000 + (std::uint64_t{1} << 22)));
  EXPECT_TRUE(failed_with(check_lab_run(spool_full_inputs(run)),
                          "the export report lists every loss marker of the stream, well formed"));
  // A marker at the top of the sequence space ends (no wrap-around).
  run = spool_full_run();
  constexpr std::uint64_t kTop = std::numeric_limits<std::uint64_t>::max();
  run.report["loss_markers"]["listed"].push_back(marker(kTop - 2, kTop));
  EXPECT_TRUE(failed_with(check_lab_run(spool_full_inputs(run)),
                          "data events, lifecycle records and loss-marked sequences"));
}

TEST(LabCheckSpoolFull, ANoLossRunPassesWithTheExportReport) {
  // The report lists a marker of another stream only: this stream has none.
  LabInputs inputs = delivery_inputs(delivery_run());
  inputs.export_report_text = export_report({marker(100, 120, "spool", "2")}).dump();
  const auto result = check_lab_run(inputs);
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }
  EXPECT_TRUE(passed(result, "the export report lists no loss marker for the stream"));
}

// ---- DC-SEN-043: the workload checks of the signal mode and of a killed run. ----

// The five ways a workload's stored events can be wrong, applied to `events` (sequences are
// renumbered from `first` so that only the named defect remains, apart from what it implies).
enum class WorkloadDefect : std::uint8_t {
  missing,
  incorrect,
  duplicated,
  misattributed,
  unexpected
};

void apply(WorkloadDefect defect, std::vector<json>& events) {
  switch (defect) {
    case WorkloadDefect::missing:
      events.erase(events.begin() + 1);  // the first true child's exit
      break;
    case WorkloadDefect::incorrect:
      events[5]["exit_code"] = 5 << 8;  // the exit-code child exits 5, not 7
      break;
    case WorkloadDefect::duplicated:
      events.insert(events.begin() + 2, events[1]);  // the first true child's exit, twice
      break;
    case WorkloadDefect::misattributed:
      events[2]["cgroup_id"] = "77";  // the control workload's cgroup
      break;
    case WorkloadDefect::unexpected:
      events.insert(events.end() - 1, events[0]);  // an incidental exec of another process
      (events.end() - 2)->at("process")["pid"] = 777;
      break;
  }
}

/// The checker's line each defect must fail.
const char* failing_line(WorkloadDefect defect) {
  switch (defect) {
    case WorkloadDefect::missing:
    case WorkloadDefect::duplicated:
      return "each true child";
    case WorkloadDefect::incorrect:
      return "the exit-code child is observed with status 7";
    case WorkloadDefect::misattributed:
      return "every event has the workload's UID and cgroup";
    case WorkloadDefect::unexpected:
      return "exactly the expected events, nothing incidental";
  }
  return "";
}

constexpr std::array<WorkloadDefect, 5> kDefects{
    WorkloadDefect::missing, WorkloadDefect::incorrect, WorkloadDefect::duplicated,
    WorkloadDefect::misattributed, WorkloadDefect::unexpected};

DeliveryRun signal_run() {
  DeliveryRun delivery = delivery_run();
  delivery.run.summary["stop_reason"] = "SIGTERM";
  return delivery;
}

/// Renumbers the data events and the lifecycle records 1..n in their stored order, keeping the
/// heartbeat after the fourth data event, so that a defect leaves no gap of its own.
void renumber(DeliveryRun& delivery) {
  std::uint64_t seq = 0;
  json start = delivery.lifecycle.front();
  json config = delivery.lifecycle[1];
  std::vector<json> records{start, config};
  records[0]["sequence"] = std::to_string(++seq);
  records[1]["sequence"] = std::to_string(++seq);
  for (std::size_t index = 0; index < delivery.run.events.size(); ++index) {
    if (index == 4) {
      json beat = delivery.lifecycle[2];
      beat["sequence"] = std::to_string(++seq);
      records.push_back(beat);
    }
    delivery.run.events[index]["sequence"] = std::to_string(++seq);
  }
  for (std::size_t index = 3; index < delivery.lifecycle.size(); ++index) {
    json record = delivery.lifecycle[index];
    record["sequence"] = std::to_string(++seq);
    records.push_back(record);
  }
  delivery.lifecycle = records;
  delivery.run.summary["last_sequence"] = std::to_string(seq);
  delivery.run.summary["delivery"]["stream"]["last_sequence"] = std::to_string(seq);
  delivery.run.summary["kernel_counters"]["emitted"] = std::to_string(delivery.run.events.size());
  delivery.run.summary["source_counters"]["received"] = std::to_string(delivery.run.events.size());
}

TEST(LabCheckSignal, ASignalRunIsJudgedOnTheCompleteEventSet) {
  const auto result = check_lab_run(delivery_inputs(signal_run(), LabMode::signal));
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }
  for (const char* line : {"stopped by SIGTERM", "workload manifest complete",
                           "exactly the expected events, nothing incidental",
                           "no event from the control workload outside the allowlist"}) {
    EXPECT_TRUE(passed(result, line)) << line;
  }
}

TEST(LabCheckSignal, EveryWorkloadDefectFailsItsLine) {
  for (const auto defect : kDefects) {
    DeliveryRun delivery = signal_run();
    apply(defect, delivery.run.events);
    renumber(delivery);
    const auto result = check_lab_run(delivery_inputs(delivery, LabMode::signal));
    EXPECT_FALSE(result.ok()) << failing_line(defect);
    EXPECT_TRUE(failed_with(result, failing_line(defect))) << failing_line(defect);
  }
  DeliveryRun delivery = signal_run();
  delivery.run.events.push_back(
      event(0, "process_exec", 900, 9000, "true", 1, 1, std::nullopt));  // the control workload
  renumber(delivery);
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery, LabMode::signal)),
                          "no event from the control workload"));
}

TEST(LabCheckSignal, AnIncompleteManifestFailsASignalRun) {
  DeliveryRun delivery = signal_run();
  delivery.run.manifest =
      "workload_pid=500\nuid=1000\nworkload_cgroup_id=4242\ntrue_pid=501\ntrue_pid=502\n";
  EXPECT_TRUE(failed_with(check_lab_run(delivery_inputs(delivery, LabMode::signal)),
                          "workload manifest complete"));
}

// A killed run as the restart scenario leaves it: the receiver stored the killed stream (epoch 3)
// without sensor_stop; the killed run wrote its capability report and health lines; no summary.
struct KilledRun {
  DeliveryRun delivery;
  json report;
  std::vector<json> health;
};

json killed_health(const std::string& state, std::uint64_t emitted, std::uint64_t last_sequence) {
  return json{
      {"schema_version", "1.3"},
      {"source_kind", "live_kernel"},
      {"state", state},
      {"stream_epoch", "3"},
      {"last_sequence", std::to_string(last_sequence)},
      {"degraded_reasons", json::array()},
      {"loss",
       {{"kernel", "0"}, {"staging", "0"}, {"pipeline", "0"}, {"spool", "0"}, {"transport", "0"}}},
      {"kernel_counters",
       {{"seen", "40"},
        {"filtered", "28"},
        {"thread_exits_ignored", "0"},
        {"emitted", std::to_string(emitted)},
        {"rb_reserve_failed", "0"},
        {"read_errors", "0"}}}};
}

KilledRun killed_run() {
  KilledRun killed;
  killed.delivery = delivery_run();
  killed.delivery.lifecycle.pop_back();  // no sensor_stop after SIGKILL
  for (auto& record : killed.delivery.run.events) {
    record["stream_epoch"] = "3";
  }
  killed.report = json{
      {"schema", "agentforge.sensor.capability_report"},
      {"schema_version", "1.1"},
      {"source_kind", "live_kernel"},
      {"start", "ok"},
      {"collector_id", "lab"},
      {"boot_id", kBoot},
      {"cgroup_allowlist_size", 1},
      {"hook_groups", {{"file", "off"}, {"network", "off"}}},
      {"hooks",
       {{{"name", "tp_btf/sched_process_exec"}, {"status", "attached"}, {"detail", "required"}},
        {{"name", "tp_btf/sched_process_exit"}, {"status", "attached"}, {"detail", "required"}}}},
      {"capabilities", {{"uid", 1000}, {"effective", {"cap_perfmon", "cap_bpf"}}}}};
  // The last report: the stream up to the heartbeat (sequence 7), 4 records emitted by then.
  killed.health = {killed_health("running", 4, 7)};
  return killed;
}

LabInputs killed_inputs(const KilledRun& killed) {
  LabInputs inputs = delivery_inputs(killed.delivery, LabMode::killed);
  inputs.summary_text.clear();
  inputs.report_text = killed.report.dump();
  inputs.killed_epoch = "3";
  inputs.health_text.clear();
  for (const auto& line : killed.health) {
    inputs.health_text += line.dump() + "\n";
  }
  return inputs;
}

TEST(LabCheckKilled, AKilledRunIsJudgedFromWhatTheReceiverStored) {
  const auto result = check_lab_run(killed_inputs(killed_run()));
  EXPECT_TRUE(result.ok());
  for (const auto& failure : result.failed) {
    ADD_FAILURE() << failure;
  }
  for (const char* line :
       {"the killed stream has no sensor_stop (none can be written after SIGKILL)",
        "exactly the expected events, nothing incidental",
        "no event from the control workload outside the allowlist",
        "no loss at any stage up to the last health report"}) {
    EXPECT_TRUE(passed(result, line)) << line;
  }
  // What a summary or a terminal record would establish is stated, not judged.
  ASSERT_EQ(result.notes.size(), 1U);
  EXPECT_NE(result.notes.front().find("not judged"), std::string::npos);
  EXPECT_NE(result.notes.front().find("DC-SEN-035"), std::string::npos);
}

TEST(LabCheckKilled, EveryWorkloadDefectFailsItsLine) {
  for (const auto defect : kDefects) {
    KilledRun killed = killed_run();
    apply(defect, killed.delivery.run.events);
    renumber(killed.delivery);
    const auto result = check_lab_run(killed_inputs(killed));
    EXPECT_FALSE(result.ok()) << failing_line(defect);
    EXPECT_TRUE(failed_with(result, failing_line(defect))) << failing_line(defect);
  }
  // Misattributed to another workload ID.
  KilledRun killed = killed_run();
  killed.delivery.run.events[3]["workload"]["id"] = "another-workload";
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)), "every event names the workload"));
}

TEST(LabCheckKilled, ARecordGapOrRepeatFailsTheNumbering) {
  KilledRun killed = killed_run();
  killed.delivery.run.events.erase(killed.delivery.run.events.begin() + 3);  // no renumbering
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "the killed stream's data events and lifecycle records together"));
  killed = killed_run();
  killed.delivery.lifecycle[2]["sequence"] = killed.delivery.run.events[0]["sequence"];
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "the killed stream's data events and lifecycle records together"));
}

TEST(LabCheckKilled, ATerminalRecordOrAnotherStreamFails) {
  KilledRun killed = killed_run();
  killed.delivery.lifecycle.push_back(lifecycle(
      killed.delivery.lifecycle.size() + killed.delivery.run.events.size() + 1, "sensor_stop"));
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "the killed stream has no "
                          "sensor_stop"));
  killed = killed_run();
  killed.delivery.run.events[4]["stream_epoch"] = "4";
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "every stored data event is a contract 1.1 or 1.2 live_kernel record of "
                          "the killed stream"));
  killed = killed_run();
  killed.delivery.run.events[4]["boot_id"] = "aaaaaaaa-0000-4000-8000-000000000001";
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "every stored data event is a contract 1.1 or 1.2 live_kernel record of "
                          "the killed stream"));
}

TEST(LabCheckKilled, LossOrUnstoredEmissionsUpToTheLastHealthReportFail) {
  KilledRun killed = killed_run();
  killed.health.back()["loss"]["pipeline"] = "1";
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "no loss at any stage up to the last health report"));
  killed = killed_run();
  killed.health.back()["kernel_counters"]["rb_reserve_failed"] = "2";
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "no ring buffer loss and no read error up to the last health report"));
  killed = killed_run();
  killed.health.back()["kernel_counters"]["emitted"] =
      std::to_string(killed.delivery.run.events.size() + 1);
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "the stored events account for every record the kernel had emitted"));
  killed = killed_run();
  killed.health.back()["last_sequence"] = "99";
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "the stream is stored at least up to the last health report's sequence"));
  killed = killed_run();
  killed.delivery.lifecycle[2]["loss"]["spool"] = "3";
  EXPECT_TRUE(
      failed_with(check_lab_run(killed_inputs(killed)), "no loss reported in the killed stream"));
  killed = killed_run();
  killed.health.back()["stream_epoch"] = "2";
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "the last health report is the killed stream's"));
}

TEST(LabCheckKilled, TheCapabilityReportAndTheEpochAreChecked) {
  KilledRun killed = killed_run();
  killed.report["capabilities"]["effective"] = {"cap_sys_admin", "cap_perfmon", "cap_bpf"};
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)), "loader effective capabilities"));
  killed = killed_run();
  killed.report["start"] = "failed";
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)), "the killed run started"));
  killed = killed_run();
  killed.report["boot_id"] = "aaaaaaaa-0000-4000-8000-000000000001";
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)),
                          "the killed stream starts with sensor_start at sequence 1"));
  killed = killed_run();
  killed.report["cgroup_allowlist_size"] = 2;
  EXPECT_TRUE(failed_with(check_lab_run(killed_inputs(killed)), "exactly one cgroup"));
  LabInputs inputs = killed_inputs(killed_run());
  inputs.killed_epoch = "03";
  EXPECT_TRUE(failed_with(check_lab_run(inputs), "the killed stream's epoch is a canonical"));
  inputs = killed_inputs(killed_run());
  inputs.report_text = "not json";
  EXPECT_TRUE(failed_with(check_lab_run(inputs), "the killed run started"));
}

TEST(LabCheckKilled, NoStoredRecordOrNoManifestFails) {
  LabInputs inputs = killed_inputs(killed_run());
  inputs.events_text.clear();
  EXPECT_TRUE(failed_with(check_lab_run(inputs), "events parse and at least one was stored"));
  inputs = killed_inputs(killed_run());
  inputs.lifecycle_text.reset();
  EXPECT_TRUE(
      failed_with(check_lab_run(inputs), "lifecycle records parse and the killed stream has"));
  inputs = killed_inputs(killed_run());
  inputs.manifest.reset();
  EXPECT_TRUE(failed_with(check_lab_run(inputs), "workload manifest complete"));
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
