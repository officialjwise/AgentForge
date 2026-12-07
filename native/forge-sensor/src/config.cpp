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

constexpr std::array<std::string_view, 10> kTopLevelKeys{
    "schema", "schema_version", "config_version", "collector_id", "profile",
    "source", "queue",          "pipeline",       "scope",        "workloads"};
constexpr std::array<std::string_view, 6> kRequiredTopLevelKeys{
    "schema", "schema_version", "config_version", "collector_id", "profile", "source"};
constexpr std::array<std::string_view, 1> kSourceKeys{"kind"};
constexpr std::array<std::string_view, 3> kQueueKeys{"capacity", "overflow_policy",
                                                     "block_timeout_ms"};
constexpr std::array<std::string_view, 6> kPipelineKeys{
    "poll_batch",        "poll_timeout_ms",    "sink_batch",
    "drain_deadline_ms", "health_interval_ms", "initial_stream_epoch"};
constexpr std::array<std::string_view, 1> kScopeKeys{"cgroup_allowlist"};
constexpr std::array<std::string_view, 3> kWorkloadKeys{"cgroup_id", "workload_id", "synthetic"};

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

void read_pipeline(Validator& check, const Json& root, PipelineConfig& pipeline) {
  const Json* section = check.object_member(root, "pipeline", "");
  if (section == nullptr) {
    return;
  }
  check.check_keys(*section, "pipeline", kPipelineKeys, {});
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

// One workloads[] entry; nullopt (with errors recorded) when it is not a valid mapping.
std::optional<WorkloadMapping> read_workload(Validator& check, const Json& entry,
                                             const std::string& path,
                                             std::set<std::uint64_t>& seen) {
  if (!entry.is_object()) {
    check.add(path, ConfigErrorCode::invalid_type, "expected an object");
    return std::nullopt;
  }
  check.check_keys(entry, path, kWorkloadKeys, kWorkloadKeys);
  WorkloadMapping mapping;
  bool valid =
      entry.contains("cgroup_id") && entry.contains("workload_id") && entry.contains("synthetic");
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
  if (!valid) {
    return std::nullopt;
  }
  return mapping;
}

void read_workloads(Validator& check, const Json& root, SensorConfig& config) {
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
  for (std::size_t index = 0; index < found->size(); ++index) {
    if (auto mapping =
            read_workload(check, (*found)[index], index_path("workloads", index), seen)) {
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

ConfigResult validate(const Json& root) {
  std::vector<ConfigError> errors;
  Validator check(errors);
  SensorConfig config;
  if (!root.is_object()) {
    check.add("", ConfigErrorCode::invalid_type, "configuration must be a JSON object");
    return ConfigResult::failure(std::move(errors));
  }
  check.check_keys(root, "", kTopLevelKeys, kRequiredTopLevelKeys);
  if (const auto schema = check.string_member(root, "schema", ""); schema.has_value()) {
    if (*schema != kConfigSchemaId) {
      check.add("schema", ConfigErrorCode::invalid_value, "not a sensor configuration");
    }
  }
  if (const auto version = check.string_member(root, "schema_version", "");
      version.has_value() && *version != "1.0") {
    check.add("schema_version", ConfigErrorCode::invalid_value, "this reader supports 1.0 only");
  }
  if (auto value = check.identifier_member(root, "config_version", "")) {
    config.config_version = std::move(*value);
  }
  if (auto value = check.identifier_member(root, "collector_id", "")) {
    config.collector_id = std::move(*value);
  }
  bool profile_known = false;
  if (const auto text = check.string_member(root, "profile", "")) {
    if (const auto profile = parse_name<Profile>(*text, kProfileNames)) {
      config.profile = *profile;
      profile_known = true;
    } else {
      check.add("profile", ConfigErrorCode::invalid_value, "expected development or production");
    }
  }
  bool source_known = false;
  if (const Json* source = check.object_member(root, "source", "")) {
    check.check_keys(*source, "source", kSourceKeys, kSourceKeys);
    if (const auto text = check.string_member(*source, "kind", "source")) {
      if (const auto selection = parse_name<SourceSelection>(*text, kSourceSelectionNames)) {
        config.source = *selection;
        source_known = true;
      } else {
        check.add("source.kind", ConfigErrorCode::invalid_value, "expected mock or linux_ebpf");
      }
    }
  }
  read_queue(check, root, config.queue);
  read_pipeline(check, root, config.pipeline);
  read_scope(check, root, config);
  read_workloads(check, root, config);
  // FR-SEN-003: synthetic events must never be presented as production collection.
  if (profile_known && source_known && config.profile == Profile::production &&
      config.source == SourceSelection::mock) {
    check.add("source.kind", ConfigErrorCode::policy_violation,
              "the mock source is not allowed in a production configuration");
  }
  if (!errors.empty()) {
    std::stable_sort(
        errors.begin(), errors.end(),
        [](const ConfigError& left, const ConfigError& right) { return left.path < right.path; });
    return ConfigResult::failure(std::move(errors));
  }
  return ConfigResult::success(std::move(config));
}

ConfigResult single_error(std::string path, ConfigErrorCode code, std::string message) {
  std::vector<ConfigError> errors;
  errors.push_back(ConfigError{std::move(path), code, std::move(message)});
  return ConfigResult::failure(std::move(errors));
}

}  // namespace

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
