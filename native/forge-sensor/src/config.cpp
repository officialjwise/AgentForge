#include "agentforge/sensor/config.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <ios>
#include <limits>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "strict_json.hpp"

namespace agentforge::sensor {

std::string_view to_string(ConfigErrorCode code) noexcept {
  const auto index = static_cast<std::size_t>(code);
  return index < kConfigErrorCodeNames.size() ? kConfigErrorCodeNames[index]
                                              : std::string_view{"internal_error"};
}

namespace {

using Json = nlohmann::json;

constexpr std::array<std::string_view, 10> kTopLevelKeysV10{
    "schema", "schema_version", "config_version", "collector_id", "profile",
    "source", "queue",          "pipeline",       "scope",        "workloads"};
// 1.1 (Phase 1C) adds two optional sections.
constexpr std::array<std::string_view, 12> kTopLevelKeysV11{
    "schema", "schema_version", "config_version", "collector_id", "profile",    "source",
    "queue",  "pipeline",       "scope",          "workloads",    "collection", "redaction_policy"};
// 1.3 (Phase 1D) adds the delivery output: two optional sections, both or neither.
constexpr std::array<std::string_view, 14> kTopLevelKeysV13{
    "schema", "schema_version", "config_version", "collector_id", "profile",    "source",
    "queue",  "pipeline",       "scope",          "workloads",    "collection", "redaction_policy",
    "spool",  "delivery"};
constexpr std::array<std::string_view, 7> kSpoolKeys{
    "directory", "budget_bytes",     "segment_bytes",       "max_payload_bytes",
    "sync_mode", "sync_interval_ms", "max_quarantine_bytes"};
constexpr std::array<std::string_view, 1> kSpoolRequiredKeys{"directory"};
constexpr std::array<std::string_view, 16> kDeliveryKeys{"host",
                                                         "port",
                                                         "server_name",
                                                         "ca_file",
                                                         "cert_file",
                                                         "key_file",
                                                         "batch_max_events",
                                                         "batch_max_bytes",
                                                         "batch_max_delay_ms",
                                                         "in_flight_window",
                                                         "backoff_base_ms",
                                                         "backoff_factor",
                                                         "backoff_cap_ms",
                                                         "connect_timeout_ms",
                                                         "handshake_timeout_ms",
                                                         "heartbeat_interval_ms"};
constexpr std::array<std::string_view, 6> kDeliveryRequiredKeys{
    "host", "port", "server_name", "ca_file", "cert_file", "key_file"};
// Paths of the 1.3 sections (state directory, certificate and key files): at most PATH_MAX.
constexpr std::size_t kMaxConfigPathBytes = 4096;
// Smallest margins the spool needs between its bounds: a segment holds a header (at most 206
// bytes) and the largest record (payload plus 124 bytes); the budget holds a segment, two
// loss-marker slots (at most 330 bytes each), rounded up to 8192, and the terminal reserve of
// the run's final records (16384, DC-SEN-036; delivery::kTerminalReserveBytes). Rounded up, so
// that a configuration that passes here never fails the spool's own check.
constexpr std::uint64_t kSegmentMarginBytes = 4096;
constexpr std::uint64_t kBudgetMarginBytes = 8192 + 16384;
constexpr std::uint64_t kMaxSpoolSegmentBytes = std::uint64_t{64} * 1024 * 1024;
constexpr std::uint64_t kMaxSpoolPayloadBytes = std::uint64_t{16} * 1024 * 1024;
constexpr std::uint64_t kMaxSpoolBudgetBytes = std::uint64_t{1} << 40U;
constexpr std::uint64_t kMaxQuarantineBytes = std::uint64_t{1024} * 1024 * 1024;
constexpr std::uint64_t kMinBatchBytes = 4096;
constexpr std::uint64_t kMaxBatchBytes = (std::uint64_t{1} << 20U) - 1;
constexpr std::uint64_t kMaxBatchEvents = 100'000;
constexpr std::uint64_t kMaxBackoffMs = std::uint64_t{24} * 60 * 60 * 1000;
constexpr std::array<std::string_view, 3> kCollectionKeys{"file", "network", "file_open_mode"};
constexpr std::array<std::string_view, 5> kPolicyKeys{"schema", "schema_version", "policy_version",
                                                      "rules", "default_action"};
constexpr std::array<std::string_view, 2> kRuleKeys{"prefix", "action"};
constexpr std::array<std::string_view, 6> kRequiredTopLevelKeys{
    "schema", "schema_version", "config_version", "collector_id", "profile", "source"};
constexpr std::array<std::string_view, 1> kSourceKeys{"kind"};
constexpr std::array<std::string_view, 3> kQueueKeys{"capacity", "overflow_policy",
                                                     "block_timeout_ms"};
constexpr std::array<std::string_view, 6> kPipelineKeys{
    "poll_batch",        "poll_timeout_ms",    "sink_batch",
    "drain_deadline_ms", "health_interval_ms", "initial_stream_epoch"};
// 1.2 (Phase 1D) adds two optional pipeline keys.
constexpr std::array<std::string_view, 8> kPipelineKeysV12{
    "poll_batch",         "poll_timeout_ms",      "sink_batch",       "drain_deadline_ms",
    "health_interval_ms", "initial_stream_epoch", "lifecycle_events", "heartbeat_interval_ms"};
constexpr std::array<std::string_view, 1> kScopeKeys{"cgroup_allowlist"};
constexpr std::array<std::string_view, 3> kWorkloadKeys{"cgroup_id", "workload_id", "synthetic"};
// 1.2: the workload registry (contract workload-registry.v1); cgroup_id becomes optional when
// cgroup_path is given.
constexpr std::array<std::string_view, 7> kWorkloadKeysV12{
    "cgroup_id",   "workload_id",  "synthetic", "workload_class",
    "cgroup_path", "workspace_id", "run_id"};
constexpr std::array<std::string_view, 2> kWorkloadRequiredKeysV12{"workload_id", "synthetic"};
constexpr std::size_t kMaxCgroupPathBytes = 1024;

// An absolute path: "/" followed by segments, no empty, "." or ".." segment, no control
// character, at most `max_bytes` bytes. The root "/" itself is not accepted.
bool is_normalized_absolute_path(std::string_view path, std::size_t max_bytes) {
  if (path.size() < 2 || path.size() > max_bytes || path.front() != '/' || path.back() == '/') {
    return false;
  }
  if (std::any_of(path.begin(), path.end(), [](char character) {
        const auto byte = static_cast<unsigned char>(character);
        return byte < 0x20U || byte == 0x7FU;
      })) {
    return false;
  }
  std::size_t start = 1;
  while (start <= path.size()) {
    const std::size_t end = std::min(path.find('/', start), path.size());
    const std::string_view segment = path.substr(start, end - start);
    if (segment.empty() || segment == "." || segment == "..") {
      return false;
    }
    start = end + 1;
  }
  return true;
}

// A cgroup v2 path relative to the cgroup root, at most 1024 bytes. The root "/" itself is not a
// workload.
bool is_cgroup_path(std::string_view path) {
  return is_normalized_absolute_path(path, kMaxCgroupPathBytes);
}

// A host name or IP address literal as the delivery section names a receiver: 1 to 253
// characters of [A-Za-z0-9.:-], not starting or ending with '.' or '-'. The TLS layer verifies
// the name; this check only keeps malformed text out of the configuration.
bool is_host_name(std::string_view text) noexcept {
  constexpr std::size_t kMaxHostBytes = 253;
  if (text.empty() || text.size() > kMaxHostBytes || text.front() == '.' || text.front() == '-' ||
      text.back() == '.' || text.back() == '-') {
    return false;
  }
  return std::all_of(text.begin(), text.end(), [](char character) {
    return (character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z') ||
           (character >= '0' && character <= '9') || character == '.' || character == ':' ||
           character == '-';
  });
}

bool is_identifier(std::string_view text) noexcept {
  return !text.empty() && text.size() <= 128 &&
         std::all_of(text.begin(), text.end(), [](char character) {
           return (character >= 'A' && character <= 'Z') ||
                  (character >= 'a' && character <= 'z') ||
                  (character >= '0' && character <= '9') || character == '.' || character == '_' ||
                  character == '-';
         });
}

// Canonical decimal text of an unsigned 64-bit value (no sign, no leading zero).
std::optional<std::uint64_t> parse_decimal_u64(std::string_view text) noexcept {
  if (text.empty() || text.size() > 20 || (text.size() > 1 && text.front() == '0')) {
    return std::nullopt;
  }
  std::uint64_t value = 0;
  for (const char character : text) {
    if (character < '0' || character > '9') {
      return std::nullopt;
    }
    const auto digit = static_cast<std::uint64_t>(character - '0');
    if (value > (std::numeric_limits<std::uint64_t>::max() - digit) / 10) {
      return std::nullopt;
    }
    value = (value * 10) + digit;
  }
  return value;
}

std::string index_path(std::string_view prefix, std::size_t index) {
  return std::string(prefix) + "[" + std::to_string(index) + "]";
}

std::string join(std::string_view prefix, std::string_view name) {
  return prefix.empty() ? std::string(name) : std::string(prefix) + "." + std::string(name);
}

class Validator {
 public:
  explicit Validator(std::vector<ConfigError>& errors) : errors_(errors) {}

  void add(std::string path, ConfigErrorCode code, std::string message) {
    errors_.get().push_back(ConfigError{std::move(path), code, std::move(message)});
  }

  // Unknown keys are errors; missing required keys are errors.
  void check_keys(const Json& object, std::string_view prefix,
                  std::span<const std::string_view> known,
                  std::span<const std::string_view> required) {
    for (const auto& item : object.items()) {
      if (std::find(known.begin(), known.end(), item.key()) == known.end()) {
        add(join(prefix, item.key()), ConfigErrorCode::unknown_key, "unknown key");
      }
    }
    for (const auto name : required) {
      if (!object.contains(name)) {
        add(join(prefix, name), ConfigErrorCode::missing_key, "required key is missing");
      }
    }
  }

  const Json* object_member(const Json& parent, std::string_view name, std::string_view prefix) {
    const auto found = parent.find(name);
    if (found == parent.end()) {
      return nullptr;
    }
    if (!found->is_object()) {
      add(join(prefix, name), ConfigErrorCode::invalid_type, "expected an object");
      return nullptr;
    }
    return &*found;
  }

  std::optional<std::string> string_member(const Json& parent, std::string_view name,
                                           std::string_view prefix) {
    const auto found = parent.find(name);
    if (found == parent.end()) {
      return std::nullopt;
    }
    const auto* text = found->get_ptr<const Json::string_t*>();
    if (text == nullptr) {
      add(join(prefix, name), ConfigErrorCode::invalid_type, "expected a string");
      return std::nullopt;
    }
    return *text;
  }

  std::optional<std::string> identifier_member(const Json& parent, std::string_view name,
                                               std::string_view prefix) {
    auto text = string_member(parent, name, prefix);
    if (text.has_value() && !is_identifier(*text)) {
      add(join(prefix, name), ConfigErrorCode::invalid_value,
          "expected 1 to 128 characters of [A-Za-z0-9._-]");
      return std::nullopt;
    }
    return text;
  }

  // A JSON integer in [min, max]; fractions and other types are errors.
  std::optional<std::uint64_t> integer_member(const Json& parent, std::string_view name,
                                              std::string_view prefix, std::uint64_t min,
                                              std::uint64_t max) {
    const auto found = parent.find(name);
    if (found == parent.end()) {
      return std::nullopt;
    }
    const std::string path = join(prefix, name);
    if (const auto* value = found->get_ptr<const Json::number_unsigned_t*>()) {
      if (*value < min || *value > max) {
        add(path, ConfigErrorCode::out_of_range,
            "must be " + std::to_string(min) + " to " + std::to_string(max));
        return std::nullopt;
      }
      return *value;
    }
    if (found->is_number_integer()) {
      add(path, ConfigErrorCode::out_of_range, "must not be negative");
      return std::nullopt;
    }
    add(path, ConfigErrorCode::invalid_type, "expected an integer");
    return std::nullopt;
  }

  std::optional<std::uint64_t> decimal_value(const Json& value, const std::string& path) {
    const auto* text = value.get_ptr<const Json::string_t*>();
    if (text == nullptr) {
      add(path, ConfigErrorCode::invalid_type, "expected a decimal string");
      return std::nullopt;
    }
    const auto parsed = parse_decimal_u64(*text);
    if (!parsed.has_value()) {
      add(path, ConfigErrorCode::invalid_value,
          "expected a canonical decimal unsigned 64-bit integer");
    }
    return parsed;
  }

 private:
  std::reference_wrapper<std::vector<ConfigError>> errors_;
};

void read_queue(Validator& check, const Json& root, QueueConfig& queue) {
  const Json* section = check.object_member(root, "queue", "");
  if (section == nullptr) {
    return;
  }
  check.check_keys(*section, "queue", kQueueKeys, {});
  if (const auto value =
          check.integer_member(*section, "capacity", "queue", 1, BoundedQueue<int>::kMaxCapacity)) {
    queue.capacity = static_cast<std::size_t>(*value);
  }
  if (const auto text = check.string_member(*section, "overflow_policy", "queue")) {
    if (const auto policy = parse_overflow_policy(*text)) {
      queue.overflow_policy = *policy;
    } else {
      check.add("queue.overflow_policy", ConfigErrorCode::invalid_value,
                "expected drop_newest, drop_oldest or block_with_timeout");
    }
  }
  if (const auto value = check.integer_member(*section, "block_timeout_ms", "queue", 1, 10'000)) {
    queue.block_timeout = std::chrono::milliseconds{static_cast<std::int64_t>(*value)};
  }
}

void read_pipeline(Validator& check, const Json& root, PipelineConfig& pipeline, int minor) {
  const Json* section = check.object_member(root, "pipeline", "");
  if (section == nullptr) {
    return;
  }
  check.check_keys(*section, "pipeline",
                   minor >= 2 ? std::span<const std::string_view>(kPipelineKeysV12)
                              : std::span<const std::string_view>(kPipelineKeys),
                   {});
  if (minor >= 2) {
    if (const auto found = section->find("lifecycle_events"); found != section->end()) {
      if (found->is_boolean()) {
        pipeline.lifecycle_events = found->get<bool>();
      } else {
        check.add("pipeline.lifecycle_events", ConfigErrorCode::invalid_type, "expected a boolean");
      }
    }
    if (const auto value =
            check.integer_member(*section, "heartbeat_interval_ms", "pipeline", 1'000, 60'000)) {
      pipeline.heartbeat_interval = std::chrono::milliseconds{static_cast<std::int64_t>(*value)};
    }
  }
  if (const auto value = check.integer_member(*section, "poll_batch", "pipeline", 1, 1024)) {
    pipeline.poll_batch = static_cast<std::size_t>(*value);
  }
  if (const auto value = check.integer_member(*section, "poll_timeout_ms", "pipeline", 1, 1000)) {
    pipeline.poll_timeout = std::chrono::milliseconds{static_cast<std::int64_t>(*value)};
  }
  if (const auto value = check.integer_member(*section, "sink_batch", "pipeline", 1, 4096)) {
    pipeline.sink_batch = static_cast<std::size_t>(*value);
  }
  if (const auto value =
          check.integer_member(*section, "drain_deadline_ms", "pipeline", 0, 60'000)) {
    pipeline.drain_deadline = std::chrono::milliseconds{static_cast<std::int64_t>(*value)};
  }
  if (const auto value =
          check.integer_member(*section, "health_interval_ms", "pipeline", 100, 3'600'000)) {
    pipeline.health_interval = std::chrono::milliseconds{static_cast<std::int64_t>(*value)};
  }
  if (const auto found = section->find("initial_stream_epoch"); found != section->end()) {
    if (const auto value = check.decimal_value(*found, "pipeline.initial_stream_epoch")) {
      if (*value == 0) {
        check.add("pipeline.initial_stream_epoch", ConfigErrorCode::out_of_range,
                  "stream epochs start at 1");
      } else {
        pipeline.initial_stream_epoch = *value;
      }
    }
  }
}

void read_scope(Validator& check, const Json& root, SensorConfig& config) {
  const Json* section = check.object_member(root, "scope", "");
  if (section == nullptr) {
    return;
  }
  check.check_keys(*section, "scope", kScopeKeys, kScopeKeys);
  const auto found = section->find("cgroup_allowlist");
  if (found == section->end()) {
    return;
  }
  if (!found->is_array()) {
    check.add("scope.cgroup_allowlist", ConfigErrorCode::invalid_type, "expected an array");
    return;
  }
  if (found->empty() || found->size() > kMaxAllowlistEntries) {
    check.add("scope.cgroup_allowlist", ConfigErrorCode::out_of_range,
              "must list 1 to 1024 cgroup IDs; omit scope for no restriction");
    return;
  }
  std::vector<CgroupId> allowlist;
  std::set<std::uint64_t> seen;
  for (std::size_t index = 0; index < found->size(); ++index) {
    const std::string path = index_path("scope.cgroup_allowlist", index);
    const auto value = check.decimal_value((*found)[index], path);
    if (!value.has_value()) {
      continue;
    }
    if (*value == 0) {
      check.add(path, ConfigErrorCode::invalid_value, "cgroup ID 0 is not valid");
    } else if (!seen.insert(*value).second) {
      check.add(path, ConfigErrorCode::invalid_value, "duplicate cgroup ID");
    } else {
      allowlist.push_back(CgroupId{*value});
    }
  }
  config.cgroup_allowlist = std::move(allowlist);
}

// The 1.2 registry keys of one entry; false when one of them is invalid.
bool read_registry_keys(Validator& check, const Json& entry, const std::string& path,
                        std::set<std::string>& seen_paths, WorkloadMapping& mapping) {
  bool valid = true;
  if (!entry.contains("cgroup_id") && !entry.contains("cgroup_path")) {
    check.add(join(path, "cgroup_id"), ConfigErrorCode::missing_key,
              "an entry needs cgroup_id or cgroup_path");
    valid = false;
  }
  if (const auto text = check.string_member(entry, "workload_class", path)) {
    if (auto parsed = parse_workload_class(*text)) {
      mapping.workload_class = parsed;
    } else {
      check.add(join(path, "workload_class"), ConfigErrorCode::invalid_value,
                "expected build_test, deployed or synthetic_test");
      valid = false;
    }
  } else if (entry.contains("workload_class")) {
    valid = false;
  }
  if (auto text = check.string_member(entry, "cgroup_path", path)) {
    if (!is_cgroup_path(*text)) {
      check.add(join(path, "cgroup_path"), ConfigErrorCode::invalid_value,
                "expected an absolute cgroup path without empty, '.' or '..' segments");
      valid = false;
    } else if (!seen_paths.insert(*text).second) {
      check.add(join(path, "cgroup_path"), ConfigErrorCode::invalid_value,
                "cgroup path mapped twice");
      valid = false;
    } else {
      mapping.cgroup_path = std::move(*text);
    }
  } else if (entry.contains("cgroup_path")) {
    valid = false;
  }
  for (const auto& [name, target] :
       {std::pair<std::string_view, std::optional<std::string>*>{"workspace_id",
                                                                 &mapping.workspace_id},
        std::pair<std::string_view, std::optional<std::string>*>{"run_id", &mapping.run_id}}) {
    if (auto value = check.identifier_member(entry, name, path)) {
      *target = std::move(*value);
    } else if (entry.contains(name)) {
      valid = false;
    }
  }
  return valid;
}

// One workloads[] entry; nullopt (with errors recorded) when it is not a valid mapping.
std::optional<WorkloadMapping> read_workload(Validator& check, const Json& entry,
                                             const std::string& path, int minor,
                                             std::set<std::uint64_t>& seen,
                                             std::set<std::string>& seen_paths) {
  if (!entry.is_object()) {
    check.add(path, ConfigErrorCode::invalid_type, "expected an object");
    return std::nullopt;
  }
  WorkloadMapping mapping;
  bool valid = true;
  if (minor >= 2) {
    check.check_keys(entry, path, kWorkloadKeysV12, kWorkloadRequiredKeysV12);
    valid = entry.contains("workload_id") && entry.contains("synthetic") &&
            read_registry_keys(check, entry, path, seen_paths, mapping);
  } else {
    check.check_keys(entry, path, kWorkloadKeys, kWorkloadKeys);
    valid =
        entry.contains("cgroup_id") && entry.contains("workload_id") && entry.contains("synthetic");
  }
  if (const auto cgroup = entry.find("cgroup_id"); cgroup != entry.end()) {
    const std::string cgroup_path = path + ".cgroup_id";
    const auto value = check.decimal_value(*cgroup, cgroup_path);
    if (!value.has_value()) {
      valid = false;
    } else if (*value == 0) {
      check.add(cgroup_path, ConfigErrorCode::invalid_value, "cgroup ID 0 is not valid");
      valid = false;
    } else if (!seen.insert(*value).second) {
      check.add(cgroup_path, ConfigErrorCode::invalid_value, "cgroup mapped twice");
      valid = false;
    } else {
      mapping.cgroup = CgroupId{*value};
    }
  }
  if (const auto id = check.identifier_member(entry, "workload_id", path)) {
    mapping.workload_id = *id;
  } else {
    valid = false;
  }
  if (const auto synthetic = entry.find("synthetic"); synthetic != entry.end()) {
    if (synthetic->is_boolean()) {
      mapping.synthetic = synthetic->get<bool>();
    } else {
      check.add(path + ".synthetic", ConfigErrorCode::invalid_type, "expected a boolean");
      valid = false;
    }
  }
  // A synthetic workload is a synthetic_test workload, and only a synthetic one is.
  if (valid && mapping.workload_class.has_value() &&
      mapping.synthetic != (*mapping.workload_class == WorkloadClass::synthetic_test)) {
    check.add(path + ".workload_class", ConfigErrorCode::invalid_value,
              "synthetic_test if and only if synthetic is true");
    valid = false;
  }
  if (!valid) {
    return std::nullopt;
  }
  return mapping;
}

void read_workloads(Validator& check, const Json& root, SensorConfig& config, int minor) {
  const auto found = root.find("workloads");
  if (found == root.end()) {
    return;
  }
  if (!found->is_array()) {
    check.add("workloads", ConfigErrorCode::invalid_type, "expected an array");
    return;
  }
  if (found->size() > kMaxWorkloadMappings) {
    check.add("workloads", ConfigErrorCode::out_of_range, "at most 1024 workload mappings");
    return;
  }
  std::set<std::uint64_t> seen;
  std::set<std::string> seen_paths;
  for (std::size_t index = 0; index < found->size(); ++index) {
    if (auto mapping = read_workload(check, (*found)[index], index_path("workloads", index), minor,
                                     seen, seen_paths)) {
      config.workloads.push_back(std::move(*mapping));
    }
  }
}

template <typename Enum, std::size_t Size>
std::optional<Enum> parse_name(std::string_view text,
                               const std::array<std::string_view, Size>& names) noexcept {
  for (std::size_t index = 0; index < names.size(); ++index) {
    if (names[index] == text) {
      return static_cast<Enum>(index);
    }
  }
  return std::nullopt;
}

void read_collection(Validator& check, const Json& root, CollectionConfig& collection) {
  const Json* section = check.object_member(root, "collection", "");
  if (section == nullptr) {
    return;
  }
  check.check_keys(*section, "collection", kCollectionKeys, {});
  const auto read_mode = [&](std::string_view name, HookGroupMode& mode) {
    if (const auto text = check.string_member(*section, name, "collection")) {
      if (const auto parsed = parse_hook_group_mode(*text)) {
        mode = *parsed;
      } else {
        check.add(join("collection", name), ConfigErrorCode::invalid_value,
                  "expected off, optional or required");
      }
    }
  };
  read_mode("file", collection.file);
  read_mode("network", collection.network);
  if (const auto text = check.string_member(*section, "file_open_mode", "collection")) {
    if (const auto mode = parse_file_open_mode(*text)) {
      collection.file_open_mode = *mode;
    } else {
      check.add("collection.file_open_mode", ConfigErrorCode::invalid_value,
                "expected all or write_intent_only");
    }
  }
}

// An integer member in [min, max] stored into `target`. False when it is present and invalid
// (the error is recorded); an absent member keeps the default.
template <typename Target>
bool read_integer(Validator& check, const Json& section, std::string_view name,
                  std::string_view prefix, std::uint64_t min, std::uint64_t max, Target& target) {
  if (!section.contains(name)) {
    return true;
  }
  const auto value = check.integer_member(section, name, prefix, min, max);
  if (!value.has_value()) {
    return false;
  }
  target = static_cast<Target>(*value);
  return true;
}

bool read_milliseconds(Validator& check, const Json& section, std::string_view name,
                       std::string_view prefix, std::uint64_t min, std::uint64_t max,
                       std::chrono::milliseconds& target) {
  if (!section.contains(name)) {
    return true;
  }
  std::uint64_t value = 0;
  if (!read_integer(check, section, name, prefix, min, max, value)) {
    return false;
  }
  target = std::chrono::milliseconds{static_cast<std::int64_t>(value)};
  return true;
}

// A string member that `valid` accepts, stored into `target`. False when it is present and
// invalid; a missing required member is reported by check_keys.
template <typename Valid>
bool read_checked_string(Validator& check, const Json& section, std::string_view name,
                         std::string_view prefix, Valid valid, std::string_view expected,
                         std::string& target) {
  if (!section.contains(name)) {
    return true;
  }
  auto text = check.string_member(section, name, prefix);
  if (!text.has_value()) {
    return false;
  }
  if (!valid(*text)) {
    check.add(join(prefix, name), ConfigErrorCode::invalid_value, std::string(expected));
    return false;
  }
  target = std::move(*text);
  return true;
}

bool is_config_path(std::string_view text) {
  return is_normalized_absolute_path(text, kMaxConfigPathBytes);
}

constexpr std::string_view kExpectedPath =
    "expected an absolute path without empty, '.' or '..' segments, at most 4096 bytes";

// 1.3: the spool section. nullopt, with errors recorded, when it is absent or invalid.
std::optional<SpoolConfig> read_spool(Validator& check, const Json& root) {
  const Json* const section = check.object_member(root, "spool", "");
  if (section == nullptr) {
    return std::nullopt;
  }
  constexpr std::string_view kPrefix = "spool";
  check.check_keys(*section, kPrefix, kSpoolKeys, kSpoolRequiredKeys);
  SpoolConfig spool;
  bool valid = section->contains("directory");
  valid = read_checked_string(check, *section, "directory", kPrefix, is_config_path, kExpectedPath,
                              spool.directory) &&
          valid;
  valid = read_integer(check, *section, "budget_bytes", kPrefix,
                       kMinBatchBytes + kSegmentMarginBytes + kBudgetMarginBytes,
                       kMaxSpoolBudgetBytes, spool.budget_bytes) &&
          valid;
  valid =
      read_integer(check, *section, "segment_bytes", kPrefix, kMinBatchBytes + kSegmentMarginBytes,
                   kMaxSpoolSegmentBytes, spool.segment_bytes) &&
      valid;
  valid = read_integer(check, *section, "max_payload_bytes", kPrefix, kMinBatchBytes,
                       kMaxSpoolPayloadBytes, spool.max_payload_bytes) &&
          valid;
  valid = read_integer(check, *section, "max_quarantine_bytes", kPrefix, 0, kMaxQuarantineBytes,
                       spool.max_quarantine_bytes) &&
          valid;
  bool mode_known = true;
  if (const auto text = check.string_member(*section, "sync_mode", kPrefix)) {
    if (const auto mode = parse_name<SpoolSyncMode>(*text, kSpoolSyncModeNames)) {
      spool.sync_mode = *mode;
    } else {
      check.add("spool.sync_mode", ConfigErrorCode::invalid_value,
                "expected every_batch or interval");
      mode_known = false;
    }
  } else if (section->contains("sync_mode")) {
    mode_known = false;
  }
  valid = mode_known && valid;
  if (section->contains("sync_interval_ms")) {
    valid = read_milliseconds(check, *section, "sync_interval_ms", kPrefix, 1, 60'000,
                              spool.sync_interval) &&
            valid;
    if (mode_known && spool.sync_mode != SpoolSyncMode::interval) {
      check.add("spool.sync_interval_ms", ConfigErrorCode::invalid_value,
                "applies only with sync_mode interval");
      valid = false;
    }
  }
  if (!valid) {
    return std::nullopt;
  }
  // The bounds must nest; checked once every value is known (defaults included).
  if (spool.segment_bytes < spool.max_payload_bytes + kSegmentMarginBytes) {
    check.add(
        "spool.segment_bytes", ConfigErrorCode::invalid_value,
        "must be at least max_payload_bytes + 4096 (a segment header and the largest record)");
    return std::nullopt;
  }
  if (spool.budget_bytes < spool.segment_bytes + kBudgetMarginBytes) {
    check.add("spool.budget_bytes", ConfigErrorCode::invalid_value,
              "must be at least segment_bytes + 24576 (a segment, two loss-marker slots and the "
              "terminal reserve)");
    return std::nullopt;
  }
  return spool;
}

// 1.3: the delivery section. nullopt, with errors recorded, when it is absent or invalid.
std::optional<DeliveryConfig> read_delivery(Validator& check, const Json& root) {
  const Json* const section = check.object_member(root, "delivery", "");
  if (section == nullptr) {
    return std::nullopt;
  }
  constexpr std::string_view kPrefix = "delivery";
  check.check_keys(*section, kPrefix, kDeliveryKeys, kDeliveryRequiredKeys);
  DeliveryConfig delivery;
  bool valid = std::all_of(kDeliveryRequiredKeys.begin(), kDeliveryRequiredKeys.end(),
                           [&](std::string_view name) { return section->contains(name); });
  constexpr std::string_view kExpectedHost =
      "expected a host name or IP address literal: 1 to 253 characters of [A-Za-z0-9.:-]";
  valid = read_checked_string(check, *section, "host", kPrefix, is_host_name, kExpectedHost,
                              delivery.host) &&
          valid;
  valid = read_checked_string(check, *section, "server_name", kPrefix, is_host_name, kExpectedHost,
                              delivery.server_name) &&
          valid;
  for (const auto& [name, target] :
       {std::pair<std::string_view, std::string*>{"ca_file", &delivery.ca_file},
        std::pair<std::string_view, std::string*>{"cert_file", &delivery.cert_file},
        std::pair<std::string_view, std::string*>{"key_file", &delivery.key_file}}) {
    valid = read_checked_string(check, *section, name, kPrefix, is_config_path, kExpectedPath,
                                *target) &&
            valid;
  }
  valid = read_integer(check, *section, "port", kPrefix, 1, 65'535, delivery.port) && valid;
  valid = read_integer(check, *section, "batch_max_events", kPrefix, 1, kMaxBatchEvents,
                       delivery.batch_max_events) &&
          valid;
  valid = read_integer(check, *section, "batch_max_bytes", kPrefix, kMinBatchBytes, kMaxBatchBytes,
                       delivery.batch_max_bytes) &&
          valid;
  valid = read_milliseconds(check, *section, "batch_max_delay_ms", kPrefix, 1, 60'000,
                            delivery.batch_max_delay) &&
          valid;
  valid = read_integer(check, *section, "in_flight_window", kPrefix, 1, 1024,
                       delivery.in_flight_window) &&
          valid;
  valid = read_milliseconds(check, *section, "backoff_base_ms", kPrefix, 1, kMaxBackoffMs,
                            delivery.backoff_base) &&
          valid;
  valid =
      read_integer(check, *section, "backoff_factor", kPrefix, 1, 10, delivery.backoff_factor) &&
      valid;
  valid = read_milliseconds(check, *section, "backoff_cap_ms", kPrefix, 1, kMaxBackoffMs,
                            delivery.backoff_cap) &&
          valid;
  valid = read_milliseconds(check, *section, "connect_timeout_ms", kPrefix, 100, 300'000,
                            delivery.connect_timeout) &&
          valid;
  valid = read_milliseconds(check, *section, "handshake_timeout_ms", kPrefix, 100, 300'000,
                            delivery.handshake_timeout) &&
          valid;
  valid = read_milliseconds(check, *section, "heartbeat_interval_ms", kPrefix, 1'000, 60'000,
                            delivery.heartbeat_interval) &&
          valid;
  if (!valid) {
    return std::nullopt;
  }
  if (delivery.backoff_base > delivery.backoff_cap) {
    check.add("delivery.backoff_cap_ms", ConfigErrorCode::invalid_value,
              "must not be below backoff_base_ms");
    return std::nullopt;
  }
  return delivery;
}

// 1.3: the delivery output, both sections or neither. `production`: the profile is production.
void read_delivery_output(Validator& check, const Json& root, SensorConfig& config,
                          bool production) {
  const bool has_spool = root.contains("spool");
  const bool has_delivery = root.contains("delivery");
  if (has_spool != has_delivery) {
    // A spool without delivery would only fill up; delivery without a spool has nothing to send.
    check.add(has_spool ? "delivery" : "spool", ConfigErrorCode::missing_key,
              "the delivery output needs both the spool and the delivery section");
  }
  auto spool = read_spool(check, root);
  auto delivery = read_delivery(check, root);
  if (spool.has_value() && production && spool->sync_mode == SpoolSyncMode::interval) {
    // A crash can lose batches appended since the last fsync without a loss record.
    check.add("spool.sync_mode", ConfigErrorCode::policy_violation,
              "the production profile requires sync_mode every_batch");
  }
  if (!spool.has_value() || !delivery.has_value()) {
    return;
  }
  if (delivery->batch_max_bytes > spool->max_payload_bytes) {
    check.add("delivery.batch_max_bytes", ConfigErrorCode::invalid_value,
              "must not exceed spool.max_payload_bytes");
    return;
  }
  config.spool = std::move(spool);
  config.delivery = std::move(delivery);
}

// The schema, version and default action of a policy object. False, with errors recorded, when
// one of them is missing or wrong.
bool read_policy_header(Validator& check, const Json& object, std::string_view prefix,
                        RedactionPolicy& policy) {
  bool valid = true;
  if (const auto schema = check.string_member(object, "schema", prefix);
      schema.has_value() && *schema != kRedactionPolicySchemaId) {
    check.add(join(prefix, "schema"), ConfigErrorCode::invalid_value, "not a redaction policy");
    valid = false;
  }
  if (const auto version = check.string_member(object, "schema_version", prefix);
      version.has_value() && *version != "1.0") {
    check.add(join(prefix, "schema_version"), ConfigErrorCode::invalid_value,
              "this reader supports 1.0 only");
    valid = false;
  }
  if (auto version = check.identifier_member(object, "policy_version", prefix)) {
    policy.policy_version = std::move(*version);
  } else {
    valid = false;
  }
  const auto text = check.string_member(object, "default_action", prefix);
  if (!text.has_value()) {
    return false;
  }
  const auto action = parse_redaction_action(*text);
  if (!action.has_value() || *action == RedactionAction::verbatim) {
    check.add(join(prefix, "default_action"), ConfigErrorCode::invalid_value,
              "expected prefix_only or drop_event");
    return false;
  }
  policy.default_action = *action;
  return valid;
}

// The "rules" array of a policy object. nullptr when it is missing (check_keys reports that) or,
// with an error recorded, when it is not an array of at most kMaxRedactionRules entries.
const Json* policy_rules(Validator& check, const Json& object, const std::string& rules_path) {
  const auto rules = object.find("rules");
  if (rules == object.end()) {
    return nullptr;
  }
  if (!rules->is_array()) {
    check.add(rules_path, ConfigErrorCode::invalid_type, "expected an array");
    return nullptr;
  }
  if (rules->size() > kMaxRedactionRules) {
    check.add(rules_path, ConfigErrorCode::out_of_range, "at most 64 rules");
    return nullptr;
  }
  return &*rules;
}

// The prefix of one rule. nullopt, with an error recorded, when it is missing, malformed or
// listed twice.
std::optional<std::string> read_rule_prefix(Validator& check, const Json& entry,
                                            const std::string& path,
                                            std::set<std::string, std::less<>>& seen) {
  auto text = check.string_member(entry, "prefix", path);
  if (!text.has_value()) {
    return std::nullopt;
  }
  // The shape of one prefix is checked by the policy's own validation, on a policy that holds
  // only this rule, so that the two can never disagree.
  RedactionPolicy probe = redact_everything_policy();
  probe.rules.push_back(RedactionRule{*text, RedactionAction::prefix_only});
  if (!validate(probe).has_value()) {
    check.add(path + ".prefix", ConfigErrorCode::invalid_value,
              "expected an absolute path of at most 255 bytes without '.', '..' or empty "
              "components and without a trailing slash");
    return std::nullopt;
  }
  if (!seen.insert(*text).second) {
    check.add(path + ".prefix", ConfigErrorCode::invalid_value, "prefix listed twice");
    return std::nullopt;
  }
  return text;
}

// The action of one rule. nullopt, with an error recorded, when it is missing or unknown.
std::optional<RedactionAction> read_rule_action(Validator& check, const Json& entry,
                                                const std::string& path) {
  const auto text = check.string_member(entry, "action", path);
  if (!text.has_value()) {
    return std::nullopt;
  }
  const auto action = parse_redaction_action(*text);
  if (!action.has_value()) {
    check.add(path + ".action", ConfigErrorCode::invalid_value,
              "expected verbatim, prefix_only or drop_event");
  }
  return action;
}

// One entry of the "rules" array. nullopt, with errors recorded, when it is not a valid rule.
std::optional<RedactionRule> read_rule(Validator& check, const Json& entry, const std::string& path,
                                       std::set<std::string, std::less<>>& seen) {
  if (!entry.is_object()) {
    check.add(path, ConfigErrorCode::invalid_type, "expected an object");
    return std::nullopt;
  }
  check.check_keys(entry, path, kRuleKeys, kRuleKeys);
  auto prefix = read_rule_prefix(check, entry, path, seen);
  const auto action = read_rule_action(check, entry, path);
  if (!prefix.has_value() || !action.has_value()) {
    return std::nullopt;
  }
  RedactionRule rule;
  rule.prefix = std::move(*prefix);
  rule.action = *action;
  return rule;
}

// A redaction policy object at `prefix` (empty for a standalone document). nullopt, with errors
// recorded, when it is not a valid policy.
std::optional<RedactionPolicy> read_policy(Validator& check, const Json& object,
                                           std::string_view prefix) {
  if (!object.is_object()) {
    check.add(std::string(prefix), ConfigErrorCode::invalid_type, "expected an object");
    return std::nullopt;
  }
  check.check_keys(object, prefix, kPolicyKeys, kPolicyKeys);
  RedactionPolicy policy;
  bool valid = read_policy_header(check, object, prefix, policy);
  const std::string rules_path = join(prefix, "rules");
  const Json* const rules = policy_rules(check, object, rules_path);
  if (rules == nullptr) {
    return std::nullopt;
  }
  std::set<std::string, std::less<>> seen;
  for (std::size_t index = 0; index < rules->size(); ++index) {
    auto rule = read_rule(check, (*rules)[index], index_path(rules_path, index), seen);
    if (rule.has_value()) {
      policy.rules.push_back(std::move(*rule));
    } else {
      valid = false;
    }
  }
  if (!valid) {
    return std::nullopt;
  }
  if (const auto checked = validate(policy); !checked.has_value()) {
    check.add(std::string(prefix), ConfigErrorCode::invalid_value, checked.error().message);
    return std::nullopt;
  }
  return policy;
}

void sort_by_path(std::vector<ConfigError>& errors) {
  std::stable_sort(
      errors.begin(), errors.end(),
      [](const ConfigError& left, const ConfigError& right) { return left.path < right.path; });
}

// The declared minor version: 1.1 to 1.3 sections are unknown keys in a document that declares
// an older minor (or no valid version), which reads as 0.
int config_minor(const Json& root) {
  const auto found = root.find("schema_version");
  if (found == root.end() || !found->is_string()) {
    return 0;
  }
  const auto& text = found->get_ref<const Json::string_t&>();
  if (text == "1.3") {
    return 3;
  }
  if (text == "1.2") {
    return 2;
  }
  return text == "1.1" ? 1 : 0;
}

// schema, schema_version, config_version and collector_id.
void read_identity(Validator& check, const Json& root, SensorConfig& config) {
  if (const auto schema = check.string_member(root, "schema", "");
      schema.has_value() && *schema != kConfigSchemaId) {
    check.add("schema", ConfigErrorCode::invalid_value, "not a sensor configuration");
  }
  if (const auto version = check.string_member(root, "schema_version", "");
      version.has_value() && *version != "1.0" && *version != "1.1" && *version != "1.2" &&
      *version != "1.3") {
    check.add("schema_version", ConfigErrorCode::invalid_value,
              "this reader supports 1.0 to 1.3 only");
  }
  if (auto value = check.identifier_member(root, "config_version", "")) {
    config.config_version = std::move(*value);
  }
  if (auto value = check.identifier_member(root, "collector_id", "")) {
    config.collector_id = std::move(*value);
  }
}

// True when the document names a known profile.
bool read_profile(Validator& check, const Json& root, SensorConfig& config) {
  const auto text = check.string_member(root, "profile", "");
  if (!text.has_value()) {
    return false;
  }
  const auto profile = parse_name<Profile>(*text, kProfileNames);
  if (!profile.has_value()) {
    check.add("profile", ConfigErrorCode::invalid_value, "expected development or production");
    return false;
  }
  config.profile = *profile;
  return true;
}

// True when the document names a known event source.
bool read_source(Validator& check, const Json& root, SensorConfig& config) {
  const Json* const source = check.object_member(root, "source", "");
  if (source == nullptr) {
    return false;
  }
  check.check_keys(*source, "source", kSourceKeys, kSourceKeys);
  const auto text = check.string_member(*source, "kind", "source");
  if (!text.has_value()) {
    return false;
  }
  const auto selection = parse_name<SourceSelection>(*text, kSourceSelectionNames);
  if (!selection.has_value()) {
    check.add("source.kind", ConfigErrorCode::invalid_value, "expected mock or linux_ebpf");
    return false;
  }
  config.source = *selection;
  return true;
}

ConfigResult validate(const Json& root) {
  std::vector<ConfigError> errors;
  Validator check(errors);
  SensorConfig config;
  if (!root.is_object()) {
    check.add("", ConfigErrorCode::invalid_type, "configuration must be a JSON object");
    return ConfigResult::failure(std::move(errors));
  }
  const int minor = config_minor(root);
  const bool is_v11 = minor >= 1;
  std::span<const std::string_view> known = kTopLevelKeysV10;
  if (minor >= 3) {
    known = kTopLevelKeysV13;
  } else if (is_v11) {
    known = kTopLevelKeysV11;
  }
  check.check_keys(root, "", known, kRequiredTopLevelKeys);
  read_identity(check, root, config);
  const bool profile_known = read_profile(check, root, config);
  const bool source_known = read_source(check, root, config);
  read_queue(check, root, config.queue);
  read_pipeline(check, root, config.pipeline, minor);
  read_scope(check, root, config);
  read_workloads(check, root, config, minor);
  if (is_v11) {
    read_collection(check, root, config.collection);
    if (const auto found = root.find("redaction_policy"); found != root.end()) {
      config.redaction_policy = read_policy(check, *found, "redaction_policy");
    }
  }
  if (minor >= 3) {
    read_delivery_output(check, root, config,
                         profile_known && config.profile == Profile::production);
  }
  // FR-SEN-003: synthetic events must never be presented as production collection.
  if (profile_known && source_known && config.profile == Profile::production &&
      config.source == SourceSelection::mock) {
    check.add("source.kind", ConfigErrorCode::policy_violation,
              "the mock source is not allowed in a production configuration");
  }
  if (!errors.empty()) {
    sort_by_path(errors);
    return ConfigResult::failure(std::move(errors));
  }
  return ConfigResult::success(std::move(config));
}

std::vector<ConfigError> one_error(std::string path, ConfigErrorCode code, std::string message) {
  std::vector<ConfigError> errors;
  errors.push_back(ConfigError{std::move(path), code, std::move(message)});
  return errors;
}

ConfigResult single_error(std::string path, ConfigErrorCode code, std::string message) {
  return ConfigResult::failure(one_error(std::move(path), code, std::move(message)));
}

RedactionPolicyResult policy_error(std::string path, ConfigErrorCode code, std::string message) {
  return RedactionPolicyResult::failure(one_error(std::move(path), code, std::move(message)));
}

}  // namespace

// NOLINTNEXTLINE(bugprone-exception-escape): reporting an error allocates; see fixture_loader.cpp.
RedactionPolicyResult parse_redaction_policy(std::string_view text) noexcept {
  try {
    if (text.size() > kMaxConfigBytes) {
      return policy_error("", ConfigErrorCode::too_large, "policy exceeds 64 KiB");
    }
    detail::DuplicateKeyTracker tracker;
    const Json::parser_callback_t callback = [&tracker](int /*depth*/, Json::parse_event_t event,
                                                        Json& parsed) {
      return tracker.on_event(event, parsed);
    };
    const Json root = Json::parse(text.begin(), text.end(), callback, /*allow_exceptions=*/false);
    if (root.is_discarded()) {
      return policy_error("", ConfigErrorCode::malformed_json, "not valid UTF-8 JSON");
    }
    if (const auto& duplicate = tracker.duplicate()) {
      return policy_error(*duplicate, ConfigErrorCode::duplicate_key, "duplicate object key");
    }
    std::vector<ConfigError> errors;
    Validator check(errors);
    auto policy = read_policy(check, root, "");
    if (!errors.empty() || !policy.has_value()) {
      if (errors.empty()) {
        errors = one_error("", ConfigErrorCode::missing_key, "required key is missing");
      }
      sort_by_path(errors);
      return RedactionPolicyResult::failure(std::move(errors));
    }
    return RedactionPolicyResult::success(std::move(*policy));
  } catch (const std::exception& error) {
    return policy_error("", ConfigErrorCode::internal_error, error.what());
  } catch (...) {
    return policy_error("", ConfigErrorCode::internal_error, "unknown exception");
  }
}

// NOLINTNEXTLINE(bugprone-exception-escape): as parse_sensor_config.
RedactionPolicyResult load_redaction_policy(const std::filesystem::path& path) noexcept {
  try {
    std::ifstream input(path, std::ios::binary);
    if (!input) {
      return policy_error("", ConfigErrorCode::io_error, "cannot open the policy file");
    }
    std::string text(kMaxConfigBytes + 1, '\0');
    input.read(text.data(), static_cast<std::streamsize>(text.size()));
    if (input.bad()) {
      return policy_error("", ConfigErrorCode::io_error, "cannot read the policy file");
    }
    text.resize(static_cast<std::size_t>(input.gcount()));
    return parse_redaction_policy(text);
  } catch (const std::exception& error) {
    return policy_error("", ConfigErrorCode::internal_error, error.what());
  } catch (...) {
    return policy_error("", ConfigErrorCode::internal_error, "unknown exception");
  }
}

// NOLINTNEXTLINE(bugprone-exception-escape): reporting an error allocates; see fixture_loader.cpp.
ConfigResult parse_sensor_config(std::string_view text) noexcept {
  try {
    if (text.size() > kMaxConfigBytes) {
      return single_error("", ConfigErrorCode::too_large, "configuration exceeds 64 KiB");
    }
    detail::DuplicateKeyTracker tracker;
    const Json::parser_callback_t callback = [&tracker](int /*depth*/, Json::parse_event_t event,
                                                        Json& parsed) {
      return tracker.on_event(event, parsed);
    };
    const Json root = Json::parse(text.begin(), text.end(), callback, /*allow_exceptions=*/false);
    if (root.is_discarded()) {
      return single_error("", ConfigErrorCode::malformed_json, "not valid UTF-8 JSON");
    }
    if (const auto& duplicate = tracker.duplicate()) {
      return single_error(*duplicate, ConfigErrorCode::duplicate_key, "duplicate object key");
    }
    return validate(root);
  } catch (const std::exception& error) {
    return single_error("", ConfigErrorCode::internal_error, error.what());
  } catch (...) {
    return single_error("", ConfigErrorCode::internal_error, "unknown exception");
  }
}

// NOLINTNEXTLINE(bugprone-exception-escape): as parse_sensor_config.
ConfigResult load_sensor_config(const std::filesystem::path& path) noexcept {
  try {
    std::ifstream input(path, std::ios::binary);
    if (!input) {
      return single_error("", ConfigErrorCode::io_error, "cannot open the configuration file");
    }
    std::string text(kMaxConfigBytes + 1, '\0');
    input.read(text.data(), static_cast<std::streamsize>(text.size()));
    if (input.bad()) {
      return single_error("", ConfigErrorCode::io_error, "cannot read the configuration file");
    }
    text.resize(static_cast<std::size_t>(input.gcount()));
    return parse_sensor_config(text);
  } catch (const std::exception& error) {
    return single_error("", ConfigErrorCode::internal_error, error.what());
  } catch (...) {
    return single_error("", ConfigErrorCode::internal_error, "unknown exception");
  }
}

}  // namespace agentforge::sensor
