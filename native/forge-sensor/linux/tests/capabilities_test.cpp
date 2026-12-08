#include "agentforge/sensor/linux/capabilities.hpp"

#include <string>

#include <gtest/gtest.h>

namespace agentforge::sensor::linux_adapter {
namespace {

// The shape of /proc/<pid>/status on Linux 6.8 for a process holding CAP_PERFMON and CAP_BPF
// through ambient capabilities (bits 38 and 39: 0xc000000000).
constexpr const char* kLoaderStatus =
    "Name:\tforge_sensor_sm\nUmask:\t0002\nState:\tS (sleeping)\nUid:\t1000\t1000\t1000\t1000\n"
    "CapInh:\t000000c000000000\nCapPrm:\t000000c000000000\nCapEff:\t000000c000000000\n"
    "CapBnd:\t000000c000000000\nCapAmb:\t000000c000000000\nNoNewPrivs:\t0\n";

TEST(Capabilities, ParsesTheFiveSets) {
  const auto sets = parse_proc_status_capabilities(kLoaderStatus);
  ASSERT_TRUE(sets.has_value()) << sets.error().message;
  EXPECT_EQ(sets.value().effective, 0xc000000000ULL);
  EXPECT_EQ(sets.value().ambient, 0xc000000000ULL);
  EXPECT_TRUE(has_capability(sets.value().effective, kCapBpf));
  EXPECT_TRUE(has_capability(sets.value().effective, kCapPerfmon));
  EXPECT_FALSE(has_capability(sets.value().effective, kCapSysAdmin));
  EXPECT_EQ(describe_effective(sets.value()), "cap_perfmon,cap_bpf");
}

TEST(Capabilities, RootHasSysAdmin) {
  const std::string root =
      "CapInh:\t0000000000000000\nCapPrm:\t000001ffffffffff\nCapEff:\t000001ffffffffff\n"
      "CapBnd:\t000001ffffffffff\nCapAmb:\t0000000000000000\n";
  const auto sets = parse_proc_status_capabilities(root);
  ASSERT_TRUE(sets.has_value());
  EXPECT_TRUE(has_capability(sets.value().effective, kCapSysAdmin));
  EXPECT_EQ(capability_names(sets.value().effective).size(), 41U);
}

TEST(Capabilities, RejectsMissingDuplicateAndMalformedLines) {
  EXPECT_FALSE(parse_proc_status_capabilities("CapEff:\t0\n").has_value());
  const std::string duplicate = std::string{kLoaderStatus} + "CapEff:\t0\n";
  EXPECT_FALSE(parse_proc_status_capabilities(duplicate).has_value());
  const std::string malformed = "CapInh:\t0\nCapPrm:\t0\nCapEff:\tzz\nCapBnd:\t0\nCapAmb:\t0\n";
  EXPECT_FALSE(parse_proc_status_capabilities(malformed).has_value());
  const std::string too_long =
      "CapInh:\t0\nCapPrm:\t0\nCapEff:\t00000000000000000\nCapBnd:\t0\nCapAmb:\t0\n";
  EXPECT_FALSE(parse_proc_status_capabilities(too_long).has_value());
}

TEST(Capabilities, NamesUnknownBitsByNumber) {
  EXPECT_EQ(capability_names(std::uint64_t{1} << 50U), std::vector<std::string>{"cap_50"});
  EXPECT_EQ(describe_effective(CapabilitySets{}), "none");
}

TEST(Capabilities, ReadsOwnSetsOnThisHost) {
  const auto sets = read_own_capabilities();
  ASSERT_TRUE(sets.has_value()) << sets.error().message;
  // Whatever this test runs with, the effective set is a subset of the permitted set.
  EXPECT_EQ(sets.value().effective & ~sets.value().permitted, 0U);
}

}  // namespace
}  // namespace agentforge::sensor::linux_adapter
