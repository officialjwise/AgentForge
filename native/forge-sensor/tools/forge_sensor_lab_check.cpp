// forge_sensor_lab_check: judges one lab run from its output files (portable; reads only).
//
// Phase 1B exec/exit runs:
//   forge_sensor_lab_check --mode smoke|overflow|signal|attach-optional|attach-required
//     --summary <file> --events <file> --health <file> --expect <file>
//     [--manifest <file>] [--control-manifest <file>] [--scan <file>]... --forbid <marker>...
// Phase 1C file and network runs (the manifests are those of af_lab_workload):
//   forge_sensor_lab_check --mode file-net|file-net-overflow
//     --summary <file> --events <file> --health <file> --report <file> --expect <file>
//     --manifest <file> [--control-manifest <file>] [--raw-capture <file>]
//     [--scan <file>]... --forbid <marker>...
// Phase 1D, either kind of run:
//   [--lifecycle <file>]  a delivery run: --events and this file are what the test receiver
//                         stored (forge-sensor-receiver-export); the lifecycle records are checked
//                         and the numbering is checked over data events and lifecycle records
//   [--workload-id <id>]  every event must name this workload, from the configured cgroup with
//                         high confidence
//   [--export-report <file>]  with --lifecycle: the export's report (--report-out); the sequences
//                         the stream's loss markers cover count in the numbering, and the markers
//                         are checked against the expected loss
//   [--expect-loss spool] smoke mode, with --lifecycle and --export-report: a spool-full run; the
//                         spool's loss, and no other, must be reported and marked exactly
// Phase 1D restart run, the run killed with SIGKILL (no summary can exist; DC-SEN-043):
//   forge_sensor_lab_check --mode killed --killed-epoch <decimal>
//     --events <file> --lifecycle <file> --health <file> --report <file> --expect <file>
//     --manifest <file> [--control-manifest <file>] [--workload-id <id>]
//     [--scan <file>]... --forbid <marker>...
//   --events and --lifecycle are what the test receiver stored; --health and --report are the
//   killed run's own health lines and capability report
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
  std::string report;
  std::string raw_capture;
  std::string lifecycle;
  std::string workload_id;
  std::string export_report;
  std::string expect_loss;
  std::string killed_epoch;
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
      {"--control-manifest", &out.control_manifest},
      {"--report", &out.report},
      {"--raw-capture", &out.raw_capture},
      {"--lifecycle", &out.lifecycle},
      {"--workload-id", &out.workload_id},
      {"--export-report", &out.export_report},
      {"--expect-loss", &out.expect_loss},
      {"--killed-epoch", &out.killed_epoch}};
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
  if (out.mode == "killed") {
    if (!out.summary.empty() || out.events.empty() || out.health.empty() || out.expect.empty() ||
        out.lifecycle.empty() || out.report.empty() || out.manifest.empty() ||
        out.killed_epoch.empty() || !out.expect_loss.empty()) {
      std::cerr
          << "forge_sensor_lab_check: killed mode takes no --summary and needs --killed-epoch, "
             "--events, --lifecycle, --health, --report, --expect and --manifest\n";
      return false;
    }
  } else if (out.mode.empty() || out.summary.empty() || out.events.empty() || out.health.empty() ||
             out.expect.empty()) {
    std::cerr << "forge_sensor_lab_check: --mode, --summary, --events, --health and --expect are "
                 "required\n";
    return false;
  } else if (!out.killed_epoch.empty()) {
    std::cerr << "forge_sensor_lab_check: --killed-epoch is for killed mode only\n";
    return false;
  }
  if (!out.export_report.empty() && out.lifecycle.empty()) {
    std::cerr << "forge_sensor_lab_check: --export-report needs --lifecycle\n";
    return false;
  }
  if (!out.expect_loss.empty() && (out.expect_loss != "spool" || out.mode != "smoke" ||
                                   out.lifecycle.empty() || out.export_report.empty())) {
    std::cerr << "forge_sensor_lab_check: --expect-loss takes spool, in smoke mode, with "
                 "--lifecycle and --export-report\n";
    return false;
  }
  return true;
}

/// Reads a file into `into` and records it for the privacy scan.
template <typename Inputs>
bool load(Inputs& inputs, const std::string& path, std::string& into) {
  auto text = read_file(path);
  if (!text) {
    std::cerr << "forge_sensor_lab_check: cannot read " << path << "\n";
    return false;
  }
  into = std::move(*text);
  inputs.scanned.emplace_back(path, into);
  return true;
}

/// Reads a file that the sensor did not write (a workload manifest): it is not scanned.
bool load_unscanned(const std::string& path, std::string& into) {
  auto text = read_file(path);
  if (!text) {
    std::cerr << "forge_sensor_lab_check: cannot read " << path << "\n";
    return false;
  }
  into = std::move(*text);
  return true;
}

/// Loads the Phase 1D options shared by both kinds of run: the lifecycle records of a delivery run
/// and the export's report (scanned like every sensor output) and the expected workload ID.
template <typename Inputs>
bool load_delivery_inputs(const Arguments& arguments, Inputs& inputs) {
  if (!arguments.lifecycle.empty()) {
    std::string text;
    if (!load(inputs, arguments.lifecycle, text)) {
      return false;
    }
    inputs.lifecycle_text = std::move(text);
  }
  if (!arguments.export_report.empty()) {
    std::string text;
    if (!load(inputs, arguments.export_report, text)) {
      return false;
    }
    inputs.export_report_text = std::move(text);
  }
  if (!arguments.workload_id.empty()) {
    inputs.workload_id = arguments.workload_id;
  }
  return true;
}

/// Loads the inputs of a Phase 1C file and network run. Returns false (after printing why) on
/// an input error.
bool load_file_net_inputs(const Arguments& arguments,
                          agentforge::sensor::lab::FileNetInputs& inputs) {
  inputs.forbidden_markers = arguments.forbid;
  std::string expect_text;
  if (arguments.report.empty() || arguments.manifest.empty()) {
    std::cerr << "forge_sensor_lab_check: file-net modes need --report and --manifest\n";
    return false;
  }
  if (!load(inputs, arguments.summary, inputs.summary_text) ||
      !load(inputs, arguments.events, inputs.events_text) ||
      !load(inputs, arguments.health, inputs.health_text) ||
      !load(inputs, arguments.report, inputs.report_text) ||
      !load_unscanned(arguments.expect, expect_text) ||
      !load_unscanned(arguments.manifest, inputs.manifest_text)) {
    return false;
  }
  auto expectations = agentforge::sensor::lab::parse_file_net_expectations(expect_text);
  if (!expectations) {
    std::cerr << "forge_sensor_lab_check: " << expectations.error().message << "\n";
    return false;
  }
  inputs.expectations = expectations.value();
  if (!arguments.control_manifest.empty()) {
    std::string text;
    if (!load_unscanned(arguments.control_manifest, text)) {
      return false;
    }
    inputs.control_manifest_text = std::move(text);
  }
  if (!arguments.raw_capture.empty()) {
    std::string text;
    if (!load(inputs, arguments.raw_capture, text)) {
      return false;
    }
    inputs.raw_capture_text = std::move(text);
  }
  for (const auto& path : arguments.scan) {
    std::string text;
    if (!load(inputs, path, text)) {
      return false;
    }
  }
  return load_delivery_inputs(arguments, inputs);
}

int report(const agentforge::sensor::lab::LabCheckResult& result, const std::string& mode) {
  for (const auto& name : result.passed) {
    std::cout << "PASS " << name << "\n";
  }
  for (const auto& name : result.notes) {
    std::cout << "NOTE " << name << "\n";
  }
  for (const auto& name : result.failed) {
    std::cout << "FAIL " << name << "\n";
  }
  std::cout << (result.ok() ? "LAB CHECK PASSED" : "LAB CHECK FAILED") << " ("
            << result.passed.size() << " passed, " << result.failed.size() << " failed, "
            << result.notes.size() << " notes, mode " << mode << ")\n";
  return result.ok() ? 0 : 1;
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
  if (*mode == agentforge::sensor::lab::LabMode::killed) {
    std::string report_text;
    if (!load(inputs, arguments.report, report_text)) {
      return false;
    }
    inputs.report_text = std::move(report_text);
    inputs.killed_epoch = arguments.killed_epoch;
  } else if (!load(inputs, arguments.summary, inputs.summary_text)) {
    return false;
  }
  if (!load(inputs, arguments.events, inputs.events_text) ||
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
  inputs.expect_spool_loss = arguments.expect_loss == "spool";
  return load_delivery_inputs(arguments, inputs);
}

}  // namespace

int main(int argc, char** argv) {
  try {
    Arguments arguments;
    if (!parse_arguments(std::span<char*>(argv, static_cast<std::size_t>(argc)), arguments)) {
      return 2;
    }
    if (const auto mode = agentforge::sensor::lab::parse_file_net_mode(arguments.mode)) {
      agentforge::sensor::lab::FileNetInputs inputs;
      inputs.mode = *mode;
      if (!load_file_net_inputs(arguments, inputs)) {
        return 2;
      }
      return report(agentforge::sensor::lab::check_file_net_run(inputs), arguments.mode);
    }
    agentforge::sensor::lab::LabInputs inputs;
    if (!load_inputs(arguments, inputs)) {
      return 2;
    }
    return report(agentforge::sensor::lab::check_lab_run(inputs), arguments.mode);
  } catch (const std::exception& error) {
    std::cerr << "forge_sensor_lab_check: " << error.what() << "\n";
    return 2;
  }
}
