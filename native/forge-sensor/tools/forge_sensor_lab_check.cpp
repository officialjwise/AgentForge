// forge_sensor_lab_check: judges one Phase 1B lab run from its output files (portable; reads only).
//
// usage: forge_sensor_lab_check --mode smoke|overflow|signal|attach-optional|attach-required
//          --summary <file> --events <file> --health <file> --expect <file>
//          [--manifest <file>] [--control-manifest <file>] [--scan <file>]... --forbid <marker>...
// Exit 0 when every check passes, 1 when any fails, 2 on a usage or input error.

#include <algorithm>
#include <cstddef>
#include <exception>
#include <fstream>
#include <iostream>
#include <iterator>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "lab_check.hpp"

namespace {

std::optional<std::string> read_file(const std::string& path) {
  std::ifstream input(path, std::ios::binary);
  if (!input) {
    return std::nullopt;
  }
  constexpr std::size_t kMaxBytes = std::size_t{64} * 1024 * 1024;
  std::string text{std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
  if (text.size() > kMaxBytes) {
    return std::nullopt;
  }
  return text;
}

struct Arguments {
  std::string mode;
  std::string summary;
  std::string events;
  std::string health;
  std::string expect;
  std::string manifest;
  std::string control_manifest;
  std::vector<std::string> scan;
  std::vector<std::string> forbid;
};

/// Parses "--name value" pairs. Returns false (after printing why) on a usage error.
bool parse_arguments(std::span<char*> arguments, Arguments& out) {
  const std::vector<std::pair<std::string_view, std::string*>> single{
      {"--mode", &out.mode},
      {"--summary", &out.summary},
      {"--events", &out.events},
      {"--health", &out.health},
      {"--expect", &out.expect},
      {"--manifest", &out.manifest},
      {"--control-manifest", &out.control_manifest}};
  for (std::size_t index = 1; index < arguments.size(); index += 2) {
    const std::string_view name{arguments[index]};
    if (index + 1 >= arguments.size()) {
      std::cerr << "forge_sensor_lab_check: " << name << " needs a value\n";
      return false;
    }
    std::string value{arguments[index + 1]};
    const auto match = std::find_if(single.begin(), single.end(),
                                    [&](const auto& option) { return option.first == name; });
    if (match != single.end()) {
      *match->second = std::move(value);
    } else if (name == "--scan") {
      out.scan.push_back(std::move(value));
    } else if (name == "--forbid") {
      out.forbid.push_back(std::move(value));
    } else {
      std::cerr << "forge_sensor_lab_check: unknown option " << name << "\n";
      return false;
    }
  }
  if (out.mode.empty() || out.summary.empty() || out.events.empty() || out.health.empty() ||
      out.expect.empty()) {
    std::cerr << "forge_sensor_lab_check: --mode, --summary, --events, --health and --expect are "
                 "required\n";
    return false;
  }
  return true;
}

/// Reads a file into `into` and records it for the privacy scan.
bool load(agentforge::sensor::lab::LabInputs& inputs, const std::string& path, std::string& into) {
  auto text = read_file(path);
  if (!text) {
    std::cerr << "forge_sensor_lab_check: cannot read " << path << "\n";
    return false;
  }
  into = std::move(*text);
  inputs.scanned.emplace_back(path, into);
  return true;
}

/// Loads every input named by the arguments. Returns false (after printing why) on an input error.
bool load_inputs(const Arguments& arguments, agentforge::sensor::lab::LabInputs& inputs) {
  const auto mode = agentforge::sensor::lab::parse_mode(arguments.mode);
  if (!mode) {
    std::cerr << "forge_sensor_lab_check: unknown mode " << arguments.mode << "\n";
    return false;
  }
  inputs.mode = *mode;
  inputs.forbidden_markers = arguments.forbid;
  std::string expect_text;
  if (!load(inputs, arguments.summary, inputs.summary_text) ||
      !load(inputs, arguments.events, inputs.events_text) ||
      !load(inputs, arguments.health, inputs.health_text) ||
      !load(inputs, arguments.expect, expect_text)) {
    return false;
  }
  auto expectations = agentforge::sensor::lab::parse_expectations(expect_text);
  if (!expectations) {
    std::cerr << "forge_sensor_lab_check: " << expectations.error().message << "\n";
    return false;
  }
  inputs.expectations = expectations.value();
  if (!arguments.manifest.empty()) {
    std::string manifest_text;
    std::string control_text;
    if (!load(inputs, arguments.manifest, manifest_text) ||
        (!arguments.control_manifest.empty() &&
         !load(inputs, arguments.control_manifest, control_text))) {
      return false;
    }
    auto manifest = agentforge::sensor::lab::parse_manifest(manifest_text + "\n" + control_text);
    if (!manifest) {
      std::cerr << "forge_sensor_lab_check: " << manifest.error().message << "\n";
      return false;
    }
    inputs.manifest = manifest.value();
  }
  for (const auto& path : arguments.scan) {
    std::string text;
    if (!load(inputs, path, text)) {
      return false;
    }
  }
  return true;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    Arguments arguments;
    agentforge::sensor::lab::LabInputs inputs;
    if (!parse_arguments(std::span<char*>(argv, static_cast<std::size_t>(argc)), arguments) ||
        !load_inputs(arguments, inputs)) {
      return 2;
    }
    const auto result = agentforge::sensor::lab::check_lab_run(inputs);
    for (const auto& name : result.passed) {
      std::cout << "PASS " << name << "\n";
    }
    for (const auto& name : result.failed) {
      std::cout << "FAIL " << name << "\n";
    }
    std::cout << (result.ok() ? "LAB CHECK PASSED" : "LAB CHECK FAILED") << " ("
              << result.passed.size() << " passed, " << result.failed.size() << " failed, mode "
              << arguments.mode << ")\n";
    return result.ok() ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "forge_sensor_lab_check: " << error.what() << "\n";
    return 2;
  }
}
