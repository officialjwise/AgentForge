#include "derivation.hpp"

#include <algorithm>
#include <array>
#include <optional>
#include <utility>

#include "agentforge/evidence/encoding.hpp"
#include "json_reading.hpp"

namespace agentforge::forensics::verifier {
namespace {

using evidence::JsonValue;

/// Object members compare in any order: canonical JSON has only one.
[[nodiscard]] bool same(const JsonValue& left, const JsonValue& right) {
  const auto* left_object = left.if_object();
  const auto* right_object = right.if_object();
  if (left_object != nullptr && right_object != nullptr) {
    return left_object->size() == right_object->size() &&
           std::ranges::all_of(*left_object, [&right](const evidence::JsonMember& member) {
             const auto* other = right.find(member.name);
             return other != nullptr && same(member.value, *other);
           });
  }
  const auto* left_array = left.if_array();
  const auto* right_array = right.if_array();
  if (left_array != nullptr && right_array != nullptr) {
    return std::ranges::equal(*left_array, *right_array, same);
  }
  return left == right;
}

/// The member at the end of a path, or null: what is absent is unknown.
template <typename... Names>
[[nodiscard]] JsonValue at(const JsonValue& value, Names... names) {
  const auto* found = &value;
  for (const std::string_view name : std::array<std::string_view, sizeof...(names)>{names...}) {
    found = found->find(name);
    if (found == nullptr) {
      return {};
    }
  }
  return *found;
}

[[nodiscard]] JsonValue text_or(JsonValue value, std::string_view otherwise) {
  return value.if_string() == nullptr ? JsonValue(otherwise) : std::move(value);
}

/// The signed event's own statement about time. Version 1 of the rules never states an event time:
/// no source says that its time is that of the event and not of its observation.
struct ExpectedTimes {
  JsonValue observed;
  JsonValue bound_ms;
  JsonValue reason = "observed_time_unknown";
};
[[nodiscard]] ExpectedTimes expected_times(const JsonValue& event) {
  constexpr std::uint64_t kNanosecondsPerMillisecond = 1'000'000;
  const auto observed = time_of(event, "observed_time_utc");
  if (!observed.has_value()) {
    return {};
  }
  ExpectedTimes times{.observed = evidence::format_utc(*observed),
                      .bound_ms = {},
                      .reason = "source_states_no_uncertainty"};
  // Rounded up, so that a bound never gets narrower. Zero is no bound.
  if (const auto bound = decimal_of(event, "time_uncertainty_ns").value_or(0); bound > 0) {
    times.bound_ms = static_cast<std::int64_t>(((bound - 1) / kNanosecondsPerMillisecond) + 1);
    times.reason = {};
  }
  return times;
}

struct Expected {
  std::string_view member;
  JsonValue value;
};

/// The first member that is not as expected.
template <typename Range>
[[nodiscard]] std::string first_difference(const JsonValue& envelope, const Range& expected) {
  for (const auto& [member, value] : expected) {
    const auto* stated = envelope.find(member);
    if (stated == nullptr || !same(*stated, value)) {
      return std::string(member);
    }
  }
  return "";
}

/// A hook stamps the kernel's monotonic clock. Everything else says nothing about its clock.
[[nodiscard]] std::string_view expected_clock(const evidence::SourceRecord& record) {
  const auto kind = text_of(record.event, "source_kind");
  if (kind == "synthetic_fixture") {
    return "synthetic_fixture";
  }
  const auto& type = record.event_type;
  const bool from_a_hook = type.starts_with("sensor.") && type != "sensor.lifecycle";
  return from_a_hook && kind == "live_kernel" ? "kernel_monotonic" : "unknown";
}

[[nodiscard]] JsonValue expected_workload(const JsonValue& event) {
  if (at(event, "process").is_null()) {
    return {};
  }
  return JsonValue::object({{"type", at(event, "workload", "workload_class")},
                            {"id", at(event, "workload", "id")},
                            {"cgroup_id", at(event, "cgroup_id")},
                            {"container_id", at(event, "workload", "container_id")},
                            {"pid", at(event, "process", "pid")},
                            {"process_start_time", at(event, "process", "start_time_ns")},
                            {"uid", at(event, "process", "uid")}});
}

constexpr std::array<std::string_view, 16> kStatedByOthers{
    "actor",        "approval_id", "attempt_id",    "coverage",
    "errors",       "run_id",      "resource_refs", "identity_resolution_method",
    "session_id",   "span_id",     "step_id",       "policy_decision_id",
    "tool_call_id", "task_id",     "trace_id",      "workload"};

[[nodiscard]] JsonValue digest_or_null(const std::optional<evidence::Sha256Digest>& digest) {
  return digest.has_value() ? JsonValue(digest->to_string()) : JsonValue();
}
[[nodiscard]] JsonValue text_or_null(const std::optional<std::string>& text) {
  return text.has_value() ? JsonValue(*text) : JsonValue();
}

}  // namespace

std::string derive_problem(const JsonValue& envelope, const evidence::SourceRecord& record) {
  const auto& event = record.event;
  auto times = expected_times(event);
  // The same for every source and type of event.
  const std::array<Expected, 15> always{{
      {.member = "event_time_utc", .value = {}},
      {.member = "time_uncertainty_ms", .value = {}},
      {.member = "time_uncertainty_reason", .value = "event_time_unknown"},
      {.member = "observed_time_utc", .value = std::move(times.observed)},
      {.member = "observed_time_uncertainty_ms", .value = std::move(times.bound_ms)},
      {.member = "observed_time_uncertainty_reason", .value = std::move(times.reason)},
      {.member = "monotonic_time_ns", .value = at(event, "monotonic_ns")},
      {.member = "checkpoint_ref", .value = {}},
      {.member = "clock_source", .value = expected_clock(record)},
      {.member = "clock_sync_state", .value = "unknown"},
      {.member = "derived_from", .value = {}},
      {.member = "payload_classification", .value = "c3"},
      {.member = "raw_object_ref", .value = {}},
      {.member = "redaction_policy_version",
       .value = text_or(at(event, "redaction_policy_version"), "none")},
      {.member = "transformation", .value = {}},
  }};
  if (auto difference = first_difference(envelope, always); !difference.empty()) {
    return difference;
  }
  const bool is_sensor = record.event_type.starts_with("sensor.");
  for (const auto name : kStatedByOthers) {
    JsonValue value = is_sensor ? JsonValue() : at(event, name);
    if (is_sensor && name == "workload") {
      value = expected_workload(event);
    } else if (name == "identity_resolution_method") {
      // A sensor states it with the workload.
      value = is_sensor ? at(event, "workload", "resolution_method") : at(event, name);
      value = value.is_null() ? JsonValue("unknown") : std::move(value);
    }
    if (auto difference = first_difference(
            envelope, std::array<Expected, 1>{{{.member = name, .value = std::move(value)}}});
        !difference.empty()) {
      return difference;
    }
  }
  return "";
}

std::string batch_problem(const JsonValue& envelope, const evidence::BatchManifest& manifest,
                          std::uint64_t leaf_index) {
  const std::array<Expected, 12> expected{{
      {.member = "source_id", .value = manifest.source_id},
      {.member = "source_type", .value = manifest.source_type},
      {.member = "collector_id", .value = text_or_null(manifest.collector_id)},
      {.member = "collector_version", .value = text_or_null(manifest.collector_version)},
      {.member = "collector_binary_digest",
       .value = digest_or_null(manifest.collector_binary_digest)},
      {.member = "boot_id", .value = text_or_null(manifest.boot_id)},
      {.member = "stream_epoch", .value = evidence::to_decimal(manifest.stream_epoch)},
      {.member = "signed_batch_ref", .value = manifest.batch_id},
      {.member = "signed_batch_leaf_index", .value = evidence::to_decimal(leaf_index)},
      {.member = "signature", .value = {}},
      {.member = "source_authenticity", .value = "batch_signature_verified"},
      {.member = "provenance_confidence", .value = "observed"},
  }};
  if (auto difference = first_difference(envelope, expected); !difference.empty()) {
    return difference;
  }
  const auto sequence = decimal_of(envelope, "source_sequence").value_or(0);
  if (sequence < manifest.first_sequence || sequence > manifest.last_sequence) {
    return "source_sequence";
  }
  // Without a hole in the batch, the place of a record gives its number.
  const auto count = static_cast<std::uint64_t>(manifest.record_count);
  const bool is_dense = manifest.last_sequence - manifest.first_sequence + 1 == count;
  return is_dense && sequence != manifest.first_sequence + leaf_index ? "source_sequence" : "";
}

}  // namespace agentforge::forensics::verifier
