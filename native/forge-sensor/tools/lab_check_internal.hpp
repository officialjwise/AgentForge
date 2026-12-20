#pragma once

// Helpers shared by the lab checkers (lab_check.cpp, lab_check_file_net.cpp). Not an interface.

#include <algorithm>
#include <charconv>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>

#include <nlohmann/json.hpp>

#include "lab_check.hpp"

namespace agentforge::sensor::lab::detail {

using json = nlohmann::json;

template <typename Integer>
std::optional<Integer> to_integer(std::string_view text) {
  Integer value{};
  const char* end = text.data() + text.size();
  const auto [pointer, error] = std::from_chars(text.data(), end, value);
  if (text.empty() || error != std::errc{} || pointer != end) {
    return std::nullopt;
  }
  return value;
}

/// A canonical decimal string (docs/api/conventions.md: "0", or 1 to 20 digits without a leading
/// zero, within the unsigned 64-bit range) as its value; nullopt for anything else.
inline std::optional<std::uint64_t> canonical_decimal(std::string_view text) {
  if (text.empty() || text.size() > 20 || (text.size() > 1 && text.front() == '0') ||
      !std::all_of(text.begin(), text.end(), [](char c) { return c >= '0' && c <= '9'; })) {
    return std::nullopt;
  }
  return to_integer<std::uint64_t>(text);
}

/// A 64-bit value the contracts write as a decimal string.
inline std::optional<std::uint64_t> decimal_field(const json& object, std::string_view key) {
  if (!object.is_object()) {
    return std::nullopt;
  }
  const auto found = object.find(key);
  if (found == object.end() || !found->is_string()) {
    return std::nullopt;
  }
  return to_integer<std::uint64_t>(found->get<std::string>());
}

inline std::vector<std::string_view> lines_of(std::string_view text) {
  std::vector<std::string_view> lines;
  while (!text.empty()) {
    const std::size_t end = text.find('\n');
    const std::string_view line = text.substr(0, end);
    if (!line.empty()) {
      lines.push_back(line);
    }
    text = end == std::string_view::npos ? std::string_view{} : text.substr(end + 1);
  }
  return lines;
}

class Checker {
 public:
  void expect(bool condition, const std::string& name, const std::string& detail = {}) {
    if (condition) {
      result_.passed.push_back(name);
    } else {
      result_.failed.push_back(detail.empty() ? name : name + ": " + detail);
    }
  }
  void note(const std::string& text) { result_.notes.push_back(text); }
  [[nodiscard]] LabCheckResult result() const { return result_; }

 private:
  LabCheckResult result_;
};

inline std::string join(const std::vector<std::string>& values) {
  std::string text;
  for (const auto& value : values) {
    text += (text.empty() ? "" : ",") + value;
  }
  return text;
}

inline bool hook_status(const json& summary, std::string_view name, std::string_view status) {
  const auto hooks = summary.find("hooks");
  if (hooks == summary.end() || !hooks->is_array()) {
    return false;
  }
  return std::any_of(hooks->begin(), hooks->end(), [&](const json& hook) {
    return hook.value("name", "") == name && hook.value("status", "") == status;
  });
}

inline std::set<std::uint64_t> allowlist_of(const json& summary) {
  std::set<std::uint64_t> allowlist;
  for (const auto& id : summary.value("cgroup_allowlist", std::vector<std::string>{})) {
    if (const auto value = to_integer<std::uint64_t>(id)) {
      allowlist.insert(*value);
    }
  }
  return allowlist;
}

/// No marker in any scanned text.
inline void check_markers(Checker& check, const std::vector<std::string>& markers,
                          const std::vector<std::pair<std::string, std::string>>& scanned,
                          const std::string& name) {
  bool clean = true;
  std::string where;
  for (const auto& marker : markers) {
    for (const auto& [file, text] : scanned) {
      if (!marker.empty() && text.find(marker) != std::string::npos) {
        clean = false;
        where += (where.empty() ? "" : ", ") + file;
      }
    }
  }
  check.expect(!markers.empty(), "privacy markers were supplied");
  check.expect(clean, name, "found in " + where);
}

/// Phase 1D: whether an event's workload block names `workload_id`, found in the configured
/// cgroup map with high confidence, as a synthetic test workload (process 1.2, file and network
/// 1.1 write every member).
[[nodiscard]] bool workload_is_configured(const json& workload, std::string_view workload_id);

/// What a Phase 1D delivery run's stream may report as lost.
enum class LossExpectation : std::uint8_t {
  /// No loss at any stage: no loss_marker record, zero loss in every heartbeat and in sensor_stop,
  /// and no loss marker for the stream in the export report.
  none,
  /// Loss is expected and checked elsewhere (the overflow runs): not checked here.
  any,
  /// The spool dropped records (a spool-full run): every loss marker and loss_marker record is the
  /// spool's, the markers cover exactly the loader's spool loss, heartbeats and sensor_stop report
  /// zero loss at every other stage, and sensor_stop reports the loader's spool loss. Needs the
  /// export report.
  spool,
};

/// Phase 1D delivery runs (lab_check_delivery.cpp): checks the lifecycle records the test receiver
/// stored for the run's stream, and that they, the data events (`data_sequences`) and, with the
/// export report, the sequences its loss markers cover together number 1..n, n being the loader's
/// last sequence; then checks what the stream reports as lost against `loss`.
void check_lifecycle_stream(Checker& check, const json& summary, std::string_view lifecycle_text,
                            const std::optional<std::string>& export_report_text,
                            std::vector<std::uint64_t> data_sequences, LossExpectation loss);

}  // namespace agentforge::sensor::lab::detail
