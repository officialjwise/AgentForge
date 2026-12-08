#include "agentforge/sensor/coverage_report.hpp"

#include <algorithm>
#include <string>
#include <string_view>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

namespace agentforge::sensor {
namespace {

CoverageStatus status_of(const CoverageReport& report, std::string_view operation,
                         std::string_view via) {
  const auto found = std::find_if(report.operations.begin(), report.operations.end(),
                                  [&](const OperationCoverage& entry) {
                                    return entry.operation == operation && entry.via == via;
                                  });
  EXPECT_NE(found, report.operations.end()) << operation << " via " << via;
  return found == report.operations.end() ? CoverageStatus::not_attempted : found->status;
}

CoverageInputs all_attached(SensorArchitecture architecture) {
  CoverageInputs inputs;
  inputs.architecture = architecture;
  inputs.process_group = CoverageStatus::attached;
  inputs.file_group = CoverageStatus::attached;
  inputs.network_group = CoverageStatus::attached;
  return inputs;
}

TEST(CoverageReport, Aarch64MarksLegacyCallsNotApplicable) {
  const CoverageReport report = compose_coverage(all_attached(SensorArchitecture::aarch64));
  EXPECT_EQ(report.architecture, SensorArchitecture::aarch64);
  EXPECT_EQ(report.operations.size(), 14U);
  for (const char* via : {"openat", "openat2"}) {
    EXPECT_EQ(status_of(report, "file_open", via), CoverageStatus::attached);
  }
  EXPECT_EQ(status_of(report, "file_unlink", "unlinkat"), CoverageStatus::attached);
  EXPECT_EQ(status_of(report, "file_rename", "renameat"), CoverageStatus::attached);
  EXPECT_EQ(status_of(report, "file_rename", "renameat2"), CoverageStatus::attached);
  // arm64 has no open, creat, unlink or rename system call: there is nothing to observe.
  EXPECT_EQ(status_of(report, "file_open", "open"), CoverageStatus::not_applicable);
  EXPECT_EQ(status_of(report, "file_open", "creat"), CoverageStatus::not_applicable);
  EXPECT_EQ(status_of(report, "file_unlink", "unlink"), CoverageStatus::not_applicable);
  EXPECT_EQ(status_of(report, "file_rename", "rename"), CoverageStatus::not_applicable);
  EXPECT_EQ(status_of(report, "process_exec", "sched_process_exec"), CoverageStatus::attached);
  EXPECT_EQ(status_of(report, "tcp_close", "inet_sock_set_state"), CoverageStatus::attached);
}

TEST(CoverageReport, X8664ObservesTheLegacyCalls) {
  const CoverageReport report = compose_coverage(all_attached(SensorArchitecture::x86_64));
  for (const OperationCoverage& entry : report.operations) {
    EXPECT_EQ(entry.status, CoverageStatus::attached) << entry.operation << " via " << entry.via;
  }
}

TEST(CoverageReport, OtherArchitecturesCannotDecodeFileCalls) {
  const CoverageReport report = compose_coverage(all_attached(SensorArchitecture::other));
  EXPECT_EQ(status_of(report, "file_open", "openat"), CoverageStatus::unsupported);
  EXPECT_EQ(status_of(report, "file_open", "open"), CoverageStatus::unsupported);
  EXPECT_EQ(status_of(report, "tcp_connect", "inet_sock_set_state"), CoverageStatus::attached);
}

TEST(CoverageReport, GroupStatusCarriesThrough) {
  CoverageInputs inputs = all_attached(SensorArchitecture::aarch64);
  inputs.file_group = CoverageStatus::failed;
  inputs.network_group = CoverageStatus::not_attempted;
  inputs.file_open_mode = FileOpenMode::write_intent_only;
  const CoverageReport report = compose_coverage(inputs);
  EXPECT_EQ(report.file_open_mode, FileOpenMode::write_intent_only);
  EXPECT_EQ(status_of(report, "file_open", "openat"), CoverageStatus::failed);
  // A call that does not exist stays not_applicable whatever happened to the group.
  EXPECT_EQ(status_of(report, "file_open", "open"), CoverageStatus::not_applicable);
  EXPECT_EQ(status_of(report, "tcp_connect", "inet_sock_set_state"), CoverageStatus::not_attempted);
  EXPECT_EQ(status_of(report, "process_exit", "sched_process_exit"), CoverageStatus::attached);

  // A group that is switched off stays not_attempted on every architecture.
  CoverageInputs off;
  off.architecture = SensorArchitecture::other;
  EXPECT_EQ(status_of(compose_coverage(off), "file_open", "openat"), CoverageStatus::not_attempted);
}

TEST(CoverageReport, AlwaysListsWhatIsNeverObserved) {
  const CoverageReport report = compose_coverage(CoverageInputs{});
  ASSERT_EQ(report.not_observed.size(), kNotObserved.size());
  for (const char* item : {"file_content", "file_read_write_data", "mmap", "io_uring",
                           "packet_payloads", "tls_content", "dns_names", "http_metadata", "udp",
                           "tcp_inbound_accept", "path_resolution", "compat_32bit_syscalls"}) {
    EXPECT_NE(std::find(report.not_observed.begin(), report.not_observed.end(), item),
              report.not_observed.end())
        << item;
  }
}

TEST(CoverageReport, JsonIsDeterministicAndComplete) {
  CoverageInputs inputs = all_attached(SensorArchitecture::aarch64);
  inputs.file_open_mode = FileOpenMode::write_intent_only;
  const CoverageReport report = compose_coverage(inputs);
  const std::string text = to_json(report);
  EXPECT_EQ(text, to_json(report));
  const auto json = nlohmann::json::parse(text);
  EXPECT_EQ(json.at("architecture"), "aarch64");
  EXPECT_EQ(json.at("file_open_mode"), "write_intent_only");
  ASSERT_EQ(json.at("operations").size(), report.operations.size());
  EXPECT_EQ(
      json.at("operations")[2],
      (nlohmann::json{{"operation", "file_open"}, {"via", "openat"}, {"status", "attached"}}));
  EXPECT_EQ(json.at("not_observed").size(), kNotObserved.size());
}

TEST(CoverageReport, NamesAreStable) {
  EXPECT_EQ(to_string(CoverageStatus::not_applicable), "not_applicable");
  EXPECT_EQ(to_string(CoverageStatus::not_attempted), "not_attempted");
  EXPECT_EQ(to_string(FileOpenMode::all), "all");
  EXPECT_EQ(parse_file_open_mode("write_intent_only"), FileOpenMode::write_intent_only);
  EXPECT_FALSE(parse_file_open_mode("none").has_value());
  EXPECT_EQ(to_string(HookGroupMode::off), "off");
  EXPECT_EQ(parse_hook_group_mode("required"), HookGroupMode::required);
  EXPECT_FALSE(parse_hook_group_mode("on").has_value());
  EXPECT_EQ(to_string(SensorArchitecture::x86_64), "x86_64");
#if defined(__aarch64__)
  EXPECT_EQ(build_architecture(), SensorArchitecture::aarch64);
#elif defined(__x86_64__)
  EXPECT_EQ(build_architecture(), SensorArchitecture::x86_64);
#endif
}

}  // namespace
}  // namespace agentforge::sensor
