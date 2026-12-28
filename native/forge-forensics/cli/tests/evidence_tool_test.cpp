// Every command of forge-evidence as a user gives it, against a vault on disk.

#include "evidence_tool.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/case_scope.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/retention_policy.hpp"
#include "agentforge/sensor/tls/dev_pki.hpp"
#include "opened_vault.hpp"
#include "signed_files.hpp"
#include "temporary_directory.hpp"

namespace agentforge::forensics {
namespace {

namespace access = evidence::access;
namespace dev_pki = sensor::tls::dev_pki;
namespace fs = std::filesystem;
using evidence::JsonValue;
using testing::TemporaryDirectory;

constexpr std::string_view kApproval = "apr_01j0000000e008000000000001";
constexpr std::string_view kService = "svc_01j0000000e008000000000001";

[[nodiscard]] std::string text(const JsonValue& value, std::string_view path) {
  const auto* at = &value;
  for (std::size_t start = 0; at != nullptr && start <= path.size();) {
    const auto end = std::min(path.find('.', start), path.size());
    at = at->find(path.substr(start, end - start));
    start = end + 1;
  }
  const auto* found = at == nullptr ? nullptr : at->if_string();
  return found == nullptr ? "" : *found;
}
[[nodiscard]] const evidence::JsonArray& list(const JsonValue& value, std::string_view name) {
  static const evidence::JsonArray kNone;
  const auto* found = value.find(name);
  const auto* items = found == nullptr ? nullptr : found->if_array();
  EXPECT_NE(items, nullptr) << name;
  return items == nullptr ? kNone : *items;
}

[[nodiscard]] std::string content(const fs::path& path) {
  std::ifstream file(path, std::ios::binary);
  EXPECT_TRUE(file.good()) << path;
  return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}
void overwrite(const fs::path& path, std::string_view bytes) {
  if (fs::exists(path)) {
    fs::permissions(path, fs::perms::owner_write, fs::perm_options::add);
  }
  std::ofstream file(path, std::ios::binary | std::ios::trunc);
  file.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
}
[[nodiscard]] std::vector<fs::path> files_under(const fs::path& directory) {
  std::vector<fs::path> files;
  for (const auto& entry : fs::recursive_directory_iterator(directory)) {
    if (entry.is_regular_file()) {
      files.push_back(entry.path());
    }
  }
  std::ranges::sort(files);
  return files;
}

/// One run of the program.
struct Result {
  ToolStatus status = ToolStatus::internal;
  std::string out;
  std::string err;

  [[nodiscard]] JsonValue document() const {
    EXPECT_FALSE(out.empty()) << err;
    EXPECT_EQ(std::ranges::count(out, '\n'), 1);
    auto parsed = evidence::parse_json(out);
    EXPECT_TRUE(parsed) << out;
    return parsed ? std::move(parsed).value() : JsonValue();
  }
};

class EvidenceToolTest : public ::testing::Test {
 protected:
  /// Collectors "col-1" and "col-2" have certificates. Made once: it is slow.
  static void SetUpTestSuite() {
    pki_ = new TemporaryDirectory();  // NOLINT(cppcoreguidelines-owning-memory)
    dev_pki::Options options;
    options.output_directory = pki_->at("pki");
    options.collector_ids = {"col-1", "col-2"};
    ASSERT_TRUE(dev_pki::generate(options));
  }
  static void TearDownTestSuite() {
    delete pki_;  // NOLINT(cppcoreguidelines-owning-memory)
    pki_ = nullptr;
  }
  void SetUp() override {
    // The flush has its own tests. Here a process never loses power.
    ASSERT_EQ(give({"vault", "init", "--keystore", scratch_.at("keys"), "--anchors",
                    scratch_.at("anchors"), "--allow-test-keys", "--process-crash-only"})
                  .status,
              ToolStatus::ok);
  }

  /// `root` is added to every command.
  [[nodiscard]] Result give(std::vector<std::string> arguments, const std::string& input = "",
                            std::string root = "") {
    arguments.emplace_back("--root");
    arguments.push_back(root.empty() ? scratch_.at("vault") : std::move(root));
    return run(arguments, input);
  }
  [[nodiscard]] static Result run(const std::vector<std::string>& arguments,
                                  const std::string& input = "") {
    const std::vector<std::string_view> given(arguments.begin(), arguments.end());
    std::istringstream in(input);
    std::ostringstream out;
    std::ostringstream err;
    Result result;
    result.status = evidence_tool_main(given, in, out, err);
    result.out = out.str();
    result.err = err.str();
    return result;
  }
  [[nodiscard]] JsonValue expect_ok(std::vector<std::string> arguments) {
    const auto result = give(std::move(arguments));
    EXPECT_EQ(result.status, ToolStatus::ok) << result.out << result.err;
    return result.status == ToolStatus::ok ? result.document() : JsonValue();
  }
  void expect_status(std::vector<std::string> arguments, ToolStatus status) {
    const auto shown = arguments.front() + " " + arguments[1];
    const auto result = give(std::move(arguments));
    EXPECT_EQ(result.status, status) << shown << ": " << result.out << result.err;
  }

  /// A tenant whose collector signs, and the files with its first batches. Gives the tenant.
  [[nodiscard]] std::string enroll_with_files(const std::string& collector = "col-1") {
    SystemSources sources;
    const auto written = write_signed_files({.directory = scratch_.at("signed-" + collector),
                                             .collector_id = collector,
                                             .source_id = "src-a",
                                             .stream_epoch = 1,
                                             .batches = 3,
                                             .records = 2},
                                            sources.get());
    EXPECT_TRUE(written);
    files_ = written.value().files;
    key_id_ = written.value().key_id;
    return text(expect_ok({"enroll", "--tenant-new", "--collector", collector, "--certificate",
                           certificate(collector), "--source", "src-a", "--signing-key",
                           written.value().public_key, "--reason", "a test"}),
                "tenant_id");
  }
  [[nodiscard]] static std::string certificate(const std::string& collector) {
    return pki_->at("pki") + "/collector-" + collector + ".crt";
  }
  void ingest_all() {
    std::vector<std::string> arguments{"ingest", "--collector", "col-1"};
    for (const auto& file : files_) {
      arguments.insert(arguments.end(), {"--file", file});
    }
    const auto result = expect_ok(arguments);
    batches_.clear();
    for (const auto& batch : list(result, "batches")) {
      EXPECT_EQ(text(batch, "status"), "accepted");
      batches_.push_back(text(batch, "batch_id"));
    }
    EXPECT_EQ(batches_.size(), files_.size());
  }
  [[nodiscard]] std::string make_case(const std::string& tenant) {
    return text(expect_ok({"case", "create", "--tenant", tenant, "--source", "src-a", "--purpose",
                           "incident_investigation"}),
                "case_scope.case_id");
  }
  [[nodiscard]] JsonValue status_of_tenant(std::size_t index = 0) {
    const auto status = expect_ok({"vault", "status"});
    return list(status, "tenants").at(index);
  }
  [[nodiscard]] fs::path custody_log(const std::string& tenant, const std::string& root = "") {
    const auto files = files_under(fs::path(root.empty() ? scratch_.at("vault") : root) /
                                   "tenants" / tenant / "custody");
    EXPECT_FALSE(files.empty());
    return files.front();
  }

  static TemporaryDirectory* pki_;
  TemporaryDirectory scratch_;
  std::vector<std::string> files_;
  std::vector<std::string> batches_;
  std::string key_id_;
};
TemporaryDirectory* EvidenceToolTest::pki_ = nullptr;

// ---- The command line itself ----------------------------------------------------------------

TEST_F(EvidenceToolTest, AMistakeOnTheCommandLineIsExplainedAndDoesNothing) {
  const auto before = files_under(scratch_.at("vault")).size();
  const std::vector<std::vector<std::string>> mistakes{
      {"vault"},
      {"vault", "erase"},
      {"case", "create", "surplus"},
      {"case", "create", "--unknown", "1"},
      {"case", "create", "--tenant"},
      {"case", "create"},
      {"case", "change"},
      {"policy", "set"},
      {"policy", "set", "--file", scratch_.at("absent")},
      {"enroll"},
      {"enroll", "--tenant-new", "--tenant", "tnt_x", "--collector", "c", "--certificate", "f"},
      {"enroll", "--tenant-new", "--collector", "c", "--certificate", scratch_.at("absent")},
      {"enroll", "--tenant-new", "--collector", "c", "--certificate", "f", "--signing-key", "AA"},
      {"enrollment", "set", "--status", "active"},
      {"enrollment", "set", "--collector", "c", "--service", "s", "--status", "active"},
      {"enrollment", "set", "--collector", "c", "--status", "gone"},
      {"service", "enroll"},
      {"service", "enroll", "--service", "s", "--valid-until", "tomorrow"},
      {"key", "retire", "--key", "k"},
      {"key", "retire", "--key", "k", "--grace-seconds", "-1"},
      {"key", "revoke", "--key", "k"},
      {"ingest", "--collector", "c"},
      {"ingest", "--file", "f"},
      {"dispose", "--batch", "b"},
      {"retained", "remove", "--kind", "everything"},
      {"retained", "remove", "--kind", "orphan_object", "--hash", "123"},
      {"query"},
      {"query", "--operation", "evidence.list", "--query", "["},
      {"query", "--operation", "evidence.list", "--query", "[]"},
      {"hold", "place"},
      {"hold", "release", "--hold", "h"},
      {"export", "--case", "c", "--output", "o"},
      {"export", "--case", "c", "--output", "o", "--reason", "r", "--mode", "secret"},
      {"access"},
  };
  for (const auto& mistake : mistakes) {
    const auto result = give(mistake);
    std::string shown;
    for (const auto& word : mistake) {
      shown += word + " ";
    }
    EXPECT_EQ(result.status, ToolStatus::usage) << shown << result.out << result.err;
    EXPECT_EQ(result.out, "") << shown;
    EXPECT_NE(result.err, "") << shown;
  }
  EXPECT_EQ(run({"vault", "status"}).status, ToolStatus::usage);
  EXPECT_EQ(run({}).status, ToolStatus::usage);
  EXPECT_EQ(files_under(scratch_.at("vault")).size(), before);
}

TEST_F(EvidenceToolTest, HelpNamesEveryCommand) {
  const auto help = run({"--help"});
  EXPECT_EQ(help.status, ToolStatus::ok);
  for (const std::string_view command :
       {"vault init",     "vault status",   "policy show",    "policy set", "enroll",
        "enrollment set", "service enroll", "registry show",  "key retire", "key revoke",
        "ingest",         "ledger verify",  "custody verify", "dispose",    "retained remove",
        "case create",    "case change",    "query",          "hold place", "hold release",
        "export",         "access"}) {
    EXPECT_NE(help.out.find("\n  " + std::string(command)), std::string::npos) << command;
  }
}

TEST_F(EvidenceToolTest, AVaultIsCreatedOnceAndWhatIsNoVaultIsNotOpened) {
  expect_status(
      {"vault", "init", "--keystore", scratch_.at("keys2"), "--anchors", scratch_.at("anchors2")},
      ToolStatus::refused);
  fs::create_directory(scratch_.at("empty"));
  EXPECT_NE(give({"vault", "status"}, "", scratch_.at("empty")).status, ToolStatus::ok);
  EXPECT_NE(give({"ledger", "verify"}, "", scratch_.at("empty")).status, ToolStatus::ok);
  EXPECT_TRUE(files_under(scratch_.at("empty")).empty());
}

// ---- Evidence -------------------------------------------------------------------------------

TEST_F(EvidenceToolTest, SignedBatchesBecomeEvidenceOnce) {
  const auto tenant = enroll_with_files();
  ingest_all();

  const auto evidence = *status_of_tenant().find("evidence");
  EXPECT_EQ(text(evidence, "batches"), "3");
  EXPECT_EQ(text(evidence, "records"), "6");
  EXPECT_EQ(text(evidence, "open_gaps"), "0");
  // The command ended with a checkpoint.
  EXPECT_NE(text(evidence, "last_checkpoint_at"), "");

  const auto again = expect_ok({"ingest", "--collector", "col-1", "--file", files_[1]});
  EXPECT_EQ(text(list(again, "batches").front(), "status"), "duplicate");
  EXPECT_EQ(text(list(again, "batches").front(), "tenant_id"), tenant);
  EXPECT_EQ(text(*status_of_tenant().find("evidence"), "batches"), "3");
}

TEST_F(EvidenceToolTest, EachFileHasItsOwnAnswer) {
  static_cast<void>(enroll_with_files());
  overwrite(scratch_.at("broken"), "no batch\n");
  const auto result = give({"ingest", "--collector", "col-1", "--file", files_[0], "--file",
                            scratch_.at("broken"), "--file", files_[1]});
  EXPECT_EQ(result.status, ToolStatus::refused) << result.err;
  const auto document = result.document();
  const auto& batches = list(document, "batches");
  ASSERT_EQ(batches.size(), 3U);
  EXPECT_EQ(text(batches[0], "status"), "accepted");
  EXPECT_EQ(text(batches[1], "status"), "refused");
  EXPECT_NE(text(batches[1], "reason"), "");
  EXPECT_EQ(text(batches[2], "status"), "accepted");
  EXPECT_EQ(text(document, "files_without_an_answer"), "0");

  // A collector nobody enrolled has no tenant.
  const auto stranger = give({"ingest", "--collector", "col-9", "--file", files_[2]});
  EXPECT_EQ(stranger.status, ToolStatus::refused);
  EXPECT_EQ(text(list(stranger.document(), "batches").front(), "reason"), "unknown_collector");
  EXPECT_EQ(
      text(expect_ok({"vault", "status"}), "refusals_without_a_tenant.listed.unknown_collector"),
      "1");
}

TEST_F(EvidenceToolTest, AFileThatCannotBeReadEndsTheCommand) {
  static_cast<void>(enroll_with_files());
  const auto result = give({"ingest", "--collector", "col-1", "--file", files_[0], "--file",
                            scratch_.at("absent"), "--file", files_[1]});
  EXPECT_EQ(result.status, ToolStatus::usage);
  const auto document = result.document();
  EXPECT_EQ(text(document, "files_without_an_answer"), "2");
  ASSERT_EQ(list(document, "batches").size(), 2U);
  EXPECT_EQ(text(list(document, "batches")[1], "status"), "not_ingested");
}

TEST_F(EvidenceToolTest, ACustodyEntryThatIsChangedRemovedOrMovedIsFound) {
  const auto tenant = enroll_with_files();
  ingest_all();
  const auto intact = expect_ok({"custody", "verify"});
  EXPECT_EQ(text(list(intact, "tenants").front(), "verdict"), "pass");
  EXPECT_NE(text(list(intact, "tenants").front(), "custody_id"), "");

  const auto altered = [](std::vector<std::string>& lines) {
    auto& line = lines[2];
    const auto at = line.find(R"("recorded_at_utc":"2)");
    ASSERT_NE(at, std::string::npos);
    line[at + 19] = '1';
  };
  const auto deleted = [](std::vector<std::string>& lines) { lines.erase(lines.begin() + 2); };
  const auto reordered = [](std::vector<std::string>& lines) { std::swap(lines[2], lines[3]); };
  const std::vector<std::pair<std::string, void (*)(std::vector<std::string>&)>> changes{
      {"altered", altered}, {"deleted", deleted}, {"reordered", reordered}};
  for (const auto& [name, change] : changes) {
    const auto copy = scratch_.at(name);
    fs::copy(scratch_.at("vault"), copy, fs::copy_options::recursive);
    const auto log = custody_log(tenant, copy);
    std::vector<std::string> lines;
    std::istringstream entries(content(log));
    for (std::string line; std::getline(entries, line);) {
      lines.push_back(line);
    }
    ASSERT_GT(lines.size(), 4U);
    change(lines);
    std::string changed;
    for (const auto& line : lines) {
      changed += line + "\n";
    }
    overwrite(log, changed);

    const auto result = give({"custody", "verify"}, "", copy);
    EXPECT_EQ(result.status, ToolStatus::refused) << name << result.out << result.err;
    const auto document = result.document();
    EXPECT_FALSE(*document.find("verified")->if_bool());
    EXPECT_EQ(text(list(document, "tenants").front(), "verdict"), "fail");
    EXPECT_EQ(content(log), changed) << "the command wrote to a ledger that does not verify";
  }
}

TEST_F(EvidenceToolTest, AChangedObjectIsFoundByTheFullCheckAlone) {
  const auto tenant = enroll_with_files();
  ingest_all();
  const auto object =
      files_under(fs::path(scratch_.at("vault")) / "tenants" / tenant / "objects" / "acquired")
          .front();
  auto bytes = content(object);
  bytes[bytes.size() / 2] = static_cast<char>(bytes[bytes.size() / 2] ^ 0x01);
  overwrite(object, bytes);

  static_cast<void>(expect_ok({"custody", "verify", "--tenant", tenant}));
  const auto full = give({"ledger", "verify", "--tenant", tenant});
  EXPECT_EQ(full.status, ToolStatus::refused);
  const auto document = full.document();
  EXPECT_EQ(text(list(document, "tenants").front(), "report.objects.problem_count"), "1");
}

TEST_F(EvidenceToolTest, VerifyingAndLookingRepairNothingAndTheNextWriterDoes) {
  const auto tenant = enroll_with_files();
  ingest_all();
  const auto log = custody_log(tenant);
  const auto damaged = content(log) + R"({"body":{"act)";
  overwrite(log, damaged);

  const auto verified = give({"custody", "verify"});
  EXPECT_EQ(verified.status, ToolStatus::refused);
  EXPECT_EQ(text(list(verified.document(), "tenants").front(), "verdict"), "incomplete");
  const auto status = give({"vault", "status"});
  EXPECT_EQ(status.status, ToolStatus::vault);
  EXPECT_EQ(text(list(status.document(), "tenants").front(), "error.code"), "log_tail_damaged");
  EXPECT_EQ(content(log), damaged);

  const auto repaired = give({"case", "create", "--tenant", tenant, "--source", "src-a",
                              "--purpose", "incident_investigation"});
  EXPECT_EQ(repaired.status, ToolStatus::ok) << repaired.err;
  EXPECT_NE(repaired.err.find("damaged log ends moved aside"), std::string::npos);
  static_cast<void>(expect_ok({"custody", "verify"}));
}

// ---- Cases ----------------------------------------------------------------------------------

TEST_F(EvidenceToolTest, ACaseShowsWhatItsScopeCovers) {
  const auto tenant = enroll_with_files();
  ingest_all();
  const auto case_id = make_case(tenant);

  const auto listed = expect_ok({"query", "--tenant", tenant, "--case", case_id, "--operation",
                                 "evidence.list", "--query", R"({"limit":4})"});
  const auto& items = list(*listed.find("result"), "items");
  ASSERT_EQ(items.size(), 4U);
  const auto evidence_id = text(items.front(), "envelope.evidence_id");
  const auto one =
      expect_ok({"query", "--tenant", tenant, "--case", case_id, "--operation", "evidence.get",
                 "--query", R"({"evidence_id":")" + evidence_id + "\"}"});
  EXPECT_EQ(text(*one.find("result"), "item.envelope.evidence_id"), evidence_id);

  // Before anything arrived there is nothing.
  const auto changed = expect_ok({"case", "change", "--tenant", tenant, "--case", case_id,
                                  "--until", "2020-01-01T00:00:00Z", "--status", "closed"});
  EXPECT_EQ(text(changed, "case_scope.scope_version"), "2");
  EXPECT_EQ(text(changed, "case_scope.status"), "closed");
  EXPECT_TRUE(list(*expect_ok({"query", "--tenant", tenant, "--case", case_id, "--operation",
                               "evidence.list"})
                        .find("result"),
                   "items")
                  .empty());
  const auto widened =
      expect_ok({"case", "change", "--tenant", tenant, "--case", case_id, "--until", "none",
                 "--source", "src-b", "--source", "src-a", "--source", "src-b"});
  EXPECT_TRUE(widened.find("case_scope")->find("scope")->find("ingest_until_utc")->is_null());
  EXPECT_EQ(list(*widened.find("case_scope")->find("scope"), "source_ids").size(), 2U);

  const auto history =
      expect_ok({"query", "--tenant", tenant, "--case", case_id, "--operation", "custody.history"});
  EXPECT_GT(list(*history.find("result"), "entries").size(), 6U);
  expect_status({"case", "change", "--tenant", tenant, "--case", "case_01j0000000e00800000000000z"},
                ToolStatus::refused);
}

// A lock that another program holds is answered with a document that a program can read, as a
// service gets it, and not only with a line for a person.
TEST_F(EvidenceToolTest, AQueryThatDoesNotGetTheLockGetsARefusalDocument) {
  const auto tenant = enroll_with_files();
  ingest_all();
  const auto case_id = make_case(tenant);
  const std::vector<std::string> query{"query", "--tenant",    tenant,         "--case",
                                       case_id, "--operation", "evidence.list"};
  const auto lock = (fs::path(scratch_.at("vault")) / "tenants" / tenant / "lock").string();
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  auto held = files->lock(lock, std::chrono::milliseconds(0), "a test");
  ASSERT_TRUE(held);

  const auto refused = give(query);

  EXPECT_EQ(refused.status, ToolStatus::vault) << refused.err;
  const auto document = refused.document();
  EXPECT_EQ(text(document, "status"), "refused");
  EXPECT_EQ(text(document, "error.code"), "lock_timeout");
  EXPECT_TRUE(document.find("result")->is_null());
  EXPECT_EQ(refused.out.find("evd_"), std::string::npos);

  held.value().reset();
  EXPECT_EQ(give(query).status, ToolStatus::ok);
}

TEST_F(EvidenceToolTest, EvidenceOfAnotherTenantIsNotReached) {
  const auto first = enroll_with_files("col-1");
  ingest_all();
  const auto case_id = make_case(first);
  const auto second = enroll_with_files("col-2");

  const auto result =
      give({"query", "--tenant", second, "--case", case_id, "--operation", "evidence.list"});
  EXPECT_EQ(result.status, ToolStatus::refused);
  EXPECT_EQ(text(result.document(), "error.code"), "case_not_registered");
  EXPECT_EQ(result.out.find("evd_"), std::string::npos);
  // The identifier is taken. The operator hears why, and the answer does not say it.
  const auto taken = give({"case", "create", "--tenant", second, "--case", case_id, "--source",
                           "src-a", "--purpose", "incident_investigation"});
  EXPECT_EQ(taken.status, ToolStatus::refused);
  EXPECT_NE(taken.err.find("OPERATOR"), std::string::npos);
  EXPECT_EQ(text(taken.document(), "response.error.code"), "not_found");
  EXPECT_EQ(text(expect_ok({"query", "--tenant", first, "--case", case_id, "--operation",
                            "case_scope.get"}),
                 "status"),
            "served");
}

TEST_F(EvidenceToolTest, AHoldStopsADispositionAndARetentionPeriodDoes) {
  const auto tenant = enroll_with_files();
  ingest_all();
  const auto case_id = make_case(tenant);
  const std::vector<std::string> disposal{"dispose",
                                          "--tenant",
                                          tenant,
                                          "--batch",
                                          batches_.front(),
                                          "--approval",
                                          std::string(kApproval),
                                          "--reason",
                                          "a test"};
  const auto refusal = [this, &disposal] {
    const auto result = give(disposal);
    EXPECT_EQ(result.status, ToolStatus::refused) << result.err;
    return text(result.document(), "refusal");
  };
  EXPECT_EQ(refusal(), "within_retention");

  // The shortest period there is.
  const auto shown = expect_ok({"policy", "show", "--scope", tenant});
  auto policy = *shown.find("policy");
  auto period = *policy.find("evidence");
  period.set("mode", "retain_for");
  period.set("retain_for_seconds", "1");
  policy.set("evidence", period);
  overwrite(scratch_.at("policy.json"), evidence::canonicalize(policy).value());
  ASSERT_FALSE(shown.is_null());
  const auto set = expect_ok({"policy", "set", "--file", scratch_.at("policy.json"), "--reason",
                              "a test", "--change-ref", "CHG-1"});
  ASSERT_EQ(text(set, "policy_version"), "2");
  EXPECT_EQ(text(set, "scope"), tenant);

  const auto hold = text(
      expect_ok({"hold", "place", "--tenant", tenant, "--case", case_id, "--reason", "keep it"}),
      "hold_id");
  EXPECT_EQ(list(*status_of_tenant().find("custody"), "holds").size(), 1U);
  EXPECT_EQ(refusal(), "evidence_held");
  static_cast<void>(expect_ok({"hold", "release", "--tenant", tenant, "--hold", hold, "--approval",
                               std::string(kApproval), "--reason", "over"}));

  // The period counts from the arrival.
  auto result = give(disposal);
  for (int tries = 0; result.status == ToolStatus::refused && tries < 30; ++tries) {
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    result = give(disposal);
  }
  ASSERT_EQ(result.status, ToolStatus::ok) << result.out << result.err;
  EXPECT_EQ(text(result.document(), "still_held.envelopes"), "2");
  EXPECT_EQ(refusal(), "already_disposed");
  EXPECT_EQ(text(*status_of_tenant().find("evidence"), "originals_disposed"), "1");
  static_cast<void>(expect_ok({"ledger", "verify"}));
}

TEST_F(EvidenceToolTest, AnExportIsWrittenToANewDirectory) {
  const auto tenant = enroll_with_files();
  ingest_all();
  const auto case_id = make_case(tenant);
  // What the answer names as not redacted.
  const auto named = [](const JsonValue& document) {
    std::vector<std::string> parts;
    const auto* found = document.find("not_redacted");
    if (found != nullptr && found->if_array() != nullptr) {
      for (const auto& part : *found->if_array()) {
        parts.push_back(part.if_string() != nullptr ? *part.if_string() : "not a text");
      }
    }
    return parts;
  };
  const std::vector<std::string> both{"custody_records", "manifest_names"};
  const auto first = give({"export", "--tenant", tenant, "--case", case_id, "--output",
                           scratch_.at("redacted"), "--reason", "a test"});
  ASSERT_EQ(first.status, ToolStatus::ok) << first.out << first.err;
  const auto redacted = first.document();
  EXPECT_EQ(text(redacted, "records"), "6");
  EXPECT_EQ(text(redacted, "directory"), scratch_.at("redacted"));
  // "Redacted" speaks of the evidence records alone. Whoever passes the bundle on is told so: by
  // the answer, by a warning, and by the manifest in the bundle.
  EXPECT_EQ(text(redacted, "mode"), "redacted");
  EXPECT_EQ(named(redacted), both);
  EXPECT_NE(first.err.find("WARNING: the custody records in this bundle"), std::string::npos)
      << first.err;
  EXPECT_NE(first.err.find("are not redacted, although the export is."), std::string::npos)
      << first.err;
  EXPECT_TRUE(fs::exists(scratch_.at("redacted/export-manifest.json")));
  EXPECT_FALSE(fs::exists(scratch_.at("redacted/envelopes.jsonl")));
  const auto full = expect_ok({"export", "--tenant", tenant, "--case", case_id, "--output",
                               scratch_.at("full"), "--mode", "full", "--reason", "a test"});
  EXPECT_EQ(text(full, "mode"), "full");
  EXPECT_EQ(named(full), both);
  EXPECT_TRUE(fs::exists(scratch_.at("full/envelopes.jsonl")));

  expect_status({"export", "--tenant", tenant, "--case", case_id, "--output", scratch_.at("full"),
                 "--reason", "a test"},
                ToolStatus::refused);
  const auto unknown =
      give({"export", "--tenant", tenant, "--case", "case_01j0000000e00800000000000z", "--output",
            scratch_.at("none"), "--reason", "a test"});
  EXPECT_EQ(unknown.status, ToolStatus::refused);
  EXPECT_EQ(text(unknown.document(), "refusal"), "case_not_registered");
  EXPECT_FALSE(fs::exists(scratch_.at("none")));
  EXPECT_EQ(text(*status_of_tenant().find("custody"), "exports"), "2");
}

/// The class of the data is fixed when a vault is made, and this program knows one: synthetic data
/// of a development. A vault that states another one is not opened, so nothing leaves it.
TEST_F(EvidenceToolTest, AVaultThatIsNotForDevelopmentIsNotOpenedOrExported) {
  const auto tenant = enroll_with_files();
  ingest_all();
  const auto case_id = make_case(tenant);
  const auto export_to = [&](const std::string& directory) {
    return give({"export", "--tenant", tenant, "--case", case_id, "--output",
                 scratch_.at(directory), "--mode", "full", "--reason", "a test"});
  };
  EXPECT_EQ(export_to("before").status, ToolStatus::ok);

  const auto config = fs::path(scratch_.at("vault")) / "config" / "vault.json";
  auto text_of_config = content(config);
  constexpr std::string_view kDevelopment = R"("data_class":"synthetic_development")";
  const auto place = text_of_config.find(kDevelopment);
  ASSERT_NE(place, std::string::npos) << text_of_config;
  text_of_config.replace(place, kDevelopment.size(), R"("data_class":"production")");
  overwrite(config, text_of_config);

  const auto refused = export_to("after");
  EXPECT_EQ(refused.status, ToolStatus::vault) << refused.out << refused.err;
  EXPECT_EQ(refused.out, "");
  EXPECT_NE(refused.err.find("config_invalid: vault.json: data_class"), std::string::npos)
      << refused.err;
  EXPECT_FALSE(fs::exists(scratch_.at("after")));
  for (const auto& other : std::vector<std::vector<std::string>>{
           {"vault", "status"},
           {"ledger", "verify"},
           {"query", "--tenant", tenant, "--case", case_id, "--operation", "evidence.list"}}) {
    EXPECT_EQ(give(other).status, ToolStatus::vault) << other.front();
  }
}

TEST_F(EvidenceToolTest, ARetainedCopyIsRemovedByName) {
  const auto tenant = enroll_with_files();
  auto changed = content(files_[0]);
  changed.replace(changed.find("syn-shell"), 9, "syn-spell");
  overwrite(scratch_.at("broken"), changed);
  expect_status({"ingest", "--collector", "col-1", "--file", scratch_.at("broken")},
                ToolStatus::refused);
  const auto copies =
      files_under(fs::path(scratch_.at("vault")) / "tenants" / tenant / "quarantine");
  ASSERT_EQ(copies.size(), 1U);
  const std::vector<std::string> removal{
      "retained", "remove",          "--tenant", tenant,
      "--kind",   "quarantine_copy", "--hash",   "sha256:" + copies.front().filename().string(),
      "--reason", "a test"};
  EXPECT_NE(text(expect_ok(removal), "custody_id"), "");
  EXPECT_FALSE(fs::exists(copies.front()));
  expect_status(removal, ToolStatus::refused);
}

// ---- Who may submit and ask -----------------------------------------------------------------

TEST_F(EvidenceToolTest, KeysAndEnrollmentsChangeWhatIsTaken) {
  static_cast<void>(enroll_with_files());
  const auto reason_for = [this](const std::string& file) {
    const auto result = give({"ingest", "--collector", "col-1", "--file", file});
    return text(list(result.document(), "batches").front(), "reason");
  };
  EXPECT_EQ(reason_for(files_[0]), "");
  static_cast<void>(expect_ok({"enrollment", "set", "--collector", "col-1", "--status", "suspended",
                               "--reason", "a test"}));
  EXPECT_NE(reason_for(files_[1]), "");
  static_cast<void>(expect_ok(
      {"enrollment", "set", "--collector", "col-1", "--status", "active", "--reason", "a test"}));
  EXPECT_EQ(reason_for(files_[1]), "");
  static_cast<void>(
      expect_ok({"key", "retire", "--key", key_id_, "--grace-seconds", "0", "--reason", "a test"}));
  static_cast<void>(expect_ok({"key", "revoke", "--key", key_id_, "--code", "key_compromised",
                               "--effective-from", "2026-01-01T00:00:00Z", "--reason", "a test"}));
  EXPECT_NE(reason_for(files_[2]), "");
  expect_status(
      {"key", "revoke", "--key", "kid_unknown", "--code", "key_compromised", "--reason", "a test"},
      ToolStatus::refused);

  const auto registry = expect_ok({"registry", "show"});
  EXPECT_EQ(list(registry, "enrollments").size(), 1U);
  EXPECT_EQ(text(list(registry, "enrollments").front(), "status"), "active");
  const auto& keys = list(registry, "keys");
  EXPECT_TRUE(std::ranges::any_of(
      keys, [this](const JsonValue& entry) { return text(entry, "key_id") == key_id_; }));
  EXPECT_TRUE(list(registry, "service_keys").empty());
}

class AccessCommandTest : public EvidenceToolTest {
 protected:
  void SetUp() override {
    EvidenceToolTest::SetUp();
    tenant_ = enroll_with_files();
    ingest_all();
    static_cast<void>(
        expect_ok({"service", "enroll", "--service", std::string(kService), "--signing-key",
                   evidence::to_base64url(key().public_key().value().raw()), "--test-keys",
                   "--reason", "a test"}));
    scope_.tenant_id = tenant_;
    scope_.case_id = "case_01j0000000e008000000000001";
    scope_.scope_version = 1;
    scope_.purpose = "incident_investigation";
    scope_.source_ids = {"src-a"};
  }
  [[nodiscard]] static evidence::Ed25519PrivateKey key() {
    return evidence::testing::test_key("control-plane-a");
  }
  /// What a control plane signs now, or signed `seconds_ago_`.
  [[nodiscard]] std::string request(const std::string& operation, JsonValue query) {
    SystemSources sources;
    auto now = sources.get().clock->now_utc();
    now.seconds -= seconds_ago_;
    ++requests_;
    access::AccessRequest request;
    request.audience = "dev-vault";
    request.service_id = kService;
    request.operation = operation;
    request.tenant_id = scope_.tenant_id;
    request.case_id = scope_.case_id;
    request.scope_version = scope_.scope_version;
    request.scope_digest = access::case_scope_digest(scope_).value();
    request.principal = {.type = access::PrincipalType::service,
                         .id = std::string(kService),
                         .session_ref = std::nullopt,
                         .client_id = "forge-control-plane",
                         .auth_time_utc = std::nullopt,
                         .mfa = std::nullopt};
    request.decision = {.decision_id = "pdc_01j0000000e008000000000001",
                        .policy_version = "policy-1",
                        .approval_id = std::nullopt};
    request.purpose = scope_.purpose;
    request.correlation_id = new_id(*sources.get().ids, "req").value();
    request.access_id = new_id(*sources.get().ids, "acc").value();
    request.idempotency_key = "key-" + std::to_string(requests_);
    request.attempt = 1;
    request.query_hash = access::access_query_hash(query).value();
    request.query = std::move(query);
    request.issued_at_utc = now;
    request.expires_at_utc = evidence::add_seconds(now, 10);
    evidence::Bytes nonce(16);
    EXPECT_TRUE(sources.get().random->fill(nonce));
    request.nonce = evidence::to_base64url(nonce);
    request.key_id = evidence::derive_key_id("ed25519", key().public_key().value()).value();
    request.alg = "ed25519";
    const auto signed_request = access::sign_access_request(std::move(request), key());
    EXPECT_TRUE(signed_request);
    return evidence::canonicalize(access::signed_access_request_to_json(signed_request.value()))
        .value();
  }
  [[nodiscard]] std::string registration() {
    return request("case_scope.register",
                   JsonValue::object({{"case_scope", access::case_scope_to_json(scope_)},
                                      {"resolution", nullptr}}));
  }
  [[nodiscard]] std::string listing() {
    return request("evidence.list", JsonValue::object({{"limit", 100},
                                                       {"cursor", nullptr},
                                                       {"source_ids", nullptr},
                                                       {"event_types", nullptr},
                                                       {"ingest_from_utc", nullptr},
                                                       {"ingest_until_utc", nullptr}}));
  }
  [[nodiscard]] Result ask(const std::string& document) {
    return give({"access", "--keystore", scratch_.at("keys")}, document);
  }
  [[nodiscard]] Result ask_within(const std::string& seconds, const std::string& document) {
    return give({"access", "--keystore", scratch_.at("keys"), "--time-limit-seconds", seconds},
                document);
  }
  [[nodiscard]] fs::path of_tenant(const std::string& name) const {
    return fs::path(scratch_.at("vault")) / "tenants" / tenant_ / name;
  }

  std::string tenant_;
  access::CaseScope scope_;
  std::int64_t seconds_ago_ = 0;
  int requests_ = 0;
};

TEST_F(AccessCommandTest, ASignedRequestIsServedOnce) {
  const auto registered = ask(registration());
  ASSERT_EQ(registered.status, ToolStatus::ok) << registered.out << registered.err;
  const auto question = listing();

  const auto answer = ask(question);

  ASSERT_EQ(answer.status, ToolStatus::ok) << answer.out << answer.err;
  const auto document = answer.document();
  EXPECT_EQ(text(document, "status"), "served");
  EXPECT_EQ(list(*document.find("result"), "items").size(), 6U);
  EXPECT_EQ(answer.err, "");
  const auto replayed = ask(question);
  EXPECT_EQ(replayed.status, ToolStatus::refused);
  EXPECT_EQ(text(replayed.document(), "error.code"), "request_replayed");
}

TEST_F(AccessCommandTest, WhoIsNotAuthenticatedLearnsNothing) {
  auto forged = registration();
  const auto at = forged.find(R"("value":")") + 12;
  forged[at] = forged[at] == 'A' ? 'B' : 'A';
  const auto refused = ask(forged);
  EXPECT_EQ(refused.status, ToolStatus::refused);
  const auto document = refused.document();
  EXPECT_EQ(text(document, "error.code"), "caller_not_authenticated");
  EXPECT_TRUE(document.find("access_id")->is_null());
  EXPECT_EQ(ask("").status, ToolStatus::refused);
  EXPECT_EQ(ask(std::string(300'000, 'x')).status, ToolStatus::refused);

  static_cast<void>(expect_ok({"enrollment", "set", "--service", std::string(kService), "--status",
                               "suspended", "--reason", "a test"}));
  EXPECT_EQ(text(ask(registration()).document(), "error.code"), "caller_not_authenticated");
}

TEST_F(AccessCommandTest, ATenantTheVaultDoesNotHaveIsAnsweredLikeAnUnknownCase) {
  const auto unknown_case = ask(listing());
  scope_.tenant_id = "tnt_01j0000000e008000000000007";
  const auto unknown_tenant = ask(listing());
  for (const auto* result : {&unknown_case, &unknown_tenant}) {
    EXPECT_EQ(result->status, ToolStatus::refused);
    const auto document = result->document();
    EXPECT_EQ(text(document, "error.code"), "case_not_registered");
    EXPECT_TRUE(document.find("custody_id")->is_null());
  }
}

TEST_F(AccessCommandTest, AWrongPathIsUsageAndADamagedVaultIsAnAnswer) {
  const auto wrong = give({"access", "--keystore", scratch_.at("anchors")}, listing());
  EXPECT_EQ(wrong.status, ToolStatus::usage);
  EXPECT_EQ(wrong.out, "");
  EXPECT_EQ(
      give({"access", "--keystore", scratch_.at("keys")}, listing(), scratch_.at("none")).status,
      ToolStatus::usage);

  const auto log = custody_log(tenant_);
  auto bytes = content(log);
  bytes[bytes.size() / 2] = static_cast<char>(bytes[bytes.size() / 2] ^ 0x01);
  overwrite(log, bytes);
  const auto damaged = ask(listing());
  EXPECT_EQ(damaged.status, ToolStatus::vault);
  EXPECT_EQ(text(damaged.document(), "error.code"), "vault_unverified");
  EXPECT_EQ(damaged.out.find("evd_"), std::string::npos);

  // Too late to count: this is decided before the logs of the tenant are opened, or the damage
  // would be the answer here too.
  seconds_ago_ = 60;
  const auto expired = ask(listing());
  EXPECT_EQ(expired.status, ToolStatus::refused);
  EXPECT_EQ(text(expired.document(), "error.code"), "request_expired");
}

TEST_F(AccessCommandTest, ATimeLimitOutsideItsRangeIsRefusedAndNeverAdjusted) {
  ASSERT_EQ(ask(registration()).status, ToolStatus::ok);
  const auto question = listing();
  for (const std::string value : {"0", "31", "300", "-1", "6.5", "six"}) {
    const auto refused = ask_within(value, question);
    EXPECT_EQ(refused.status, ToolStatus::usage) << value;
    EXPECT_EQ(refused.out, "") << value;
  }
  // Nothing was read, so the same request can still be asked: once.
  EXPECT_EQ(ask_within("30", question).status, ToolStatus::ok);
  EXPECT_EQ(text(ask_within("30", question).document(), "error.code"), "request_replayed");
  // The shortest limit is a limit, not a wrong argument. A slow machine may need longer.
  const auto shortest = ask_within("1", listing());
  EXPECT_TRUE(shortest.status == ToolStatus::ok || shortest.status == ToolStatus::vault)
      << shortest.out << shortest.err;
}

/// The system's time and what a test adds to it, from another thread too.
class ShiftedClock final : public evidence::Clock {
 public:
  [[nodiscard]] evidence::UtcTime now_utc() override {
    return evidence::add_seconds(clock_.now_utc(), ahead_.load());
  }
  void put_ahead(std::int64_t seconds) { ahead_.store(seconds); }

 private:
  evidence::SystemClock clock_;
  std::atomic<std::int64_t> ahead_{0};
};

// A call that is over its limit before its first byte. The call waits for the tenant's lock, and
// while it waits its clock is put ahead: 21 seconds are over a limit of 20 and within one of 30.
TEST_F(AccessCommandTest, ACallOverItsTimeLimitIsRefusedRecordedAndReleasesNothing) {
  ASSERT_EQ(ask(registration()).status, ToolStatus::ok);
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  const auto ask_late = [&](const std::string& limit) {
    ShiftedClock clock;
    evidence::OpenSslRandomSource random;
    evidence::UuidV7Generator ids(clock, random);
    const Sources sources{.clock = &clock, .random = &random, .ids = &ids};
    const auto question = listing();
    auto held = files->lock(of_tenant("lock").string(), std::chrono::milliseconds(0), "a test");
    EXPECT_TRUE(held);
    std::thread releases([&] {
      std::this_thread::sleep_for(std::chrono::milliseconds(1'500));  // It has the request by now.
      clock.put_ahead(21);
      if (held) {
        held.value().reset();
      }
    });
    const std::vector<std::string> arguments{
        "access", "--keystore", scratch_.at("keys"), "--time-limit-seconds",
        limit,    "--root",     scratch_.at("vault")};
    const std::vector<std::string_view> given(arguments.begin(), arguments.end());
    std::istringstream in(question);
    std::ostringstream out;
    std::ostringstream err;
    Result result;
    result.status = evidence_tool_main(given, in, out, err, sources);
    result.out = out.str();
    result.err = err.str();
    releases.join();
    return result;
  };
  const auto count = [this](std::string_view phase) {
    const auto log = content(of_tenant("custody/segment-000001.jsonl"));
    const auto wanted = R"("phase":")" + std::string(phase) + '"';
    std::size_t found = 0;
    for (auto at = log.find(wanted); at != std::string::npos; at = log.find(wanted, at + 1)) {
      ++found;
    }
    return found;
  };
  const auto refused_before = count("release_refused");
  const auto begun_before = count("release_attempted");

  const auto late = ask_late("20");

  EXPECT_EQ(late.status, ToolStatus::vault) << late.out << late.err;
  const auto document = late.document();
  EXPECT_EQ(text(document, "status"), "refused");
  EXPECT_EQ(text(document, "error.code"), "limit_exceeded");
  EXPECT_TRUE(document.find("result")->is_null());
  EXPECT_FALSE(document.find("custody_id")->is_null());
  EXPECT_EQ(late.out.find("evd_"), std::string::npos);
  EXPECT_EQ(count("release_refused"), refused_before + 1);
  EXPECT_EQ(count("release_attempted"), begun_before) << "no release was begun";
  const auto log = content(of_tenant("custody/segment-000001.jsonl"));
  EXPECT_NE(log.rfind(R"("outcome_code":"limit_exceeded")"), std::string::npos);
  EXPECT_TRUE(files->lock(of_tenant("lock").string(), std::chrono::milliseconds(0), "a test"))
      << "the lock is free";

  // The same wait under a longer limit is served: the option is what decides.
  const auto in_time = ask_late("30");
  EXPECT_EQ(in_time.status, ToolStatus::ok) << in_time.out << in_time.err;
  EXPECT_EQ(count("release_attempted"), begun_before + 1);
}

// The time of a call can run out at every look that the opening of the vault takes at a file. Some
// steps have a finding of their own for a file they cannot read: a wrong format, a wrong keystore,
// an anchor that failed. The caller must hear the reason, which is the time. Nothing is released,
// and nothing is written down but the checkpoint that the opening finishes: an ingestion was
// stopped here between the anchor and the ledger.
TEST_F(AccessCommandTest, WhereverTheTimeOfAnOpeningRunsOutTheCallerHearsThatItDid) {
  ASSERT_EQ(ask(registration()).status, ToolStatus::ok);
  const auto ledger = of_tenant("ledger/segment-000001.jsonl");
  const auto whole = content(ledger);
  const auto last_line = whole.rfind('\n', whole.size() - 2) + 1;
  ASSERT_NE(whole.find("checkpoint_written", last_line), std::string::npos);
  const auto cut = whole.substr(0, last_line);
  // Every file but the ledger, and but the locks, which name their holder.
  const auto other_files = [&] {
    std::map<std::string, std::string> found;
    for (const auto* directory : {"vault", "anchors", "keys"}) {
      for (const auto& path : files_under(scratch_.at(directory))) {
        if (path != ledger && path.filename() != "lock" && path.extension() != ".lock") {
          found.emplace(path.string(), content(path));
        }
      }
    }
    return found;
  };
  const auto before = other_files();
  // The limit of 30 seconds is over from the given question on. The first one sets the limit.
  const auto ask_until = [&](int question) {
    overwrite(ledger, cut);
    SystemSources sources;
    const auto start = std::chrono::steady_clock::now();
    int asked = 0;
    const std::vector<std::string> arguments{"access", "--keystore", scratch_.at("keys"), "--root",
                                             scratch_.at("vault")};
    const std::vector<std::string_view> given(arguments.begin(), arguments.end());
    std::istringstream in(listing());
    std::ostringstream out;
    std::ostringstream err;
    Result result;
    result.status = evidence_tool_main(given, in, out, err, sources.get(), [&] {
      return ++asked < question ? start : start + std::chrono::hours(1);
    });
    result.out = out.str();
    result.err = err.str();
    return result;
  };

  std::set<std::string> met;
  int refused = 0;
  constexpr int kFarMoreThanItAsks = 5'000;
  auto answer = ask_until(2);
  for (; answer.status != ToolStatus::ok && refused < kFarMoreThanItAsks;
       answer = ask_until(2 + refused)) {
    SCOPED_TRACE("over from question " + std::to_string(2 + refused));
    ++refused;
    EXPECT_EQ(answer.status, ToolStatus::vault);
    const auto document = answer.document();
    EXPECT_EQ(text(document, "status"), "refused");
    EXPECT_EQ(text(document, "error.code"), "lock_timeout") << answer.err;
    EXPECT_EQ(answer.out.find("evd_"), std::string::npos);
    EXPECT_TRUE(other_files() == before) << "a file was changed";
    const auto now = content(ledger);
    EXPECT_TRUE(now == cut ||
                (now.starts_with(cut) && now.find('\n', last_line) == now.size() - 1 &&
                 now.find("checkpoint_written", last_line) != std::string::npos));
    for (const auto* file : {"/VAULT_FORMAT", "/keystore.json", ".receipt.json"}) {
      if (answer.err.find(file) != std::string::npos) {
        met.emplace(file);
      }
    }
  }
  EXPECT_EQ(met.size(), 3U) << "a file whose reading has a finding of its own was not met";
  // The last call had its time. It finished what the ingestion had begun, and was served.
  EXPECT_EQ(answer.status, ToolStatus::ok) << answer.out << answer.err;
  EXPECT_NE(content(ledger).find("checkpoint_written", last_line), std::string::npos);
  RecordProperty("refused", refused);
}

// The usual wait for a lock is five seconds. A call with a shorter limit must not wait that long.
TEST_F(AccessCommandTest, TheWaitForTheTenantsLockIsPartOfTheTimeLimit) {
  ASSERT_EQ(ask(registration()).status, ToolStatus::ok);
  const auto custody_before = content(of_tenant("custody/segment-000001.jsonl"));
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  auto held = files->lock(of_tenant("lock").string(), std::chrono::milliseconds(0), "a test");
  ASSERT_TRUE(held);

  const auto began = std::chrono::steady_clock::now();
  const auto refused = ask_within("1", listing());
  const auto waited = std::chrono::steady_clock::now() - began;

  EXPECT_EQ(refused.status, ToolStatus::vault);
  const auto document = refused.document();
  EXPECT_EQ(text(document, "status"), "refused");
  EXPECT_EQ(text(document, "error.code"), "lock_timeout");
  EXPECT_TRUE(document.find("result")->is_null());
  EXPECT_EQ(refused.out.find("evd_"), std::string::npos);
  EXPECT_GE(waited, std::chrono::milliseconds(900));
  EXPECT_LT(waited, std::chrono::milliseconds(4'000)) << "it waited as if it had no limit";
  // Whoever does not get the lock cannot write the tenant's custody ledger, and wrote nothing.
  EXPECT_EQ(content(of_tenant("custody/segment-000001.jsonl")), custody_before);

  // A lock that is released within the limit is waited for, and the call is served.
  std::thread releases([&held] {
    std::this_thread::sleep_for(std::chrono::milliseconds(300));
    held.value().reset();
  });
  const auto served = ask_within("3", listing());
  releases.join();
  EXPECT_EQ(served.status, ToolStatus::ok) << served.out << served.err;
  // The command left the lock free.
  EXPECT_TRUE(files->lock(of_tenant("lock").string(), std::chrono::milliseconds(0), "a test"));
}

// The registry's lock is taken while the vault is opened, before the request is looked at. That
// wait is inside the limit too, and whoever does not get the lock gets a document.
TEST_F(AccessCommandTest, TheWaitForTheRegistrysLockIsPartOfTheTimeLimitToo) {
  ASSERT_EQ(ask(registration()).status, ToolStatus::ok);
  const auto custody_before = content(of_tenant("custody/segment-000001.jsonl"));
  const auto registry_lock = scratch_.at("vault") + "/registry.lock";
  const auto files = make_posix_file_system(SyncMode::process_crash_only);
  auto held = files->lock(registry_lock, std::chrono::milliseconds(0), "a test");
  ASSERT_TRUE(held);

  const auto began = std::chrono::steady_clock::now();
  const auto refused = ask_within("1", listing());
  const auto waited = std::chrono::steady_clock::now() - began;

  EXPECT_EQ(refused.status, ToolStatus::vault) << refused.err;
  const auto document = refused.document();
  EXPECT_EQ(text(document, "status"), "refused");
  EXPECT_EQ(text(document, "error.code"), "lock_timeout");
  EXPECT_TRUE(document.find("result")->is_null());
  EXPECT_TRUE(document.find("access_id")->is_null()) << "nobody looked at the request yet";
  EXPECT_GE(waited, std::chrono::milliseconds(900));
  EXPECT_LT(waited, std::chrono::milliseconds(4'000)) << "it waited as if it had no limit";
  EXPECT_EQ(content(of_tenant("custody/segment-000001.jsonl")), custody_before);

  // A lock that comes free within the limit is waited for, and the call is served.
  std::thread releases([&held] {
    std::this_thread::sleep_for(std::chrono::milliseconds(300));
    held.value().reset();
  });
  const auto served = ask_within("3", listing());
  releases.join();
  EXPECT_EQ(served.status, ToolStatus::ok) << served.out << served.err;
  EXPECT_TRUE(files->lock(registry_lock, std::chrono::milliseconds(0), "a test"));
}

TEST_F(AccessCommandTest, ARevokedServiceKeyEndsItsAccess) {
  const auto id = evidence::derive_key_id("ed25519", key().public_key().value()).value();
  expect_status({"key", "revoke", "--key", id, "--code", "key_compromised", "--effective-from",
                 "2026-01-01T00:00:00Z", "--reason", "a test"},
                ToolStatus::usage);
  static_cast<void>(
      expect_ok({"key", "revoke", "--key", id, "--code", "key_compromised", "--reason", "a test"}));
  EXPECT_EQ(text(ask(registration()).document(), "error.code"), "caller_not_authenticated");
}

}  // namespace
}  // namespace agentforge::forensics
