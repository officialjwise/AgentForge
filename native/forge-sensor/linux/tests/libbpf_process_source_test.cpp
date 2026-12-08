// Non-privileged tests of LibbpfProcessSource. They run as a normal user (CI runner, lab build
// user) and never load anything into the kernel successfully: the privileged behavior is tested
// only in the lab, with the owner's authorization, by tests/lab/run-exec-exit-smoke.sh and
// tests/lab/run-file-net.sh.

#include "agentforge/sensor/linux/libbpf_process_source.hpp"

#include <array>
#include <chrono>
#include <cstddef>
#include <filesystem>
#include <string>
#include <system_error>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/linux/capabilities.hpp"

namespace agentforge::sensor::linux_adapter {
namespace {

std::size_t open_bpf_descriptors() {
  std::size_t count = 0;
  std::error_code error;
  for (const auto& entry : std::filesystem::directory_iterator("/proc/self/fd", error)) {
    std::error_code link_error;
    const auto target = std::filesystem::read_symlink(entry.path(), link_error);
    if (!link_error && target.string().starts_with("anon_inode:bpf")) {
      ++count;
    }
  }
  return count;
}

bool holds_bpf_privileges() {
  const auto sets = read_own_capabilities();
  return !sets.has_value() || has_capability(sets.value().effective, kCapBpf) ||
         has_capability(sets.value().effective, kCapSysAdmin);
}

SourceStartOptions scoped(std::uint64_t cgroup) {
  SourceStartOptions options;
  options.cgroup_allowlist = {CgroupId{cgroup}};
  return options;
}

TEST(LibbpfProcessSource, IsLabeledLiveKernelAndReportsBothHooksBeforeStart) {
  const LibbpfProcessSource source;
  EXPECT_EQ(source.kind(), SourceKind::live_kernel);
  const auto hooks = source.capabilities().hooks;
  ASSERT_EQ(hooks.size(), 2U);
  EXPECT_EQ(hooks[0].name, LibbpfProcessSource::kExecHook);
  EXPECT_EQ(hooks[1].name, LibbpfProcessSource::kExitHook);
  EXPECT_EQ(hooks[0].status, HookStatus::not_attempted);
  EXPECT_EQ(source.counters(), SourceCounters{});
  EXPECT_FALSE(source.kernel_counters().has_value());
  EXPECT_FALSE(source.running());
  EXPECT_FALSE(LibbpfProcessSource::libbpf_version().empty());
}

TEST(LibbpfProcessSource, GroupsAreOffByDefaultAndListedWhenConfigured) {
  // Default options: exactly the Phase 1B hooks.
  EXPECT_EQ(LibbpfProcessSource{}.capabilities().hooks.size(), 2U);

  LibbpfProcessSourceOptions options;
  options.file_group = HookGroupMode::required;
  options.network_group = HookGroupMode::optional;
  const LibbpfProcessSource source(options);
  const auto hooks = source.capabilities().hooks;
  ASSERT_EQ(hooks.size(), 5U);
  EXPECT_EQ(hooks[2].name, LibbpfProcessSource::kFileExitHook);
  EXPECT_EQ(hooks[3].name, LibbpfProcessSource::kFileEnterHook);
  EXPECT_EQ(hooks[4].name, LibbpfProcessSource::kNetworkStateHook);
  EXPECT_EQ(hooks[2].detail, "required");
  EXPECT_EQ(hooks[4].detail, "optional");
  for (const auto& hook : hooks) {
    EXPECT_EQ(hook.status, HookStatus::not_attempted) << hook.name;
  }
  EXPECT_FALSE(source.kernel_group_counters().has_value());
}

TEST(LibbpfProcessSource, CoverageBeforeStartClaimsNothing) {
  LibbpfProcessSourceOptions options;
  options.file_group = HookGroupMode::required;
  options.network_group = HookGroupMode::required;
  options.file_open_mode = FileOpenMode::write_intent_only;
  const LibbpfProcessSource source(options);
  const auto coverage = source.coverage();
  ASSERT_TRUE(coverage.has_value());
  EXPECT_EQ(coverage->architecture, build_architecture());
  EXPECT_EQ(coverage->file_open_mode, FileOpenMode::write_intent_only);
  EXPECT_FALSE(coverage->operations.empty());
  for (const auto& operation : coverage->operations) {
    EXPECT_TRUE(operation.status == CoverageStatus::not_attempted ||
                operation.status == CoverageStatus::not_applicable)
        << operation.operation << " via " << operation.via;
  }
  EXPECT_EQ(coverage->not_observed.size(), kNotObserved.size());
}

TEST(LibbpfProcessSource, WithoutPrivilegesARequiredGroupAlsoFailsClosed) {
  if (holds_bpf_privileges()) {
    GTEST_SKIP() << "runs only without CAP_BPF and CAP_SYS_ADMIN (normal user)";
  }
  const std::size_t descriptors_before = open_bpf_descriptors();
  LibbpfProcessSourceOptions options;
  options.file_group = HookGroupMode::required;
  options.network_group = HookGroupMode::optional;
  LibbpfProcessSource source(options);
  const auto started = source.start(scoped(1));
  ASSERT_FALSE(started.has_value());
  EXPECT_EQ(started.error().code, ErrorCode::start_failed);
  const auto hooks = source.capabilities().hooks;
  ASSERT_EQ(hooks.size(), 5U);
  for (const auto& hook : hooks) {
    EXPECT_EQ(hook.status, HookStatus::failed) << hook.name << ": " << hook.detail;
  }
  // Nothing is reported as observed after a failed start.
  const auto coverage = source.coverage();
  ASSERT_TRUE(coverage.has_value());
  for (const auto& operation : coverage->operations) {
    EXPECT_NE(operation.status, CoverageStatus::attached) << operation.operation;
  }
  EXPECT_FALSE(source.kernel_counters().has_value());
  EXPECT_FALSE(source.kernel_group_counters().has_value());
  EXPECT_EQ(open_bpf_descriptors(), descriptors_before);
}

TEST(LibbpfProcessSource, RefusesAnEmptyAllowlist) {
  LibbpfProcessSource source;
  const auto started = source.start(SourceStartOptions{});
  ASSERT_FALSE(started.has_value());
  EXPECT_EQ(started.error().code, ErrorCode::invalid_argument);
}

TEST(LibbpfProcessSource, RefusesInvalidAllowlistsAndRingSizes) {
  LibbpfProcessSource zero;
  EXPECT_EQ(zero.start(scoped(0)).error().code, ErrorCode::invalid_argument);

  SourceStartOptions too_many;
  for (std::uint64_t id = 1; id <= 1025; ++id) {
    too_many.cgroup_allowlist.push_back(CgroupId{id});
  }
  LibbpfProcessSource many;
  EXPECT_EQ(many.start(too_many).error().code, ErrorCode::invalid_argument);

  for (const std::uint32_t bytes : {0U, 1000U, 3U * 4096U, (1U << 30U) + 4096U}) {
    LibbpfProcessSourceOptions options;
    options.ring_buffer_bytes = bytes;
    LibbpfProcessSource source(options);
    EXPECT_EQ(source.start(scoped(1)).error().code, ErrorCode::invalid_argument) << bytes;
  }
}

TEST(LibbpfProcessSource, WithoutPrivilegesTheStartFailsClosed) {
  if (holds_bpf_privileges()) {
    GTEST_SKIP() << "runs only without CAP_BPF and CAP_SYS_ADMIN (normal user)";
  }
  const std::size_t descriptors_before = open_bpf_descriptors();
  LibbpfProcessSource source;
  const auto started = source.start(scoped(1));
  ASSERT_FALSE(started.has_value());
  EXPECT_EQ(started.error().code, ErrorCode::start_failed);
  EXPECT_FALSE(source.running());
  for (const auto& hook : source.capabilities().hooks) {
    EXPECT_EQ(hook.status, HookStatus::failed) << hook.name << ": " << hook.detail;
  }
  // No synthetic substitution: nothing to poll, still labeled live_kernel, no counters invented.
  std::array<RawRecord, 4> records{};
  const auto polled = source.poll(records, std::chrono::milliseconds{1});
  ASSERT_TRUE(polled.has_value());
  EXPECT_EQ(polled.value(), 0U);
  EXPECT_EQ(source.counters().received, 0U);
  EXPECT_FALSE(source.kernel_counters().has_value());
  EXPECT_EQ(open_bpf_descriptors(), descriptors_before);
  source.stop();
  source.stop();  // idempotent
}

TEST(LibbpfProcessSource, ARequiredProbeObjectIsAcceptedAsAnOption) {
  LibbpfProcessSourceOptions options;
  options.probe_object = std::filesystem::path{AGENTFORGE_BPF_ATTACH_PROBE_OBJECT};
  options.probe_required = true;
  EXPECT_TRUE(std::filesystem::exists(*options.probe_object));
  LibbpfProcessSource source(options);
  EXPECT_EQ(source.kind(), SourceKind::live_kernel);
}

}  // namespace
}  // namespace agentforge::sensor::linux_adapter
