#include "agentforge/sensor/ids.hpp"

#include <cstdint>
#include <limits>
#include <unordered_set>

#include <gtest/gtest.h>

namespace agentforge::sensor {
namespace {

TEST(Ids, DecimalTextIsCanonical) {
  EXPECT_EQ(to_decimal(0), "0");
  EXPECT_EQ(to_decimal(4242), "4242");
  EXPECT_EQ(to_decimal(std::numeric_limits<std::uint64_t>::max()), "18446744073709551615");
}

TEST(Ids, BootIdRoundTripsCanonicalText) {
  constexpr auto kText = "0123abcd-0000-4000-8000-00000000ffee";
  const auto parsed = BootId::parse(kText);
  ASSERT_TRUE(parsed.has_value());
  EXPECT_EQ(parsed->to_string(), kText);
  EXPECT_EQ(BootId{}.to_string(), "00000000-0000-0000-0000-000000000000");
}

TEST(Ids, BootIdRejectsNonCanonicalText) {
  EXPECT_FALSE(BootId::parse("0123ABCD-0000-4000-8000-00000000ffee").has_value());
  EXPECT_FALSE(BootId::parse("0123abcd00004000800000000000ffee").has_value());
  EXPECT_FALSE(BootId::parse("0123abcd-0000-4000-8000-00000000ffe").has_value());
  EXPECT_FALSE(BootId::parse("0123abcd-0000-4000-8000-00000000fxee").has_value());
  EXPECT_FALSE(BootId::parse("").has_value());
}

TEST(Ids, ProcessKeyDistinguishesPidReuse) {
  const auto boot = *BootId::parse("00000000-0000-4000-8000-000000000001");
  const ProcessKey first{4102, 1'200'000'000, boot};
  const ProcessKey reused{4102, 1'300'000'000, boot};
  EXPECT_NE(first, reused);
  std::unordered_set<ProcessKey> keys{first, reused, first};
  EXPECT_EQ(keys.size(), 2U);
  const ProcessKey other_boot{4102, 1'200'000'000,
                              *BootId::parse("00000000-0000-4000-8000-000000000002")};
  EXPECT_NE(first, other_boot);
  EXPECT_NE(std::hash<ProcessKey>{}(first), std::hash<ProcessKey>{}(other_boot));
}

TEST(Ids, WorkloadIdentityUnknownIsNotNone) {
  const auto unknown = WorkloadIdentity::unknown();
  EXPECT_FALSE(unknown.workload_id.has_value());
  EXPECT_EQ(unknown.method, ResolutionMethod::none);
  EXPECT_FALSE(unknown.synthetic);
  EXPECT_EQ(to_string(ResolutionMethod::static_cgroup_map), "static_cgroup_map");
  EXPECT_EQ(to_string(ResolutionMethod::none), "none");
}

}  // namespace
}  // namespace agentforge::sensor
