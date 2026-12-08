#include "agentforge/sensor/config.hpp"

#include <algorithm>
#include <chrono>
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/pipeline.hpp"

namespace agentforge::sensor {
namespace {

constexpr std::string_view kMinimal =
    R"({"schema":"agentforge.sensor.config","schema_version":"1.0","config_version":"cfg-1",)"
    R"("collector_id":"synthetic-collector-0001","profile":"development","source":{"kind":"mock"}})";

std::string with(std::string_view extra) {
  std::string text(kMinimal);
  text.pop_back();
  text += ",";
  text += extra;
  text += "}";
  return text;
}

std::vector<ConfigError> errors_of(std::string_view text) {
  auto result = parse_sensor_config(text);
  EXPECT_FALSE(result.has_value()) << text;
  return result.has_value() ? std::vector<ConfigError>{} : std::move(result).error();
}

bool has_error(const std::vector<ConfigError>& errors, std::string_view path,
               ConfigErrorCode code) {
  return std::any_of(errors.begin(), errors.end(), [&](const ConfigError& error) {
    return error.path == path && error.code == code;
  });
}

TEST(Config, MinimalUsesDefaults) {
  const auto result = parse_sensor_config(kMinimal);
  ASSERT_TRUE(result.has_value());
  const SensorConfig& config = result.value();
  EXPECT_EQ(config.config_version, "cfg-1");
  EXPECT_EQ(config.collector_id, "synthetic-collector-0001");
  EXPECT_EQ(config.profile, Profile::development);
  EXPECT_EQ(config.source, SourceSelection::mock);
  EXPECT_EQ(config.queue, QueueConfig{});
  EXPECT_EQ(config.pipeline, PipelineConfig{});
  EXPECT_FALSE(config.cgroup_allowlist.has_value());
  EXPECT_TRUE(config.workloads.empty());
}

TEST(Config, FullDocument) {
  const auto result = parse_sensor_config(with(
      R"("queue":{"capacity":128,"overflow_policy":"block_with_timeout","block_timeout_ms":25},)"
      R"("pipeline":{"poll_batch":32,"poll_timeout_ms":20,"sink_batch":64,"drain_deadline_ms":0,)"
      R"("health_interval_ms":500,"initial_stream_epoch":"7"},)"
      R"("scope":{"cgroup_allowlist":["4242","18446744073709551615"]},)"
      R"("workloads":[{"cgroup_id":"4242","workload_id":"wl-synthetic-0001","synthetic":true}])"));
  ASSERT_TRUE(result.has_value());
  const SensorConfig& config = result.value();
  EXPECT_EQ(config.queue.capacity, 128U);
  EXPECT_EQ(config.queue.overflow_policy, OverflowPolicy::block_with_timeout);
  EXPECT_EQ(config.queue.block_timeout, std::chrono::milliseconds{25});
  EXPECT_EQ(config.pipeline.poll_batch, 32U);
  EXPECT_EQ(config.pipeline.drain_deadline, std::chrono::milliseconds{0});
  EXPECT_EQ(config.pipeline.health_interval, std::chrono::milliseconds{500});
  EXPECT_EQ(config.pipeline.initial_stream_epoch, 7U);
  ASSERT_TRUE(config.cgroup_allowlist.has_value());
  EXPECT_EQ(config.cgroup_allowlist->size(), 2U);
  EXPECT_EQ(config.cgroup_allowlist->back().value, 18446744073709551615ULL);
  ASSERT_EQ(config.workloads.size(), 1U);
  EXPECT_EQ(config.workloads.front(), (WorkloadMapping{CgroupId{4242}, "wl-synthetic-0001", true}));

  const auto options = PipelineOptions::from_config(config);
  EXPECT_EQ(options.collector_id, config.collector_id);
  EXPECT_EQ(options.config_version, "cfg-1");
  EXPECT_EQ(options.initial_stream_epoch, 7U);
  EXPECT_EQ(options.source_options.cgroup_allowlist.size(), 2U);
}

TEST(Config, UnknownKeysAreErrorsAtEveryLevel) {
  const auto errors = errors_of(with(R"("extra":1,"queue":{"capacity":4,"size":4})"));
  EXPECT_TRUE(has_error(errors, "extra", ConfigErrorCode::unknown_key));
  EXPECT_TRUE(has_error(errors, "queue.size", ConfigErrorCode::unknown_key));
}

TEST(Config, MissingRequiredKeys) {
  const auto errors = errors_of(R"({"schema":"agentforge.sensor.config"})");
  for (const std::string_view key :
       {"schema_version", "config_version", "collector_id", "profile", "source"}) {
    EXPECT_TRUE(has_error(errors, key, ConfigErrorCode::missing_key)) << key;
  }
  EXPECT_TRUE(std::is_sorted(
      errors.begin(), errors.end(),
      [](const ConfigError& left, const ConfigError& right) { return left.path < right.path; }));
}

TEST(Config, OutOfRangeValues) {
  struct Case {
    std::string_view extra;
    std::string_view path;
  };
  for (const auto& item : std::vector<Case>{
           {R"("queue":{"capacity":0})", "queue.capacity"},
           {R"("queue":{"capacity":1048577})", "queue.capacity"},
           {R"("queue":{"block_timeout_ms":0})", "queue.block_timeout_ms"},
           {R"("queue":{"block_timeout_ms":10001})", "queue.block_timeout_ms"},
           {R"("pipeline":{"poll_batch":1025})", "pipeline.poll_batch"},
           {R"("pipeline":{"poll_timeout_ms":0})", "pipeline.poll_timeout_ms"},
           {R"("pipeline":{"sink_batch":4097})", "pipeline.sink_batch"},
           {R"("pipeline":{"drain_deadline_ms":60001})", "pipeline.drain_deadline_ms"},
           {R"("pipeline":{"health_interval_ms":99})", "pipeline.health_interval_ms"},
           {R"("pipeline":{"initial_stream_epoch":"0"})", "pipeline.initial_stream_epoch"},
           {R"("pipeline":{"poll_batch":-1})", "pipeline.poll_batch"},
       }) {
    const auto errors = errors_of(with(item.extra));
    EXPECT_TRUE(has_error(errors, item.path, ConfigErrorCode::out_of_range)) << item.extra;
  }
}

TEST(Config, InvalidTypesAndValues) {
  auto errors = errors_of(with(R"("queue":{"capacity":"4"})"));
  EXPECT_TRUE(has_error(errors, "queue.capacity", ConfigErrorCode::invalid_type));
  errors = errors_of(with(R"("queue":{"capacity":4.5})"));
  EXPECT_TRUE(has_error(errors, "queue.capacity", ConfigErrorCode::invalid_type));
  errors = errors_of(with(R"("queue":{"overflow_policy":"drop_all"})"));
  EXPECT_TRUE(has_error(errors, "queue.overflow_policy", ConfigErrorCode::invalid_value));
  errors = errors_of(with(R"("pipeline":{"initial_stream_epoch":"01"})"));
  EXPECT_TRUE(has_error(errors, "pipeline.initial_stream_epoch", ConfigErrorCode::invalid_value));
  errors = errors_of(with(R"("scope":{"cgroup_allowlist":["0"]})"));
  EXPECT_FALSE(errors.empty());
  errors = errors_of(with(R"("scope":{"cgroup_allowlist":[]})"));
  EXPECT_TRUE(has_error(errors, "scope.cgroup_allowlist", ConfigErrorCode::out_of_range));
  errors = errors_of(
      R"({"schema":"agentforge.sensor.config","schema_version":"1.0","config_version":"c",)"
      R"("collector_id":"bad id","profile":"staging","source":{"kind":"kernel"}})");
  EXPECT_TRUE(has_error(errors, "collector_id", ConfigErrorCode::invalid_value));
  EXPECT_TRUE(has_error(errors, "profile", ConfigErrorCode::invalid_value));
  EXPECT_TRUE(has_error(errors, "source.kind", ConfigErrorCode::invalid_value));
}

TEST(Config, UnsupportedSchema) {
  std::string text(kMinimal);
  text.replace(text.find("\"1.0\""), 5, "\"2.0\"");
  EXPECT_TRUE(has_error(errors_of(text), "schema_version", ConfigErrorCode::invalid_value));
  text = kMinimal;
  text.replace(text.find("agentforge.sensor.config"), 24, "agentforge.sensor.other_");
  EXPECT_TRUE(has_error(errors_of(text), "schema", ConfigErrorCode::invalid_value));
}

TEST(Config, DuplicateWorkloadMappings) {
  const auto errors =
      errors_of(with(R"("workloads":[{"cgroup_id":"5","workload_id":"a","synthetic":true},)"
                     R"({"cgroup_id":"5","workload_id":"b","synthetic":true}])"));
  EXPECT_FALSE(errors.empty());
}

// FR-SEN-003: a production profile can never run the mock source.
TEST(Config, ProductionProfileRefusesTheMockSource) {
  std::string text(kMinimal);
  text.replace(text.find("development"), 11, "production");
  const auto errors = errors_of(text);
  EXPECT_TRUE(has_error(errors, "source.kind", ConfigErrorCode::policy_violation));

  std::string ebpf = text;
  ebpf.replace(ebpf.find("\"mock\""), 6, "\"linux_ebpf\"");
  const auto accepted = parse_sensor_config(ebpf);
  ASSERT_TRUE(accepted.has_value());
  EXPECT_EQ(accepted.value().source, SourceSelection::linux_ebpf);
}

TEST(Config, DuplicateKeyIsRejected) {
  const auto errors =
      errors_of(R"({"schema":"agentforge.sensor.config","schema":"agentforge.sensor.config"})");
  ASSERT_EQ(errors.size(), 1U);
  EXPECT_EQ(errors.front().code, ConfigErrorCode::duplicate_key);
}

TEST(Config, MalformedTooLargeAndNotAnObject) {
  EXPECT_EQ(errors_of("{\"schema\":").front().code, ConfigErrorCode::malformed_json);
  EXPECT_EQ(errors_of("{\"a\":\"\xFF\"}").front().code, ConfigErrorCode::malformed_json);
  EXPECT_EQ(errors_of("[]").front().code, ConfigErrorCode::invalid_type);
  const std::string huge(kMaxConfigBytes + 1, ' ');
  EXPECT_EQ(errors_of(huge).front().code, ConfigErrorCode::too_large);
}

TEST(Config, LoadReportsMissingFiles) {
  const auto result = load_sensor_config(std::filesystem::path{"/nonexistent/agentforge.json"});
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().front().code, ConfigErrorCode::io_error);
}

// ---- Config 1.1 (Phase 1C): hook groups and the path redaction policy ----

constexpr std::string_view kMinimalV11 =
    R"({"schema":"agentforge.sensor.config","schema_version":"1.1","config_version":"cfg-2",)"
    R"("collector_id":"synthetic-collector-0001","profile":"development","source":{"kind":"mock"}})";

constexpr std::string_view kInlinePolicy =
    R"("redaction_policy":{"schema":"agentforge.sensor.redaction_policy","schema_version":"1.0",)"
    R"("policy_version":"synthetic-policy-1","rules":[)"
    R"({"prefix":"/srv/synthetic/work","action":"verbatim"},)"
    R"({"prefix":"/srv/synthetic","action":"prefix_only"}],"default_action":"prefix_only"})";

std::string with_v11(std::string_view extra) {
  std::string text(kMinimalV11);
  text.pop_back();
  text += ",";
  text += extra;
  text += "}";
  return text;
}

TEST(ConfigV11, DefaultsAreThePhase1bBehavior) {
  // A 1.1 document that names neither section, and a 1.0 document, both collect process events
  // only and redact every path.
  for (const std::string_view text : {kMinimal, kMinimalV11}) {
    const auto result = parse_sensor_config(text);
    ASSERT_TRUE(result.has_value()) << text;
    EXPECT_EQ(result.value().collection, CollectionConfig{});
    EXPECT_EQ(result.value().collection.file, HookGroupMode::off);
    EXPECT_EQ(result.value().collection.network, HookGroupMode::off);
    EXPECT_EQ(result.value().collection.file_open_mode, FileOpenMode::all);
    EXPECT_FALSE(result.value().redaction_policy.has_value());
  }
}

TEST(ConfigV11, ReadsCollectionAndPolicy) {
  std::string extra =
      R"("collection":{"file":"required","network":"optional","file_open_mode":"write_intent_only"},)";
  extra += kInlinePolicy;
  const auto result = parse_sensor_config(with_v11(extra));
  ASSERT_TRUE(result.has_value());
  const SensorConfig& config = result.value();
  EXPECT_EQ(config.collection.file, HookGroupMode::required);
  EXPECT_EQ(config.collection.network, HookGroupMode::optional);
  EXPECT_EQ(config.collection.file_open_mode, FileOpenMode::write_intent_only);
  ASSERT_TRUE(config.redaction_policy.has_value());
  const RedactionPolicy& policy = config.redaction_policy.value();
  EXPECT_EQ(policy.policy_version, "synthetic-policy-1");
  ASSERT_EQ(policy.rules.size(), 2U);
  EXPECT_EQ(policy.rules[0].prefix, "/srv/synthetic/work");
  EXPECT_EQ(policy.rules[0].action, RedactionAction::verbatim);
  EXPECT_EQ(policy.rules[1].action, RedactionAction::prefix_only);
  EXPECT_EQ(policy.default_action, RedactionAction::prefix_only);
  EXPECT_TRUE(validate(policy).has_value());
}

TEST(ConfigV11, SectionsAreUnknownKeysInA10Document) {
  // A 1.0 reader would reject them, so a document that uses them must say 1.1.
  auto errors = errors_of(with(R"("collection":{"file":"required"})"));
  EXPECT_TRUE(has_error(errors, "collection", ConfigErrorCode::unknown_key));
  errors = errors_of(with(kInlinePolicy));
  EXPECT_TRUE(has_error(errors, "redaction_policy", ConfigErrorCode::unknown_key));
}

TEST(ConfigV11, RejectsUnknownModesKeysAndTypes) {
  auto errors = errors_of(with_v11(R"("collection":{"file":"on"})"));
  EXPECT_TRUE(has_error(errors, "collection.file", ConfigErrorCode::invalid_value));
  errors = errors_of(with_v11(R"("collection":{"network":"all"})"));
  EXPECT_TRUE(has_error(errors, "collection.network", ConfigErrorCode::invalid_value));
  errors = errors_of(with_v11(R"("collection":{"file_open_mode":"read_only"})"));
  EXPECT_TRUE(has_error(errors, "collection.file_open_mode", ConfigErrorCode::invalid_value));
  errors = errors_of(with_v11(R"("collection":{"udp":"required"})"));
  EXPECT_TRUE(has_error(errors, "collection.udp", ConfigErrorCode::unknown_key));
  errors = errors_of(with_v11(R"("collection":{"file":true})"));
  EXPECT_TRUE(has_error(errors, "collection.file", ConfigErrorCode::invalid_type));
  errors = errors_of(with_v11(R"("collection":"file")"));
  EXPECT_TRUE(has_error(errors, "collection", ConfigErrorCode::invalid_type));
}

TEST(ConfigV11, AnInvalidPolicyFailsTheWholeConfig) {
  // The sensor must not start with a policy it could not read: there is no silent fallback to a
  // weaker or a different policy.
  auto errors = errors_of(with_v11(
      R"("redaction_policy":{"schema":"agentforge.sensor.redaction_policy","schema_version":"1.0",)"
      R"("policy_version":"p","rules":[],"default_action":"verbatim"})"));
  EXPECT_TRUE(has_error(errors, "redaction_policy.default_action", ConfigErrorCode::invalid_value));
  errors = errors_of(with_v11(
      R"("redaction_policy":{"schema":"agentforge.sensor.redaction_policy","schema_version":"1.0",)"
      R"("policy_version":"p","rules":[{"prefix":"relative/path","action":"verbatim"}],)"
      R"("default_action":"prefix_only"})"));
  EXPECT_FALSE(errors.empty());
  EXPECT_TRUE(std::all_of(errors.begin(), errors.end(), [](const ConfigError& error) {
    return error.path.starts_with("redaction_policy");
  }));
  errors = errors_of(with_v11(R"("redaction_policy":[])"));
  EXPECT_TRUE(has_error(errors, "redaction_policy", ConfigErrorCode::invalid_type));
}

TEST(ConfigV11, UnsupportedVersionsAreRejected) {
  std::string text(kMinimalV11);
  const auto at = text.find("\"1.1\"");
  ASSERT_NE(at, std::string::npos);
  text.replace(at, 5, "\"1.2\"");
  const auto errors = errors_of(text);
  EXPECT_TRUE(has_error(errors, "schema_version", ConfigErrorCode::invalid_value));
}

TEST(Config, ErrorCodeNames) {
  for (std::size_t index = 0; index < kConfigErrorCodeNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<ConfigErrorCode>(index)), kConfigErrorCodeNames[index]);
  }
}

}  // namespace
}  // namespace agentforge::sensor
