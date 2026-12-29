#include <array>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "temporary_directory.hpp"
#include "verifier_fixture.hpp"
#include "verify_tool.hpp"

/// The samples in packages/contracts/fixtures/evidence-provenance/, byte for byte. They are what
/// forge-evidence-verify writes for four bundles of this test's vault, whose clock, keys and
/// numbers are always the same. Every event in them is made up.
///
/// To make them again: run the tests SampleDocumentsTest.*. A document that differs from its sample
/// or has none is left in agentforge-sample-documents/ in the temporary directory of GoogleTest
/// (TEST_TMPDIR or TMPDIR, otherwise /tmp). Read the difference before you copy it.
///
/// The JSON documents name the version of the program (engine.version, the version of the CMake
/// project). So a new version number makes all four tests fail, and the samples have to be made
/// again. If nothing else differs in them, it is no fault in the graph or the timeline.
namespace agentforge::forensics::verifier {
namespace {

namespace fs = std::filesystem;
using testing::ExportMode;
using testing::JsonValue;
using testing::SimulatedSource;

[[nodiscard]] bool says(const std::string& document, std::string_view text) {
  return document.find(text) != std::string::npos;
}

class SampleDocumentsTest : public testing::VerifierFixture {
 protected:
  void SetUp() override {
    VerifierFixture::SetUp();
    add_all("sensor.file", "file-events.synthetic.v1.jsonl");
    add_all("sensor.network", "network-events.synthetic.v1.jsonl");
    first_.source().produce(3);
    const auto last = first_.source().last_sequence();
    take(first_, first_.batch(1, 8, 1));
    take(first_, first_.batch(9, last, 2));
    register_scope(scope_of());
  }

  /// Runs graph and timeline on the bundle and holds what they write against the samples.
  void expect_samples(const std::string& name, const bundle::Bundle& bundle, int status) const {
    for (const auto& [path, content] : bundle.files) {
      write(directory_.at((fs::path(name) / path).string()), content);
    }
    evidence::JsonArray records;
    for (const auto& key : keys()) {
      records.push_back(evidence::key_record_to_json(key));
    }
    write(directory_.at("trust.json"),
          evidence::canonicalize(
              JsonValue::object({{"trust_version", "1"},
                                 {"policy_version", "1"},
                                 {"expected_tenant_id", forensics::testing::kTenantA},
                                 {"keys", std::move(records)},
                                 {"pinned_checkpoints", evidence::JsonArray()}}))
              .value());
    const auto drawing = name + ".graph.mmd";
    expect_run(name, "graph", status, {"--mermaid", directory_.at(drawing)});
    expect_run(name, "timeline", status, {});
    for (const auto& file : {name + ".graph.json", drawing, name + ".timeline.json"}) {
      expect_sample(file);
    }
  }

  /// What the program wrote, whatever the sample says.
  [[nodiscard]] std::string made(const std::string& file) const {
    return read(directory_.at(file));
  }

  SimulatedSource plain_{{.source_id = "col-1", .epoch = 3}};

 private:
  static void write(const fs::path& file, std::string_view content) {
    fs::create_directories(file.parent_path());
    std::ofstream(file, std::ios::binary) << content;
  }
  [[nodiscard]] static std::string read(const fs::path& path) {
    std::ifstream file(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
  }

  void add_all(const std::string& type, const std::string& file) {
    std::ifstream events(fs::path(AGENTFORGE_CONTRACTS_DIR) / "fixtures/sensor/file-net" / file);
    ASSERT_TRUE(events.is_open()) << file;
    for (std::string line; std::getline(events, line);) {
      auto event = evidence::parse_json(line).value();
      const auto number = first_.source().last_sequence() + 1;
      event.set("collector_id", "col-1");
      event.set("boot_id", "00000000-0000-4000-8000-000000000001");
      event.set("stream_epoch", "1");
      event.set("sequence", evidence::to_decimal(number));
      event.set("monotonic_ns", evidence::to_decimal(1'000'000'000 + number));
      first_.source().add(type, std::move(event));
    }
  }

  void expect_run(const std::string& name, std::string_view command, int status,
                  const std::vector<std::string>& more) const {
    std::vector<std::string> arguments{std::string(command),
                                       "--bundle",
                                       directory_.at(name),
                                       "--trust",
                                       directory_.at("trust.json"),
                                       "--allow-test-keys",
                                       "--allow-warnings",
                                       "--out",
                                       directory_.at(name + "." + std::string(command) + ".json")};
    arguments.insert(arguments.end(), more.begin(), more.end());
    const std::vector<std::string_view> given(arguments.begin(), arguments.end());
    std::ostringstream out;
    std::ostringstream err;
    EXPECT_EQ(static_cast<int>(verify_tool_main(given, out, err)), status) << out.str();
    EXPECT_EQ(err.str(), "");
  }

  void expect_sample(const std::string& file) const {
    const auto made = read(directory_.at(file));
    ASSERT_NE(made, "") << file;
    if (made == read(fs::path(AGENTFORGE_CONTRACTS_DIR) / "fixtures/evidence-provenance" / file)) {
      return;
    }
    const auto place = fs::path(::testing::TempDir()) / "agentforge-sample-documents" / file;
    write(place, made);
    ADD_FAILURE() << file << " is not the sample; what was made is in " << place;
  }

  forensics::testing::TemporaryDirectory directory_;
};

TEST_F(SampleDocumentsTest, Untouched) {
  expect_samples("untouched", exported(), 0);
  // One attempt to connect failed. Only the timeline shows where it was to go.
  constexpr std::string_view kNeverReached = "198.51.100.20";
  EXPECT_FALSE(says(made("untouched.graph.json"), kNeverReached));
  EXPECT_FALSE(says(made("untouched.graph.mmd"), kNeverReached));
  EXPECT_TRUE(says(made("untouched.timeline.json"), kNeverReached));
  EXPECT_TRUE(says(made("untouched.graph.json"), R"("has_unresolved_workload":false)"));
  // The sensor left one path out. Whether it was a relative one cannot be said.
  EXPECT_FALSE(says(made("untouched.graph.json"), R"("relative_to":"cwd")"));
}

/// Nothing in a redacted export can be verified. What the redaction took out is not called
/// unknown or unresolved, and it is in none of the documents.
TEST_F(SampleDocumentsTest, Redacted) {
  expect_samples("redacted", exported(ExportMode::redacted), 2);
  const auto graph = made("redacted.graph.json");
  EXPECT_TRUE(says(graph, R"("has_unresolved_workload":false)"));
  EXPECT_FALSE(says(graph, R"("has_unresolved_workload":true)"));
  EXPECT_TRUE(says(graph, R"("reason":"remote_side_redacted")"));
  EXPECT_FALSE(says(graph, "remote_side_unknown"));
  EXPECT_FALSE(says(graph, R"("relative_to":"cwd")"));
  EXPECT_FALSE(says(made("redacted.graph.mmd"), "unknown"));
  EXPECT_FALSE(says(made("redacted.timeline.json"), R"("is_redacted":false)"));
  for (const auto* file : {"redacted.graph.json", "redacted.graph.mmd", "redacted.timeline.json"}) {
    for (const auto* taken_out :
         {"/srv/", "127.0.0.1", "198.51.100.20", "wl-synthetic", "syn-shell"}) {
      EXPECT_FALSE(says(made(file), taken_out)) << file;
    }
  }
}

/// Somebody without a key adds a line: the first record once more, with another process.
TEST_F(SampleDocumentsTest, Altered) {
  auto bundle = exported();
  auto& envelopes = bundle.files.at("envelopes.jsonl");
  auto line = evidence::parse_json(envelopes.substr(0, envelopes.find('\n'))).value();
  auto event = *line.find("metadata");
  auto process = *event.find("process");
  process.set("pid", 4999);
  event.set("process", process);
  line.set("metadata", event);
  envelopes = evidence::canonicalize(line).value() + "\n" + envelopes;
  expect_samples("altered", bundle, 1);
}

/// Signed records, and unsigned ones that name the same collector and one of its processes.
TEST_F(SampleDocumentsTest, Mixed) {
  constexpr std::array<std::int64_t, 2> kProcesses{4100, 4200};
  for (const auto pid : kProcesses) {
    auto event = plain_.process_event(plain_.last_sequence() + 1);
    auto process = *event.find("process");
    process.set("pid", pid);
    event.set("process", process);
    if (pid != kProcesses.front()) {
      event.set("parent",
                JsonValue::object({{"pid", kProcesses.front()}, {"start_time_ns", "1000000000"}}));
    }
    plain_.add("sensor.process", std::move(event));
  }
  expect_accepted(plain_, plain_.unsigned_batch(1, plain_.last_sequence(), 20));
  register_scope(scope_of(forensics::testing::kCaseB, 1, {"col-1", "src-a"}));
  expect_samples("mixed", exported(ExportMode::full, {}, forensics::testing::kCaseB), 2);
}

}  // namespace
}  // namespace agentforge::forensics::verifier
