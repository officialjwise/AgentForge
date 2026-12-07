// forge_sensor_lab_check: judges one Phase 1B lab run from its output files (portable; reads only).
//
// usage: forge_sensor_lab_check --mode smoke|overflow|signal|attach-optional|attach-required
//          --summary <file> --events <file> --health <file> --expect <file>
//          [--manifest <file>] [--control-manifest <file>] [--scan <file>]... --forbid <marker>...
// Exit 0 when every check passes, 1 when any fails, 2 on a usage or input error.

#include <cstddef>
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

}  // namespace

int main(int argc, char** argv) {
  using agentforge::sensor::lab::LabInputs;
  const std::span<char*> arguments(argv, static_cast<std::size_t>(argc));
  std::string mode_text;
  std::string summary_path;
  std::string events_path;
  std::string health_path;
  std::string expect_path;
  std::string manifest_path;
  std::string control_path;
  std::vector<std::string> scan_paths;
  LabInputs inputs;
  for (std::size_t index = 1; index < arguments.size(); ++index) {
    const std::string_view name{arguments[index]};
    if (index + 1 >= arguments.size()) {
      std::cerr << "forge_sensor_lab_check: " << name << " needs a value\n";
      return 2;
    }
    const std::string value{arguments[++index]};
    if (name == "--mode") {
      mode_text = value;
    } else if (name == "--summary") {
      summary_path = value;
    } else if (name == "--events") {
      events_path = value;
    } else if (name == "--health") {
      health_path = value;
    } else if (name == "--expect") {
      expect_path = value;
    } else if (name == "--manifest") {
      manifest_path = value;
    } else if (name == "--control-manifest") {
      control_path = value;
    } else if (name == "--scan") {
      scan_paths.push_back(value);
    } else if (name == "--forbid") {
      inputs.forbidden_markers.push_back(value);
    } else {
      std::cerr << "forge_sensor_lab_check: unknown option " << name << "\n";
      return 2;
    }
  }
  const auto mode = agentforge::sensor::lab::parse_mode(mode_text);
  if (!mode || summary_path.empty() || events_path.empty() || health_path.empty() ||
      expect_path.empty()) {
    std::cerr << "forge_sensor_lab_check: --mode, --summary, --events, --health and --expect are "
                 "required\n";
    return 2;
  }
  inputs.mode = *mode;

  auto load = [&](const std::string& path, std::string& into) {
    auto text = read_file(path);
    if (!text) {
      std::cerr << "forge_sensor_lab_check: cannot read " << path << "\n";
      return false;
    }
    into = std::move(*text);
    inputs.scanned.emplace_back(path, into);
    return true;
  };
  std::string expect_text;
  if (!load(summary_path, inputs.summary_text) || !load(events_path, inputs.events_text) ||
      !load(health_path, inputs.health_text) || !load(expect_path, expect_text)) {
    return 2;
  }
  auto expectations = agentforge::sensor::lab::parse_expectations(expect_text);
  if (!expectations) {
    std::cerr << "forge_sensor_lab_check: " << expectations.error().message << "\n";
    return 2;
  }
  inputs.expectations = expectations.value();
  if (!manifest_path.empty()) {
    std::string manifest_text;
    std::string control_text;
    if (!load(manifest_path, manifest_text) ||
        (!control_path.empty() && !load(control_path, control_text))) {
      return 2;
    }
    auto manifest = agentforge::sensor::lab::parse_manifest(manifest_text + "\n" + control_text);
    if (!manifest) {
      std::cerr << "forge_sensor_lab_check: " << manifest.error().message << "\n";
      return 2;
    }
    inputs.manifest = manifest.value();
  }
  for (const auto& path : scan_paths) {
    std::string text;
    if (!load(path, text)) {
      return 2;
    }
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
            << mode_text << ")\n";
  return result.ok() ? 0 : 1;
}
