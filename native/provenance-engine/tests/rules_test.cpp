#include "agentforge/provenance/rules.hpp"

#include <vector>

#include <gtest/gtest.h>

namespace agentforge::provenance {
namespace {

[[nodiscard]] Support from(const std::string& source, const std::string& type,
                           std::optional<std::string> collector, bool is_verified = true) {
  return {.evidence_id = "evd_" + source,
          .source_id = source,
          .source_type = type,
          .collector_id = std::move(collector),
          .is_verified = is_verified};
}

constexpr Judgement kObserved{.relation = Relation::observed, .confidence = Confidence::high};
constexpr Judgement kCorroborated{.relation = Relation::corroborated,
                                  .confidence = Confidence::high};
constexpr Judgement kLow{.relation = Relation::inferred, .confidence = Confidence::low};
constexpr Judgement kUnknown{.relation = Relation::unknown, .confidence = Confidence::none};

TEST(RulesTest, NothingIsObservedWithoutAVerifiedRecord) {
  EXPECT_EQ(judge(Claim::stated, Confidence::none, {}), kUnknown);
  const std::vector<Support> unverified{from("a", "forge_sensor", "col-a", false),
                                        from("b", "cloud_audit", "col-b", false)};
  EXPECT_EQ(judge(Claim::stated, Confidence::none, unverified), kLow);
  EXPECT_EQ(judge(Claim::by_rule, Confidence::high, unverified), kLow);
  auto one_verified = unverified;
  one_verified.front().is_verified = true;
  // The second source is not verified, so it does not corroborate either.
  EXPECT_EQ(judge(Claim::stated, Confidence::none, one_verified), kObserved);
}

TEST(RulesTest, OnlyIndependentSourcesCorroborate) {
  const auto sensor = from("a", "forge_sensor", "col-a");
  const auto judged = [&sensor](const Support& other) {
    const std::vector<Support> both{sensor, other};
    return judge(Claim::stated, Confidence::none, both);
  };
  EXPECT_EQ(judged(from("b", "cloud_audit", "col-b")), kCorroborated);
  // Nobody says which collector it was, so it can have been the same one.
  EXPECT_EQ(judged(from("b", "cloud_audit", std::nullopt)), kObserved);
  EXPECT_EQ(judged(sensor), kObserved);
  // Another stream of the same sensor, another sensor of the same kind, the same collector.
  EXPECT_EQ(judged(from("b", "forge_sensor", "col-a")), kObserved);
  EXPECT_EQ(judged(from("b", "forge_sensor", "col-b")), kObserved);
  EXPECT_EQ(judged(from("b", "cloud_audit", "col-a")), kObserved);
  EXPECT_EQ(judged(from("a", "cloud_audit", "col-b")), kObserved);
}

TEST(RulesTest, TwoSourcesWithoutACollectorAreNotShownToBeIndependent) {
  const std::vector<Support> both{from("a", "git_provider", std::nullopt),
                                  from("b", "cloud_audit", std::nullopt)};
  EXPECT_EQ(judge(Claim::stated, Confidence::none, both), kObserved);
}

TEST(RulesTest, ARuleNeverBecomesAnObservation) {
  const std::vector<Support> independent{from("a", "forge_sensor", "col-a"),
                                         from("b", "cloud_audit", "col-b")};
  for (const auto confidence : {Confidence::high, Confidence::medium, Confidence::low}) {
    EXPECT_EQ(judge(Claim::by_rule, confidence, independent),
              (Judgement{.relation = Relation::inferred, .confidence = confidence}));
  }
  EXPECT_EQ(judge(Claim::unresolved, Confidence::high, independent), kUnknown);
}

}  // namespace
}  // namespace agentforge::provenance
