#include "agentforge/forensics/envelope_builder.hpp"

#include <algorithm>
#include <array>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/ids.hpp"
#include "strict_object.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::SourceRecord;

constexpr std::string_view kSensorPrefix = "sensor.";
constexpr std::string_view kUnknown = "unknown";
constexpr std::size_t kMaxRecords = 100'000;

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

[[nodiscard]] JsonValue member_or_null(const JsonValue* object, std::string_view name) {
  const auto* found = object == nullptr ? nullptr : object->find(name);
  return found == nullptr ? JsonValue() : *found;
}

template <typename T>
[[nodiscard]] JsonValue text_or_null(const std::optional<T>& value) {
  if constexpr (std::is_same_v<T, evidence::Sha256Digest>) {
    return value.has_value() ? JsonValue(value->to_string()) : JsonValue();
  } else {
    return value.has_value() ? JsonValue(*value) : JsonValue();
  }
}

// A view into `object`, which must outlive it. Empty when the member is no text.
[[nodiscard]] std::string_view text_member(const JsonValue& object, std::string_view name) {
  const auto* member = object.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string_view{} : std::string_view(*text);
}
[[nodiscard]] bool states(const JsonValue& object, std::string_view name) {
  const auto* member = object.find(name);
  return member != nullptr && !member->is_null();
}

// What the event says about time, and nothing else (owner decision 2 of 2026-12-21): no invented
// time, never the ingestion time in place of a source time, and a zero bound is no bound.
struct ObservedTime {
  JsonValue time;
  JsonValue bound_ms;
  JsonValue bound_reason = "observed_time_unknown";
};

[[nodiscard]] VaultResult<ObservedTime> observed_time(const JsonValue& event) {
  ObservedTime result;
  if (!states(event, "observed_time_utc")) {
    return VaultResult<ObservedTime>::success(std::move(result));
  }
  const auto time = evidence::parse_utc(text_member(event, "observed_time_utc"));
  if (!time) {
    return vault_fail<ObservedTime>(VaultErrorCode::invalid_argument, "observed_time_utc");
  }
  result.time = evidence::format_utc(time.value());
  result.bound_reason = "source_states_no_uncertainty";
  if (states(event, "time_uncertainty_ns")) {
    const auto nanoseconds = evidence::parse_decimal_u64(text_member(event, "time_uncertainty_ns"));
    if (!nanoseconds) {
      return vault_fail<ObservedTime>(VaultErrorCode::invalid_argument, "time_uncertainty_ns");
    }
    if (const auto milliseconds = evidence::uncertainty_ms_from_ns(nanoseconds.value());
        milliseconds.has_value()) {
      result.bound_ms = static_cast<std::int64_t>(*milliseconds);
      result.bound_reason = JsonValue();
    }
  }
  return VaultResult<ObservedTime>::success(std::move(result));
}

// Which clock the source's times come from. ForgeSensor stamps a kernel event with the monotonic
// clock and derives the wall-clock time from it; it says so with source_kind. Another source says
// nothing the vault can read, and the answer is then unknown.
[[nodiscard]] std::string_view clock_source(const SourceRecord& record) {
  const auto kind = text_member(record.event, "source_kind");
  if (kind == "synthetic_fixture") {
    return kind;
  }
  const bool hook_event =
      record.event_type.starts_with(kSensorPrefix) && record.event_type != "sensor.lifecycle";
  return kind == "live_kernel" && hook_event ? "kernel_monotonic" : kUnknown;
}

// The workload a sensor event states, in the envelope's members. Null when it states none.
[[nodiscard]] JsonValue workload_of(const JsonValue& event) {
  const auto* process = event.find("process");
  const auto* workload = event.find("workload");
  if (process == nullptr || process->is_null()) {
    return {};
  }
  return JsonValue::object({{"type", member_or_null(workload, "workload_class")},
                            {"id", member_or_null(workload, "id")},
                            {"cgroup_id", member_or_null(&event, "cgroup_id")},
                            {"container_id", member_or_null(workload, "container_id")},
                            {"pid", member_or_null(process, "pid")},
                            {"process_start_time", member_or_null(process, "start_time_ns")},
                            {"uid", member_or_null(process, "uid")}});
}

// Source-asserted members that a source other than the sensor states under the envelope's names.
constexpr std::array<std::string_view, 16> kStatedByName{
    "actor",       "workload",      "session_id", "task_id",
    "run_id",      "step_id",       "attempt_id", "tool_call_id",
    "trace_id",    "span_id",       "coverage",   "policy_decision_id",
    "approval_id", "resource_refs", "errors",     "identity_resolution_method"};

struct Stated {
  JsonValue workload;
  JsonValue resolution = kUnknown;
};

[[nodiscard]] Stated sensor_statement(const JsonValue& event) {
  Stated stated{.workload = workload_of(event), .resolution = kUnknown};
  const auto* workload = event.find("workload");
  if (auto method = member_or_null(workload, "resolution_method"); !method.is_null()) {
    stated.resolution = std::move(method);
  }
  return stated;
}

}  // namespace

VaultResult<JsonValue> build_envelope(const BatchFacts& facts, const SourceRecord& record,
                                      const evidence::Sha256Digest& hash,
                                      std::string_view evidence_id, std::uint64_t leaf_index) {
  const auto& event = record.event;
  const bool sensor = record.event_type.starts_with(kSensorPrefix);
  auto observed = observed_time(event);
  if (!observed) {
    return pass_on<JsonValue>(observed.error());
  }
  const auto* manifest = facts.manifest.has_value() ? &facts.manifest->manifest : nullptr;
  // An unsigned batch does not name its kind of source. Only the sensor sends any, or a fixture.
  std::string source_type = "forge_sensor";
  if (manifest != nullptr) {
    source_type = manifest->source_type;
  } else if (text_member(event, "source_kind") == "synthetic_fixture") {
    source_type = "synthetic_fixture";
  }
  auto stated = sensor ? sensor_statement(event) : Stated{};
  auto redaction = member_or_null(&event, "redaction_policy_version");
  JsonValue envelope = JsonValue::object({
      {"schema_version", "1.0"},
      {"evidence_id", evidence_id},
      {"tenant_id", facts.tenant_id},
      {"source_id", record.ordering.source_id},
      {"source_type", source_type},
      {"collector_id", facts.collector_id},
      {"collector_version",
       manifest == nullptr ? JsonValue() : text_or_null(manifest->collector_version)},
      {"collector_binary_digest",
       manifest == nullptr ? JsonValue() : text_or_null(manifest->collector_binary_digest)},
      {"event_type", record.event_type},
      {"source_sequence", evidence::to_decimal(record.ordering.source_sequence)},
      {"boot_id", text_or_null(record.ordering.boot_id)},
      {"stream_epoch", evidence::to_decimal(record.ordering.stream_epoch)},
      {"predecessor_hash", text_or_null(record.predecessor_hash)},
      {"checkpoint_ref", nullptr},
      {"event_time_utc", nullptr},
      {"observed_time_utc", std::move(observed.value().time)},
      {"ingest_time_utc", evidence::format_utc(facts.ingest_time)},
      {"monotonic_time_ns", member_or_null(&event, "monotonic_ns")},
      {"clock_source", clock_source(record)},
      {"clock_sync_state", kUnknown},
      {"time_uncertainty_ms", nullptr},
      {"time_uncertainty_reason", "event_time_unknown"},
      {"observed_time_uncertainty_ms", std::move(observed.value().bound_ms)},
      {"observed_time_uncertainty_reason", std::move(observed.value().bound_reason)},
      {"actor", nullptr},
      {"workload", std::move(stated.workload)},
      {"identity_resolution_method", std::move(stated.resolution)},
      {"session_id", nullptr},
      {"task_id", nullptr},
      {"run_id", nullptr},
      {"step_id", nullptr},
      {"attempt_id", nullptr},
      {"tool_call_id", nullptr},
      {"trace_id", nullptr},
      {"span_id", nullptr},
      {"policy_decision_id", nullptr},
      {"approval_id", nullptr},
      {"resource_refs", nullptr},
      // SRS section 12 puts evidence objects in class C3, and no source states a lower one.
      {"payload_classification", "c3"},
      {"metadata", event},
      {"redaction_policy_version",
       redaction.if_string() == nullptr ? JsonValue("none") : std::move(redaction)},
      {"raw_object_ref", nullptr},
      {"derived_from", nullptr},
      {"transformation", nullptr},
      {"content_hash", hash.to_string()},
      {"signature", nullptr},
      {"signed_batch_ref", manifest == nullptr ? JsonValue() : JsonValue(facts.batch_id)},
      {"signed_batch_leaf_index",
       manifest == nullptr ? JsonValue() : JsonValue(evidence::to_decimal(leaf_index))},
      {"ingest_authentication", facts.ingest_authentication},
      {"source_authenticity", manifest == nullptr ? "unverified" : "batch_signature_verified"},
      // Without a signature nobody but the submitting process says that the source saw it.
      {"provenance_confidence", manifest == nullptr ? "unknown" : "observed"},
      {"coverage", nullptr},
      {"errors", nullptr},
  });
  if (!sensor) {
    for (const auto name : kStatedByName) {
      if (const auto* value = event.find(name); value != nullptr) {
        envelope.set(name, *value);
      }
    }
  }
  return VaultResult<JsonValue>::success(std::move(envelope));
}

namespace {

[[nodiscard]] VaultResult<void> add_line(std::string& text, const JsonValue& value) {
  const auto line = evidence::canonicalize(value);
  if (!line) {
    return VaultResult<void>::failure(
        vault_error(VaultErrorCode::internal_error, "derived record", line.error()));
  }
  text.append(line.value()).push_back('\n');
  return VaultResult<void>::success();
}

}  // namespace

VaultResult<std::string> encode_derived_batch(const DerivedBatch& batch) {
  std::string text;
  for (const auto& record : batch.records) {
    if (auto added = add_line(text, JsonValue::object({{"envelope", record.envelope},
                                                       {"record_salt", record.record_salt}}));
        !added) {
      return pass_on<std::string>(added.error());
    }
  }
  const auto closing = JsonValue::object(
      {{"batch_id", batch.batch_id},
       {"envelope_builder_version", evidence::to_decimal(kEnvelopeBuilderVersion)},
       {"signed_manifest", batch.manifest.has_value()
                               ? evidence::signed_manifest_to_json(*batch.manifest)
                               : JsonValue()}});
  if (auto added = add_line(text, closing); !added) {
    return pass_on<std::string>(added.error());
  }
  return VaultResult<std::string>::success(std::move(text));
}

VaultResult<DerivedBatch> decode_derived_batch(std::string_view bytes) {
  constexpr auto kCorrupt = VaultErrorCode::log_corrupt;
  DerivedBatch batch;
  bool closed = false;
  while (!bytes.empty()) {
    const auto end = bytes.find('\n');
    if (end == std::string_view::npos || closed || batch.records.size() > kMaxRecords) {
      return vault_fail<DerivedBatch>(kCorrupt, "a derived object does not end as one");
    }
    const auto value = evidence::parse_json(bytes.substr(0, end));
    if (!value) {
      return VaultResult<DerivedBatch>::failure(
          vault_error(kCorrupt, "a derived object", value.error()));
    }
    bytes.remove_prefix(end + 1);
    closed = value.value().find("envelope") == nullptr;
    if (!closed) {
      detail::StrictObject line(value.value(), "derived record", kCorrupt,
                                {"envelope", "record_salt"});
      StoredRecord record{.envelope = line.member("envelope"),
                          .record_salt = line.string("record_salt")};
      if (!line.ok()) {
        return line.failure<DerivedBatch>();
      }
      batch.records.push_back(std::move(record));
      continue;
    }
    detail::StrictObject line(value.value(), "end of a derived object", kCorrupt,
                              {"batch_id", "envelope_builder_version", "signed_manifest"});
    batch.batch_id = line.string("batch_id");
    static_cast<void>(line.decimal("envelope_builder_version"));
    if (const auto& stated = line.member("signed_manifest"); line.ok() && !stated.is_null()) {
      auto manifest = evidence::decode_signed_manifest(stated);
      if (!manifest) {
        line.problem("signed_manifest is not a manifest");
      } else {
        batch.manifest = std::move(manifest).value();
      }
    }
    if (!line.ok()) {
      return line.failure<DerivedBatch>();
    }
  }
  return closed ? VaultResult<DerivedBatch>::success(std::move(batch))
                : vault_fail<DerivedBatch>(kCorrupt, "a derived object without its last line");
}

VaultResult<SourceRecord> source_record_of(const StoredRecord& stored) {
  const auto& envelope = stored.envelope;
  const auto value = JsonValue::object(
      {{"record_version", "1"},
       {"ordering",
        JsonValue::object({{"source_id", member_or_null(&envelope, "source_id")},
                           {"stream_epoch", member_or_null(&envelope, "stream_epoch")},
                           {"source_sequence", member_or_null(&envelope, "source_sequence")},
                           {"boot_id", member_or_null(&envelope, "boot_id")}})},
       {"salt", stored.record_salt},
       {"predecessor_hash", member_or_null(&envelope, "predecessor_hash")},
       {"event_type", member_or_null(&envelope, "event_type")},
       {"event", member_or_null(&envelope, "metadata")}});
  auto record = evidence::decode_source_record(value);
  if (!record) {
    return VaultResult<SourceRecord>::failure(
        vault_error(VaultErrorCode::log_corrupt, "a stored record", record.error()));
  }
  return VaultResult<SourceRecord>::success(std::move(record).value());
}

}  // namespace agentforge::forensics
