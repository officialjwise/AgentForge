// Phase 1D delivery runs: checks the two lab checkers share for what the test receiver stored, the
// data events and the lifecycle records of the run's stream that forge-sensor-receiver-export
// wrote. Portable: it only reads text.

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <map>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "lab_check_internal.hpp"

namespace agentforge::sensor::lab::detail {
namespace {

constexpr std::string_view kLifecycleSchema = "agentforge.sensor.lifecycle_event";
constexpr std::array<std::string_view, 5> kLossStages{"kernel", "staging", "pipeline", "spool",
                                                      "transport"};

struct Lifecycle {
  std::string type;
  std::uint64_t sequence{0};
  json record;
};

std::string text_of(const json& object, std::string_view key) {
  if (!object.is_object()) {
    return {};
  }
  const auto found = object.find(key);
  return found != object.end() && found->is_string() ? found->get<std::string>() : std::string{};
}

/// Every stage of a cumulative loss object reports a decimal "0". With delivery every stage exists,
/// so a null (a stage that does not exist) is not accepted either.
bool zero_loss(const json& loss) {
  return loss.is_object() &&
         std::all_of(kLossStages.begin(), kLossStages.end(),
                     [&loss](std::string_view stage) { return text_of(loss, stage) == "0"; });
}

/// Whether sensor_start lists a hook with the status.
bool start_lists(const json& start, std::string_view name, std::string_view status) {
  const auto hooks = start.find("hooks");
  if (hooks == start.end() || !hooks->is_array()) {
    return false;
  }
  return std::any_of(hooks->begin(), hooks->end(), [&](const json& hook) {
    return text_of(hook, "name") == name && text_of(hook, "status") == status;
  });
}

struct ParsedLifecycle {
  std::vector<Lifecycle> records;
  bool parsed{true};
  bool labels{true};
};

/// Parses the lifecycle lines and checks each one's labels against the run.
ParsedLifecycle parse_lifecycle(const json& summary, std::string_view lifecycle_text) {
  const std::string collector = summary.value("collector_id", "");
  const std::string boot = summary.value("boot_id", "");
  const json stream = summary.value("delivery", json::object()).value("stream", json::object());
  const auto epoch_it = stream.find("stream_epoch");
  const bool epoch_known = epoch_it != stream.end() && epoch_it->is_number_unsigned();
  const std::uint64_t run_epoch = epoch_known ? epoch_it->get<std::uint64_t>() : 0;
  ParsedLifecycle out;
  for (const auto line : lines_of(lifecycle_text)) {
    try {
      Lifecycle lifecycle;
      lifecycle.record = json::parse(line);
      const json& record = lifecycle.record;
      const auto sequence = decimal_field(record, "sequence");
      const auto epoch = decimal_field(record, "stream_epoch");
      if (!sequence.has_value()) {
        out.parsed = false;
        continue;
      }
      lifecycle.sequence = *sequence;
      lifecycle.type = text_of(record, "lifecycle_type");
      out.labels = out.labels && text_of(record, "schema") == kLifecycleSchema &&
                   text_of(record, "schema_version").starts_with("1.") &&
                   text_of(record, "source_kind") == "live_kernel" &&
                   text_of(record, "collector_id") == collector &&
                   text_of(record, "boot_id") == boot && epoch_known && epoch.has_value() &&
                   *epoch == run_epoch;
      out.records.push_back(std::move(lifecycle));
    } catch (const std::exception&) {
      out.parsed = false;
    }
  }
  std::sort(
      out.records.begin(), out.records.end(),
      [](const Lifecycle& left, const Lifecycle& right) { return left.sequence < right.sequence; });
  return out;
}

/// The stream as a whole: data events and lifecycle records together number 1..n, n being the
/// loader's last sequence.
void check_numbering(Checker& check, const json& summary, const std::vector<Lifecycle>& records,
                     std::vector<std::uint64_t> sequences) {
  for (const auto& record : records) {
    sequences.push_back(record.sequence);
  }
  std::sort(sequences.begin(), sequences.end());
  bool whole = !sequences.empty();
  for (std::size_t index = 0; index < sequences.size(); ++index) {
    whole = whole && sequences[index] == index + 1;
  }
  check.expect(whole,
               "data events and lifecycle records together number 1..n without gaps or repeats");
  const auto last = decimal_field(summary, "last_sequence");
  check.expect(last.has_value() && *last == sequences.size(),
               "the receiver holds the stream up to the loader's last sequence",
               std::to_string(sequences.size()) + " records stored, loader's last sequence " +
                   (last.has_value() ? std::to_string(*last) : std::string("unknown")));
}

/// The lifecycle records' kinds, order and content.
void check_records(Checker& check, const std::vector<Lifecycle>& records, bool expect_no_loss) {
  std::map<std::string, std::size_t, std::less<>> counts;
  for (const auto& record : records) {
    ++counts[record.type];
  }
  const bool opens = records.size() >= 2 && records[0].sequence == 1 &&
                     records[0].type == "sensor_start" && records[1].sequence == 2 &&
                     records[1].type == "config_loaded";
  const bool closes = !records.empty() && records.back().type == "sensor_stop";
  check.expect(opens && closes && counts["sensor_start"] == 1 && counts["config_loaded"] == 1 &&
                   counts["sensor_stop"] == 1,
               "the stream opens with sensor_start and config_loaded and closes with sensor_stop, "
               "once each");
  check.expect(counts["heartbeat"] >= 1, "heartbeats were stored while the sensor ran",
               std::to_string(counts["heartbeat"]) + " heartbeats");
  if (opens) {
    const json& start = records[0].record;
    check.expect(start_lists(start, "tp_btf/sched_process_exec", "attached") &&
                     start_lists(start, "tp_btf/sched_process_exit", "attached"),
                 "sensor_start reports both process hooks attached");
    check.expect(!text_of(records[1].record, "config_version").empty(),
                 "config_loaded names the configuration version in force");
  }
  // Heartbeats and the stop record carry a monotonic uptime that only grows.
  bool uptime_grows = true;
  std::uint64_t previous = 0;
  for (const auto& record : records) {
    if (record.type != "heartbeat" && record.type != "sensor_stop") {
      continue;
    }
    const auto uptime = decimal_field(record.record, "uptime_ns");
    uptime_grows = uptime_grows && uptime.has_value() && *uptime > previous;
    previous = uptime.value_or(previous);
  }
  check.expect(uptime_grows, "heartbeat and sensor_stop uptimes increase");
  if (expect_no_loss) {
    check.expect(counts["loss_marker"] == 0, "no loss marker in the stream",
                 std::to_string(counts["loss_marker"]) + " loss markers");
    const bool zero = std::all_of(records.begin(), records.end(), [](const Lifecycle& record) {
      return (record.type != "heartbeat" && record.type != "sensor_stop") ||
             zero_loss(record.record.value("loss", json()));
    });
    check.expect(zero, "every heartbeat and the sensor_stop report zero loss at every stage");
  }
}

}  // namespace

bool workload_is_configured(const json& workload, std::string_view workload_id) {
  return workload.is_object() && text_of(workload, "id") == workload_id &&
         text_of(workload, "resolution_method") == "static_cgroup_map" &&
         text_of(workload, "attribution_method") == "configured_cgroup" &&
         text_of(workload, "confidence") == "high" &&
         text_of(workload, "workload_class") == "synthetic_test";
}

void check_lifecycle_stream(Checker& check, const json& summary, std::string_view lifecycle_text,
                            std::vector<std::uint64_t> data_sequences, bool expect_no_loss) {
  const ParsedLifecycle lifecycle = parse_lifecycle(summary, lifecycle_text);
  check.expect(lifecycle.parsed && !lifecycle.records.empty(),
               "lifecycle records parse and at least one was stored");
  check.expect(lifecycle.labels,
               "every lifecycle record is a live_kernel record of this collector, boot and stream "
               "epoch");
  check_numbering(check, summary, lifecycle.records, std::move(data_sequences));
  check_records(check, lifecycle.records, expect_no_loss);
}

}  // namespace agentforge::sensor::lab::detail
