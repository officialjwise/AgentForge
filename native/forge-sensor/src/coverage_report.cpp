#include "agentforge/sensor/coverage_report.hpp"

#include <array>
#include <cstddef>
#include <optional>
#include <string>
#include <string_view>

#include "json_text.hpp"

namespace agentforge::sensor {
namespace {

template <typename Enum, std::size_t Size>
std::string_view name_of(Enum value, const std::array<std::string_view, Size>& names) noexcept {
  const auto index = static_cast<std::size_t>(value);
  return index < names.size() ? names[index] : std::string_view{"unknown"};
}

struct FileCall {
  std::string_view operation;
  std::string_view via;
  // True for the calls only x86-64 has.
  bool legacy;
};

constexpr std::array<FileCall, 9> kFileCalls{{{"file_open", "openat", false},
                                              {"file_open", "openat2", false},
                                              {"file_open", "open", true},
                                              {"file_open", "creat", true},
                                              {"file_unlink", "unlinkat", false},
                                              {"file_unlink", "unlink", true},
                                              {"file_rename", "renameat", false},
                                              {"file_rename", "renameat2", false},
                                              {"file_rename", "rename", true}}};

void add(CoverageReport& report, std::string_view operation, std::string_view via,
         CoverageStatus status) {
  report.operations.push_back(OperationCoverage{std::string(operation), std::string(via), status});
}

}  // namespace

std::string_view to_string(CoverageStatus status) noexcept {
  return name_of(status, kCoverageStatusNames);
}

std::string_view to_string(FileOpenMode mode) noexcept { return name_of(mode, kFileOpenModeNames); }

std::optional<FileOpenMode> parse_file_open_mode(std::string_view text) noexcept {
  for (std::size_t index = 0; index < kFileOpenModeNames.size(); ++index) {
    if (kFileOpenModeNames[index] == text) {
      return static_cast<FileOpenMode>(index);
    }
  }
  return std::nullopt;
}

std::string_view to_string(HookGroupMode mode) noexcept {
  return name_of(mode, kHookGroupModeNames);
}

std::optional<HookGroupMode> parse_hook_group_mode(std::string_view text) noexcept {
  for (std::size_t index = 0; index < kHookGroupModeNames.size(); ++index) {
    if (kHookGroupModeNames[index] == text) {
      return static_cast<HookGroupMode>(index);
    }
  }
  return std::nullopt;
}

std::string_view to_string(SensorArchitecture architecture) noexcept {
  return name_of(architecture, kSensorArchitectureNames);
}

SensorArchitecture build_architecture() noexcept {
#if defined(__aarch64__)
  return SensorArchitecture::aarch64;
#elif defined(__x86_64__)
  return SensorArchitecture::x86_64;
#else
  return SensorArchitecture::other;
#endif
}

CoverageReport compose_coverage(const CoverageInputs& inputs) {
  CoverageReport report;
  report.architecture = inputs.architecture;
  report.file_open_mode = inputs.file_open_mode;
  add(report, "process_exec", "sched_process_exec", inputs.process_group);
  add(report, "process_exit", "sched_process_exit", inputs.process_group);
  for (const FileCall& call : kFileCalls) {
    CoverageStatus status = inputs.file_group;
    if (inputs.architecture == SensorArchitecture::other) {
      // No system-call table: an attached raw hook would still decode nothing.
      status = status == CoverageStatus::not_attempted ? status : CoverageStatus::unsupported;
    } else if (call.legacy && inputs.architecture == SensorArchitecture::aarch64) {
      status = CoverageStatus::not_applicable;
    }
    add(report, call.operation, call.via, status);
  }
  for (const std::string_view operation : {"tcp_connect", "tcp_established", "tcp_close"}) {
    add(report, operation, "inet_sock_set_state", inputs.network_group);
  }
  for (const std::string_view item : kNotObserved) {
    report.not_observed.emplace_back(item);
  }
  return report;
}

std::string to_json(const CoverageReport& report) {
  std::string out;
  out.reserve(1536);
  detail::JsonObjectWriter writer(out);
  writer.string("architecture", to_string(report.architecture));
  writer.string("file_open_mode", to_string(report.file_open_mode));
  {
    std::string& operations = writer.key("operations");
    operations.push_back('[');
    for (std::size_t index = 0; index < report.operations.size(); ++index) {
      if (index > 0) {
        operations.push_back(',');
      }
      detail::JsonObjectWriter operation(operations);
      operation.string("operation", report.operations[index].operation);
      operation.string("via", report.operations[index].via);
      operation.string("status", to_string(report.operations[index].status));
      operation.finish();
    }
    operations.push_back(']');
  }
  {
    std::string& items = writer.key("not_observed");
    items.push_back('[');
    for (std::size_t index = 0; index < report.not_observed.size(); ++index) {
      if (index > 0) {
        items.push_back(',');
      }
      detail::append_json_string(items, report.not_observed[index]);
    }
    items.push_back(']');
  }
  writer.finish();
  return out;
}

}  // namespace agentforge::sensor
