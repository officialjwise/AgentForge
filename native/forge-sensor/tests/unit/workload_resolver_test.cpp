#include "agentforge/sensor/workload_resolver.hpp"

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/ids.hpp"

namespace agentforge::sensor {
namespace {

constexpr std::string_view kContainer =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

// Fake cgroup tree: a fixed ID-to-path map that counts lookups.
class FakeDirectory final : public CgroupDirectory {
 public:
  std::optional<std::string> path_of(CgroupId cgroup) override {
    ++lookups;
    const auto found = paths.find(cgroup.value);
    return found == paths.end() ? std::nullopt : std::optional<std::string>{found->second};
  }

  std::map<std::uint64_t, std::string> paths;
  int lookups{0};
};

class FakeProcesses final : public ProcessCgroupReader {
 public:
  std::optional<std::string> cgroup_path_of(std::uint32_t pid) override {
    ++reads;
    const auto found = paths.find(pid);
    return found == paths.end() ? std::nullopt : std::optional<std::string>{found->second};
  }

  std::map<std::uint32_t, std::string> paths;
  int reads{0};
};

struct Rig {
  FakeClock clock{BootId{}, 1'000'000'000ULL, std::nullopt};
  FakeDirectory directory;
  FakeProcesses processes;

  [[nodiscard]] CgroupWorkloadResolver make(const std::vector<WorkloadMapping>& mappings = {},
                                            std::optional<std::vector<CgroupId>> allowlist = {},
                                            CgroupResolverOptions options = {}) {
    return {mappings, std::move(allowlist), clock, &directory, &processes, options};
  }
};

WorkloadIdentity resolved(CgroupWorkloadResolver& resolver, std::uint64_t cgroup,
                          std::uint32_t pid = 100) {
  const auto result =
      resolver.resolve(ProcessKey{pid, 1, BootId{}},
                       cgroup == 0 ? std::nullopt : std::optional<CgroupId>{CgroupId{cgroup}});
  EXPECT_TRUE(result.has_value());
  return result.has_value() ? result.value() : WorkloadIdentity::unknown();
}

TEST(ContainerId, RecognizesRuntimeLayouts) {
  const std::string id(kContainer);
  for (const std::string& path : {
           "/system.slice/docker-" + id + ".scope",
           "/system.slice/cri-containerd-" + id + ".scope",
           "/kubepods.slice/kubepods-burstable.slice/crio-" + id + ".scope",
           "/machine.slice/libpod-" + id + ".scope/container",
           "/docker/" + id,
           "/kubepods/besteffort/pod1234/" + id,
       }) {
    EXPECT_EQ(container_id_from_cgroup_path(path), id) << path;
  }
}

TEST(ContainerId, RejectsMonitorsAndLookalikes) {
  const std::string id(kContainer);
  for (const std::string& path : {
           "/machine.slice/libpod-conmon-" + id + ".scope",
           "/system.slice/crio-conmon-" + id + ".scope",
           "/user.slice/" + id,  // bare hex outside docker or kubepods
           "/system.slice/docker-" + id.substr(1) + ".scope",          // 63 digits
           "/system.slice/docker-" + std::string(64, 'A') + ".scope",  // upper case
           "/system.slice/docker-" + id + ".service",
           std::string{},
           std::string{"/"},
       }) {
    EXPECT_FALSE(container_id_from_cgroup_path(path).has_value()) << path;
  }
}

TEST(ProcCgroup, FindsTheV2Line) {
  EXPECT_EQ(cgroup_v2_path_from_proc("0::/af.slice/build-7.scope\n"), "/af.slice/build-7.scope");
  EXPECT_EQ(cgroup_v2_path_from_proc("12:pids:/x\n1:name=systemd:/y\n0::/z"), "/z");
  EXPECT_EQ(cgroup_v2_path_from_proc("0::/\n"), "/");
  EXPECT_FALSE(cgroup_v2_path_from_proc("").has_value());
  EXPECT_FALSE(cgroup_v2_path_from_proc("12:pids:/x\n").has_value());
  EXPECT_FALSE(cgroup_v2_path_from_proc("0::relative\n").has_value());
  EXPECT_FALSE(cgroup_v2_path_from_proc(std::string_view("0::/a\0b", 7)).has_value());
}

TEST(CgroupWorkloadResolver, ConfiguredIdIsHighConfidence) {
  Rig rig;
  WorkloadMapping mapping{CgroupId{42}, "wl-build", false};
  mapping.workload_class = WorkloadClass::build_test;
  mapping.run_id = "run-1";
  auto resolver = rig.make({mapping});
  const WorkloadIdentity identity = resolved(resolver, 42);
  EXPECT_EQ(identity.workload_id, "wl-build");
  EXPECT_EQ(identity.method, ResolutionMethod::static_cgroup_map);
  EXPECT_EQ(identity.attribution, AttributionMethod::configured_cgroup);
  EXPECT_EQ(identity.confidence, Confidence::high);
  EXPECT_EQ(identity.workload_class, WorkloadClass::build_test);
  EXPECT_EQ(identity.run_id, "run-1");
  EXPECT_EQ(rig.directory.lookups, 0);
  EXPECT_EQ(resolver.counters().configured_hits, 1U);
}

TEST(CgroupWorkloadResolver, ConfiguredPathIsHighConfidence) {
  Rig rig;
  rig.directory.paths[77] = "/af.slice/build-7.scope";
  WorkloadMapping mapping{CgroupId{0}, "wl-build-7", false};
  mapping.cgroup_path = "/af.slice/build-7.scope";
  auto resolver = rig.make({mapping});
  const WorkloadIdentity identity = resolved(resolver, 77);
  EXPECT_EQ(identity.workload_id, "wl-build-7");
  EXPECT_EQ(identity.attribution, AttributionMethod::configured_cgroup);
  EXPECT_EQ(identity.confidence, Confidence::high);
}

TEST(CgroupWorkloadResolver, ContainerPatternIsMediumWithoutWorkloadId) {
  Rig rig;
  rig.directory.paths[90] = "/system.slice/docker-" + std::string(kContainer) + ".scope";
  auto resolver = rig.make();
  const WorkloadIdentity identity = resolved(resolver, 90);
  EXPECT_FALSE(identity.workload_id.has_value());
  EXPECT_EQ(identity.method, ResolutionMethod::none);
  EXPECT_EQ(identity.attribution, AttributionMethod::cgroup_path_pattern);
  EXPECT_EQ(identity.confidence, Confidence::medium);
  EXPECT_EQ(identity.container_id, std::string(kContainer));
}

TEST(CgroupWorkloadResolver, ProcLookupIsLowConfidence) {
  Rig rig;
  rig.processes.paths[555] = "/af.slice/build-7.scope";
  WorkloadMapping mapping{CgroupId{0}, "wl-build-7", false};
  mapping.cgroup_path = "/af.slice/build-7.scope";
  auto resolver = rig.make({mapping});
  const WorkloadIdentity identity = resolved(resolver, 91, 555);
  EXPECT_EQ(identity.workload_id, "wl-build-7");
  EXPECT_EQ(identity.method, ResolutionMethod::none);
  EXPECT_EQ(identity.attribution, AttributionMethod::proc_lookup);
  EXPECT_EQ(identity.confidence, Confidence::low);
  EXPECT_EQ(rig.directory.lookups, 1);
  EXPECT_EQ(rig.processes.reads, 1);
}

TEST(CgroupWorkloadResolver, UnknownWhenNothingMatches) {
  Rig rig;
  rig.directory.paths[5] = "/user.slice/session-1.scope";
  auto resolver = rig.make();
  EXPECT_EQ(resolved(resolver, 5), WorkloadIdentity::unknown());
  EXPECT_EQ(resolved(resolver, 6), WorkloadIdentity::unknown());
}

TEST(CgroupWorkloadResolver, AllowlistIsUnchanged) {
  Rig rig;
  auto resolver = rig.make({WorkloadMapping{CgroupId{42}, "wl", true}}, std::vector{CgroupId{42}});
  EXPECT_TRUE(resolver.resolve(ProcessKey{1, 1, BootId{}}, CgroupId{42}).has_value());
  const auto outside = resolver.resolve(ProcessKey{1, 1, BootId{}}, CgroupId{43});
  ASSERT_FALSE(outside.has_value());
  EXPECT_EQ(outside.error().code, ErrorCode::out_of_scope);
  const auto missing = resolver.resolve(ProcessKey{1, 1, BootId{}}, std::nullopt);
  ASSERT_FALSE(missing.has_value());
  EXPECT_EQ(missing.error().code, ErrorCode::out_of_scope);
  EXPECT_EQ(rig.directory.lookups, 0);
}

TEST(CgroupWorkloadResolver, HitsAreCachedAndExpire) {
  Rig rig;
  rig.directory.paths[90] = "/docker/" + std::string(kContainer);
  CgroupResolverOptions options;
  options.positive_ttl = std::chrono::milliseconds{1000};
  auto resolver = rig.make({}, {}, options);
  for (int round = 0; round < 5; ++round) {
    EXPECT_EQ(resolved(resolver, 90).confidence, Confidence::medium);
  }
  EXPECT_EQ(rig.directory.lookups, 1);
  EXPECT_EQ(resolver.counters().cache_hits, 4U);
  rig.clock.advance(1'000'000'000ULL);
  EXPECT_EQ(resolved(resolver, 90).confidence, Confidence::medium);
  EXPECT_EQ(rig.directory.lookups, 2);
}

TEST(CgroupWorkloadResolver, MissesAreNegativelyCached) {
  Rig rig;
  CgroupResolverOptions options;
  options.negative_ttl = std::chrono::milliseconds{100};
  auto resolver = rig.make({}, {}, options);
  EXPECT_EQ(resolved(resolver, 7), WorkloadIdentity::unknown());
  EXPECT_EQ(resolved(resolver, 7), WorkloadIdentity::unknown());
  EXPECT_EQ(rig.directory.lookups, 1);
  EXPECT_EQ(rig.processes.reads, 1);
  rig.clock.advance(100'000'000ULL);
  EXPECT_EQ(resolved(resolver, 7), WorkloadIdentity::unknown());
  EXPECT_EQ(rig.directory.lookups, 2);
}

TEST(CgroupWorkloadResolver, LookupsAreRateBounded) {
  Rig rig;
  CgroupResolverOptions options;
  options.max_lookups_per_second = 3;
  auto resolver = rig.make({}, {}, options);
  for (std::uint64_t cgroup = 1; cgroup <= 10; ++cgroup) {
    EXPECT_EQ(resolved(resolver, cgroup), WorkloadIdentity::unknown());
  }
  EXPECT_EQ(rig.directory.lookups, 3);
  EXPECT_EQ(resolver.counters().lookups_skipped_by_rate, 7U);
  rig.clock.advance(1'000'000'000ULL);
  EXPECT_EQ(resolved(resolver, 4), WorkloadIdentity::unknown());
  EXPECT_EQ(rig.directory.lookups, 4);  // a skipped miss was not cached
}

TEST(CgroupWorkloadResolver, CacheIsBounded) {
  Rig rig;
  CgroupResolverOptions options;
  options.cache_capacity = 2;
  options.max_lookups_per_second = 1000;
  auto resolver = rig.make({}, {}, options);
  for (std::uint64_t cgroup = 1; cgroup <= 5; ++cgroup) {
    (void)resolved(resolver, cgroup);
  }
  EXPECT_EQ(resolver.counters().cache_evictions, 2U);
  EXPECT_EQ(rig.directory.lookups, 5);
}

TEST(CgroupWorkloadResolver, WorksWithoutDirectoryOrProcReader) {
  FakeClock clock{BootId{}, 1, std::nullopt};
  CgroupWorkloadResolver resolver({WorkloadMapping{CgroupId{42}, "wl", true}}, std::nullopt, clock,
                                  nullptr, nullptr);
  EXPECT_EQ(resolved(resolver, 42).workload_class, WorkloadClass::synthetic_test);
  EXPECT_EQ(resolved(resolver, 43), WorkloadIdentity::unknown());
}

TEST(WorkloadNames, MatchTheirEnums) {
  for (std::size_t index = 0; index < kAttributionMethodNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<AttributionMethod>(index)), kAttributionMethodNames[index]);
  }
  for (std::size_t index = 0; index < kConfidenceNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<Confidence>(index)), kConfidenceNames[index]);
  }
  for (std::size_t index = 0; index < kWorkloadClassNames.size(); ++index) {
    const auto value = static_cast<WorkloadClass>(index);
    EXPECT_EQ(to_string(value), kWorkloadClassNames[index]);
    EXPECT_EQ(parse_workload_class(kWorkloadClassNames[index]), value);
  }
  EXPECT_FALSE(parse_workload_class("production").has_value());
}

}  // namespace
}  // namespace agentforge::sensor
