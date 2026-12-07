#include "agentforge/sensor/result.hpp"

#include <memory>
#include <string>
#include <utility>

#include <gtest/gtest.h>

#include "agentforge/sensor/error.hpp"

namespace agentforge::sensor {
namespace {

TEST(Result, HoldsValueOrError) {
  const auto good = Result<int>::success(42);
  ASSERT_TRUE(good.has_value());
  EXPECT_TRUE(static_cast<bool>(good));
  EXPECT_EQ(good.value(), 42);

  const auto bad = fail<int>(ErrorCode::invalid_argument, "nope");
  ASSERT_FALSE(bad.has_value());
  EXPECT_EQ(bad.error().code, ErrorCode::invalid_argument);
  EXPECT_EQ(bad.error().message, "nope");
}

TEST(Result, MovesOnlyValues) {
  auto held = Result<std::unique_ptr<int>>::success(std::make_unique<int>(7));
  const std::unique_ptr<int> taken = std::move(held).value();
  ASSERT_NE(taken, nullptr);
  EXPECT_EQ(*taken, 7);
}

TEST(Result, VoidCarriesOnlySuccessOrError) {
  const auto good = Result<void>::success();
  EXPECT_TRUE(good.has_value());
  const auto bad = Result<void>::failure(Error{ErrorCode::closed, "closed"});
  ASSERT_FALSE(bad.has_value());
  EXPECT_EQ(bad.error().code, ErrorCode::closed);
}

TEST(Result, CustomErrorType) {
  const auto bad = Result<int, std::string>::failure("text");
  ASSERT_FALSE(bad.has_value());
  EXPECT_EQ(bad.error(), "text");
}

TEST(ResultDeathTest, ReadingTheMissingAlternativeTerminates) {
  GTEST_FLAG_SET(death_test_style, "threadsafe");
  const auto bad = fail<int>(ErrorCode::internal_error, "x");
  EXPECT_DEATH(static_cast<void>(bad.value()), "");
  const auto good = Result<int>::success(1);
  EXPECT_DEATH(static_cast<void>(good.error()), "");
}

TEST(ErrorCode, EveryCodeHasAName) {
  for (std::size_t index = 0; index < kErrorCodeNames.size(); ++index) {
    EXPECT_FALSE(to_string(static_cast<ErrorCode>(index)).empty());
  }
  EXPECT_EQ(to_string(ErrorCode::sequence_exhausted), "sequence_exhausted");
  EXPECT_EQ(to_string(ErrorCode::out_of_scope), "out_of_scope");
}

}  // namespace
}  // namespace agentforge::sensor
