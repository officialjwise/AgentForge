#pragma once

#include <map>
#include <optional>
#include <string>
#include <utility>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/json.hpp"
#include "contract_files.hpp"
#include "json_schema.hpp"

namespace agentforge::forensics::testing {

/// The first problem of a value under a contract schema, or under one of its definitions. Empty:
/// the value is valid. Each schema is compiled once.
[[nodiscard]] inline std::string schema_problem(const evidence::JsonValue& value,
                                                const std::string& path,
                                                const std::string& definition = "") {
  static std::map<std::pair<std::string, std::string>, detail::JsonSchema> compiled;
  auto found = compiled.find({path, definition});
  if (found == compiled.end()) {
    auto document = contract(path);
    if (!definition.empty()) {
      document = evidence::JsonValue::object(
          {{"$ref", "#/$defs/" + definition}, {"$defs", *document.find("$defs")}});
    }
    auto schema = detail::JsonSchema::compile(evidence::canonicalize(document).value());
    if (!schema) {
      return path + " " + definition + ": " + schema.error().detail;
    }
    found = compiled.emplace(std::pair(path, definition), std::move(schema).value()).first;
  }
  const auto problem = found->second.check(value);
  return problem.has_value() ? path + " " + definition + ": " + *problem : "";
}

}  // namespace agentforge::forensics::testing
