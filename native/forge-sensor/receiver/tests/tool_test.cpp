#include "agentforge/sensor/receiver/tool.hpp"

#include <array>
#include <atomic>
#include <chrono>
#include <csignal>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/transport/testing/memory_connection.hpp"
#include "memory_file_system.hpp"
#include "receiver_test_support.hpp"

namespace agentforge::sensor::receiver {
namespace {

using namespace std::chrono_literals;
using Json = nlohmann::json;
using spool::Bytes;
using spool::testing::MemoryFileSystem;
using testing::make_batch;
using testing::status_of;
using testing::test_boot_id;
using testing::test_stream;
using testing::TestClient;
using transport::AckStatus;
using ListenerResult = Result<std::unique_ptr<transport::Listener>, transport::ConnectionError>;

constexpr std::uint64_t kNanosecondsPerSecond = 1'000'000'000;
const std::string kEnrollmentFile = "/config/enrollment.json";
const std::string kPortFile = "/work/port";
const std::string kSummaryFile = "/work/summary.json";
constexpr std::string_view kEnrollment =
    R"({"format":"agentforge.sensor.receiver_enrollment","version":1,"collectors":["collector-1"]})";

std::vector<std::string_view> with_required(const std::vector<std::string_view>& extra) {
  std::vector<std::string_view> arguments{
      "--ca",       "ca.pem",       "--cert",          "server.pem",  "--key",
      "server.key", "--enrollment", "enrollment.json", "--state-dir", "state"};
  arguments.insert(arguments.end(), extra.begin(), extra.end());
  return arguments;
}

// The error message of a refused command line; empty when it was accepted.
std::string refusal_of(const std::vector<std::string_view>& arguments) {
  const auto parsed = parse_command_line(arguments);
  return parsed ? std::string() : parsed.error().message;
}

std::string refusal(const std::vector<std::string_view>& extra) {
  return refusal_of(with_required(extra));
}

// The options of an accepted command line (the required options plus `extra`).
std::optional<ToolOptions> options_of(const std::vector<std::string_view>& extra) {
  const auto parsed = parse_command_line(with_required(extra));
  if (!parsed) {
    ADD_FAILURE() << parsed.error().message;
    return std::nullopt;
  }
  return parsed.value().options;
}

bool contains(const std::string& text, std::string_view part) {
  return text.find(part) != std::string::npos;
}

std::string text_of(const Bytes& bytes) { return {bytes.begin(), bytes.end()}; }

template <typename Condition>
bool eventually(const Condition& condition) {
  const auto deadline = std::chrono::steady_clock::now() + 5s;
  while (!condition()) {
    if (std::chrono::steady_clock::now() >= deadline) {
      return false;
    }
    std::this_thread::sleep_for(1ms);
  }
  return true;
}

void write_text(MemoryFileSystem& file_system, const std::string& path, std::string_view text) {
  auto file = file_system.create_file(path, spool::CreateMode::truncate);
  ASSERT_TRUE(file);
  ASSERT_TRUE(file.value()->append(Bytes(text.begin(), text.end())));
  ASSERT_TRUE(file.value()->sync());
  ASSERT_TRUE(file.value()->close());
}

// run_tool() over a MemoryNetwork, a MemoryFileSystem and a FakeClock.
class ToolHarness {
 public:
  ToolHarness() {
    EXPECT_TRUE(file_system.create_private_directory("/config"));
    EXPECT_TRUE(file_system.create_private_directory("/work"));
    write_text(file_system, kEnrollmentFile, kEnrollment);
    options.ca_file = "/config/ca.pem";
    options.cert_file = "/config/server.pem";
    options.key_file = "/config/server.key";
    options.enrollment_file = kEnrollmentFile;
    options.state_directory = "/state";
    options.port_file = kPortFile;
    options.summary_file = kSummaryFile;
  }
  ToolHarness(const ToolHarness&) = delete;
  ToolHarness& operator=(const ToolHarness&) = delete;
  ToolHarness(ToolHarness&&) = delete;
  ToolHarness& operator=(ToolHarness&&) = delete;
  ~ToolHarness() {
    if (thread.joinable()) {
      (void)stop_and_join();
    }
  }

  ListenerFactory factory() {
    return [this](const ToolOptions& given) {
      ca_file_seen = given.ca_file;
      return ListenerResult::success(network.listener());
    };
  }

  // Runs the tool synchronously; `stop` is set first, so a run that reaches serving ends at once.
  int run_now(const ListenerFactory& make_listener) {
    stop.store(true);
    return run_tool(options, make_listener, stop, out, err, file_system, clock);
  }
  int run_now() { return run_now(factory()); }

  void start() {
    thread = std::thread([this] {
      status = run_tool(options, factory(), stop, out, err, file_system, clock);
      finished.store(true);
    });
  }
  [[nodiscard]] bool done() const noexcept { return finished.load(); }
  int stop_and_join() {
    stop.store(true);
    thread.join();
    return status;
  }

  bool wait_listening() {
    return eventually([this] { return file_system.contents(kPortFile).has_value(); });
  }

  std::unique_ptr<TestClient> connect() {
    auto connection = network.connector()->connect(1000ms);
    if (!connection) {
      ADD_FAILURE() << connection.error().message;
      return nullptr;
    }
    return std::make_unique<TestClient>(std::move(connection).value());
  }

  [[nodiscard]] std::optional<Json> summary_file() const {
    const auto bytes = file_system.contents(kSummaryFile);
    if (!bytes.has_value()) {
      return std::nullopt;
    }
    // In place: gcc's -Wconversion finds the implicit conversion from a json ambiguous.
    return std::optional<Json>(std::in_place, Json::parse(text_of(*bytes)));
  }

  MemoryFileSystem file_system;
  FakeClock clock{test_boot_id(), kNanosecondsPerSecond, std::nullopt};
  transport::testing::MemoryNetwork network{"collector-1"};
  ToolOptions options;
  std::atomic<bool> stop{false};
  std::ostringstream out;
  std::ostringstream err;
  std::string ca_file_seen;

  std::thread thread;
  int status{-1};
  std::atomic<bool> finished{false};
};

// ----- Command line -----

TEST(ToolCommandLine, ReadsTheRequiredOptionsAndAppliesDefaults) {
  const auto options = options_of({});
  ASSERT_TRUE(options.has_value());
  EXPECT_EQ(options->listen_host, "127.0.0.1");
  EXPECT_EQ(options->listen_port, 0U);
  EXPECT_EQ(options->ca_file, "ca.pem");
  EXPECT_EQ(options->cert_file, "server.pem");
  EXPECT_EQ(options->key_file, "server.key");
  EXPECT_EQ(options->enrollment_file, "enrollment.json");
  EXPECT_EQ(options->state_directory, "state");
  EXPECT_EQ(options->max_sessions, 4U);
  EXPECT_EQ(options->limits, transport::ServerLimits{});
  EXPECT_EQ(options->hello_timeout, 10000ms);
  EXPECT_EQ(options->max_collector_bytes, std::uint64_t{1} << 30U);
  EXPECT_EQ(options->max_segment_bytes, std::uint64_t{16} << 20U);
  EXPECT_EQ(options->run_duration, 0s);
  EXPECT_TRUE(options->summary_file.empty());
  EXPECT_TRUE(options->port_file.empty());
  EXPECT_FALSE(options->hooks.any());
}

TEST(ToolCommandLine, ReadsEveryOption) {
  const auto options = options_of({"--listen",
                                   "127.0.0.2:7443",
                                   "--max-sessions",
                                   "8",
                                   "--max-frame-bytes",
                                   "65536",
                                   "--max-batch-events",
                                   "50",
                                   "--max-batch-bytes",
                                   "32768",
                                   "--heartbeat-interval-ms",
                                   "2000",
                                   "--hello-timeout-ms",
                                   "500",
                                   "--max-collector-bytes",
                                   "4294967296",
                                   "--max-segment-bytes",
                                   "2097152",
                                   "--run-seconds",
                                   "30",
                                   "--summary",
                                   "summary.json",
                                   "--port-file=port.txt"});
  ASSERT_TRUE(options.has_value());
  EXPECT_EQ(options->listen_host, "127.0.0.2");
  EXPECT_EQ(options->listen_port, 7443U);
  EXPECT_EQ(options->max_sessions, 8U);
  EXPECT_EQ(options->limits, (transport::ServerLimits{65536, 50, 32768, 2000}));
  EXPECT_EQ(options->hello_timeout, 500ms);
  EXPECT_EQ(options->max_collector_bytes, std::uint64_t{4294967296});
  EXPECT_EQ(options->max_segment_bytes, std::uint64_t{2097152});
  EXPECT_EQ(options->run_duration, 30s);
  EXPECT_EQ(options->summary_file, "summary.json");
  EXPECT_EQ(options->port_file, "port.txt");
}

TEST(ToolCommandLine, ListensOnNumericLoopbackAddressesOnly) {
  const auto ipv6 = options_of({"--listen", "[::1]:9000"});
  ASSERT_TRUE(ipv6.has_value());
  EXPECT_EQ(ipv6->listen_host, "::1");
  EXPECT_EQ(ipv6->listen_port, 9000U);
  for (const std::string_view listen :
       {"localhost:9000", "0.0.0.0:9000", "10.0.0.1:9000", "[::]:9000", "::1:9000", "127.0.0.1",
        "127.0.0.1:", "127.0.0.1:65536", "127.0.0.1:-1", "127.0.0.1:09", "[::1]9000"}) {
    EXPECT_FALSE(refusal({"--listen", listen}).empty()) << listen;
  }
}

TEST(ToolCommandLine, RecognizesLoopbackAddresses) {
  for (const std::string_view host : {"127.0.0.1", "127.1.2.3", "127.255.255.254", "::1"}) {
    EXPECT_TRUE(is_loopback_address(host)) << host;
  }
  for (const std::string_view host :
       {"", "localhost", "127.0.0", "127.0.0.1.1", "127.0.0.01", "127.0.0.256", "127..0.1",
        "128.0.0.1", "0.0.0.0", "[::1]", "::", "0:0:0:0:0:0:0:1", " 127.0.0.1", "127.0.0.1 "}) {
    EXPECT_FALSE(is_loopback_address(host)) << '"' << host << '"';
  }
}

TEST(ToolCommandLine, RefusesBadCommandLines) {
  for (const auto& extra : std::vector<std::vector<std::string_view>>{
           {"--bogus", "1"},
           {"stray"},
           {"--max-sessions"},
           {"--max-sessions", "2", "--max-sessions", "3"},
           {"--max-sessions", "0"},
           {"--max-sessions", "65"},
           {"--max-sessions", "x"},
           {"--max-sessions", "04"},
           {"--max-frame-bytes", "16383"},
           {"--max-frame-bytes", "1048577"},
           {"--max-batch-bytes", "4095"},
           {"--max-frame-bytes", "16384", "--max-batch-bytes", "16384"},
           {"--max-batch-events", "100001"},
           {"--heartbeat-interval-ms", "999"},
           {"--hello-timeout-ms", "0"},
           {"--max-segment-bytes", "1048623"},
           {"--max-collector-bytes", "1"},
           {"--run-seconds", "604801"},
           {"--run-seconds", "18446744073709551616"},
       }) {
    EXPECT_FALSE(refusal(extra).empty()) << (extra.empty() ? "" : extra.front());
  }
  EXPECT_TRUE(contains(refusal({"--bogus", "1"}), "unknown option '--bogus'"));
  EXPECT_TRUE(contains(refusal({"--max-sessions", "2", "--max-sessions", "3"}), "twice"));
  EXPECT_TRUE(contains(refusal({"--max-sessions", "0"}), "--max-sessions must be a number"));
}

TEST(ToolCommandLine, NamesAMissingRequiredOption) {
  const std::vector<std::string_view> all = with_required({});
  for (std::size_t pair = 0; pair < all.size(); pair += 2) {
    std::vector<std::string_view> without = all;
    const auto at = without.begin() + static_cast<std::ptrdiff_t>(pair);
    without.erase(at, at + 2);
    EXPECT_EQ(refusal_of(without), std::string(all[pair]) + " is required");
  }
  EXPECT_EQ(refusal({"--state-dir=", "x"}), "--state-dir is given twice");
  std::vector<std::string_view> empty_value = with_required({});
  empty_value.back() = "";
  EXPECT_EQ(refusal_of(empty_value), "--state-dir is required");
}

TEST(ToolCommandLine, ReadsTheTestHooks) {
  const auto options = options_of({"--ack-delay-ms", "250", "--crash-after-stored", "3",
                                   "--crash-marker", "marker", "--non-durable-acks",
                                   "--reject-next", "storage_unavailable", "--reject-count", "2"});
  ASSERT_TRUE(options.has_value());
  const TestHooks& hooks = options->hooks;
  EXPECT_TRUE(hooks.any());
  EXPECT_EQ(hooks.ack_delay, 250ms);
  EXPECT_EQ(hooks.crash_after_stored, 3U);
  EXPECT_EQ(hooks.crash_mode, CrashMode::exit_process);
  EXPECT_EQ(hooks.crash_marker_path, "marker");
  EXPECT_TRUE(hooks.non_durable_acks);
  EXPECT_EQ(hooks.reject_reason,
            std::optional<transport::AckReason>(transport::AckReason::storage_unavailable));
  EXPECT_EQ(hooks.reject_count, 2U);

  const auto paused = options_of({"--crash-after-stored", "1", "--crash-mode", "pause"});
  ASSERT_TRUE(paused.has_value());
  EXPECT_EQ(paused->hooks.crash_mode, CrashMode::pause);
  const auto rejecting = options_of({"--reject-next", "sequence_overlap"});
  ASSERT_TRUE(rejecting.has_value());
  EXPECT_EQ(rejecting->hooks.reject_count, 1U);
}

TEST(ToolCommandLine, RefusesInconsistentTestHooks) {
  for (const auto& extra : std::vector<std::vector<std::string_view>>{
           {"--crash-mode", "pause"},
           {"--crash-marker", "marker"},
           {"--reject-count", "2"},
           {"--reject-next", "bogus"},
           {"--crash-after-stored", "1", "--crash-mode", "bogus"},
           {"--crash-after-stored", "0"},
           {"--ack-delay-ms", "60001"},
           {"--reject-next", "storage_unavailable", "--reject-count", "0"},
           {"--non-durable-acks", "--non-durable-acks"},
       }) {
    EXPECT_FALSE(refusal(extra).empty()) << extra.front();
  }
  // A flag takes no value, so "=no" cannot switch a hook on by accident.
  EXPECT_EQ(refusal({"--non-durable-acks=no"}), "--non-durable-acks takes no value");
}

TEST(ToolCommandLine, HelpNeedsNothingElse) {
  const std::array<std::string_view, 2> arguments{"--help", "--bogus=1"};
  const auto parsed = parse_command_line(arguments);
  ASSERT_TRUE(parsed);
  EXPECT_TRUE(parsed.value().help);
}

TEST(ToolCommandLine, UsageNamesEveryOptionAndMarksTheTestHooks) {
  const std::string text = usage();
  for (const std::string_view option : {"--listen",
                                        "--ca",
                                        "--cert",
                                        "--key",
                                        "--enrollment",
                                        "--state-dir",
                                        "--max-sessions",
                                        "--max-frame-bytes",
                                        "--max-batch-events",
                                        "--max-batch-bytes",
                                        "--heartbeat-interval-ms",
                                        "--hello-timeout-ms",
                                        "--max-collector-bytes",
                                        "--max-segment-bytes",
                                        "--run-seconds",
                                        "--summary",
                                        "--port-file",
                                        "--help",
                                        "--ack-delay-ms",
                                        "--crash-after-stored",
                                        "--crash-mode",
                                        "--crash-marker",
                                        "--non-durable-acks",
                                        "--reject-next",
                                        "--reject-count"}) {
    EXPECT_TRUE(contains(text, option)) << option;
  }
  EXPECT_TRUE(contains(text, "TEST-ONLY"));
  EXPECT_TRUE(contains(text, "Not an ingestion endpoint"));
}

// ----- Running -----

TEST(ToolRun, ServesUntilStoppedAndWritesThePortAndSummaryFiles) {
  ToolHarness harness;
  harness.start();
  ASSERT_TRUE(harness.wait_listening());
  const auto port = harness.file_system.contents(kPortFile);
  ASSERT_TRUE(port.has_value());
  EXPECT_EQ(text_of(*port), "0\n");

  auto client = harness.connect();
  ASSERT_NE(client, nullptr);
  const auto stream = test_stream();
  ASSERT_TRUE(client->hello(stream).has_value());
  EXPECT_EQ(status_of(client->send_batch(make_batch(stream, 1, 4))), AckStatus::accepted);
  client->close();
  EXPECT_FALSE(harness.done());

  EXPECT_EQ(harness.stop_and_join(), kExitOk);
  EXPECT_EQ(harness.ca_file_seen, "/config/ca.pem");
  EXPECT_TRUE(harness.err.str().empty()) << harness.err.str();
  const std::string out = harness.out.str();
  EXPECT_TRUE(contains(out,
                       "forge-sensor-test-receiver: store recovered: 0 collectors, 0 segments, 0 "
                       "entries, 0 torn entries truncated\n"));
  EXPECT_TRUE(contains(out, "forge-sensor-test-receiver: listening on 127.0.0.1:0\n"));
  const auto summary = harness.summary_file();
  ASSERT_TRUE(summary.has_value());
  EXPECT_EQ(summary->at("batches").at("accepted"), 1);
  EXPECT_EQ(summary->at("crash_point_reached"), false);
  // The summary printed last is the summary written to the file.
  const auto summary_text = harness.file_system.contents(kSummaryFile);
  ASSERT_TRUE(summary_text.has_value());
  EXPECT_TRUE(out.ends_with(text_of(*summary_text)));
  EXPECT_TRUE(harness.file_system.contents("/state/stream-state.json").has_value());
}

TEST(ToolRun, StopsAfterTheRunDuration) {
  ToolHarness harness;
  harness.options.run_duration = 30s;
  harness.start();
  ASSERT_TRUE(harness.wait_listening());
  // Moves the fake clock until the run ends, whenever the watcher took its start time.
  for (int step = 0; step < 2000 && !harness.done(); ++step) {
    harness.clock.advance(kNanosecondsPerSecond);
    std::this_thread::sleep_for(2ms);
  }
  EXPECT_TRUE(harness.done());
  EXPECT_EQ(harness.stop_and_join(), kExitOk);
}

TEST(ToolRun, ConfigurationProblemsExitWithStatus3) {
  {
    ToolHarness harness;
    harness.options.enrollment_file = "/config/missing.json";
    EXPECT_EQ(harness.run_now(), kExitConfiguration);
    EXPECT_TRUE(contains(harness.err.str(), "cannot read the enrollment file"));
  }
  {
    ToolHarness harness;
    write_text(harness.file_system, kEnrollmentFile, R"({"format":"other","version":1})");
    EXPECT_EQ(harness.run_now(), kExitConfiguration);
    EXPECT_TRUE(contains(harness.err.str(), "enrollment"));
  }
  {
    ToolHarness harness;
    ASSERT_TRUE(harness.file_system.create_private_directory("/state"));
    harness.file_system.set_permissions("/state", 0750);
    EXPECT_EQ(harness.run_now(), kExitConfiguration);
    EXPECT_TRUE(contains(harness.err.str(), "cannot open the receiver"));
  }
  {
    ToolHarness harness;
    harness.options.listen_host = "10.0.0.1";
    EXPECT_EQ(harness.run_now(), kExitConfiguration);
    EXPECT_TRUE(contains(harness.err.str(), "loopback"));
  }
  {
    ToolHarness harness;
    harness.options.port_file = "/missing/port";
    EXPECT_EQ(harness.run_now(), kExitConfiguration);
    EXPECT_TRUE(contains(harness.err.str(), "cannot write the port file"));
  }
}

TEST(ToolRun, AListenerThatCannotBeBuiltExitsWithStatus4) {
  ToolHarness harness;
  const auto status = harness.run_now([](const ToolOptions&) {
    return ListenerResult::failure(transport::ConnectionError{
        transport::ConnectionErrorCode::configuration, "the key file is readable by others"});
  });
  EXPECT_EQ(status, kExitListener);
  EXPECT_TRUE(contains(harness.err.str(), "cannot listen: the key file is readable by others"));
  EXPECT_FALSE(harness.file_system.contents(kPortFile).has_value());
}

TEST(ToolRun, ASummaryFileThatCannotBeWrittenExitsWithStatus5) {
  ToolHarness harness;
  harness.options.summary_file = "/missing/summary.json";
  EXPECT_EQ(harness.run_now(), kExitRuntime);
  EXPECT_TRUE(contains(harness.err.str(), "cannot write the summary file"));
  // The summary is still printed.
  EXPECT_TRUE(contains(harness.out.str(), R"("format":"agentforge.sensor.receiver_summary")"));
}

TEST(ToolRun, TheCrashPointExitsWith86) {
  ToolHarness harness;
  harness.options.hooks.crash_after_stored = 1;
  harness.options.hooks.crash_mode = CrashMode::pause;
  harness.options.hooks.crash_marker_path = "/work/crash-marker";
  harness.start();
  ASSERT_TRUE(harness.wait_listening());
  auto client = harness.connect();
  ASSERT_NE(client, nullptr);
  const auto stream = test_stream();
  ASSERT_TRUE(client->hello(stream).has_value());
  ASSERT_TRUE(client->send(make_batch(stream, 1, 2)));
  ASSERT_TRUE(
      eventually([&] { return harness.file_system.contents("/work/crash-marker").has_value(); }));
  // Paused: the batch is durable but gets no ACK.
  EXPECT_FALSE(client->receive(50ms).has_value());

  EXPECT_EQ(harness.stop_and_join(), kCrashExitCode);
  const auto summary = harness.summary_file();
  ASSERT_TRUE(summary.has_value());
  EXPECT_EQ(summary->at("crash_point_reached"), true);
  EXPECT_EQ(summary->at("store").at("run").at("batches_stored"), 1);
  // No stream state after a crash point: the log alone is the record.
  EXPECT_FALSE(harness.file_system.contents("/state/stream-state.json").has_value());
}

TEST(ToolMain, PrintsUsageForHelpAndForAUsageError) {
  const ListenerFactory unused = [](const ToolOptions&) {
    ADD_FAILURE() << "no listener is needed";
    return ListenerResult::failure(
        transport::ConnectionError{transport::ConnectionErrorCode::internal, "unused"});
  };
  {
    std::ostringstream out;
    std::ostringstream err;
    const std::array<std::string_view, 1> help{"--help"};
    EXPECT_EQ(tool_main(help, unused, out, err), kExitOk);
    EXPECT_EQ(out.str(), usage());
    EXPECT_TRUE(err.str().empty());
  }
  {
    std::ostringstream out;
    std::ostringstream err;
    const auto arguments = with_required({"--max-sessions", "0"});
    EXPECT_EQ(tool_main(arguments, unused, out, err), kExitUsage);
    EXPECT_TRUE(out.str().empty());
    EXPECT_TRUE(contains(err.str(), "forge-sensor-test-receiver: --max-sessions must be a number"));
    EXPECT_TRUE(contains(err.str(), usage()));
  }
}

TEST(ToolSignals, SigtermSetsTheStopFlag) {
  const std::atomic<bool>* stop = install_stop_signal_handlers();
  ASSERT_NE(stop, nullptr);
  EXPECT_EQ(std::raise(SIGTERM), 0);
  EXPECT_TRUE(stop->load());
  // The rest of this test process keeps the default handlers.
  EXPECT_NE(std::signal(SIGTERM, SIG_DFL), SIG_ERR);
  EXPECT_NE(std::signal(SIGINT, SIG_DFL), SIG_ERR);
}

}  // namespace
}  // namespace agentforge::sensor::receiver
