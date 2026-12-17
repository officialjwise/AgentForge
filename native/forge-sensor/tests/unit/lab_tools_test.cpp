// Tests of the portable lab harness parts (tools/lab_tools.hpp) with SYNTHETIC records built
// here. They prove the tool logic only; they are not lab evidence.

#include "lab_tools.hpp"

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor::lab {
namespace {

using test::sample_exec;
using test::sample_exit;
using test::sample_file_open;
using test::sample_file_rename;
using test::sample_file_unlink;
using test::sample_tcp_close;
using test::sample_tcp_connect;
using test::sample_tcp_established;

constexpr std::string_view kSecretName = "AF-LAB-SECRET-NAME";

RedactionPolicy work_verbatim_policy() {
  RedactionPolicy policy;
  policy.policy_version = "lab-tools-test-1";
  policy.rules = {RedactionRule{"/srv/synthetic/work", RedactionAction::verbatim}};
  return policy;
}

struct Rig {
  explicit Rig(RedactionPolicy policy = work_verbatim_policy(), bool synthetic = true)
      : resolver(std::vector<WorkloadMapping>{WorkloadMapping{CgroupId{4242}, "wl-1", synthetic}},
                 std::vector<CgroupId>{CgroupId{4242}}),
        normalizer(*clock, resolver, std::string{"test-config-1"}, std::move(policy)) {}

  std::unique_ptr<FakeClock> clock = test::fixture_clock();
  StaticWorkloadResolver resolver;
  FileNetNormalizer normalizer;
  NormalizationContext context{test::kCollector, test::boot(1), 1, SourceKind::synthetic_fixture};

  NormalizedEvent normalize(const wire::ParsedEvent& event) {
    auto result = normalizer.normalize(event, context);
    EXPECT_TRUE(result.has_value());
    return result.has_value() ? result.value() : NormalizedEvent{};
  }
};

bool contains(const std::string& text, std::string_view part) {
  return text.find(part) != std::string::npos;
}

wire::ParsedEvent with_path(wire::ParsedEvent event, std::string_view path) {
  auto& file = std::get<wire::ParsedFile>(event.detail);
  file.path.text = *decltype(file.path.text)::from(path);
  return event;
}

// ---- pretty_event_line ----

TEST(LabToolsPretty, ProcessLinesKeepThePhase1BWording) {
  Rig rig;
  const std::string exec = pretty_event_line(rig.normalize(sample_exec()));
  EXPECT_TRUE(contains(exec,
                       "[synthetic_fixture] #0 EXEC pid=4100 ppid=4000 uid=1000 "
                       "comm=syn-shell cgroup=4242 start_ns=1000000000"))
      << exec;
  const std::string exit = pretty_event_line(rig.normalize(sample_exit()));
  EXPECT_TRUE(contains(exit, " EXIT pid=4100 ")) << exit;
  EXPECT_TRUE(contains(exit, " status=exited(0)") || contains(exit, " status=signaled(3)")) << exit;
}

TEST(LabToolsPretty, FileOpenShowsPathFlagsModeAndResult) {
  Rig rig;
  const std::string line = pretty_event_line(rig.normalize(sample_file_open()));
  EXPECT_TRUE(contains(line,
                       " OPEN pid=4100 tid=4101 uid=1000 comm=syn-shell dir=cwd "
                       "path=\"/srv/synthetic/work/alpha.txt\" (verbatim) "
                       "flags=0x241(O_WRONLY|O_CREAT|O_TRUNC) mode=0644 result=ok"))
      << line;
}

TEST(LabToolsPretty, AFailedUnlinkShowsTheErrnoNameAndTheDescriptor) {
  Rig rig;
  const std::string line = pretty_event_line(rig.normalize(sample_file_unlink()));
  EXPECT_TRUE(contains(line, " UNLINK ")) << line;
  EXPECT_TRUE(contains(line, " dir=fd:7 path=\"<redacted>\" (redacted) flags=0x0 result=ENOENT"))
      << line;
  EXPECT_FALSE(contains(line, "missing.txt")) << line;
}

TEST(LabToolsPretty, RenameShowsBothPaths) {
  Rig rig;
  const std::string line = pretty_event_line(rig.normalize(sample_file_rename()));
  EXPECT_TRUE(contains(line, " RENAME ")) << line;
  EXPECT_TRUE(contains(line,
                       "path=\"/srv/synthetic/work/alpha.txt\" (verbatim) -> dir=cwd "
                       "path=\"/srv/synthetic/work/beta.txt\" (verbatim) "
                       "flags=0x1(RENAME_NOREPLACE) result=ok"))
      << line;
}

TEST(LabToolsPretty, ARedactedPathNeverShowsItsName) {
  Rig rig(redact_everything_policy());
  const std::string line = pretty_event_line(rig.normalize(
      with_path(sample_file_open(), "/srv/synthetic/work/" + std::string{kSecretName})));
  EXPECT_TRUE(contains(line, "path=\"<redacted>\" (redacted)")) << line;
  EXPECT_FALSE(contains(line, kSecretName)) << line;
}

TEST(LabToolsPretty, NetworkLinesShowEndpointsStatesAndTheSocket) {
  Rig rig;
  const std::string connect = pretty_event_line(rig.normalize(sample_tcp_connect()));
  EXPECT_TRUE(contains(connect,
                       " TCP_CONNECT pid=4100 tid=4100 uid=1000 comm=syn-shell "
                       "127.0.0.1:? -> 127.0.0.1:18080 scope=loopback "
                       "state=close->syn_sent by=process_context socket=9001"))
      << connect;
  const std::string established = pretty_event_line(rig.normalize(sample_tcp_established()));
  EXPECT_TRUE(contains(established, " TCP_ESTABLISHED ")) << established;
  EXPECT_TRUE(contains(established, "127.0.0.1:40000 -> 127.0.0.1:18080")) << established;
  EXPECT_TRUE(contains(established, "state=syn_sent->established by=socket_map socket=9001"))
      << established;
  const std::string close = pretty_event_line(rig.normalize(sample_tcp_close()));
  EXPECT_TRUE(contains(close, " TCP_CLOSE ")) << close;
  EXPECT_TRUE(contains(close, "state=fin_wait2->close")) << close;
}

TEST(LabToolsPretty, AnIpv6EndpointIsBracketed) {
  Rig rig;
  wire::ParsedEvent event = sample_tcp_established();
  auto& network = std::get<wire::ParsedNetwork>(event.detail);
  network.family = AF_RAW_FAMILY_IPV6;
  network.src_addr = {};
  network.dst_addr = {};
  network.src_addr[15] = 1;
  network.dst_addr[15] = 1;
  const std::string line = pretty_event_line(rig.normalize(event));
  EXPECT_TRUE(contains(line, "[::1]:40000 -> [::1]:18080 scope=loopback")) << line;
}

// ---- reconcile_run ----

struct Counters {
  KernelCounters process;
  KernelGroupCounters groups;
  StageCounters stages;
  std::uint64_t undelivered{0};
};

// A consistent stopped run: 10 process, 6 file and 3 network records emitted; one file record
// lost at the ring buffer; one record left undelivered; one event dropped by policy.
Counters consistent_run() {
  Counters run;
  run.process = KernelCounters{20, 8, 2, 10, 0, 0};
  FileKernelCounters file;
  file.enter_seen = 30;
  file.enter_filtered = 20;
  file.stored = 9;
  file.store_failed = 1;
  file.exit_seen = 30;
  file.exit_filtered = 20;
  file.exit_without_enter = 1;
  file.skipped_by_mode = 2;
  file.emitted = 6;
  file.rb_reserve_failed = 1;
  NetworkKernelCounters network;
  network.seen = 12;
  network.filtered = 2;
  network.unattributed_transitions = 4;
  network.intermediate = 3;
  network.emitted = 3;
  run.groups.file = file;
  run.groups.network = network;
  run.groups.seq_allocated = 20;  // 19 emitted + 1 reservation failure
  run.undelivered = 1;
  run.stages.source.received = 18;
  run.stages.parser.accepted = 18;
  run.stages.normalizer.normalized = 17;
  run.stages.normalizer.dropped_by_policy = 1;
  run.stages.sequenced = 17;
  run.stages.queue.popped = 17;
  run.stages.sink.submitted = 17;
  run.stages.sink.accepted = 17;
  return run;
}

RunReconciliation reconcile(const Counters& run) {
  return reconcile_run(run.process, run.groups, run.stages, run.undelivered);
}

TEST(LabToolsReconcile, AConsistentRunReconciles) {
  const Counters run = consistent_run();
  EXPECT_EQ(kernel_totals(run.process, run.groups), (KernelTotals{19, 1}));
  EXPECT_TRUE(reconcile(run).ok());
}

TEST(LabToolsReconcile, EachEquationIsCheckedOnItsOwn) {
  {
    Counters run = consistent_run();
    ++run.process.seen;
    RunReconciliation expected{false, true, true, true, true, true};
    EXPECT_EQ(reconcile(run), expected);
  }
  {
    Counters run = consistent_run();
    ++run.groups.file->exit_seen;
    RunReconciliation expected{true, false, true, true, true, true};
    EXPECT_EQ(reconcile(run), expected);
  }
  {
    Counters run = consistent_run();
    ++run.groups.network->seen;
    RunReconciliation expected{true, true, false, true, true, true};
    EXPECT_EQ(reconcile(run), expected);
  }
  {
    Counters run = consistent_run();
    ++run.groups.seq_allocated;
    RunReconciliation expected{true, true, true, false, true, true};
    EXPECT_EQ(reconcile(run), expected);
  }
  {
    Counters run = consistent_run();
    ++run.undelivered;
    RunReconciliation expected{true, true, true, true, false, true};
    EXPECT_EQ(reconcile(run), expected);
  }
  {
    Counters run = consistent_run();
    --run.stages.normalizer.dropped_by_policy;  // a policy drop that was not counted
    RunReconciliation expected{true, true, true, true, true, false};
    EXPECT_EQ(reconcile(run), expected);
  }
}

TEST(LabToolsReconcile, ASourceWithoutGroupsReconcilesAsInPhase1B) {
  Counters run;
  run.process = KernelCounters{20, 8, 2, 10, 0, 0};
  run.stages.source.received = 10;
  run.stages.parser.accepted = 10;
  run.stages.normalizer.normalized = 10;
  run.stages.sequenced = 10;
  run.stages.queue.popped = 10;
  run.stages.sink.submitted = 10;
  run.stages.sink.accepted = 10;
  EXPECT_TRUE(reconcile_run(run.process, std::nullopt, run.stages, 0).ok());
  EXPECT_FALSE(reconcile_run(std::nullopt, std::nullopt, run.stages, 0).ok());
}

TEST(LabToolsReconcile, LifecycleRecordsAreSequencedLikeDataEvents) {
  // Phase 1D (health 1.3): sensor_start, config_loaded, heartbeats and sensor_stop are sequenced,
  // queued and delivered with the data events; nothing in the kernel counts them.
  Counters run = consistent_run();
  run.stages.lifecycle_generated = 4;
  EXPECT_FALSE(reconcile(run).pipeline) << "four sequence numbers unaccounted for";
  run.stages.sequenced += 4;
  run.stages.queue.popped += 4;
  run.stages.sink.submitted += 4;
  run.stages.sink.accepted += 4;
  EXPECT_TRUE(reconcile(run).ok());
}

// ---- RawCapture ----

// Offers one event to a capture the way the pipeline does: batch first, then the decision.
void offer(RawCapture& capture, Rig& rig, const wire::ParsedEvent& event) {
  const std::vector<RawRecord> batch{mock::encode(event)};
  capture.remember_batch(batch);
  capture.consider(event, rig.normalize(event));
}

std::vector<wire::ParsedEvent> parsed_capture(const RawCapture& capture) {
  std::vector<wire::ParsedEvent> events;
  const auto records = parse_raw_capture(capture.to_json_lines());
  EXPECT_TRUE(records.has_value());
  if (!records.has_value()) {
    return events;
  }
  for (const auto& bytes : records.value()) {
    const auto parsed = wire::parse_raw_event(bytes);
    EXPECT_TRUE(parsed.has_value());
    if (parsed.has_value()) {
      events.push_back(parsed.value());
    }
  }
  return events;
}

TEST(LabToolsRawCapture, KeepsRecordsOfTheSyntheticWorkloadByteForByte) {
  Rig rig;
  RawCapture capture(64);
  const std::vector<wire::ParsedEvent> inputs{
      sample_exit(),        sample_file_open(),       sample_file_rename(),
      sample_tcp_connect(), sample_tcp_established(), sample_tcp_close()};
  for (const auto& event : inputs) {
    offer(capture, rig, event);
  }
  EXPECT_EQ(capture.captured(), inputs.size());
  EXPECT_EQ(capture.not_eligible(), 0U);
  EXPECT_EQ(parsed_capture(capture), inputs);
}

TEST(LabToolsRawCapture, ARecordWhosePathIsNotVerbatimIsNotKept) {
  Rig rig;
  RawCapture capture(64);
  // Relative path: no rule matches, so the policy redacts it.
  offer(capture, rig, sample_file_unlink());
  // Outside the verbatim rule.
  offer(capture, rig, with_path(sample_file_open(), "/home/user/" + std::string{kSecretName}));
  // A rename with one path outside the rule.
  wire::ParsedEvent rename = sample_file_rename();
  auto& file = std::get<wire::ParsedFile>(rename.detail);
  file.new_path.text = *decltype(file.new_path.text)::from("/home/user/elsewhere.txt");
  offer(capture, rig, rename);
  EXPECT_EQ(capture.captured(), 0U);
  EXPECT_EQ(capture.not_eligible(), 3U);
  EXPECT_FALSE(contains(capture.to_json_lines(), "hex"));
}

TEST(LabToolsRawCapture, WithoutAPolicyNoFileRecordIsKept) {
  Rig rig(redact_everything_policy());
  RawCapture capture(64);
  offer(capture, rig, sample_file_open());
  offer(capture, rig, sample_file_rename());
  offer(capture, rig, sample_tcp_connect());
  EXPECT_EQ(capture.captured(), 1U);  // the network record: it carries no path
  const auto events = parsed_capture(capture);
  ASSERT_EQ(events.size(), 1U);
  EXPECT_EQ(events[0].record_class, wire::RecordClass::network);
}

TEST(LabToolsRawCapture, APathTheKernelCouldNotReadIsKeptBecauseTheRecordHoldsNoPath) {
  Rig rig;
  RawCapture capture(64);
  wire::ParsedEvent event = sample_file_open();
  auto& file = std::get<wire::ParsedFile>(event.detail);
  file.path = {};
  file.path.read_failed = true;
  file.result = -14;
  offer(capture, rig, event);
  EXPECT_EQ(capture.captured(), 1U);
}

TEST(LabToolsRawCapture, AWorkloadThatIsNotMarkedSyntheticIsNeverCaptured) {
  Rig rig(work_verbatim_policy(), false);
  RawCapture capture(64);
  offer(capture, rig, sample_file_open());
  offer(capture, rig, sample_exit());
  offer(capture, rig, sample_tcp_connect());
  EXPECT_EQ(capture.captured(), 0U);
  EXPECT_EQ(capture.not_eligible(), 3U);
}

TEST(LabToolsRawCapture, AnExecRecordThatCarriesAFilenameIsNotKept) {
  Rig rig;
  RawCapture capture(64);
  offer(capture, rig, sample_exec());  // the sample carries a requested exec path
  EXPECT_EQ(capture.captured(), 0U);
  wire::ParsedEvent exec = sample_exec();
  exec.filename = {};
  offer(capture, rig, exec);
  EXPECT_EQ(capture.captured(), 1U);
}

TEST(LabToolsRawCapture, EachRecordTypeHasAShareAndTheTotalIsBounded) {
  Rig rig;
  RawCapture capture(16);  // two records per type
  for (std::uint64_t index = 0; index < 5; ++index) {
    wire::ParsedEvent event = sample_file_open();
    event.kernel_seq = 100 + index;
    offer(capture, rig, event);
  }
  EXPECT_EQ(capture.captured(), 2U);
  EXPECT_EQ(capture.over_limit(), 3U);
  offer(capture, rig, sample_tcp_connect());
  EXPECT_EQ(capture.captured(), 3U);

  RawCapture tiny(1);
  offer(tiny, rig, sample_file_open());
  offer(tiny, rig, sample_tcp_connect());
  EXPECT_EQ(tiny.captured(), 1U);
  EXPECT_EQ(tiny.over_limit(), 1U);
  EXPECT_EQ(RawCapture(100000).max_records(), kRawCaptureLimit);
  EXPECT_EQ(RawCapture(0).max_records(), 1U);
}

TEST(LabToolsRawCapture, ARecordMissingFromTheBatchIsCountedNotInvented) {
  Rig rig;
  RawCapture capture(64);
  const wire::ParsedEvent event = sample_file_open();
  wire::ParsedEvent other = sample_file_open();
  other.kernel_seq = 999;
  const std::vector<RawRecord> batch{mock::encode(other)};
  capture.remember_batch(batch);
  capture.consider(event, rig.normalize(event));
  EXPECT_EQ(capture.captured(), 0U);
  EXPECT_EQ(capture.not_found(), 1U);
}

TEST(LabToolsRawCapture, ParseRejectsMalformedLines) {
  EXPECT_TRUE(parse_raw_capture("").has_value());
  EXPECT_FALSE(parse_raw_capture("not json\n").has_value());
  EXPECT_FALSE(parse_raw_capture(R"({"schema":"other","schema_version":"1.0","size":0,"hex":""})")
                   .has_value());
  EXPECT_FALSE(parse_raw_capture(R"({"schema":"agentforge.sensor.lab_raw_capture",)"
                                 R"("schema_version":"1.0","size":2,"hex":"00"})")
                   .has_value());
  EXPECT_FALSE(parse_raw_capture(R"({"schema":"agentforge.sensor.lab_raw_capture",)"
                                 R"("schema_version":"1.0","size":1,"hex":"zz"})")
                   .has_value());
}

// ---- CapturingSource and CapturingNormalizer inside a real pipeline ----

/// Delivers fixed records once, then nothing.
class VectorSource final : public EventSource {
 public:
  explicit VectorSource(std::vector<RawRecord> records) : records_(std::move(records)) {}

  Result<void> start(const SourceStartOptions& /*options*/) override {
    return Result<void>::success();
  }
  Result<std::size_t> poll(std::span<RawRecord> out,
                           std::chrono::milliseconds /*timeout*/) override {
    std::size_t count = 0;
    while (count < out.size() && next_ < records_.size()) {
      out[count++] = records_[next_++];
    }
    received_ += count;
    done_.store(next_ >= records_.size());
    return Result<std::size_t>::success(count);
  }
  void stop() noexcept override {}
  [[nodiscard]] SourceKind kind() const noexcept override { return SourceKind::mock; }
  [[nodiscard]] SourceCapabilities capabilities() const override {
    return SourceCapabilities{{HookReport{"test.vector", HookStatus::attached, "test"}}};
  }
  [[nodiscard]] SourceCounters counters() const noexcept override {
    return SourceCounters{received_.load(), 0, 0};
  }
  [[nodiscard]] std::optional<KernelGroupCounters> kernel_group_counters() const noexcept override {
    KernelGroupCounters groups;
    groups.seq_allocated = 77;
    return groups;
  }
  [[nodiscard]] bool exhausted() const noexcept override { return done_.load(); }

 private:
  std::vector<RawRecord> records_;
  std::size_t next_{0};
  std::atomic<std::uint64_t> received_{0};
  std::atomic<bool> done_{false};
};

TEST(LabToolsRawCapture, WorksInsideThePipelineAndForwardsTheSource) {
  wire::ParsedEvent outside = sample_file_open();  // out of the allowlist: filtered, not captured
  outside.kernel_seq = 50;
  outside.cgroup_id = 9999;
  const wire::ParsedEvent redacted =
      with_path(sample_file_unlink(), "/home/user/" + std::string{kSecretName});
  const std::vector<wire::ParsedEvent> inputs{sample_file_open(), outside, redacted,
                                              sample_tcp_connect()};
  std::vector<RawRecord> records;
  records.reserve(inputs.size());
  for (const auto& event : inputs) {
    records.push_back(mock::encode(event));
  }

  Rig rig;
  VectorSource source(std::move(records));
  RawCapture capture(64);
  CapturingSource capturing_source(source, capture);
  CapturingNormalizer capturing_normalizer(rig.normalizer, capture);
  InMemorySink sink;
  RecordingHealthReporter reporter;
  auto pipeline = SensorPipeline::create(
      test::default_options(),
      SensorPipeline::Parts{capturing_source, capturing_normalizer, sink, *rig.clock, reporter});
  ASSERT_TRUE(pipeline.has_value());
  ASSERT_TRUE(pipeline.value()->start().has_value());
  EXPECT_TRUE(pipeline.value()->wait_until_idle(std::chrono::milliseconds{5000}));
  pipeline.value()->stop();

  EXPECT_EQ(sink.size(), 3U);  // the out-of-scope record was filtered
  EXPECT_EQ(capture.captured(), 2U);
  EXPECT_EQ(capture.not_eligible(), 1U);  // the redacted path
  EXPECT_EQ(capture.not_found(), 0U);
  EXPECT_FALSE(contains(capture.to_json_lines(), "9999"));
  const auto events = parsed_capture(capture);
  ASSERT_EQ(events.size(), 2U);
  EXPECT_EQ(events[0], sample_file_open());
  EXPECT_EQ(events[1], sample_tcp_connect());
  // The wrapper is transparent for everything else the pipeline asks the source.
  EXPECT_EQ(capturing_source.kind(), SourceKind::mock);
  ASSERT_TRUE(capturing_source.kernel_group_counters().has_value());
  EXPECT_EQ(capturing_source.kernel_group_counters()->seq_allocated, 77U);
  EXPECT_EQ(pipeline.value()->snapshot().kernel_groups, capturing_source.kernel_group_counters());
}

}  // namespace
}  // namespace agentforge::sensor::lab
