#include "agentforge/sensor/config.hpp"

#include <algorithm>
#include <chrono>
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/pipeline.hpp"
#include "test_support.hpp"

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
  text.replace(at, 5, "\"1.4\"");
  const auto errors = errors_of(text);
  EXPECT_TRUE(has_error(errors, "schema_version", ConfigErrorCode::invalid_value));
}

// Configuration 1.2 (Phase 1D): workload registry keys and lifecycle events.
std::string v12_with(std::string_view extra) {
  std::string text(kMinimalV11);
  const auto at = text.find("\"1.1\"");
  text.replace(at, 5, "\"1.2\"");
  text.pop_back();
  text += ",";
  text += extra;
  text += "}";
  return text;
}

TEST(ConfigV12, RegistryEntriesAndLifecycle) {
  const auto result = parse_sensor_config(v12_with(
      R"("pipeline":{"lifecycle_events":true,"heartbeat_interval_ms":5000},)"
      R"("workloads":[{"cgroup_id":"4242","workload_id":"wl-synthetic-0001","synthetic":true,)"
      R"("workload_class":"synthetic_test","workspace_id":"ws-1","run_id":"run-1"},)"
      R"({"cgroup_path":"/af.slice/build-7.scope","workload_id":"wl-build-7","synthetic":false,)"
      R"("workload_class":"build_test"}])"));
  ASSERT_TRUE(result.has_value());
  const SensorConfig& config = result.value();
  EXPECT_TRUE(config.pipeline.lifecycle_events);
  EXPECT_EQ(config.pipeline.heartbeat_interval, std::chrono::milliseconds{5000});
  ASSERT_EQ(config.workloads.size(), 2U);
  const WorkloadMapping& first = config.workloads.front();
  EXPECT_EQ(first.cgroup, CgroupId{4242});
  EXPECT_EQ(first.workload_class, WorkloadClass::synthetic_test);
  EXPECT_EQ(first.workspace_id, "ws-1");
  EXPECT_EQ(first.run_id, "run-1");
  const WorkloadMapping& second = config.workloads.back();
  EXPECT_EQ(second.cgroup, CgroupId{0});
  EXPECT_EQ(second.cgroup_path, "/af.slice/build-7.scope");
  EXPECT_EQ(second.workload_class, WorkloadClass::build_test);
}

TEST(ConfigV12, DefaultsKeepLifecycleOff) {
  const auto result = parse_sensor_config(v12_with(R"("pipeline":{"poll_batch":8})"));
  ASSERT_TRUE(result.has_value());
  EXPECT_FALSE(result.value().pipeline.lifecycle_events);
  EXPECT_EQ(result.value().pipeline.heartbeat_interval, std::chrono::milliseconds{10'000});
}

TEST(ConfigV12, InvalidRegistryEntries) {
  struct Case {
    std::string_view extra;
    std::string_view path;
    ConfigErrorCode code;
  };
  for (const auto& item : std::vector<Case>{
           {R"("workloads":[{"workload_id":"a","synthetic":false}])", "workloads[0].cgroup_id",
            ConfigErrorCode::missing_key},
           {R"("workloads":[{"cgroup_path":"relative","workload_id":"a","synthetic":false}])",
            "workloads[0].cgroup_path", ConfigErrorCode::invalid_value},
           {R"("workloads":[{"cgroup_path":"/a/../b","workload_id":"a","synthetic":false}])",
            "workloads[0].cgroup_path", ConfigErrorCode::invalid_value},
           {R"("workloads":[{"cgroup_path":"/a/","workload_id":"a","synthetic":false}])",
            "workloads[0].cgroup_path", ConfigErrorCode::invalid_value},
           {R"("workloads":[{"cgroup_path":"/a","workload_id":"a","synthetic":false},)"
            R"({"cgroup_path":"/a","workload_id":"b","synthetic":false}])",
            "workloads[1].cgroup_path", ConfigErrorCode::invalid_value},
           {R"("workloads":[{"cgroup_id":"1","workload_id":"a","synthetic":false,)"
            R"("workload_class":"prod"}])",
            "workloads[0].workload_class", ConfigErrorCode::invalid_value},
           {R"("workloads":[{"cgroup_id":"1","workload_id":"a","synthetic":true,)"
            R"("workload_class":"deployed"}])",
            "workloads[0].workload_class", ConfigErrorCode::invalid_value},
           {R"("workloads":[{"cgroup_id":"1","workload_id":"a","synthetic":false,)"
            R"("workload_class":"synthetic_test"}])",
            "workloads[0].workload_class", ConfigErrorCode::invalid_value},
           {R"("workloads":[{"cgroup_id":"1","workload_id":"a","synthetic":false,"run_id":"a b"}])",
            "workloads[0].run_id", ConfigErrorCode::invalid_value},
           {R"("pipeline":{"heartbeat_interval_ms":999})", "pipeline.heartbeat_interval_ms",
            ConfigErrorCode::out_of_range},
           {R"("pipeline":{"heartbeat_interval_ms":60001})", "pipeline.heartbeat_interval_ms",
            ConfigErrorCode::out_of_range},
           {R"("pipeline":{"lifecycle_events":1})", "pipeline.lifecycle_events",
            ConfigErrorCode::invalid_type},
       }) {
    const auto errors = errors_of(v12_with(item.extra));
    EXPECT_TRUE(has_error(errors, item.path, item.code)) << item.extra;
  }
}

TEST(ConfigV12, NewKeysAreUnknownInOlderMinors) {
  const auto in_v11 = errors_of(with_v11(
      R"("workloads":[{"cgroup_id":"1","workload_id":"a","synthetic":false,"run_id":"r"}])"));
  EXPECT_TRUE(has_error(in_v11, "workloads[0].run_id", ConfigErrorCode::unknown_key));
  const auto in_v10 = errors_of(with(R"("pipeline":{"lifecycle_events":true})"));
  EXPECT_TRUE(has_error(in_v10, "pipeline.lifecycle_events", ConfigErrorCode::unknown_key));
}

// The workload-registry.v1 fixtures, read as the workloads array of a configuration 1.2: the
// TypeScript contract test reads the same files.
TEST(ConfigV12, AcceptsTheRegistryFixture) {
  const auto registry = test::read_json(test::sensor_fixtures_dir() / "workload-registry" /
                                        "registry.synthetic.v1.json");
  const auto result =
      parse_sensor_config(v12_with(R"("workloads":)" + registry.at("workloads").dump()));
  ASSERT_TRUE(result.has_value());
  const auto& workloads = result.value().workloads;
  ASSERT_EQ(workloads.size(), 4U);
  EXPECT_EQ(workloads[0].workload_class, WorkloadClass::synthetic_test);
  EXPECT_EQ(workloads[1].cgroup, CgroupId{0});
  EXPECT_EQ(workloads[1].cgroup_path, "/agentforge.slice/build-synthetic-7.scope");
  EXPECT_EQ(workloads[2].workload_class, WorkloadClass::deployed);
  EXPECT_FALSE(workloads[3].workload_class.has_value());
}

TEST(ConfigV12, RejectsEveryInvalidRegistryFixture) {
  std::size_t count = 0;
  for (const auto& entry : std::filesystem::directory_iterator(test::sensor_fixtures_dir() /
                                                               "workload-registry" / "invalid")) {
    const auto registry = test::read_json(entry.path());
    EXPECT_FALSE(parse_sensor_config(v12_with(R"("workloads":)" + registry.at("workloads").dump()))
                     .has_value())
        << entry.path().filename();
    ++count;
  }
  EXPECT_GE(count, 12U);
}

// Configuration 1.3 (Phase 1D): the opt-in delivery output, a spool and a delivery section.
using std::chrono::milliseconds;
constexpr std::string_view kSpoolDirectory = "/var/lib/agentforge/sensor";

std::string v13_document(std::string_view extra, std::string_view profile = "development") {
  std::string text(kMinimalV11);
  text.replace(text.find("\"1.1\""), 5, "\"1.3\"");
  text.replace(text.find("development"), 11, profile);
  if (!extra.empty()) {
    text.pop_back();
    text += ",";
    text += extra;
    text += "}";
  }
  return text;
}

// The spool section with its required key and `extra` members.
std::string spool_section(std::string_view extra = "") {
  std::string text = R"("spool":{"directory":")" + std::string(kSpoolDirectory) + "\"";
  if (!extra.empty()) {
    text += ",";
    text += extra;
  }
  return text + "}";
}

// The delivery section with its required keys and `extra` members.
std::string delivery_section(std::string_view extra = "") {
  std::string text =
      R"("delivery":{"host":"receiver.synthetic.test","port":7443,)"
      R"("server_name":"receiver.synthetic.test","ca_file":"/etc/agentforge/sensor/ca.pem",)"
      R"("cert_file":"/etc/agentforge/sensor/collector.pem",)"
      R"("key_file":"/etc/agentforge/sensor/collector.key")";
  if (!extra.empty()) {
    text += ",";
    text += extra;
  }
  return text + "}";
}

std::string v13_output(std::string_view spool_extra = "", std::string_view delivery_extra = "",
                       std::string_view profile = "development") {
  return v13_document(spool_section(spool_extra) + "," + delivery_section(delivery_extra), profile);
}

TEST(ConfigV13, TheDeliveryOutputIsOffUnlessConfigured) {
  for (const std::string& text : {std::string(kMinimal), std::string(kMinimalV11),
                                  v12_with(R"("pipeline":{"poll_batch":8})"), v13_document("")}) {
    const auto result = parse_sensor_config(text);
    ASSERT_TRUE(result.has_value()) << text;
    EXPECT_FALSE(result.value().spool.has_value()) << text;
    EXPECT_FALSE(result.value().delivery.has_value()) << text;
  }
}

TEST(ConfigV13, MinimalSectionsUseTheDefaults) {
  const auto result = parse_sensor_config(v13_output());
  ASSERT_TRUE(result.has_value());
  const SensorConfig& config = result.value();
  ASSERT_TRUE(config.spool.has_value());
  ASSERT_TRUE(config.delivery.has_value());
  SpoolConfig spool;
  spool.directory = std::string(kSpoolDirectory);
  EXPECT_EQ(*config.spool, spool);
  EXPECT_EQ(config.spool->budget_bytes, 64U * 1024U * 1024U);
  EXPECT_EQ(config.spool->segment_bytes, 4U * 1024U * 1024U);
  EXPECT_EQ(config.spool->max_payload_bytes, 1024U * 1024U);
  EXPECT_EQ(config.spool->sync_mode, SpoolSyncMode::every_batch);
  EXPECT_EQ(config.spool->max_quarantine_bytes, 1024U * 1024U);
  const DeliveryConfig& delivery = *config.delivery;
  EXPECT_EQ(delivery.host, "receiver.synthetic.test");
  EXPECT_EQ(delivery.port, 7443U);
  EXPECT_EQ(delivery.server_name, "receiver.synthetic.test");
  EXPECT_EQ(delivery.ca_file, "/etc/agentforge/sensor/ca.pem");
  EXPECT_EQ(delivery.cert_file, "/etc/agentforge/sensor/collector.pem");
  EXPECT_EQ(delivery.key_file, "/etc/agentforge/sensor/collector.key");
  EXPECT_EQ(delivery.batch_max_events, 1000U);
  EXPECT_EQ(delivery.batch_max_bytes, 512U * 1024U);
  EXPECT_EQ(delivery.batch_max_delay, milliseconds{200});
  EXPECT_EQ(delivery.in_flight_window, 16U);
  EXPECT_EQ(delivery.backoff_base, milliseconds{500});
  EXPECT_EQ(delivery.backoff_factor, 2U);
  EXPECT_EQ(delivery.backoff_cap, milliseconds{30'000});
  EXPECT_EQ(delivery.connect_timeout, milliseconds{5'000});
  EXPECT_EQ(delivery.handshake_timeout, milliseconds{5'000});
  EXPECT_EQ(delivery.heartbeat_interval, milliseconds{10'000});
  // The delivery output changes no other setting.
  EXPECT_EQ(config.queue, QueueConfig{});
  EXPECT_EQ(config.pipeline, PipelineConfig{});
  EXPECT_EQ(config.collection, CollectionConfig{});
}

TEST(ConfigV13, ReadsEveryKey) {
  const auto result = parse_sensor_config(v13_output(
      R"("budget_bytes":1048576,"segment_bytes":65536,"max_payload_bytes":16384,)"
      R"("sync_mode":"interval","sync_interval_ms":250,"max_quarantine_bytes":0)",
      R"("batch_max_events":10,"batch_max_bytes":8192,"batch_max_delay_ms":50,)"
      R"("in_flight_window":4,"backoff_base_ms":100,"backoff_factor":3,"backoff_cap_ms":2000,)"
      R"("connect_timeout_ms":1000,"handshake_timeout_ms":2000,"heartbeat_interval_ms":3000)"));
  ASSERT_TRUE(result.has_value());
  const SpoolConfig& spool = *result.value().spool;
  EXPECT_EQ(spool.budget_bytes, 1048576U);
  EXPECT_EQ(spool.segment_bytes, 65536U);
  EXPECT_EQ(spool.max_payload_bytes, 16384U);
  EXPECT_EQ(spool.sync_mode, SpoolSyncMode::interval);
  EXPECT_EQ(spool.sync_interval, milliseconds{250});
  EXPECT_EQ(spool.max_quarantine_bytes, 0U);
  const DeliveryConfig& delivery = *result.value().delivery;
  EXPECT_EQ(delivery.batch_max_events, 10U);
  EXPECT_EQ(delivery.batch_max_bytes, 8192U);
  EXPECT_EQ(delivery.batch_max_delay, milliseconds{50});
  EXPECT_EQ(delivery.in_flight_window, 4U);
  EXPECT_EQ(delivery.backoff_base, milliseconds{100});
  EXPECT_EQ(delivery.backoff_factor, 3U);
  EXPECT_EQ(delivery.backoff_cap, milliseconds{2000});
  EXPECT_EQ(delivery.connect_timeout, milliseconds{1000});
  EXPECT_EQ(delivery.handshake_timeout, milliseconds{2000});
  EXPECT_EQ(delivery.heartbeat_interval, milliseconds{3000});
}

TEST(ConfigV13, NeedsBothSections) {
  auto errors = errors_of(v13_document(spool_section()));
  EXPECT_TRUE(has_error(errors, "delivery", ConfigErrorCode::missing_key));
  errors = errors_of(v13_document(delivery_section()));
  EXPECT_TRUE(has_error(errors, "spool", ConfigErrorCode::missing_key));
  errors = errors_of(v13_document(R"("spool":{},"delivery":{})"));
  EXPECT_TRUE(has_error(errors, "spool.directory", ConfigErrorCode::missing_key));
  for (const std::string_view key :
       {"host", "port", "server_name", "ca_file", "cert_file", "key_file"}) {
    EXPECT_TRUE(has_error(errors, "delivery." + std::string(key), ConfigErrorCode::missing_key))
        << key;
  }
}

TEST(ConfigV13, RejectsInvalidMembers) {
  struct Case {
    std::string_view spool;
    std::string_view delivery;
    std::string_view path;
    ConfigErrorCode code;
  };
  constexpr auto kRange = ConfigErrorCode::out_of_range;
  constexpr auto kValue = ConfigErrorCode::invalid_value;
  constexpr auto kType = ConfigErrorCode::invalid_type;
  for (const auto& item : std::vector<Case>{
           {R"("compression":"zstd")", "", "spool.compression", ConfigErrorCode::unknown_key},
           {R"("budget_bytes":16383)", "", "spool.budget_bytes", kRange},
           {R"("budget_bytes":1099511627777)", "", "spool.budget_bytes", kRange},
           {R"("segment_bytes":8191)", "", "spool.segment_bytes", kRange},
           {R"("segment_bytes":67108865)", "", "spool.segment_bytes", kRange},
           {R"("max_payload_bytes":4095)", "", "spool.max_payload_bytes", kRange},
           {R"("max_payload_bytes":16777217)", "", "spool.max_payload_bytes", kRange},
           {R"("max_quarantine_bytes":1073741825)", "", "spool.max_quarantine_bytes", kRange},
           {R"("budget_bytes":-1)", "", "spool.budget_bytes", kRange},
           {R"("budget_bytes":"1048576")", "", "spool.budget_bytes", kType},
           {R"("sync_mode":"never")", "", "spool.sync_mode", kValue},
           {R"("sync_mode":1)", "", "spool.sync_mode", kType},
           {R"("sync_interval_ms":100)", "", "spool.sync_interval_ms", kValue},
           {R"("sync_mode":"interval","sync_interval_ms":0)", "", "spool.sync_interval_ms", kRange},
           {R"("sync_mode":"interval","sync_interval_ms":60001)", "", "spool.sync_interval_ms",
            kRange},
           {"", R"("tls":"1.2")", "delivery.tls", ConfigErrorCode::unknown_key},
           {"", R"("batch_max_events":0)", "delivery.batch_max_events", kRange},
           {"", R"("batch_max_events":100001)", "delivery.batch_max_events", kRange},
           {"", R"("batch_max_bytes":4095)", "delivery.batch_max_bytes", kRange},
           {"", R"("batch_max_bytes":1048576)", "delivery.batch_max_bytes", kRange},
           {"", R"("batch_max_delay_ms":0)", "delivery.batch_max_delay_ms", kRange},
           {"", R"("batch_max_delay_ms":60001)", "delivery.batch_max_delay_ms", kRange},
           {"", R"("in_flight_window":0)", "delivery.in_flight_window", kRange},
           {"", R"("in_flight_window":1025)", "delivery.in_flight_window", kRange},
           {"", R"("backoff_base_ms":0)", "delivery.backoff_base_ms", kRange},
           {"", R"("backoff_factor":0)", "delivery.backoff_factor", kRange},
           {"", R"("backoff_factor":11)", "delivery.backoff_factor", kRange},
           {"", R"("backoff_cap_ms":86400001)", "delivery.backoff_cap_ms", kRange},
           {"", R"("connect_timeout_ms":99)", "delivery.connect_timeout_ms", kRange},
           {"", R"("handshake_timeout_ms":300001)", "delivery.handshake_timeout_ms", kRange},
           {"", R"("heartbeat_interval_ms":999)", "delivery.heartbeat_interval_ms", kRange},
           {"", R"("heartbeat_interval_ms":60001)", "delivery.heartbeat_interval_ms", kRange},
       }) {
    const auto errors = errors_of(v13_output(item.spool, item.delivery));
    EXPECT_TRUE(has_error(errors, item.path, item.code)) << item.spool << item.delivery;
  }
}

// `text` with the first occurrence of `from` replaced by `to`.
std::string replaced(std::string text, std::string_view from, std::string_view to) {
  const auto at = text.find(from);
  EXPECT_NE(at, std::string::npos) << from;
  if (at != std::string::npos) {
    text.replace(at, from.size(), to);
  }
  return text;
}

TEST(ConfigV13, RejectsInvalidPorts) {
  struct Case {
    std::string_view port;
    ConfigErrorCode code;
  };
  for (const auto& item : {Case{R"("port":0)", ConfigErrorCode::out_of_range},
                           Case{R"("port":65536)", ConfigErrorCode::out_of_range},
                           Case{R"("port":-1)", ConfigErrorCode::out_of_range},
                           Case{R"("port":"7443")", ConfigErrorCode::invalid_type}}) {
    const auto errors = errors_of(replaced(v13_output(), R"("port":7443)", item.port));
    EXPECT_TRUE(has_error(errors, "delivery.port", item.code)) << item.port;
  }
}

TEST(ConfigV13, RejectsInvalidNamesAndPaths) {
  const std::string too_long = "/" + std::string(4096, 'a');
  for (const std::string_view directory :
       {std::string_view{"relative/state"}, std::string_view{"/var/lib/../state"},
        std::string_view{"/var/lib/"}, std::string_view{"/"}, std::string_view{"/var//lib"},
        std::string_view{"/var/./lib"}, std::string_view{too_long}}) {
    const auto errors = errors_of(replaced(v13_output(), kSpoolDirectory, directory));
    EXPECT_TRUE(has_error(errors, "spool.directory", ConfigErrorCode::invalid_value)) << directory;
  }
  for (const std::string_view host : {"", "-receiver", "receiver.", "receiver test", "rec_eiver"}) {
    const auto errors = errors_of(replaced(v13_output(), R"("host":"receiver.synthetic.test")",
                                           R"("host":")" + std::string(host) + "\""));
    EXPECT_TRUE(has_error(errors, "delivery.host", ConfigErrorCode::invalid_value)) << host;
  }
  EXPECT_TRUE(
      has_error(errors_of(replaced(v13_output(), R"("server_name":"receiver.synthetic.test")",
                                   R"("server_name":"receiver/test")")),
                "delivery.server_name", ConfigErrorCode::invalid_value));
  struct File {
    std::string_view key;
    std::string_view path;
  };
  for (const auto& file : {File{"ca_file", "/etc/agentforge/sensor/ca.pem"},
                           File{"cert_file", "/etc/agentforge/sensor/collector.pem"},
                           File{"key_file", "/etc/agentforge/sensor/collector.key"}}) {
    const std::string relative(file.path.substr(1));
    const auto errors = errors_of(replaced(v13_output(), file.path, relative));
    EXPECT_TRUE(
        has_error(errors, "delivery." + std::string(file.key), ConfigErrorCode::invalid_value))
        << file.key;
  }
  EXPECT_TRUE(has_error(errors_of(v13_document(R"("spool":[],)" + delivery_section())), "spool",
                        ConfigErrorCode::invalid_type));
  EXPECT_TRUE(has_error(errors_of(v13_document(spool_section() + R"(,"delivery":"tls")")),
                        "delivery", ConfigErrorCode::invalid_type));
}

TEST(ConfigV13, BoundsMustNest) {
  // A segment holds the largest record, the budget holds a segment, two loss-marker slots and the
  // terminal reserve (segment + 24576, DC-SEN-036), and a batch fits the spool's largest payload.
  auto errors = errors_of(v13_output(R"("segment_bytes":65536,"max_payload_bytes":65536)"));
  EXPECT_TRUE(has_error(errors, "spool.segment_bytes", ConfigErrorCode::invalid_value));
  errors = errors_of(
      v13_output(R"("budget_bytes":65536,"segment_bytes":65536,"max_payload_bytes":4096)"));
  EXPECT_TRUE(has_error(errors, "spool.budget_bytes", ConfigErrorCode::invalid_value));
  errors = errors_of(
      v13_output(R"("budget_bytes":90111,"segment_bytes":65536,"max_payload_bytes":4096)"));
  EXPECT_TRUE(has_error(errors, "spool.budget_bytes", ConfigErrorCode::invalid_value));
  EXPECT_TRUE(parse_sensor_config(v13_output(R"("budget_bytes":90112,"segment_bytes":65536,)"
                                             R"("max_payload_bytes":61440)",
                                             R"("batch_max_bytes":61440)"))
                  .has_value());
  errors = errors_of(v13_output(R"("max_payload_bytes":8192)", R"("batch_max_bytes":8193)"));
  EXPECT_TRUE(has_error(errors, "delivery.batch_max_bytes", ConfigErrorCode::invalid_value));
  errors = errors_of(v13_output("", R"("backoff_base_ms":2000,"backoff_cap_ms":1999)"));
  EXPECT_TRUE(has_error(errors, "delivery.backoff_cap_ms", ConfigErrorCode::invalid_value));
}

TEST(ConfigV13, TheProductionProfileRequiresEveryBatchSync) {
  // A crash in interval mode can lose batches appended since the last fsync without a record.
  auto errors = errors_of(v13_output(R"("sync_mode":"interval")", "", "production"));
  EXPECT_TRUE(has_error(errors, "spool.sync_mode", ConfigErrorCode::policy_violation));
  std::string text = v13_output(R"("sync_mode":"every_batch")", "", "production");
  text.replace(text.find("\"mock\""), 6, "\"linux_ebpf\"");
  EXPECT_TRUE(parse_sensor_config(text).has_value());
  EXPECT_TRUE(parse_sensor_config(v13_output(R"("sync_mode":"interval")")).has_value());
}

TEST(ConfigV13, SectionsAreUnknownKeysInOlderMinors) {
  const std::string sections = spool_section() + "," + delivery_section();
  auto errors = errors_of(v12_with(sections));
  EXPECT_TRUE(has_error(errors, "spool", ConfigErrorCode::unknown_key));
  EXPECT_TRUE(has_error(errors, "delivery", ConfigErrorCode::unknown_key));
  errors = errors_of(with(sections));
  EXPECT_TRUE(has_error(errors, "spool", ConfigErrorCode::unknown_key));
}

TEST(Config, ErrorCodeNames) {
  for (std::size_t index = 0; index < kConfigErrorCodeNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<ConfigErrorCode>(index)), kConfigErrorCodeNames[index]);
  }
}

}  // namespace
}  // namespace agentforge::sensor
