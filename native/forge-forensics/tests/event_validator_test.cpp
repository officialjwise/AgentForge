#include "agentforge/forensics/event_validator.hpp"

#include <algorithm>
#include <array>
#include <filesystem>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"
#include "contract_files.hpp"
#include "json_schema.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

using detail::JsonSchema;
using detail::UnknownMembers;
using evidence::JsonValue;
using testing::contract;
using testing::contract_lines;
using testing::contract_text;

[[nodiscard]] JsonValue json(std::string_view text) {
  auto parsed = evidence::parse_json(text);
  EXPECT_TRUE(parsed) << text;
  return parsed ? std::move(parsed).value() : JsonValue();
}

[[nodiscard]] std::vector<std::string> names_in(const std::string& directory) {
  std::vector<std::string> names;
  const auto path = std::filesystem::path(AGENTFORGE_CONTRACTS_DIR) / directory;
  for (const auto& item : std::filesystem::directory_iterator(path)) {
    names.push_back(item.path().filename().string());
  }
  std::ranges::sort(names);
  return names;
}

// ---- The part of JSON Schema that the contracts use ----------------------------------------

// The first problem of `value` under `schema`; empty when there is none.
[[nodiscard]] std::string problem(std::string_view schema, std::string_view value,
                                  UnknownMembers unknown = UnknownMembers::as_schema_says) {
  const auto compiled = JsonSchema::compile(schema);
  EXPECT_TRUE(compiled) << schema;
  return compiled ? compiled.value().check(json(value), unknown).value_or("") : "no schema";
}

TEST(JsonSchemaTest, EveryKeywordAcceptsAndRefuses) {
  struct Case {
    std::string_view schema;
    std::string_view valid;
    std::string_view invalid;
    std::string_view problem;
  };
  constexpr std::array<Case, 22> kCases{{
      {R"({"type":"string"})", R"("a")", "1", "type"},
      {R"({"type":["string","null"]})", "null", "true", "type"},
      {R"({"type":"number"})", "3", R"("3")", "type"},
      {R"({"type":"integer"})", "3", "null", "type"},
      {R"({"const":"a"})", R"("a")", R"("b")", "const"},
      {R"({"enum":["a",1,null]})", "null", "2", "enum"},
      {R"({"pattern":"^[a-z]+$"})", R"("abc")", R"("aBc")", "pattern"},
      {R"({"pattern":"b"})", R"("abc")", R"("ac")", "pattern"},
      {R"({"minLength":2})", R"("ab")", R"("a")", "minLength"},
      {R"({"maxLength":2})", "\"\xC3\xA9\xC3\xA9\"", R"("abc")", "maxLength"},
      {R"({"minimum":0})", "0", "-1", "minimum"},
      {R"({"maximum":9})", "9", "10", "maximum"},
      {R"({"minItems":1})", "[1]", "[]", "minItems"},
      {R"({"maxItems":1})", "[1]", "[1,2]", "maxItems"},
      {R"({"uniqueItems":true})", "[1,2]", "[1,2,1]", "uniqueItems"},
      {R"({"items":{"type":"integer"}})", "[1,2]", R"([1,"2"])", "type"},
      {R"({"allOf":[{"minimum":1},{"maximum":3}]})", "2", "4", "maximum"},
      {R"({"anyOf":[{"const":1},{"const":2}]})", "2", "3", "anyOf"},
      {R"({"oneOf":[{"minimum":1},{"maximum":3}]})", "4", "2", "oneOf"},
      {R"({"not":{"const":1}})", "2", "1", "not"},
      {R"({"if":{"minimum":5},"then":{"maximum":9},"else":{"const":1}})", "7", "10", "maximum"},
      {R"({"if":{"minimum":5},"then":{"maximum":9},"else":{"const":1}})", "1", "2", "const"},
  }};
  for (const auto& item : kCases) {
    EXPECT_EQ(problem(item.schema, item.valid), "") << item.schema;
    EXPECT_NE(problem(item.schema, item.invalid).find(item.problem), std::string::npos)
        << item.schema << ": " << problem(item.schema, item.invalid);
  }
}

TEST(JsonSchemaTest, MembersAreCheckedByNameAndPlace) {
  constexpr std::string_view kSchema =
      R"({"type":"object","required":["a"],"additionalProperties":false,)"
      R"("properties":{"a":{"type":"object","required":["b"],)"
      R"("properties":{"b":{"type":"array","items":{"type":"integer"}}}},"c":{"type":"null"}}})";
  EXPECT_EQ(problem(kSchema, R"({"a":{"b":[1]}})"), "");
  EXPECT_EQ(problem(kSchema, R"({"c":null})"), "a: required");
  EXPECT_EQ(problem(kSchema, R"({"a":{}})"), "a.b: required");
  EXPECT_EQ(problem(kSchema, R"({"a":{"b":[1,"x"]}})"), "a.b.[]: type");
  // An unknown member is part of the value: its name is not repeated.
  EXPECT_EQ(problem(kSchema, R"({"a":{"b":[]},"secret":1})"), "the document: unknown member");
  EXPECT_EQ(problem(kSchema, R"({"a":{"b":[]},"new":1})", UnknownMembers::tolerated), "");
  EXPECT_NE(problem(kSchema, R"({"a":{},"new":1})", UnknownMembers::tolerated), "");
}

TEST(JsonSchemaTest, ADefinitionMayReferToItself) {
  constexpr std::string_view kTree =
      R"({"$ref":"#/$defs/tree","$defs":{"tree":{"anyOf":[{"type":"integer"},)"
      R"({"type":"object","propertyNames":{"not":{"const":"tenant"}},)"
      R"("additionalProperties":{"$ref":"#/$defs/tree"}}]}}})";
  EXPECT_EQ(problem(kTree, R"({"a":{"b":{"c":1}}})"), "");
  EXPECT_NE(problem(kTree, R"({"a":{"b":{"tenant":1}}})"), "");
  EXPECT_NE(problem(kTree, R"({"a":{"b":{"c":"text"}}})"), "");
}

TEST(JsonSchemaTest, WhatItCannotCheckItDoesNotAccept) {
  for (const std::string_view schema :
       {R"({"multipleOf":2})", R"({"type":"text"})", R"({"$ref":"other.json"})",
        R"({"$ref":"#/$defs/missing","$defs":{}})", R"({"pattern":"("})", R"({"allOf":[]})",
        R"({"properties":{"a":{"format":"date-time"}}})", R"({"enum":"a"})", R"([])", "not json"}) {
    EXPECT_FALSE(JsonSchema::compile(schema)) << schema;
  }
}

/// Both number patterns stand for 64 bits, which they cannot say themselves.
TEST(JsonSchemaTest, ANumberIsTheWholeText) {
  constexpr std::string_view kTooLarge = R"("18446744073709551616")";
  for (const std::string_view schema :
       {R"({"pattern":"^[1-9][0-9]{0,19}$"})", R"({"pattern":"^(0|[1-9][0-9]{0,19})$"})"}) {
    EXPECT_EQ(problem(schema, R"("18446744073709551615")"), "") << schema;
    EXPECT_NE(problem(schema, kTooLarge), "") << schema;
  }
  // The name of a scope in a verification report ends in a number and is none.
  constexpr std::string_view kScope = R"({"pattern":"^(stream|continuity):.+/[1-9][0-9]{0,19}$"})";
  EXPECT_EQ(problem(kScope, R"("stream:src-a/1")"), "");
  EXPECT_NE(problem(kScope, R"("stream:src-a/")"), "");
}

/// A contract that wrote a number in a third way would lose the check of its size without a word.
TEST(JsonSchemaTest, TheContractsWriteNumbersInTwoWays) {
  constexpr std::string_view kBegin = R"("pattern": ")";
  std::size_t numbers = 0;
  for (const std::string directory : {"schemas/evidence", "schemas/sensor"}) {
    for (const auto& name : names_in(directory)) {
      if (!name.ends_with(".schema.json")) {
        continue;
      }
      auto path = directory;
      path += '/';
      path += name;
      const auto text = contract_text(path);
      for (auto place = text.find(kBegin); place != std::string::npos;
           place = text.find(kBegin, place + 1)) {
        const auto from = place + kBegin.size();
        const auto pattern = text.substr(from, text.find('"', from) - from);
        if (pattern.find("{0,19}") == std::string::npos ||
            pattern == "^(stream|continuity):.+/[1-9][0-9]{0,19}$") {
          continue;
        }
        EXPECT_TRUE(pattern == "^[1-9][0-9]{0,19}$" || pattern == "^(0|[1-9][0-9]{0,19})$")
            << name << ": " << pattern;
        ++numbers;
      }
    }
  }
  EXPECT_GT(numbers, 100U);
}

// ---- The contracts --------------------------------------------------------------------------

class EventValidatorTest : public ::testing::Test {
 protected:
  void SetUp() override {
    auto created = EventValidator::create();
    ASSERT_TRUE(created) << testing::why(created);
    validator_.emplace(std::move(created).value());
  }
  std::optional<EventValidator> validator_;
};

TEST_F(EventValidatorTest, EveryValidEventOfTheContractIsAccepted) {
  const std::array<std::pair<std::string_view, std::string>, 5> files{{
      {"sensor.process", "process-exec-exit.synthetic.v1.jsonl"},
      {"sensor.process", "normalized/mock-stream.v1.jsonl"},

      {"sensor.file", "file-net/file-events.synthetic.v1.jsonl"},
      {"sensor.network", "file-net/network-events.synthetic.v1.jsonl"},
      {"sensor.lifecycle", "lifecycle/lifecycle-events.synthetic.v1.jsonl"},
  }};
  for (const auto& [type, file] : files) {
    ASSERT_TRUE(validator_->knows(type));
    const auto events = contract_lines("fixtures/sensor/" + file);
    EXPECT_FALSE(events.empty());
    for (std::size_t index = 0; index < events.size(); ++index) {
      EXPECT_EQ(validator_->check_event(type, events[index]), "") << file << " " << index;
    }
  }
}

// The fixture was made for a reader that knows 1.0 and meets 1.1. This one knows both.
TEST_F(EventValidatorTest, UnknownMembersAreFineOnlyInALaterVersionThanAnyKnown) {
  for (auto event :
       contract_lines("fixtures/sensor/compat/minor-version-unknown-fields.synthetic.v1.jsonl")) {
    EXPECT_NE(validator_->check_event("sensor.process", event), "");
    event.set("schema_version", "1.999");
    EXPECT_EQ(validator_->check_event("sensor.process", event), "");
    // The members it knows are checked all the same.
    event.set("sequence", "18446744073709551616");
    EXPECT_NE(validator_->check_event("sensor.process", event), "");
  }
}

TEST_F(EventValidatorTest, EveryInvalidLifecycleEventIsRefused) {
  for (const auto& name : names_in("fixtures/sensor/lifecycle/invalid")) {
    EXPECT_NE(validator_->check_event("sensor.lifecycle",
                                      contract("fixtures/sensor/lifecycle/invalid/" + name)),
              "")
        << name;
  }
}

TEST_F(EventValidatorTest, InvalidProcessEventsAreRefusedByTheReaderOrByTheSchema) {
  // A rule for fixtures only: a live sensor does name this source.
  const std::set<std::string> not_in_the_schema{"fixture-source-kind-live-kernel.jsonl"};
  const auto expectations = contract("fixtures/sensor/expectations.json");
  std::size_t checked = 0;
  for (const auto& item : *expectations.find("invalid")->if_array()) {
    const auto file = *item.find("file")->if_string();
    const auto text = contract_text("fixtures/sensor/" + file);
    const auto name = file.substr(file.find('/') + 1);
    std::vector<std::string> lines;
    std::size_t start = 0;
    while (start < text.size()) {
      const auto end = std::min(text.find('\n', start), text.size());
      lines.push_back(text.substr(start, end - start));
      start = end + 1;
    }
    for (const auto& error : *item.find("errors")->if_array()) {
      const auto code = *error.find("code")->if_string();
      if (code == "line_too_long") {
        continue;  // A limit of the fixture reader. The vault's frame limit is another.
      }
      const auto line = static_cast<std::size_t>(*error.find("line")->if_integer());
      ASSERT_LE(line, lines.size()) << name;
      const auto event = evidence::parse_json(lines[line - 1]);
      const bool refused =
          !event || !validator_->check_event("sensor.process", event.value()).empty();
      EXPECT_EQ(refused, !not_in_the_schema.contains(name)) << name << " line " << line;
      ++checked;
    }
  }
  EXPECT_GT(checked, 20U);
}

TEST_F(EventValidatorTest, EveryEnvelopeOfTheContractIsReadAsItIsMeant) {
  for (const auto& name : names_in("fixtures/evidence/envelope/valid")) {
    if (name.ends_with(".envelope.json")) {
      EXPECT_EQ(validator_->check_envelope(contract("fixtures/evidence/envelope/valid/" + name)),
                "")
          << name;
    }
  }
  for (const auto& name : names_in("fixtures/evidence/envelope/invalid")) {
    EXPECT_NE(validator_->check_envelope(contract("fixtures/evidence/envelope/invalid/" + name)),
              "")
        << name;
  }
}

TEST_F(EventValidatorTest, AnUnknownTypeIsNotCalledValidated) {
  EXPECT_FALSE(validator_->knows("agent.tool_call"));
  EXPECT_EQ(validator_->check_event("agent.tool_call", JsonValue(1)), "");
}

}  // namespace
}  // namespace agentforge::forensics
