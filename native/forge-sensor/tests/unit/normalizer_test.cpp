#include "agentforge/sensor/normalizer.hpp"

#include <optional>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/normalized_event.hpp"
#include "agentforge/sensor/workload_resolver.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

using test::sample_exec;
using test::sample_exit;

struct NormalizerRig {
  std::unique_ptr<FakeClock> clock = test::fixture_clock();
  StaticWorkloadResolver resolver{test::fixture_workloads(), std::nullopt};
  ProcessNormalizer normalizer{*clock, resolver, std::string{"cfg-7"}};
  NormalizationContext context{test::kCollector, test::boot(1), 3, SourceKind::synthetic_fixture};

  Result<NormalizedEvent> run(const wire::ParsedEvent& parsed) {
    return normalizer.normalize(parsed, context);
  }
};

TEST(Normalizer, MapsEveryExecField) {
  NormalizerRig rig;
  const auto result = rig.run(sample_exec());
  ASSERT_TRUE(result.has_value()) << result.error().message;
  const NormalizedEvent& normalized = result.value();
  const ProcessEventV1& event = normalized.event;
  EXPECT_EQ(event.schema_minor, 2U);
  EXPECT_EQ(event.event_type, EventType::process_exec);
  EXPECT_EQ(event.source_kind, SourceKind::synthetic_fixture);
  EXPECT_EQ(event.collector_id, test::kCollector);
  EXPECT_EQ(event.boot_id, test::boot(1));
  EXPECT_EQ(event.stream_epoch, 3U);
  EXPECT_EQ(event.sequence, 0U);  // assigned by the pipeline, never by the normalizer
  EXPECT_EQ(event.monotonic_ns, 1'000'050'000U);
  EXPECT_EQ(event.observed_time_utc, "2026-01-01T00:00:01.000050000Z");
  EXPECT_EQ(event.process.pid, 4100U);
  EXPECT_EQ(event.process.start_time_ns, 1'000'000'000U);
  EXPECT_EQ(event.process.uid, 1000U);
  EXPECT_EQ(event.process.comm, "syn-shell");
  ASSERT_TRUE(event.parent.has_value());
  EXPECT_EQ(event.parent->pid, 4000U);
  EXPECT_EQ(event.parent->start_time_ns, 900'000'000U);
  EXPECT_EQ(event.cgroup_id, 4242U);
  EXPECT_FALSE(event.exit_code.has_value());
  EXPECT_EQ(event.synthetic_workload_id, "wl-synthetic-0001");
  WorkloadIdentity expected{"wl-synthetic-0001", ResolutionMethod::static_cgroup_map, true};
  expected.attribution = AttributionMethod::configured_cgroup;
  expected.confidence = Confidence::high;
  expected.workload_class = WorkloadClass::synthetic_test;
  EXPECT_EQ(normalized.workload, expected);
  EXPECT_EQ(normalized.config_version, "cfg-7");
  EXPECT_FALSE(normalized.time_uncertainty_ns.has_value());
}

TEST(Normalizer, ExitCarriesExitCode) {
  NormalizerRig rig;
  const auto result = rig.run(sample_exit());
  ASSERT_TRUE(result.has_value());
  EXPECT_EQ(result.value().event.event_type, EventType::process_exit);
  EXPECT_EQ(result.value().event.exit_code, 3);
}

TEST(Normalizer, UnknownValuesAreNullNeverGuessed) {
  NormalizerRig rig;
  rig.clock->set_utc(std::nullopt);
  auto parsed = sample_exec();
  parsed.cgroup_id = 0;
  parsed.ppid = 0;
  parsed.comm = {};
  const auto result = rig.run(parsed);
  ASSERT_TRUE(result.has_value());
  const auto& event = result.value().event;
  EXPECT_FALSE(event.observed_time_utc.has_value());
  EXPECT_FALSE(event.cgroup_id.has_value());
  EXPECT_FALSE(event.parent.has_value());
  EXPECT_FALSE(event.process.comm.has_value());
  EXPECT_FALSE(event.synthetic_workload_id.has_value());
  EXPECT_EQ(result.value().workload, WorkloadIdentity::unknown());
}

TEST(Normalizer, ParentNeedsBothPidAndStartTime) {
  NormalizerRig rig;
  auto parsed = sample_exec();
  parsed.parent_start_time_ns = 0;
  const auto result = rig.run(parsed);
  ASSERT_TRUE(result.has_value());
  EXPECT_FALSE(result.value().event.parent.has_value());
}

TEST(Normalizer, InvalidUtf8CommIsUnknown) {
  NormalizerRig rig;
  auto parsed = sample_exec();
  parsed.comm = *decltype(parsed.comm)::from("bad\xC3(");
  const auto result = rig.run(parsed);
  ASSERT_TRUE(result.has_value());
  EXPECT_FALSE(result.value().event.process.comm.has_value());
}

TEST(Normalizer, PidZeroIsRejected) {
  NormalizerRig rig;
  auto parsed = sample_exec();
  parsed.pid = 0;
  const auto result = rig.run(parsed);
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, ErrorCode::invalid_record);
}

TEST(Normalizer, PidReuseYieldsDistinctProcessKeys) {
  NormalizerRig rig;
  auto first = sample_exec();
  auto reused = sample_exec();
  reused.start_time_ns += 500'000'000;
  const auto a = rig.run(first);
  const auto b = rig.run(reused);
  ASSERT_TRUE(a.has_value() && b.has_value());
  EXPECT_EQ(a.value().event.process.pid, b.value().event.process.pid);
  EXPECT_NE(a.value().event.process_key(), b.value().event.process_key());
}

TEST(Normalizer, PreservesTheSourceKind) {
  NormalizerRig rig;
  for (const auto kind : {SourceKind::synthetic_fixture, SourceKind::mock}) {
    rig.context.source_kind = kind;
    const auto result = rig.run(sample_exec());
    ASSERT_TRUE(result.has_value());
    EXPECT_EQ(result.value().event.source_kind, kind);
  }
}

TEST(Normalizer, ReportsTheClockUncertainty) {
  NormalizerRig rig;
  rig.clock->set_uncertainty(TimeUncertainty{1500});
  const auto result = rig.run(sample_exec());
  ASSERT_TRUE(result.has_value());
  EXPECT_EQ(result.value().time_uncertainty_ns, 1500U);
}

TEST(Normalizer, UnmappedCgroupIsUnknownWorkload) {
  NormalizerRig rig;
  auto parsed = sample_exec();
  parsed.cgroup_id = 9999;
  const auto result = rig.run(parsed);
  ASSERT_TRUE(result.has_value());
  EXPECT_EQ(result.value().event.cgroup_id, 9999U);
  EXPECT_EQ(result.value().workload, WorkloadIdentity::unknown());
}

TEST(Normalizer, NonSyntheticMappingHasNoSyntheticWorkloadId) {
  auto clock = test::fixture_clock();
  StaticWorkloadResolver resolver({WorkloadMapping{CgroupId{4242}, "wl-real", false}},
                                  std::nullopt);
  ProcessNormalizer normalizer(*clock, resolver, std::nullopt);
  const NormalizationContext context{test::kCollector, test::boot(1), 1, SourceKind::mock};
  const auto result = normalizer.normalize(sample_exec(), context);
  ASSERT_TRUE(result.has_value());
  EXPECT_FALSE(result.value().event.synthetic_workload_id.has_value());
  EXPECT_EQ(result.value().workload.workload_id, "wl-real");
  EXPECT_FALSE(result.value().config_version.has_value());
}

TEST(WorkloadResolver, AllowlistFiltersScope) {
  StaticWorkloadResolver resolver(test::fixture_workloads(),
                                  std::vector<CgroupId>{CgroupId{4242}, CgroupId{77}});
  const ProcessKey key{1, 1, test::boot(1)};
  EXPECT_TRUE(resolver.resolve(key, CgroupId{4242}).has_value());
  const auto allowed_unmapped = resolver.resolve(key, CgroupId{77});
  ASSERT_TRUE(allowed_unmapped.has_value());
  EXPECT_EQ(allowed_unmapped.value(), WorkloadIdentity::unknown());
  const auto outside = resolver.resolve(key, CgroupId{5});
  ASSERT_FALSE(outside.has_value());
  EXPECT_EQ(outside.error().code, ErrorCode::out_of_scope);
  // With an allowlist, an unknown cgroup cannot be shown to be in scope.
  const auto unknown = resolver.resolve(key, std::nullopt);
  ASSERT_FALSE(unknown.has_value());
  EXPECT_EQ(unknown.error().code, ErrorCode::out_of_scope);
}

TEST(Utf8, Validation) {
  EXPECT_TRUE(is_valid_utf8(""));
  EXPECT_TRUE(is_valid_utf8("plain"));
  EXPECT_TRUE(is_valid_utf8("caf\xC3\xA9"));
  EXPECT_TRUE(is_valid_utf8("\xF0\x9F\x98\x80"));
  EXPECT_FALSE(is_valid_utf8("\xC3"));              // truncated
  EXPECT_FALSE(is_valid_utf8("\xC0\xAF"));          // overlong
  EXPECT_FALSE(is_valid_utf8("\xED\xA0\x80"));      // surrogate
  EXPECT_FALSE(is_valid_utf8("\xF4\x90\x80\x80"));  // above U+10FFFF
  EXPECT_FALSE(is_valid_utf8("\xFF"));
}

TEST(NormalizedEventJson, KeyOrderAndNulls) {
  NormalizerRig rig;
  rig.clock->set_utc(std::nullopt);
  auto parsed = sample_exit();
  parsed.cgroup_id = 0;
  parsed.ppid = 0;
  auto result = rig.run(parsed);
  ASSERT_TRUE(result.has_value());
  result.value().event.sequence = 9;
  EXPECT_EQ(to_json_line(result.value()),
            R"({"schema":"agentforge.sensor.process_event","schema_version":"1.2",)"
            R"("event_type":"process_exit","source_kind":"synthetic_fixture",)"
            R"("collector_id":"synthetic-collector-0001",)"
            R"("boot_id":"00000000-0000-4000-8000-000000000001","stream_epoch":"3",)"
            R"("sequence":"9","monotonic_ns":"1900000000","observed_time_utc":null,)"
            R"("process":{"pid":4100,"start_time_ns":"1000000000","uid":1000,"comm":"syn-shell"},)"
            R"("parent":null,"cgroup_id":null,"exit_code":3,"synthetic_workload_id":null,)"
            R"("workload":{"id":null,"resolution_method":"none","attribution_method":"unknown",)"
            R"("confidence":"none","workload_class":null,"workspace_id":null,"run_id":null,)"
            R"("container_id":null},"config_version":"cfg-7",)"
            R"("time_uncertainty_ns":null})");
}

}  // namespace
}  // namespace agentforge::sensor
