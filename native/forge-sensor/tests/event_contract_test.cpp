// The C++ mirror of the process event contract agrees with the JSON Schema and with the shared
// expectations in packages/contracts.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/event.hpp"
#include "agentforge/sensor/fixture_loader.hpp"
#include "test_support.hpp"

namespace agentforge::sensor {
namespace {

using nlohmann::json;

const json& schema() {
  static const json kSchema = test::read_json(test::contracts_dir() / "schemas" / "sensor" /
                                              "process-event.v1.schema.json");
  return kSchema;
}

template <typename Names>
std::vector<std::string> to_strings(const Names& names) {
  return {names.begin(), names.end()};
}

std::vector<std::string> sorted(std::vector<std::string> values) {
  std::sort(values.begin(), values.end());
  return values;
}

TEST(EventContract, SchemaIdentifierAndVersionMatch) {
  EXPECT_EQ(schema().at("properties").at("schema").at("const").get<std::string>(),
            kProcessEventSchemaId);
  EXPECT_EQ(schema().at("properties").at("schema_version").at("pattern").get<std::string>(),
            R"(^1\.(0|[1-9][0-9]{0,8})$)");
  EXPECT_EQ(kProcessEventSchemaMajor, 1U);
  EXPECT_EQ(kProcessEventSchemaMinor, 1U);
}

TEST(EventContract, EnumeratorsMatchSchemaInOrder) {
  EXPECT_EQ(schema().at("properties").at("event_type").at("enum").get<std::vector<std::string>>(),
            to_strings(kEventTypeNames));
  EXPECT_EQ(schema().at("properties").at("source_kind").at("enum").get<std::vector<std::string>>(),
            to_strings(kSourceKindNames));
}

TEST(EventContract, FieldListsMatchSchema) {
  EXPECT_EQ(sorted(schema().at("required").get<std::vector<std::string>>()),
            sorted(to_strings(kProcessEventFieldNames)));
  // 1.0 fields are required (explicit null when unknown); 1.1 additions are optional properties.
  std::vector<std::string> properties;
  for (const auto& item : schema().at("properties").items()) {
    properties.push_back(item.key());
  }
  std::vector<std::string> expected = to_strings(kProcessEventFieldNames);
  for (const auto name : kProcessEventV11FieldNames) {
    expected.emplace_back(name);
  }
  EXPECT_EQ(sorted(properties), sorted(expected));
  const auto& defs = schema().at("$defs");
  EXPECT_EQ(sorted(defs.at("workload").at("required").get<std::vector<std::string>>()),
            sorted(to_strings(kWorkloadFieldNames)));
  EXPECT_EQ(defs.at("workload")
                .at("properties")
                .at("resolution_method")
                .at("enum")
                .get<std::vector<std::string>>(),
            to_strings(kResolutionMethodNames));
  EXPECT_EQ(sorted(defs.at("process").at("required").get<std::vector<std::string>>()),
            sorted(to_strings(kProcessInfoFieldNames)));
  EXPECT_EQ(sorted(defs.at("process_ref").at("required").get<std::vector<std::string>>()),
            sorted(to_strings(kProcessRefFieldNames)));
}

TEST(EventContract, LimitsMatchSchema) {
  const auto& defs = schema().at("$defs");
  EXPECT_EQ(defs.at("process").at("properties").at("comm").at("maxLength").get<std::size_t>(),
            kMaxCommBytes);
  const std::string identifier = "^[A-Za-z0-9._-]{1," + std::to_string(kMaxIdentifierLength) + "}$";
  EXPECT_EQ(schema().at("properties").at("collector_id").at("pattern").get<std::string>(),
            identifier);
  EXPECT_EQ(schema().at("properties").at("synthetic_workload_id").at("pattern").get<std::string>(),
            identifier);
  EXPECT_EQ(defs.at("process").at("properties").at("pid").at("maximum").get<std::uint64_t>(),
            std::uint64_t{4294967295U});
}

TEST(EventContract, ErrorCodesAndLimitsMatchSharedExpectations) {
  EXPECT_EQ(test::expectations().at("error_codes").get<std::vector<std::string>>(),
            to_strings(kFixtureErrorCodeNames));
  const auto& limits = test::expectations().at("limits");
  const FixtureLimits defaults;
  EXPECT_EQ(limits.at("max_line_bytes").get<std::size_t>(), defaults.max_line_bytes);
  EXPECT_EQ(limits.at("max_records").get<std::size_t>(), defaults.max_records);
  EXPECT_EQ(limits.at("max_errors").get<std::size_t>(), defaults.max_errors);
  EXPECT_EQ(limits.at("max_comm_bytes").get<std::size_t>(), kMaxCommBytes);
}

TEST(EventContract, EnumNamesRoundTrip) {
  for (const auto name : kEventTypeNames) {
    const auto type = parse_event_type(name);
    ASSERT_TRUE(type.has_value()) << name;
    EXPECT_EQ(to_string(*type), name);
  }
  for (const auto name : kSourceKindNames) {
    const auto kind = parse_source_kind(name);
    ASSERT_TRUE(kind.has_value()) << name;
    EXPECT_EQ(to_string(*kind), name);
  }
  EXPECT_FALSE(parse_event_type("process_fork").has_value());
  EXPECT_FALSE(parse_source_kind("Live_Kernel").has_value());
  EXPECT_FALSE(parse_source_kind("").has_value());
}

TEST(EventContract, BootIdAcceptsOnlyCanonicalLowercaseText) {
  constexpr std::string_view kText = "0123abcd-4567-89ef-0a1b-2c3d4e5f6a7b";
  const auto boot_id = BootId::parse(kText);
  ASSERT_TRUE(boot_id.has_value());
  EXPECT_EQ(boot_id->to_string(), kText);
  EXPECT_EQ(boot_id->bytes().front(), 0x01U);
  EXPECT_EQ(boot_id->bytes().back(), 0x7bU);
  EXPECT_FALSE(BootId::parse("0123ABCD-4567-89ef-0a1b-2c3d4e5f6a7b").has_value());
  EXPECT_FALSE(BootId::parse("0123abcd-4567-89ef-0a1b-2c3d4e5f6a7").has_value());
  EXPECT_FALSE(BootId::parse("0123abcd04567-89ef-0a1b-2c3d4e5f6a7b").has_value());
  EXPECT_FALSE(BootId::parse("0123abc-d4567-89ef-0a1b-2c3d4e5f6a7b").has_value());
  EXPECT_FALSE(BootId::parse("{0123abcd-4567-89ef-0a1b-2c3d4e5f6a7}").has_value());
  EXPECT_EQ(BootId{}.to_string(), "00000000-0000-0000-0000-000000000000");
}

TEST(EventContract, ProcessKeyDistinguishesPidReuse) {
  const auto boot_id = BootId::parse("00000000-0000-4000-8000-000000000001");
  ASSERT_TRUE(boot_id.has_value());
  const ProcessKey first{4102, 1200000000, *boot_id};
  const ProcessKey reused{4102, 1300000000, *boot_id};
  EXPECT_NE(first, reused);
  EXPECT_LT(first, reused);
  EXPECT_EQ(first, (ProcessKey{4102, 1200000000, *boot_id}));
}

TEST(EventContract, DefaultEventIsNeverLabeledLive) {
  const ProcessEventV1 event;
  EXPECT_EQ(event.source_kind, SourceKind::synthetic_fixture);
  EXPECT_EQ(event.schema_minor, 0U);
  EXPECT_FALSE(event.parent.has_value());
  EXPECT_FALSE(event.observed_time_utc.has_value());
}

}  // namespace
}  // namespace agentforge::sensor
