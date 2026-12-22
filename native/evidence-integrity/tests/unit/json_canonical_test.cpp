// agentforge-jcs-1: strict parser and canonical serializer (RFC 8785 with the profile's
// restrictions: integers only within plus or minus 2^53 - 1, no lone surrogates, no duplicates).

#include <cstddef>
#include <string>
#include <string_view>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/json.hpp"

namespace agentforge::evidence {
namespace {

std::string canon(std::string_view text) {
  auto out = canonicalize_json_text(text);
  EXPECT_TRUE(out.has_value()) << text << " -> " << (out ? "" : out.error().detail);
  return out ? out.value() : std::string{};
}

ErrorCode parse_error(std::string_view text, const ParseLimits& limits = {}) {
  auto out = parse_json(text, limits);
  EXPECT_FALSE(out.has_value()) << text;
  return out ? ErrorCode::internal_error : out.error().code;
}

TEST(Canonical, SortsMembersByUtf16CodeUnitsAsInRfc8785Section323) {
  // RFC 8785 section 3.2.3 test data; the emoji (surrogates D83D DE00) sorts before U+FB33,
  // although its code point is higher: the order is by UTF-16 code units, not code points.
  const std::string input =
      "{\"\\u20ac\":\"Euro Sign\",\"\\r\":\"Carriage Return\",\"\\ufb33\":\"Hebrew Letter Dalet "
      "With Dagesh\",\"1\":\"One\",\"\\ud83d\\ude00\":\"Emoji: Grinning Face\",\"\\u0080\":"
      "\"Control\",\"\\u00f6\":\"Latin Small Letter O With Diaeresis\"}";
  const std::string expected =
      "{\"\\r\":\"Carriage Return\",\"1\":\"One\",\"\xc2\x80\":\"Control\",\"\xc3\xb6\":\"Latin "
      "Small Letter O With Diaeresis\",\"\xe2\x82\xac\":\"Euro "
      "Sign\",\"\xf0\x9f\x98\x80\":\"Emoji: "
      "Grinning Face\",\"\xef\xac\xb3\":\"Hebrew Letter Dalet With Dagesh\"}";
  EXPECT_EQ(canon(input), expected);
}

TEST(Canonical, EscapesOnlyWhatRfc8785Requires) {
  // Short forms for \b \t \n \f \r, \u00hh lowercase for the other controls, '/' and non-ASCII
  // characters unescaped.
  EXPECT_EQ(
      canon(R"(["\u0008\u0009\u000a\u000c\u000d","\u0000\u001f\u000F","\/","\u00e9","\"\\"])"),
      "[\"\\b\\t\\n\\f\\r\",\"\\u0000\\u001f\\u000f\",\"/\",\"\xc3\xa9\",\"\\\"\\\\\"]");
  EXPECT_EQ(canon("\"\\u007f\""), "\"\x7f\"");  // DEL is not a control character in JSON.
}

TEST(Canonical, RemovesWhitespaceAndKeepsArrayOrder) {
  EXPECT_EQ(canon(" { \"b\" : [ 3 , 1 , 2 ] , \"a\" : { \"d\" : true , \"c\" : null } } "),
            R"({"a":{"c":null,"d":true},"b":[3,1,2]})");
  EXPECT_EQ(canon("[]"), "[]");
  EXPECT_EQ(canon("{}"), "{}");
  EXPECT_EQ(canon("\"\""), "\"\"");
}

TEST(Canonical, IntegersAtTheSafeLimitsAndNegativeZero) {
  EXPECT_EQ(canon("[9007199254740991,-9007199254740991,0,-0,42]"),
            "[9007199254740991,-9007199254740991,0,0,42]");
  EXPECT_EQ(parse_error("9007199254740992"), ErrorCode::json_number_out_of_range);
  EXPECT_EQ(parse_error("-9007199254740992"), ErrorCode::json_number_out_of_range);
  EXPECT_EQ(parse_error("123456789012345678901234567890"), ErrorCode::json_number_out_of_range);
}

TEST(Canonical, IsIdempotent) {
  const std::string once = canon(R"({"z":[{"y":1,"x":"\u00e9"}],"a":"text\n"})");
  EXPECT_EQ(canon(once), once);
}

TEST(Canonical, ValuesBuiltInCodeAreValidated) {
  EXPECT_EQ(canonicalize(JsonValue(std::int64_t{9'007'199'254'740'992})).error().code,
            ErrorCode::json_number_out_of_range);
  EXPECT_EQ(canonicalize(JsonValue(std::string("\xff"))).error().code,
            ErrorCode::json_invalid_utf8);
  JsonObject duplicate{{"a", 1}, {"a", 2}};
  EXPECT_EQ(canonicalize(JsonValue(duplicate)).error().code, ErrorCode::json_duplicate_key);
  JsonValue deep = JsonValue::array({});
  for (std::size_t level = 1; level < kMaxNestingDepth; ++level) {
    deep = JsonValue::array({deep});
  }
  EXPECT_TRUE(canonicalize(deep).has_value());  // exactly 32 levels
  EXPECT_EQ(canonicalize(JsonValue::array({deep})).error().code, ErrorCode::json_depth_exceeded);
}

TEST(Parser, RejectsNumbersOutsideTheProfile) {
  EXPECT_EQ(parse_error("1.0"), ErrorCode::json_number_fraction);
  EXPECT_EQ(parse_error("1.5"), ErrorCode::json_number_fraction);
  EXPECT_EQ(parse_error("1e3"), ErrorCode::json_number_exponent);
  EXPECT_EQ(parse_error("1E3"), ErrorCode::json_number_exponent);
  EXPECT_EQ(parse_error("01"), ErrorCode::json_invalid_number);
  EXPECT_EQ(parse_error("-a"), ErrorCode::json_invalid_number);
  EXPECT_EQ(parse_error("-"), ErrorCode::json_unexpected_end);
  EXPECT_EQ(parse_error("+1"), ErrorCode::json_invalid_syntax);
  EXPECT_EQ(parse_error("NaN"), ErrorCode::json_invalid_syntax);
}

TEST(Parser, RejectsInvalidText) {
  EXPECT_EQ(parse_error("\xef\xbb\xbf{}"), ErrorCode::json_byte_order_mark);
  EXPECT_EQ(parse_error("\"\xc3\""), ErrorCode::json_invalid_utf8);          // truncated sequence
  EXPECT_EQ(parse_error("\"\xc0\xaf\""), ErrorCode::json_invalid_utf8);      // overlong '/'
  EXPECT_EQ(parse_error("\"\xed\xa0\x80\""), ErrorCode::json_invalid_utf8);  // encoded surrogate
  EXPECT_EQ(parse_error("\"\xf4\x90\x80\x80\""), ErrorCode::json_invalid_utf8);  // above U+10FFFF
  EXPECT_EQ(parse_error("\"a\tb\""), ErrorCode::json_control_character);
  EXPECT_EQ(parse_error(R"("\x")"), ErrorCode::json_invalid_escape);
  EXPECT_EQ(parse_error(R"("\u12")"), ErrorCode::json_invalid_escape);
  EXPECT_EQ(parse_error(R"("\ud800")"), ErrorCode::json_lone_surrogate);
  EXPECT_EQ(parse_error(R"("\udc00")"), ErrorCode::json_lone_surrogate);
  EXPECT_EQ(parse_error(R"("\ud800\u0041")"), ErrorCode::json_lone_surrogate);
  EXPECT_EQ(parse_error(R"({"a":1,"a":2})"), ErrorCode::json_duplicate_key);
  EXPECT_EQ(parse_error(R"({"a":1,"\u0061":2})"),
            ErrorCode::json_duplicate_key);  // after unescaping
  EXPECT_EQ(parse_error("{} {}"), ErrorCode::json_trailing_data);
  EXPECT_EQ(parse_error("[1,]"), ErrorCode::json_invalid_syntax);
  EXPECT_EQ(parse_error("{\"a\" 1}"), ErrorCode::json_invalid_syntax);
  EXPECT_EQ(parse_error("[1"), ErrorCode::json_unexpected_end);
  EXPECT_EQ(parse_error(""), ErrorCode::json_unexpected_end);
  EXPECT_EQ(parse_error("trux"), ErrorCode::json_invalid_syntax);
  EXPECT_EQ(parse_error("tru"), ErrorCode::json_unexpected_end);
}

TEST(Parser, EnforcesLimits) {
  std::string deep;
  for (std::size_t level = 0; level < kMaxNestingDepth; ++level) {
    deep += "[";
  }
  std::string closing(kMaxNestingDepth, ']');
  EXPECT_TRUE(parse_json(deep + closing).has_value());
  EXPECT_EQ(parse_error("[" + deep + closing + "]"), ErrorCode::json_depth_exceeded);

  const std::string long_string = "\"" + std::string(kMaxStringBytes, 'a') + "\"";
  EXPECT_TRUE(parse_json(long_string).has_value());
  EXPECT_EQ(parse_error("\"" + std::string(kMaxStringBytes + 1, 'a') + "\""),
            ErrorCode::json_string_too_long);

  ParseLimits small;
  small.max_document_bytes = 8;
  EXPECT_EQ(parse_error("[1,2,3,4,5]", small), ErrorCode::json_document_too_large);
  small = ParseLimits{};
  small.max_depth = 2;
  EXPECT_EQ(parse_error("[[[1]]]", small), ErrorCode::json_depth_exceeded);

  ParseLimits too_high;
  too_high.max_depth = kMaxNestingDepth + 1;
  EXPECT_EQ(parse_error("1", too_high), ErrorCode::invalid_argument);
}

TEST(Parser, ErrorDetailsNameAnOffsetNotContent) {
  auto out = parse_json(R"({"secret-looking-value": 1.5})");
  ASSERT_FALSE(out.has_value());
  EXPECT_EQ(out.error().detail.find("secret-looking-value"), std::string::npos)
      << out.error().detail;
}

// A value built in code must not canonicalize to more than the profile's document size: the
// strict parser of every verifier would refuse the bytes that were hashed and signed.
TEST(Canonical, RejectsBuiltValuesAboveTheDocumentLimit) {
  // 16 strings in an array: 2 brackets, 15 commas and 32 quotes around the string bytes.
  const std::size_t overhead = 2 + 15 + 32;
  JsonArray items(15, JsonValue(std::string(kMaxStringBytes, 'a')));
  const std::size_t last = kMaxDocumentBytes - overhead - 15 * kMaxStringBytes;
  ASSERT_LE(last, kMaxStringBytes);
  items.emplace_back(std::string(last, 'a'));
  const auto at_limit = canonicalize(JsonValue(items));
  ASSERT_TRUE(at_limit.has_value());
  EXPECT_EQ(at_limit.value().size(), kMaxDocumentBytes);
  EXPECT_TRUE(parse_json(at_limit.value()).has_value());

  items.back() = JsonValue(std::string(last + 1, 'a'));
  const auto above = canonicalize(JsonValue(items));
  ASSERT_FALSE(above.has_value());
  EXPECT_EQ(above.error().code, ErrorCode::json_document_too_large);
}

TEST(JsonValue, FindAndSet) {
  JsonValue object = JsonValue::object({{"a", 1}});
  EXPECT_TRUE(object.set("b", "two"));
  EXPECT_TRUE(object.set("a", nullptr));
  ASSERT_NE(object.find("a"), nullptr);
  EXPECT_TRUE(object.find("a")->is_null());
  EXPECT_EQ(*object.find("b")->if_string(), "two");
  EXPECT_EQ(object.find("c"), nullptr);
  JsonValue number(5);
  EXPECT_FALSE(number.set("a", 1));
  EXPECT_EQ(number.find("a"), nullptr);
}

}  // namespace
}  // namespace agentforge::evidence
