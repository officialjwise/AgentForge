#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/config.hpp"
#include "agentforge/sensor/kernel_names.hpp"
#include "agentforge/sensor/normalizer.hpp"
#include "agentforge/sensor/redaction.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor {
namespace {

using test::sample_file_open;
using test::sample_file_rename;
using test::sample_file_unlink;
using test::sample_tcp_close;
using test::sample_tcp_connect;
using test::sample_tcp_established;

std::filesystem::path file_net_dir() { return test::sensor_fixtures_dir() / "file-net"; }

RedactionPolicy fixture_policy() {
  auto loaded =
      load_redaction_policy(test::sensor_fixtures_dir() / "redaction" / "policy.synthetic.v1.json");
  EXPECT_TRUE(loaded.has_value());
  return loaded.has_value() ? loaded.value() : redact_everything_policy();
}

struct Rig {
  std::unique_ptr<FakeClock> clock = test::fixture_clock();
  StaticWorkloadResolver resolver{test::fixture_workloads(), std::vector<CgroupId>{CgroupId{4242}}};
  FileNetNormalizer normalizer{*clock, resolver, std::string{"test-config-1"}, fixture_policy()};
  NormalizationContext context{test::kCollector, test::boot(1), 1, SourceKind::synthetic_fixture};

  Result<NormalizedEvent> normalize(const wire::ParsedEvent& event) {
    return normalizer.normalize(event, context);
  }
};

wire::ParsedFile& file_of(wire::ParsedEvent& event) {
  return std::get<wire::ParsedFile>(event.detail);
}

wire::ParsedNetwork& network_of(wire::ParsedEvent& event) {
  return std::get<wire::ParsedNetwork>(event.detail);
}

void set_path(wire::ParsedPath& path, std::string_view text) {
  path.text = *decltype(path.text)::from(text);
}

// The synthetic events of the shared golden files, in order.
std::vector<wire::ParsedEvent> golden_file_inputs() {
  std::vector<wire::ParsedEvent> events;
  events.push_back(sample_file_open());  // verbatim, create for write
  {
    wire::ParsedEvent event = sample_file_open();  // read-only open that fails with ENOENT
    file_of(event).flags = 02000000;               // O_CLOEXEC
    file_of(event).mode = 0;
    file_of(event).result = -2;
    set_path(file_of(event).path, "/srv/synthetic/work/missing.txt");
    events.push_back(event);
  }
  {
    wire::ParsedEvent event = sample_file_open();  // prefix_only rule
    file_of(event).flags = 0;
    file_of(event).mode = 0;
    set_path(file_of(event).path, "/srv/synthetic/other/report.txt");
    events.push_back(event);
  }
  {
    wire::ParsedEvent event = sample_file_open();  // no rule: default action
    file_of(event).flags = 0;
    file_of(event).mode = 0;
    file_of(event).abi = AF_RAW_ABI_LINUX_GENERIC;
    set_path(file_of(event).path, "/etc/hostname");
    events.push_back(event);
  }
  {
    wire::ParsedEvent event = sample_file_open();  // path and flags the kernel could not read
    file_of(event).flags = 0;
    file_of(event).mode = 0;
    file_of(event).path = {};
    file_of(event).path.read_failed = true;
    file_of(event).how_read_failed = true;
    file_of(event).result = -14;
    events.push_back(event);
  }
  events.push_back(sample_file_rename());
  {
    wire::ParsedEvent event = sample_file_unlink();  // relative to a descriptor: default action
    events.push_back(event);
  }
  {
    wire::ParsedEvent event = sample_file_unlink();  // rmdir through unlinkat
    file_of(event).dirfd = AF_RAW_DIRFD_CWD;
    file_of(event).flags = 0x200;
    file_of(event).result = 0;
    set_path(file_of(event).path, "/srv/synthetic/work/empty-dir");
    events.push_back(event);
  }
  for (std::size_t index = 0; index < events.size(); ++index) {
    events[index].monotonic_ns = 1'100'000'000 + (index * 10'000'000);
  }
  return events;
}

std::vector<wire::ParsedEvent> golden_network_inputs() {
  std::vector<wire::ParsedEvent> events{sample_tcp_connect(), sample_tcp_established(),
                                        sample_tcp_close()};
  {
    // A connect to an RFC 5737 documentation address that fails: closed straight from syn_sent.
    wire::ParsedEvent connect = sample_tcp_connect();
    network_of(connect).src_addr = {192, 0, 2, 10};
    network_of(connect).dst_addr = {198, 51, 100, 20};
    network_of(connect).dst_port = 443;
    network_of(connect).socket_cookie = 9002;
    events.push_back(connect);
    wire::ParsedEvent close = connect;
    network_of(close).operation = wire::NetworkOperation::tcp_close;
    network_of(close).src_port = 40001;
    network_of(close).old_state = AF_RAW_TCP_SYN_SENT;
    network_of(close).new_state = AF_RAW_TCP_CLOSE;
    network_of(close).attribution = AF_RAW_ATTRIBUTION_SOCKET_MAP;
    events.push_back(close);
  }
  {
    // IPv6 loopback and an RFC 3849 documentation address.
    wire::ParsedEvent loopback = sample_tcp_connect();
    network_of(loopback).family = AF_RAW_FAMILY_IPV6;
    network_of(loopback).src_addr = {};
    network_of(loopback).src_addr[15] = 1;
    network_of(loopback).dst_addr = network_of(loopback).src_addr;
    network_of(loopback).socket_cookie = 9003;
    events.push_back(loopback);
    wire::ParsedEvent documentation = loopback;
    network_of(documentation).src_addr = {0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0,
                                          0,    0,    0,    0,    0, 0, 0, 1};
    network_of(documentation).dst_addr = {0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0,
                                          0,    0,    0,    0,    0, 0, 0, 2};
    network_of(documentation).socket_cookie = 0;
    events.push_back(documentation);
  }
  for (std::size_t index = 0; index < events.size(); ++index) {
    events[index].monotonic_ns = 1'400'000'000 + (index * 10'000'000);
  }
  return events;
}

std::string render(const std::vector<wire::ParsedEvent>& inputs, std::uint64_t first_sequence) {
  Rig rig;
  std::string out;
  std::uint64_t sequence = first_sequence;
  for (const wire::ParsedEvent& input : inputs) {
    // Through the wire form, as in live operation.
    const auto parsed = wire::parse_raw_event(mock::encode(input).view());
    EXPECT_TRUE(parsed.has_value());
    if (!parsed.has_value()) {
      continue;
    }
    auto normalized = rig.normalize(parsed.value());
    EXPECT_TRUE(normalized.has_value());
    if (!normalized.has_value()) {
      continue;
    }
    normalized.value().event.sequence = sequence++;
    out += to_json_line(normalized.value());
    out.push_back('\n');
  }
  return out;
}

std::string read_file(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  EXPECT_TRUE(input) << path;
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

TEST(FileNetGolden, FileEventsMatchTheSharedFixture) {
  const auto path = file_net_dir() / "file-events.synthetic.v1.jsonl";
  const std::string output = render(golden_file_inputs(), 1);
  static_cast<void>(test::update_golden(path, output));
  EXPECT_EQ(output, read_file(path));
}

TEST(FileNetGolden, NetworkEventsMatchTheSharedFixture) {
  const auto path = file_net_dir() / "network-events.synthetic.v1.jsonl";
  const std::string output = render(golden_network_inputs(), 9);
  static_cast<void>(test::update_golden(path, output));
  EXPECT_EQ(output, read_file(path));
}

TEST(FileNetNormalizer, FileOpenFields) {
  Rig rig;
  const auto normalized = rig.normalize(sample_file_open());
  ASSERT_TRUE(normalized.has_value());
  const NormalizedEvent& event = normalized.value();
  const auto& file = std::get<FileDetail>(event.detail);
  EXPECT_EQ(file.operation, wire::FileOperation::open);
  EXPECT_EQ(file.tid, 4101U);
  EXPECT_EQ(file.dirfd, AF_RAW_DIRFD_CWD);
  EXPECT_EQ(file.path.text, "/srv/synthetic/work/alpha.txt");
  EXPECT_EQ(file.path.redaction, PathRedaction::verbatim);
  EXPECT_FALSE(file.path.truncated);
  EXPECT_FALSE(file.new_dirfd.has_value());
  EXPECT_FALSE(file.new_path.has_value());
  EXPECT_EQ(file.flags, 01101U);
  EXPECT_EQ(file.mode, 0644U);
  EXPECT_EQ(file.error_number, 0);
  EXPECT_EQ(file.redaction_policy_version, "synthetic-policy-1");
  // The identity block follows the process event rules.
  EXPECT_EQ(event.event.source_kind, SourceKind::synthetic_fixture);
  EXPECT_EQ(event.event.collector_id, test::kCollector);
  EXPECT_EQ(event.event.process.pid, 4100U);
  EXPECT_EQ(event.event.process.start_time_ns, 1'000'000'000U);
  EXPECT_EQ(event.event.process.comm, "syn-shell");
  EXPECT_EQ(event.event.cgroup_id, 4242U);
  EXPECT_EQ(event.event.synthetic_workload_id, "wl-synthetic-0001");
  EXPECT_EQ(event.event.observed_time_utc, "2026-01-01T00:00:01.100000000Z");
  EXPECT_FALSE(event.event.parent.has_value());
  EXPECT_FALSE(event.event.exit_code.has_value());
  EXPECT_EQ(event.workload.workload_id, "wl-synthetic-0001");
  EXPECT_EQ(event.config_version, "test-config-1");
  EXPECT_EQ(event.event.sequence, 0U);
}

TEST(FileNetNormalizer, ModeIsKnownOnlyWhenTheOpenCreates) {
  Rig rig;
  wire::ParsedEvent event = sample_file_open();
  file_of(event).flags = 02;  // O_RDWR without O_CREAT: the mode argument means nothing
  file_of(event).mode = 0;
  auto normalized = rig.normalize(event);
  ASSERT_TRUE(normalized.has_value());
  EXPECT_FALSE(std::get<FileDetail>(normalized.value().detail).mode.has_value());

  file_of(event).flags = 0100;  // O_CREAT with mode 0
  normalized = rig.normalize(event);
  ASSERT_TRUE(normalized.has_value());
  EXPECT_EQ(std::get<FileDetail>(normalized.value().detail).mode, 0U);

  // An unlink and a rename never have a mode.
  normalized = rig.normalize(sample_file_rename());
  ASSERT_TRUE(normalized.has_value());
  EXPECT_FALSE(std::get<FileDetail>(normalized.value().detail).mode.has_value());
}

TEST(FileNetNormalizer, FailedCallCarriesItsErrno) {
  Rig rig;
  const auto normalized = rig.normalize(sample_file_unlink());
  ASSERT_TRUE(normalized.has_value());
  const auto& file = std::get<FileDetail>(normalized.value().detail);
  EXPECT_EQ(file.error_number, 2);
  EXPECT_EQ(file.dirfd, 7);
  // A relative path is never written, whatever directory the descriptor names.
  EXPECT_EQ(file.path.text, "<redacted>");
  EXPECT_EQ(file.path.redaction, PathRedaction::redacted);
  const auto json = nlohmann::json::parse(to_json_line(normalized.value()));
  EXPECT_EQ(json.at("result"), "ENOENT");
  EXPECT_EQ(json.at("errno"), 2);
  EXPECT_EQ(json.at("dirfd"), (nlohmann::json{{"kind", "descriptor"}, {"fd", 7}}));
}

TEST(FileNetNormalizer, RenameRedactsBothPaths) {
  Rig rig;
  wire::ParsedEvent event = sample_file_rename();
  set_path(file_of(event).new_path, "/srv/synthetic/other/renamed.txt");
  file_of(event).new_dirfd = 9;
  const auto normalized = rig.normalize(event);
  ASSERT_TRUE(normalized.has_value());
  const auto& file = std::get<FileDetail>(normalized.value().detail);
  EXPECT_EQ(file.path.text, "/srv/synthetic/work/alpha.txt");
  ASSERT_TRUE(file.new_path.has_value());
  EXPECT_EQ(file.new_path->text, "/srv/synthetic/<redacted>");
  EXPECT_EQ(file.new_path->redaction, PathRedaction::prefix_only);
  EXPECT_EQ(file.new_dirfd, 9);
  EXPECT_EQ(file.flags, 1U);
}

TEST(FileNetNormalizer, DropRuleOnEitherPathDropsTheEvent) {
  Rig rig;
  wire::ParsedEvent open = sample_file_open();
  set_path(file_of(open).path, "/srv/synthetic/work/private/key.pem");
  auto result = rig.normalize(open);
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, ErrorCode::dropped_by_policy);
  // The error text never repeats the path.
  EXPECT_EQ(result.error().message.find("key.pem"), std::string::npos);

  wire::ParsedEvent rename = sample_file_rename();
  set_path(file_of(rename).new_path, "/srv/synthetic/work/private/moved.txt");
  result = rig.normalize(rename);
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, ErrorCode::dropped_by_policy);
}

TEST(FileNetNormalizer, UnreadablePathAndFlagsAreNull) {
  Rig rig;
  wire::ParsedEvent event = sample_file_open();
  file_of(event).path = {};
  file_of(event).path.read_failed = true;
  file_of(event).how_read_failed = true;
  file_of(event).flags = 0;
  file_of(event).mode = 0;
  const auto normalized = rig.normalize(event);
  ASSERT_TRUE(normalized.has_value());
  const auto& file = std::get<FileDetail>(normalized.value().detail);
  EXPECT_FALSE(file.path.text.has_value());
  EXPECT_EQ(file.path.redaction, PathRedaction::unavailable);
  EXPECT_FALSE(file.flags.has_value());
  EXPECT_FALSE(file.mode.has_value());
  const auto json = nlohmann::json::parse(to_json_line(normalized.value()));
  EXPECT_TRUE(json.at("path").is_null());
  EXPECT_TRUE(json.at("flags").is_null());
  EXPECT_TRUE(json.at("mode").is_null());
}

TEST(FileNetNormalizer, TruncatedPathKeepsItsFlag) {
  Rig rig;
  wire::ParsedEvent event = sample_file_open();
  const std::string prefix = "/srv/synthetic/work/";
  set_path(file_of(event).path, prefix + std::string(255 - prefix.size(), 'n'));
  file_of(event).path.truncated = true;
  const auto normalized = rig.normalize(event);
  ASSERT_TRUE(normalized.has_value());
  const auto& file = std::get<FileDetail>(normalized.value().detail);
  EXPECT_TRUE(file.path.truncated);
  ASSERT_TRUE(file.path.text.has_value());
  EXPECT_EQ(file.path.text->size(), 255U);
}

TEST(FileNetNormalizer, OutOfScopeAndInvalidRecords) {
  Rig rig;
  wire::ParsedEvent other = sample_file_open();
  other.cgroup_id = 5555;
  // Scope is decided before the path is looked at: a drop-rule path out of scope is filtered.
  set_path(file_of(other).path, "/srv/synthetic/work/private/key.pem");
  auto result = rig.normalize(other);
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, ErrorCode::out_of_scope);

  wire::ParsedEvent network = sample_tcp_connect();
  network.cgroup_id = 0;
  result = rig.normalize(network);
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, ErrorCode::out_of_scope);

  wire::ParsedEvent zero = sample_file_open();
  zero.pid = 0;
  result = rig.normalize(zero);
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().code, ErrorCode::invalid_record);
}

TEST(FileNetNormalizer, TcpConnectFields) {
  Rig rig;
  const auto normalized = rig.normalize(sample_tcp_connect());
  ASSERT_TRUE(normalized.has_value());
  const auto& network = std::get<NetworkDetail>(normalized.value().detail);
  EXPECT_EQ(network.operation, wire::NetworkOperation::tcp_connect);
  EXPECT_EQ(network.src_addr, "127.0.0.1");
  EXPECT_EQ(network.dst_addr, "127.0.0.1");
  // The kernel has not chosen the source port at connect time.
  EXPECT_FALSE(network.src_port.has_value());
  EXPECT_EQ(network.dst_port, 18080);
  EXPECT_EQ(network.addr_scope, AddressScope::loopback);
  EXPECT_EQ(network.attribution, AF_RAW_ATTRIBUTION_PROCESS_CONTEXT);
  EXPECT_EQ(network.socket_cookie, 9001U);
  const auto json = nlohmann::json::parse(to_json_line(normalized.value()));
  EXPECT_EQ(json.at("schema"), "agentforge.sensor.network_event");
  EXPECT_EQ(json.at("operation"), "tcp_connect");
  EXPECT_EQ(json.at("old_state"), "close");
  EXPECT_EQ(json.at("new_state"), "syn_sent");
  EXPECT_TRUE(json.at("src_port").is_null());
  EXPECT_EQ(json.at("attribution"), "process_context");
  EXPECT_EQ(json.at("direction"), "outbound");
  EXPECT_EQ(json.at("protocol"), "tcp");
  EXPECT_EQ(json.at("socket_cookie"), "9001");
}

TEST(FileNetNormalizer, LaterTransitionsKeepTheConnectingProcess) {
  Rig rig;
  const auto established = rig.normalize(sample_tcp_established());
  const auto closed = rig.normalize(sample_tcp_close());
  ASSERT_TRUE(established.has_value());
  ASSERT_TRUE(closed.has_value());
  for (const auto* event : {&established.value(), &closed.value()}) {
    const auto& network = std::get<NetworkDetail>(event->detail);
    EXPECT_EQ(network.attribution, AF_RAW_ATTRIBUTION_SOCKET_MAP);
    EXPECT_EQ(network.src_port, 40000);
    EXPECT_EQ(event->event.process.pid, 4100U);
    EXPECT_EQ(event->event.process.start_time_ns, 1'000'000'000U);
  }
}

TEST(FileNetNormalizer, UnassignedAddressesAndPortsAreNull) {
  Rig rig;
  wire::ParsedEvent event = sample_tcp_connect();
  network_of(event).src_addr = {};
  network_of(event).dst_addr = {};
  network_of(event).dst_port = 0;
  network_of(event).socket_cookie = 0;
  const auto normalized = rig.normalize(event);
  ASSERT_TRUE(normalized.has_value());
  const auto& network = std::get<NetworkDetail>(normalized.value().detail);
  EXPECT_FALSE(network.src_addr.has_value());
  EXPECT_FALSE(network.dst_addr.has_value());
  EXPECT_FALSE(network.dst_port.has_value());
  EXPECT_FALSE(network.socket_cookie.has_value());
  EXPECT_EQ(network.addr_scope, AddressScope::unknown);
}

TEST(FileNetNormalizer, ProcessRecordsAreNormalizedExactlyAsBefore) {
  Rig rig;
  ProcessNormalizer process(*rig.clock, rig.resolver, std::string{"test-config-1"});
  for (const wire::ParsedEvent& event : {test::sample_exec(), test::sample_exit()}) {
    const auto expected = process.normalize(event, rig.context);
    const auto actual = rig.normalize(event);
    ASSERT_TRUE(expected.has_value());
    ASSERT_TRUE(actual.has_value());
    EXPECT_EQ(actual.value(), expected.value());
    EXPECT_EQ(to_json_line(actual.value()), to_json_line(expected.value()));
    EXPECT_TRUE(std::holds_alternative<std::monostate>(actual.value().detail));
  }
}

TEST(FileNetNormalizer, FileJsonHasEveryContractField) {
  Rig rig;
  const auto normalized = rig.normalize(sample_file_rename());
  ASSERT_TRUE(normalized.has_value());
  const auto json = nlohmann::json::parse(to_json_line(normalized.value()));
  for (const char* field : {"schema",
                            "schema_version",
                            "source_kind",
                            "collector_id",
                            "boot_id",
                            "stream_epoch",
                            "sequence",
                            "monotonic_ns",
                            "observed_time_utc",
                            "process",
                            "tid",
                            "cgroup_id",
                            "synthetic_workload_id",
                            "workload",
                            "config_version",
                            "time_uncertainty_ns",
                            "operation",
                            "dirfd",
                            "path",
                            "path_truncated",
                            "path_redaction",
                            "path_resolution",
                            "new_dirfd",
                            "new_path",
                            "new_path_truncated",
                            "new_path_redaction",
                            "flags",
                            "mode",
                            "result",
                            "errno",
                            "redaction_policy_version"}) {
    EXPECT_TRUE(json.contains(field)) << field;
  }
  EXPECT_EQ(json.size(), 31U);
  EXPECT_EQ(json.at("schema"), "agentforge.sensor.file_event");
  EXPECT_EQ(json.at("schema_version"), "1.1");
  EXPECT_EQ(json.at("workload").size(), 8U);  // the 1.1 attribution members are always written
  EXPECT_EQ(json.at("path_resolution"), "unresolved_requested");
  EXPECT_EQ(json.at("flags").at("names"), nlohmann::json::array({"RENAME_NOREPLACE"}));
  EXPECT_TRUE(json.at("flags").at("abi").is_null());
  // No field that could hold content, arguments or environment exists.
  for (const char* forbidden : {"content", "data", "payload", "argv", "env", "filename", "fd"}) {
    EXPECT_FALSE(json.contains(forbidden)) << forbidden;
  }
}

// A source that hands out a fixed list of records, for pipeline tests of record kinds the fixture
// replay (MockEventSource) does not produce.
class RecordListSource final : public EventSource {
 public:
  explicit RecordListSource(std::vector<RawRecord> records) : records_(std::move(records)) {}

  Result<void> start(const SourceStartOptions& /*options*/) override {
    return Result<void>::success();
  }
  Result<std::size_t> poll(std::span<RawRecord> out,
                           std::chrono::milliseconds /*timeout*/) override {
    const std::lock_guard lock(mutex_);
    std::size_t count = 0;
    while (count < out.size() && next_ < records_.size()) {
      out[count++] = records_[next_++];
    }
    return Result<std::size_t>::success(count);
  }
  void stop() noexcept override {}
  [[nodiscard]] SourceKind kind() const noexcept override { return SourceKind::synthetic_fixture; }
  [[nodiscard]] SourceCapabilities capabilities() const override {
    return SourceCapabilities{{HookReport{"test.record_list", HookStatus::attached, "test"}}};
  }
  [[nodiscard]] SourceCounters counters() const noexcept override {
    const std::lock_guard lock(mutex_);
    return SourceCounters{next_, 0, 0};
  }
  [[nodiscard]] bool exhausted() const noexcept override {
    const std::lock_guard lock(mutex_);
    return next_ >= records_.size();
  }

 private:
  mutable std::mutex mutex_;
  std::vector<RawRecord> records_;
  std::size_t next_{0};
};

TEST(FileNetPipeline, MixedStreamSharesOneSequenceAndCountsPolicyDrops) {
  wire::ParsedEvent dropped = sample_file_open();
  set_path(file_of(dropped).path, "/srv/synthetic/work/private/key.pem");
  wire::ParsedEvent out_of_scope = sample_tcp_connect();
  out_of_scope.cgroup_id = 7777;
  std::vector<RawRecord> records;
  for (const wire::ParsedEvent& event :
       {test::sample_exec(), sample_file_open(), dropped, sample_tcp_connect(), out_of_scope,
        sample_tcp_established(), sample_file_rename(), sample_tcp_close(), test::sample_exit()}) {
    records.push_back(mock::encode(event));
  }
  RawRecord malformed = mock::encode(sample_tcp_close());
  malformed.bytes[offsetof(af_raw_tcp_state, family)] = std::byte{9};
  records.push_back(malformed);

  auto clock = test::fixture_clock();
  RecordListSource source(std::move(records));
  StaticWorkloadResolver resolver(test::fixture_workloads(), std::vector<CgroupId>{CgroupId{4242}});
  FileNetNormalizer normalizer(*clock, resolver, std::string{"test-config-1"}, fixture_policy());
  InMemorySink sink;
  RecordingHealthReporter reporter;
  PipelineOptions options;
  options.collector_id = std::string{test::kCollector};
  options.config_version = "test-config-1";
  auto created = SensorPipeline::create(
      std::move(options), SensorPipeline::Parts{source, normalizer, sink, *clock, reporter});
  ASSERT_TRUE(created.has_value());
  auto& pipeline = *created.value();
  ASSERT_TRUE(pipeline.start().has_value());
  ASSERT_TRUE(pipeline.wait_until_idle(std::chrono::milliseconds{10'000}));
  pipeline.stop();

  const auto events = sink.events();
  ASSERT_EQ(events.size(), 7U);
  for (std::size_t index = 0; index < events.size(); ++index) {
    EXPECT_EQ(events[index].event.sequence, index + 1) << index;
  }
  EXPECT_TRUE(std::holds_alternative<std::monostate>(events[0].detail));
  EXPECT_TRUE(std::holds_alternative<FileDetail>(events[1].detail));
  EXPECT_TRUE(std::holds_alternative<NetworkDetail>(events[2].detail));
  EXPECT_TRUE(std::holds_alternative<NetworkDetail>(events[3].detail));
  EXPECT_TRUE(std::holds_alternative<FileDetail>(events[4].detail));
  EXPECT_TRUE(std::holds_alternative<NetworkDetail>(events[5].detail));
  EXPECT_TRUE(std::holds_alternative<std::monostate>(events[6].detail));

  const HealthSnapshot snapshot = pipeline.snapshot();
  const StageCounters& counters = snapshot.counters;
  EXPECT_EQ(counters.source.received, 10U);
  EXPECT_EQ(counters.parser.accepted, 9U);
  EXPECT_EQ(counters.parser.rejected, 1U);
  EXPECT_EQ(
      counters.parser
          .rejected_by_code[static_cast<std::size_t>(wire::ParseErrorCode::invalid_field_value)],
      1U);
  EXPECT_EQ(counters.normalizer.normalized, 7U);
  EXPECT_EQ(counters.normalizer.filtered, 1U);
  EXPECT_EQ(counters.normalizer.dropped_by_policy, 1U);
  EXPECT_EQ(counters.normalizer.failed, 0U);
  test::expect_reconciled(counters);
  // A policy drop is a decision, not a failure: it does not degrade the sensor by itself.
  EXPECT_EQ(std::count(snapshot.degraded_reasons.begin(), snapshot.degraded_reasons.end(),
                       DegradedReason::normalization_failures),
            0);
}

TEST(FileNetPrivacy, NoOutputCarriesAnUnredactedPathOrTheMarker) {
  // The marker stands for sensitive text in a path that the policy does not allow in full.
  const std::string marker = "AFMARKER-7f3c9d";
  Rig rig;
  std::string outputs;
  for (const std::string& path :
       {"/home/person/" + marker + ".txt", "/srv/synthetic/other/" + marker,
        marker + "/relative.txt", "/srv/synthetic/work/../" + marker}) {
    wire::ParsedEvent event = sample_file_open();
    set_path(file_of(event).path, path);
    const auto normalized = rig.normalize(event);
    ASSERT_TRUE(normalized.has_value()) << path;
    outputs += to_json_line(normalized.value());
  }
  wire::ParsedEvent rename = sample_file_rename();
  set_path(file_of(rename).new_path, "/var/tmp/" + marker);
  const auto renamed = rig.normalize(rename);
  ASSERT_TRUE(renamed.has_value());
  outputs += to_json_line(renamed.value());
  wire::ParsedEvent dropped = sample_file_open();
  set_path(file_of(dropped).path, "/srv/synthetic/work/private/" + marker);
  const auto result = rig.normalize(dropped);
  ASSERT_FALSE(result.has_value());
  outputs += result.error().message;
  EXPECT_EQ(outputs.find(marker), std::string::npos);
  EXPECT_EQ(outputs.find("AFMARKER"), std::string::npos);
}

}  // namespace
}  // namespace agentforge::sensor
