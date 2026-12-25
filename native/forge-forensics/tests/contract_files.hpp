#pragma once

#include <fstream>
#include <iterator>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/json.hpp"

namespace agentforge::forensics::testing {

/// A file of packages/contracts, as text.
[[nodiscard]] inline std::string contract_text(const std::string& path) {
  std::ifstream file(std::string(AGENTFORGE_CONTRACTS_DIR) + "/" + path);
  EXPECT_TRUE(file.good()) << path;
  return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}

/// The same, read as one JSON document.
[[nodiscard]] inline evidence::JsonValue contract(const std::string& path) {
  auto parsed = evidence::parse_json(contract_text(path));
  EXPECT_TRUE(parsed) << path;
  return parsed ? std::move(parsed).value() : evidence::JsonValue();
}

/// The lines of a JSON Lines file, read one by one.
[[nodiscard]] inline std::vector<evidence::JsonValue> contract_lines(const std::string& path) {
  const auto text = contract_text(path);
  std::vector<evidence::JsonValue> lines;
  std::size_t start = 0;
  while (start < text.size()) {
    const auto end = text.find('\n', start);
    auto parsed = evidence::parse_json(text.substr(start, end - start));
    EXPECT_TRUE(parsed) << path << " at byte " << start;
    lines.push_back(parsed ? std::move(parsed).value() : evidence::JsonValue());
    start = end == std::string::npos ? text.size() : end + 1;
  }
  return lines;
}

}  // namespace agentforge::forensics::testing
