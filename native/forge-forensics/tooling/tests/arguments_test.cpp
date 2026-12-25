#include "arguments.hpp"

#include <array>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

namespace agentforge::forensics {
namespace {

using Given = std::vector<std::string_view>;

[[nodiscard]] VaultResult<Arguments> parse(const Given& given) {
  return Arguments::parse(
      given, {.options = {"--root", "--count"}, .repeated = {"--source"}, .flags = {"--force"}});
}
void expect_refused(const Given& given) {
  const auto parsed = parse(given);
  ASSERT_FALSE(parsed);
  EXPECT_EQ(parsed.error().code, VaultErrorCode::invalid_argument);
  EXPECT_NE(parsed.error().detail, "");
}

TEST(ArgumentsTest, WordsOptionsAndFlags) {
  const auto parsed = parse(
      {"vault", "--root", "/lab", "--source=a=b", "init", "--force", "--source", "c", "--count="});
  ASSERT_TRUE(parsed);
  const auto& arguments = parsed.value();
  EXPECT_EQ(arguments.words(), (std::vector<std::string>{"vault", "init"}));
  EXPECT_EQ(arguments.text("--root"), "/lab");
  EXPECT_EQ(arguments.all("--source"), (std::vector<std::string>{"a=b", "c"}));
  EXPECT_TRUE(arguments.has("--force"));
  EXPECT_EQ(arguments.text("--absent", "default"), "default");
  EXPECT_TRUE(arguments.all("--absent").empty());
}

TEST(ArgumentsTest, WhatIsUnknownRepeatedOrWithoutAValueIsRefused) {
  expect_refused({"--unknown", "1"});
  expect_refused({"--root"});
  expect_refused({"--root", "a", "--root", "b"});
  expect_refused({"--force=yes"});
}

TEST(ArgumentsTest, ARequiredOptionHasAValue) {
  const auto parsed = parse({"--root", ""});
  ASSERT_TRUE(parsed);
  EXPECT_FALSE(parsed.value().required("--root"));
  EXPECT_FALSE(parsed.value().required("--count"));
  EXPECT_EQ(parse({"--root", "x"}).value().required("--root").value(), "x");
}

TEST(ArgumentsTest, NumbersAreWholeAndWithinTheirBounds) {
  const auto number = [](std::string_view text) {
    return parse({"--count", text}).value().number("--count", 7, 1, 100);
  };
  EXPECT_EQ(number("1").value(), 1U);
  EXPECT_EQ(number("100").value(), 100U);
  for (const std::string_view wrong :
       {"0", "101", "-1", "+1", "1.0", " 1", "1 ", "0x1", "", "99999999999999999999999"}) {
    EXPECT_FALSE(number(wrong)) << wrong;
  }
  EXPECT_EQ(parse({}).value().number("--count", 7, 1, 100).value(), 7U);
}

TEST(ArgumentsTest, AnAddressHasAHostAndAPort) {
  const auto four = parse_host_and_port("127.0.0.1:8443");
  ASSERT_TRUE(four);
  EXPECT_EQ(four.value().first, "127.0.0.1");
  EXPECT_EQ(four.value().second, 8443);
  const auto six = parse_host_and_port("[::1]:0");
  ASSERT_TRUE(six);
  EXPECT_EQ(six.value().first, "::1");
  EXPECT_EQ(six.value().second, 0);
  for (const std::string_view wrong :
       {"", "127.0.0.1", ":1", "127.0.0.1:", "127.0.0.1:65536", "127.0.0.1:x", "::1:1", "[::1]"}) {
    EXPECT_FALSE(parse_host_and_port(wrong)) << wrong;
  }
}

TEST(ArgumentsTest, TheNameOfTheProgramIsLeftOut) {
  std::string name = "program";
  std::string word = "word";
  std::array<char*, 2> given{name.data(), word.data()};
  EXPECT_EQ(arguments_of(2, given.data()), (Given{"word"}));
  EXPECT_TRUE(arguments_of(1, given.data()).empty());
  EXPECT_TRUE(arguments_of(0, given.data()).empty());
}

}  // namespace
}  // namespace agentforge::forensics
