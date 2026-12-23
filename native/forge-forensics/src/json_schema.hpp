#pragma once

#include <cstddef>
#include <cstdint>
#include <map>
#include <optional>
#include <regex>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/error.hpp"

// The part of JSON Schema 2020-12 that the contracts use, for documents already read by the strict
// parser of evidence-integrity. A keyword outside that part fails when the schema is compiled, so
// a contract can never be checked less strictly than it is written.
namespace agentforge::forensics::detail {

enum class UnknownMembers : std::uint8_t {
  as_schema_says,
  /// additionalProperties: false is ignored. For an event of a later minor version than the schema:
  /// only optional members are added in a minor version.
  tolerated,
};

class JsonSchema {
 public:
  [[nodiscard]] static VaultResult<JsonSchema> compile(std::string_view document);

  /// nullopt when the value is valid. Otherwise the first problem: the place and the keyword. Both
  /// come from the schema, so nothing of the value is repeated.
  [[nodiscard]] std::optional<std::string> check(
      const evidence::JsonValue& value,
      UnknownMembers unknown = UnknownMembers::as_schema_says) const;

 private:
  using Index = std::size_t;
  /// What a text with a known pattern means, when the pattern alone lets impossible values in. The
  /// contracts leave that check to their readers.
  enum class Meaning : std::uint8_t { text, decimal_u64, utc_time };
  struct Node {
    /// `false` as a schema: nothing is valid.
    bool never = false;
    std::vector<std::string> types;
    std::optional<evidence::JsonValue> constant;
    std::vector<evidence::JsonValue> enumeration;
    std::optional<std::regex> pattern;
    Meaning meaning = Meaning::text;
    std::optional<std::int64_t> min_length;
    std::optional<std::int64_t> max_length;
    std::optional<std::int64_t> minimum;
    std::optional<std::int64_t> maximum;
    std::optional<std::int64_t> min_items;
    std::optional<std::int64_t> max_items;
    bool unique_items = false;
    std::vector<std::string> required;
    std::map<std::string, Index, std::less<>> properties;
    std::optional<Index> property_names;
    std::optional<Index> additional;
    std::optional<Index> items;
    std::vector<Index> all_of;
    std::vector<Index> any_of;
    std::vector<Index> one_of;
    std::optional<Index> negated;
    std::optional<Index> condition;
    std::optional<Index> then_schema;
    std::optional<Index> else_schema;
    std::optional<Index> reference;
  };
  class Compiler;
  class Checker;

  std::vector<Node> nodes_;
};

}  // namespace agentforge::forensics::detail
