#pragma once

#include <algorithm>
#include <cstddef>
#include <filesystem>
#include <fstream>
#include <ios>
#include <sstream>
#include <string>
#include <string_view>
#include <tuple>
#include <vector>

#include <nlohmann/json.hpp>

#include "agentforge/sensor/fixture_loader.hpp"

#ifndef AGENTFORGE_CONTRACTS_DIR
#error \
    "AGENTFORGE_CONTRACTS_DIR must name packages/contracts (set by native/forge-sensor/CMakeLists.txt)"
#endif

namespace agentforge::sensor::test {

/// packages/contracts, read in place (never copied into the build tree).
inline std::filesystem::path contracts_dir() {
  return std::filesystem::path{AGENTFORGE_CONTRACTS_DIR};
}

inline std::filesystem::path sensor_fixtures_dir() {
  return contracts_dir() / "fixtures" / "sensor";
}

inline nlohmann::json read_json(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  return nlohmann::json::parse(input);
}

inline const nlohmann::json& expectations() {
  static const nlohmann::json kExpectations =
      read_json(sensor_fixtures_dir() / "expectations.json");
  return kExpectations;
}

/// (line, field, code): how errors are compared with expectations.json.
using ErrorKey = std::tuple<std::size_t, std::string, std::string>;

inline std::vector<ErrorKey> error_keys(const std::vector<FixtureError>& errors) {
  std::vector<ErrorKey> keys;
  keys.reserve(errors.size());
  for (const auto& error : errors) {
    keys.emplace_back(error.line, error.field, std::string{to_string(error.code)});
  }
  std::sort(keys.begin(), keys.end());
  return keys;
}

inline std::vector<ErrorKey> expected_error_keys(const nlohmann::json& expected_errors) {
  std::vector<ErrorKey> keys;
  for (const auto& error : expected_errors) {
    keys.emplace_back(error.at("line").get<std::size_t>(), error.at("field").get<std::string>(),
                      error.at("code").get<std::string>());
  }
  std::sort(keys.begin(), keys.end());
  return keys;
}

/// Reads fixture text from memory with the same rules as a file.
inline FixtureResult read_text(std::string_view text, const FixtureLimits& limits = {}) {
  std::istringstream input{std::string{text}};
  return read_process_fixture(input, limits);
}

/// First record of the main valid fixture, as a JSON object to modify in tests.
inline nlohmann::json first_valid_record() {
  std::ifstream input(sensor_fixtures_dir() / "process-exec-exit.synthetic.v1.jsonl",
                      std::ios::binary);
  std::string line;
  std::getline(input, line);
  return nlohmann::json::parse(line);
}

}  // namespace agentforge::sensor::test
