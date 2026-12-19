// Phase 1D delivery runs: checks the two lab checkers share for what the test receiver stored, the
// data events and the lifecycle records of the run's stream that forge-sensor-receiver-export
// wrote, with the loss markers its report lists. Portable: it only reads text.

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <functional>
#include <initializer_list>
#include <map>
#include <optional>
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
constexpr std::string_view kSpoolStage = "spool";
/// The loss-marked sequences the numbering check expands, at most (32 MiB of sequence numbers);
/// beyond it the check fails closed.
constexpr std::uint64_t kMaxMarkedSequences = std::uint64_t{1} << 22;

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

/// A member of an object, or nullptr (a missing member or not an object).
const json* member(const json* object, std::string_view key) {
  if (object == nullptr || !object->is_object()) {
    return nullptr;
  }
  const auto found = object->find(key);
  return found == object->end() ? nullptr : &*found;
}

/// A 64-bit member of the loader's summary's "delivery" object (a path of member names): the
/// stream epoch, the last sequence, the spool or transport loss. Lab summary 1.2 writes it as a
/// canonical decimal string (DC-SEN-038); 1.1, the form of the preserved Phase 1D runs, wrote an
/// unsigned JSON number. Anything else, a number in 1.2, a string in 1.1 or another schema
/// version, is nullopt, which fails the checks that need the value.
std::optional<std::uint64_t> delivery_number(const json& summary,
                                             std::initializer_list<std::string_view> path) {
  const json* value = member(&summary, "delivery");
  for (const std::string_view key : path) {
    value = member(value, key);
  }
  if (value == nullptr) {
    return std::nullopt;
  }
  const std::string version = text_of(summary, "schema_version");
  if (version == "1.1") {
    return value->is_number_unsigned() ? std::optional(value->get<std::uint64_t>()) : std::nullopt;
  }
  if (version == "1.2" && value->is_string()) {
    return canonical_decimal(value->get<std::string>());
  }
  return std::nullopt;
}

/// A text member of the summary's "delivery" object at `path`; empty when missing or not text.
std::string delivery_text(const json& summary, std::initializer_list<std::string_view> path) {
  const json* value = member(&summary, "delivery");
  for (const std::string_view key : path) {
    value = member(value, key);
  }
  return value != nullptr && value->is_string() ? value->get<std::string>() : std::string();
}

/// Every stage of a loss object other than the spool reports a decimal "0", and the spool a
/// decimal count.
bool zero_loss_but_spool(const json& loss) {
  return loss.is_object() && decimal_field(loss, kSpoolStage).has_value() &&
         std::all_of(kLossStages.begin(), kLossStages.end(), [&loss](std::string_view stage) {
           return stage == kSpoolStage || text_of(loss, stage) == "0";
         });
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
  const auto run_epoch = delivery_number(summary, {"stream", "stream_epoch"});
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
                   text_of(record, "boot_id") == boot && run_epoch.has_value() &&
                   epoch == run_epoch;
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

/// The loss markers the export report lists for the run's stream (loss_markers.listed of
/// forge-sensor-receiver-export --report-out): the sequences they cover, and how many by stage.
struct MarkedLoss {
  /// The report parses and every marker of the stream is well formed.
  bool parsed{false};
  /// The report lists every marker it holds (loss_markers.truncated is false).
  bool complete{false};
  /// The markers cover at most kMaxMarkedSequences sequences, all of them expanded.
  bool bounded{true};
  std::size_t markers{0};
  std::vector<std::uint64_t> sequences;
  std::map<std::string, std::uint64_t, std::less<>> by_stage;
};

MarkedLoss marked_loss(const json& summary, std::string_view report_text) {
  MarkedLoss out;
  const std::string boot = summary.value("boot_id", "");
  const auto epoch = delivery_number(summary, {"stream", "stream_epoch"});
  const std::string nonce = delivery_text(summary, {"stream", "stream_nonce"});
  const json report = json::parse(report_text, nullptr, false);
  const json* markers = member(&report, "loss_markers");
  const json* listed = member(markers, "listed");
  const json* truncated = member(markers, "truncated");
  if (report.is_discarded() || !epoch.has_value() || listed == nullptr || !listed->is_array() ||
      truncated == nullptr || !truncated->is_boolean()) {
    return out;
  }
  out.parsed = true;
  out.complete = !truncated->get<bool>();
  std::uint64_t covered = 0;
  for (const json& marker : *listed) {
    if (text_of(marker, "boot_id") != boot || decimal_field(marker, "stream_epoch") != epoch ||
        text_of(marker, "stream_nonce") != nonce) {
      continue;
    }
    const auto from = decimal_field(marker, "from_sequence");
    const auto to = decimal_field(marker, "to_sequence");
    const std::string stage = text_of(marker, "stage");
    if (!from.has_value() || !to.has_value() || *from == 0 || *from > *to || stage.empty()) {
      out.parsed = false;
      continue;
    }
    ++out.markers;
    const std::uint64_t first = *from;
    const std::uint64_t span = *to - first;  // the count less one: never overflows
    if (span >= kMaxMarkedSequences || covered + span + 1 > kMaxMarkedSequences) {
      out.bounded = false;
      continue;
    }
    covered += span + 1;
    out.by_stage[stage] += span + 1;
    for (std::uint64_t offset = 0; offset <= span; ++offset) {
      out.sequences.push_back(first + offset);
    }
  }
  return out;
}

/// The stream as a whole: data events, lifecycle records and, with the export report, the
/// loss-marked sequences together number 1..n, n being the loader's last sequence.
void check_numbering(Checker& check, const json& summary, const std::vector<Lifecycle>& records,
                     std::vector<std::uint64_t> sequences, const MarkedLoss* marked) {
  for (const auto& record : records) {
    sequences.push_back(record.sequence);
  }
  if (marked != nullptr) {
    sequences.insert(sequences.end(), marked->sequences.begin(), marked->sequences.end());
  }
  std::sort(sequences.begin(), sequences.end());
  bool whole = !sequences.empty();
  for (std::size_t index = 0; index < sequences.size(); ++index) {
    whole = whole && sequences[index] == index + 1;
  }
  check.expect(whole, marked != nullptr ? "data events, lifecycle records and loss-marked "
                                          "sequences together number 1..n without gaps or repeats"
                                        : "data events and lifecycle records together number 1..n "
                                          "without gaps or repeats");
  const auto last = decimal_field(summary, "last_sequence");
  check.expect(last.has_value() && *last == sequences.size(),
               "the receiver holds the stream up to the loader's last sequence",
               std::to_string(sequences.size()) + " records stored, loader's last sequence " +
                   (last.has_value() ? std::to_string(*last) : std::string("unknown")));
}

/// What the heartbeats, sensor_stop and the loss_marker records report as lost, against the
/// expectation.
void check_reported_loss(Checker& check, const json& summary, const std::vector<Lifecycle>& records,
                         LossExpectation loss) {
  const auto beats = [&records](const std::function<bool(const json&)>& accept) {
    return std::all_of(records.begin(), records.end(), [&accept](const Lifecycle& record) {
      return (record.type != "heartbeat" && record.type != "sensor_stop") ||
             accept(record.record.value("loss", json()));
    });
  };
  const auto loss_markers = static_cast<std::size_t>(
      std::count_if(records.begin(), records.end(),
                    [](const Lifecycle& record) { return record.type == "loss_marker"; }));
  switch (loss) {
    case LossExpectation::any:
      return;
    case LossExpectation::none:
      check.expect(loss_markers == 0, "no loss marker in the stream",
                   std::to_string(loss_markers) + " loss markers");
      check.expect(beats(zero_loss),
                   "every heartbeat and the sensor_stop report zero loss at every stage");
      return;
    case LossExpectation::spool: {
      const bool spool_markers =
          loss_markers >= 1 &&
          std::all_of(records.begin(), records.end(), [](const Lifecycle& record) {
            return record.type != "loss_marker" ||
                   text_of(record.record.value("loss_marker", json()), "stage") == kSpoolStage;
          });
      check.expect(spool_markers,
                   "the stream reports the loss in loss_marker records, every one of the spool "
                   "stage",
                   std::to_string(loss_markers) + " loss_marker records");
      check.expect(beats(zero_loss_but_spool),
                   "every heartbeat and the sensor_stop report zero loss at every stage but the "
                   "spool");
      const auto lost = delivery_number(summary, {"spool_loss"});
      const json stop = !records.empty() && records.back().type == "sensor_stop"
                            ? records.back().record.value("loss", json())
                            : json();
      const auto stopped = decimal_field(stop, kSpoolStage);
      check.expect(lost.has_value() && *lost > 0 && stopped == lost,
                   "sensor_stop reports the loader's spool loss",
                   "sensor_stop " + (stopped.has_value() ? std::to_string(*stopped) : "none") +
                       ", loader " + (lost.has_value() ? std::to_string(*lost) : "unknown"));
      return;
    }
  }
}

/// The loss markers the export report lists for the stream, against the expectation.
void check_marked_loss(Checker& check, const json& summary, const MarkedLoss* marked,
                       LossExpectation loss) {
  if (marked != nullptr) {
    check.expect(marked->parsed && marked->complete && marked->bounded,
                 "the export report lists every loss marker of the stream, well formed",
                 std::string(marked->parsed ? "" : "unreadable or malformed; ") +
                     (marked->complete ? "" : "truncated; ") +
                     (marked->bounded ? "" : "more than 4194304 marked sequences"));
  }
  switch (loss) {
    case LossExpectation::any:
      return;
    case LossExpectation::none:
      if (marked != nullptr) {
        check.expect(marked->markers == 0, "the export report lists no loss marker for the stream",
                     std::to_string(marked->markers) + " markers");
      }
      return;
    case LossExpectation::spool: {
      if (marked == nullptr) {
        check.expect(false, "the spool's loss is checked against the export report",
                     "no export report");
        return;
      }
      std::string stages;
      for (const auto& [stage, count] : marked->by_stage) {
        stages += (stages.empty() ? "" : ", ") + stage + " " + std::to_string(count);
      }
      const auto spool = marked->by_stage.find(kSpoolStage);
      check.expect(
          marked->markers >= 1 && marked->by_stage.size() == 1 && spool != marked->by_stage.end(),
          "the stream's loss markers are the spool's", "marked by stage: " + stages);
      const auto lost = delivery_number(summary, {"spool_loss"});
      const std::uint64_t spool_marked = spool == marked->by_stage.end() ? 0 : spool->second;
      check.expect(lost.has_value() && *lost > 0 && *lost == spool_marked && marked->bounded,
                   "the spool's markers cover exactly the records the loader reports lost there",
                   std::to_string(spool_marked) + " marked, loader's spool loss " +
                       (lost.has_value() ? std::to_string(*lost) : "unknown"));
      return;
    }
  }
}

/// The lifecycle records' kinds, order and content.
void check_records(Checker& check, const std::vector<Lifecycle>& records) {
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
                            const std::optional<std::string>& export_report_text,
                            std::vector<std::uint64_t> data_sequences, LossExpectation loss) {
  const ParsedLifecycle lifecycle = parse_lifecycle(summary, lifecycle_text);
  check.expect(lifecycle.parsed && !lifecycle.records.empty(),
               "lifecycle records parse and at least one was stored");
  check.expect(lifecycle.labels,
               "every lifecycle record is a live_kernel record of this collector, boot and stream "
               "epoch");
  std::optional<MarkedLoss> marked;
  if (export_report_text.has_value()) {
    marked = marked_loss(summary, *export_report_text);
  }
  const MarkedLoss* markers = marked.has_value() ? &*marked : nullptr;
  check_numbering(check, summary, lifecycle.records, std::move(data_sequences), markers);
  check_records(check, lifecycle.records);
  check_reported_loss(check, summary, lifecycle.records, loss);
  check_marked_loss(check, summary, markers, loss);
}

}  // namespace agentforge::sensor::lab::detail
