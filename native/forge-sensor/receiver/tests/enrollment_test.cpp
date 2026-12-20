#include "agentforge/sensor/receiver/enrollment.hpp"

#include <string>
#include <vector>

#include <gtest/gtest.h>

namespace agentforge::sensor::receiver {
namespace {

std::string file_with(const std::string& collectors) {
  return R"({"format":"agentforge.sensor.receiver_enrollment","version":1,"collectors":)" +
         collectors + "}";
}

TEST(Enrollment, ParsesTheFileFormat) {
  auto enrollment = Enrollment::parse(file_with(R"(["collector-1","lab.collector_2"])"));
  ASSERT_TRUE(enrollment) << enrollment.error().message;
  EXPECT_EQ(enrollment.value().size(), 2U);
  EXPECT_TRUE(enrollment.value().contains("collector-1"));
  EXPECT_TRUE(enrollment.value().contains("lab.collector_2"));
  EXPECT_FALSE(enrollment.value().contains("collector-3"));
  EXPECT_FALSE(enrollment.value().contains(""));
}

TEST(Enrollment, AcceptsAnEmptyList) {
  auto enrollment = Enrollment::parse(file_with("[]"));
  ASSERT_TRUE(enrollment);
  EXPECT_EQ(enrollment.value().size(), 0U);
  EXPECT_FALSE(enrollment.value().contains("collector-1"));
}

TEST(Enrollment, RejectsEverythingOutsideTheStrictFormat) {
  const std::vector<std::string> invalid{
      "",
      "[]",
      "not json",
      file_with(R"(["a"])") + "x",
      R"({"format":"other","version":1,"collectors":[]})",
      R"({"format":"agentforge.sensor.receiver_enrollment","version":2,"collectors":[]})",
      R"({"format":"agentforge.sensor.receiver_enrollment","version":"1","collectors":[]})",
      R"({"format":"agentforge.sensor.receiver_enrollment","version":1.0,"collectors":[]})",
      R"({"format":"agentforge.sensor.receiver_enrollment","version":1})",
      R"({"format":"agentforge.sensor.receiver_enrollment","version":1,"collectors":[],"tenant":"t"})",
      R"({"format":"agentforge.sensor.receiver_enrollment","version":1,"version":1,"collectors":[]})",
      file_with(R"("collector-1")"),
      file_with(R"([1])"),
      file_with(R"([null])"),
      file_with(R"(["has space"])"),
      file_with(R"(["../escape"])"),
      file_with(R"([""])"),
      file_with("[\"" + std::string(129, 'a') + "\"]"),
      file_with(R"(["collector-1","collector-1"])"),
  };
  for (const auto& text : invalid) {
    auto enrollment = Enrollment::parse(text);
    ASSERT_FALSE(enrollment) << text;
    EXPECT_EQ(enrollment.error().code, ErrorCode::invalid_argument) << text;
  }
}

TEST(Enrollment, BoundsTheFileAndTheList) {
  std::string big = file_with("[]");
  big.append(Enrollment::kMaxFileBytes, ' ');
  EXPECT_FALSE(Enrollment::parse(big));

  std::string list = "[";
  for (std::size_t index = 0; index <= Enrollment::kMaxCollectors; ++index) {
    list += (index == 0 ? "\"c" : ",\"c") + std::to_string(index) + "\"";
  }
  list += "]";
  EXPECT_FALSE(Enrollment::parse(file_with(list)));
}

TEST(Enrollment, FromIdsAppliesTheSameRules) {
  EXPECT_TRUE(Enrollment::from_ids({"a", "b"}));
  EXPECT_FALSE(Enrollment::from_ids({"a", "a"}));
  EXPECT_FALSE(Enrollment::from_ids({"bad/id"}));
  EXPECT_FALSE(Enrollment::from_ids({"line\nbreak"}));
}

}  // namespace
}  // namespace agentforge::sensor::receiver
