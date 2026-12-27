#include "verify_tool.hpp"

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
#include "temporary_directory.hpp"
#include "verifier_fixture.hpp"

namespace agentforge::forensics::verifier {
namespace {

namespace fs = std::filesystem;
using testing::ExportMode;
using testing::JsonValue;

class VerifyToolTest : public testing::VerifierFixture {
 protected:
  void SetUp() override {
    VerifierFixture::SetUp();
    fill();
    write_bundle("bundle", exported());
    write("trust.json", trust_text(keys()));
  }

  void write(const std::string& path, std::string_view content) const {
    const fs::path file = directory_.at(path);
    fs::create_directories(file.parent_path());
    std::ofstream(file, std::ios::binary) << content;
  }
  void write_bundle(const std::string& name, const bundle::Bundle& bundle) const {
    for (const auto& [path, content] : bundle.files) {
      write((fs::path(name) / path).string(), content);
    }
  }
  [[nodiscard]] std::string content(const std::string& path) const {
    std::ifstream file(directory_.at(path), std::ios::binary);
    return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
  }
  [[nodiscard]] static std::string trust_text(const std::vector<evidence::KeyRecord>& keys) {
    evidence::JsonArray records;
    records.reserve(keys.size());
    for (const auto& key : keys) {
      records.push_back(evidence::key_record_to_json(key));
    }
    return evidence::canonicalize(
               JsonValue::object({{"trust_version", "1"},
                                  {"policy_version", "1"},
                                  {"expected_tenant_id", forensics::testing::kTenantA},
                                  {"keys", std::move(records)},
                                  {"pinned_checkpoints", evidence::JsonArray()}}))
        .value();
  }

  struct Ran {
    int status = 0;
    std::string out;
    std::string err;
  };
  [[nodiscard]] static Ran run(const std::vector<std::string>& arguments) {
    const std::vector<std::string_view> given(arguments.begin(), arguments.end());
    std::ostringstream out;
    std::ostringstream err;
    const auto status = verify_tool_main(given, out, err);
    return {.status = static_cast<int>(status), .out = out.str(), .err = err.str()};
  }
  /// The usual command, with more behind it.
  [[nodiscard]] std::vector<std::string> command(const std::vector<std::string>& more = {}) const {
    std::vector<std::string> all{"verify",
                                 "--bundle",
                                 directory_.at("bundle"),
                                 "--trust",
                                 directory_.at("trust.json"),
                                 "--allow-test-keys"};
    all.insert(all.end(), more.begin(), more.end());
    return all;
  }

  forensics::testing::TemporaryDirectory directory_;
};

TEST_F(VerifyToolTest, TheExitStatusIsTheVerdict) {
  const auto incomplete = run(command());
  EXPECT_EQ(incomplete.status, 2);
  EXPECT_TRUE(incomplete.out.starts_with("INCOMPLETE")) << incomplete.out;
  EXPECT_NE(incomplete.out.find("anchor_not_independent"), std::string::npos);

  const auto pass = run(command({"--allow-warnings"}));
  EXPECT_EQ(pass.status, 0) << pass.out;
  EXPECT_TRUE(pass.out.starts_with("PASS"));
  EXPECT_NE(pass.out.find("Warnings"), std::string::npos) << "a pass still shows its caveats";
  EXPECT_NE(pass.out.find("What no verdict says"), std::string::npos);

  write("bundle/envelopes.jsonl", content("bundle/envelopes.jsonl") + "{}\n");
  const auto fail = run(command({"--allow-warnings"}));
  EXPECT_EQ(fail.status, 1);
  EXPECT_TRUE(fail.out.starts_with("FAIL"));
  EXPECT_NE(fail.out.find("file:envelopes.jsonl"), std::string::npos);
  EXPECT_EQ(fail.err, "");
}

TEST_F(VerifyToolTest, TheReportIsWrittenOnceAndWhole) {
  const auto path = directory_.at("report.json");
  EXPECT_EQ(run(command({"--report", path})).status, 2);
  const auto report = content("report.json");
  const auto parsed =
      evidence::parse_json(report, {.max_document_bytes = evidence::kMaxDocumentBytes});
  ASSERT_TRUE(parsed);
  EXPECT_EQ(*parsed.value().find("verdict")->if_string(), "incomplete");
  EXPECT_FALSE(fs::exists(path + ".partial"));

  EXPECT_EQ(run(command({"--report", path})).status, 74) << "an earlier report stays as it is";
  EXPECT_EQ(content("report.json"), report);
  EXPECT_EQ(run(command({"--report", directory_.at("again.json")})).status, 2);
  EXPECT_EQ(content("again.json"), report);

  EXPECT_EQ(run(command({"--report", directory_.at("bundle/report.json")})).status, 74);
  EXPECT_FALSE(fs::exists(directory_.at("bundle/report.json")));
  EXPECT_EQ(run(command({"--report", directory_.at("none/report.json")})).status, 74);

  // Somebody else's file, although its name ends like one of an interrupted run.
  const auto taken = directory_.at("taken.json.partial");
  fs::copy_file(path, taken);
  EXPECT_EQ(run(command({"--report", directory_.at("taken.json")})).status, 74);
  EXPECT_EQ(content("taken.json.partial"), report);
  EXPECT_FALSE(fs::exists(directory_.at("taken.json")));
}

TEST_F(VerifyToolTest, WrongArgumentsGiveNoVerdict) {
  const auto bundle = directory_.at("bundle");
  const auto trust = directory_.at("trust.json");
  const std::vector<std::vector<std::string>> wrong{
      {},
      {"check"},
      {"verify"},
      {"verify", "--bundle", bundle},
      {"verify", "--trust", trust},
      {"verify", "--bundle", bundle, "--trust"},
      {"verify", "--bundle", bundle, "--trust", ""},
      command({"--bundle", bundle}),
      command({"--allow-everything"}),
      command({"more"}),
      command({"--missing-keys", "ignore"}),
      command({"--verification-time", "yesterday"}),
      command({"--allow-warnings", "--allow-warnings"})};
  for (const auto& arguments : wrong) {
    const auto ran = run(arguments);
    EXPECT_EQ(ran.status, 64) << (arguments.empty() ? "" : arguments.back());
    EXPECT_EQ(ran.out, "");
    EXPECT_NE(ran.err.find("Usage"), std::string::npos);
  }
  EXPECT_EQ(run({"--help"}).status, 0);
}

TEST_F(VerifyToolTest, FilesThatCannotBeReadGiveNoVerdict) {
  auto arguments = command();
  arguments[2] = directory_.at("none");
  EXPECT_EQ(run(arguments).status, 74);
  arguments = command();
  arguments[4] = directory_.at("none");
  EXPECT_EQ(run(arguments).status, 74);
  write("trust.json", "{}");
  const auto ran = run(command());
  EXPECT_EQ(ran.status, 64);
  EXPECT_EQ(ran.out, "");
}

TEST_F(VerifyToolTest, MissingKeysCountAsTheReaderSays) {
  auto known = keys();
  std::erase_if(known,
                [](const auto& key) { return key.purpose == evidence::KeyPurpose::batch_signing; });
  write("trust.json", trust_text(known));
  EXPECT_EQ(run(command({"--allow-warnings"})).status, 1);
  EXPECT_EQ(run(command({"--allow-warnings", "--missing-keys", "fail"})).status, 1);
  EXPECT_EQ(run(command({"--allow-warnings", "--missing-keys", "unverifiable"})).status, 2);
}

/// Nothing a bundle holds can command the terminal of the person who checks it.
TEST_F(VerifyToolTest, PrintsOnlyPlainText) {
  write("bundle/\x1b[31mred", "x");
  const auto ran = run(command());
  EXPECT_EQ(ran.status, 1);
  EXPECT_EQ(ran.out.find('\x1b'), std::string::npos);
}

}  // namespace
}  // namespace agentforge::forensics::verifier
