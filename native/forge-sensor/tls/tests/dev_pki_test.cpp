// The development PKI and the forge-dev-pki tool (Phase 1D, ADR-0023 decision 3): layout, file
// modes, certificate contents, strict chain verification, overwrite and location rules.

#include <array>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <memory>
#include <span>
#include <sstream>
#include <string>
#include <vector>

#include <gtest/gtest.h>
#include <openssl/asn1.h>
#include <openssl/bio.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/x509.h>
#include <openssl/x509_vfy.h>
#include <openssl/x509v3.h>
#include <sys/stat.h>
#include <sys/wait.h>

#include "tls_test_support.hpp"

namespace agentforge::sensor::tls::testing {
namespace {

namespace fs = std::filesystem;

struct X509Free {
  void operator()(X509* certificate) const noexcept { X509_free(certificate); }
};
using X509Ptr = std::unique_ptr<X509, X509Free>;

X509Ptr load_certificate(const fs::path& path) {
  BIO* bio = BIO_new_file(path.c_str(), "r");
  if (bio == nullptr) {
    return nullptr;
  }
  X509Ptr certificate(PEM_read_bio_X509(bio, nullptr, nullptr, nullptr));
  BIO_free(bio);
  return certificate;
}

std::string text_of(const ASN1_STRING* value) {
  const std::span<const unsigned char> bytes(ASN1_STRING_get0_data(value),
                                             static_cast<std::size_t>(ASN1_STRING_length(value)));
  return {bytes.begin(), bytes.end()};
}

/// "DNS:...", "IP:a.b.c.d" and "URI:..." entries of the subjectAltName, in order.
std::vector<std::string> alt_names(const X509* certificate) {
  std::vector<std::string> names;
  auto* general = static_cast<GENERAL_NAMES*>(
      X509_get_ext_d2i(certificate, NID_subject_alt_name, nullptr, nullptr));
  if (general == nullptr) {
    return names;
  }
  for (int index = 0; index < sk_GENERAL_NAME_num(general); ++index) {
    int type = 0;
    const auto* value = static_cast<const ASN1_STRING*>(
        GENERAL_NAME_get0_value(sk_GENERAL_NAME_value(general, index), &type));
    const std::string bytes = text_of(value);
    if (type == GEN_DNS) {
      names.push_back("DNS:" + bytes);
    } else if (type == GEN_URI) {
      names.push_back("URI:" + bytes);
    } else if (type == GEN_IPADD && bytes.size() == 4) {
      std::ostringstream address;
      address << "IP:" << static_cast<unsigned>(static_cast<unsigned char>(bytes[0])) << '.'
              << static_cast<unsigned>(static_cast<unsigned char>(bytes[1])) << '.'
              << static_cast<unsigned>(static_cast<unsigned char>(bytes[2])) << '.'
              << static_cast<unsigned>(static_cast<unsigned char>(bytes[3]));
      names.push_back(address.str());
    } else {
      names.emplace_back("other");
    }
  }
  GENERAL_NAMES_free(general);
  return names;
}

unsigned mode_of(const fs::path& path) {
  struct stat status {};
  if (::lstat(path.c_str(), &status) != 0) {
    return 0;
  }
  return static_cast<unsigned>(status.st_mode) & 07777U;
}

/// The verification error of `leaf` against the CA in `ca`, with the TLS layer's strict checks and
/// the given purpose; X509_V_OK when it verifies.
int verify(const fs::path& ca, const fs::path& leaf, int purpose) {
  X509_STORE* store = X509_STORE_new();
  X509_STORE_CTX* context = X509_STORE_CTX_new();
  const X509Ptr certificate = load_certificate(leaf);
  int result = X509_V_ERR_UNSPECIFIED;
  if (store != nullptr && context != nullptr && certificate &&
      X509_STORE_load_file(store, ca.c_str()) == 1 &&
      X509_STORE_CTX_init(context, store, certificate.get(), nullptr) == 1) {
    X509_STORE_CTX_set_flags(context, X509_V_FLAG_X509_STRICT);
    static_cast<void>(X509_STORE_CTX_set_purpose(context, purpose));
    result = X509_verify_cert(context) == 1 ? X509_V_OK : X509_STORE_CTX_get_error(context);
  }
  X509_STORE_CTX_free(context);
  X509_STORE_free(store);
  return result;
}

std::string read_file(const fs::path& path) {
  std::ifstream input(path, std::ios::binary);
  std::ostringstream text;
  text << input.rdbuf();
  return text.str();
}

dev_pki::Options options_for(const fs::path& directory) {
  dev_pki::Options options;
  options.output_directory = directory;
  options.collector_ids = {"alpha", "beta"};
  return options;
}

// --- Layout and modes --------------------------------------------------------------------------

TEST(DevPkiTest, WritesTheDocumentedFilesWithPrivateModes) {
  const TemporaryDirectory scratch;
  const fs::path directory = scratch.path() / "nested" / "pki";
  auto generated = dev_pki::generate(options_for(directory));
  ASSERT_TRUE(generated) << generated.error().message;
  // ca.crt, receiver pair, two collector pairs, other-ca.crt and eight negative pairs.
  EXPECT_EQ(generated.value().files.size(), 1U + 2U + 4U + 1U + 16U);
  EXPECT_EQ(mode_of(directory), 0700U);
  EXPECT_EQ(mode_of(directory / dev_pki::kNegativeDirectory), 0700U);
  for (const fs::path& file : generated.value().files) {
    ASSERT_TRUE(fs::is_regular_file(fs::symlink_status(file))) << file;
    EXPECT_EQ(mode_of(file), file.extension() == ".key" ? 0600U : 0644U) << file;
  }
  for (const auto& expected :
       {dev_pki::pair(directory, dev_pki::kReceiver).key,
        dev_pki::pair(directory, dev_pki::collector_name("alpha")).key,
        dev_pki::pair(directory, dev_pki::collector_name("beta")).certificate,
        dev_pki::pair(directory / dev_pki::kNegativeDirectory, dev_pki::kCollectorTwoUris).key}) {
    EXPECT_TRUE(fs::exists(expected)) << expected;
  }
  // The CA keys are never written.
  for (const auto& entry : fs::recursive_directory_iterator(directory)) {
    EXPECT_NE(entry.path().filename(), "ca.key");
    EXPECT_NE(entry.path().filename(), "other-ca.key");
    if (entry.path().extension() == ".crt") {
      EXPECT_EQ(read_file(entry.path()).find("PRIVATE KEY"), std::string::npos) << entry.path();
    }
  }
}

TEST(DevPkiTest, WritesNoNegativeFixturesWhenAskedNotTo) {
  const TemporaryDirectory scratch;
  auto options = options_for(scratch.path() / "pki");
  options.collector_ids = {"alpha"};
  options.negative_fixtures = false;
  auto generated = dev_pki::generate(options);
  ASSERT_TRUE(generated) << generated.error().message;
  EXPECT_EQ(generated.value().files.size(), 5U);
  EXPECT_FALSE(fs::exists(scratch.path() / "pki" / dev_pki::kNegativeDirectory));
}

// --- Certificate contents ------------------------------------------------------------------------

TEST(DevPkiTest, CertificatesCarryTheDocumentedNamesAndUsages) {
  const TestPki& pki = TestPki::get();
  const X509Ptr ca = load_certificate(pki.ca());
  const X509Ptr receiver = load_certificate(pki.receiver().certificate);
  const X509Ptr collector = load_certificate(pki.collector().certificate);
  ASSERT_TRUE(ca && receiver && collector);
  EXPECT_GT(X509_check_ca(ca.get()), 0);
  EXPECT_EQ(X509_check_ca(receiver.get()), 0);
  EXPECT_EQ(alt_names(receiver.get()), (std::vector<std::string>{"DNS:localhost", "IP:127.0.0.1"}));
  EXPECT_NE(X509_get_extended_key_usage(receiver.get()) & XKU_SSL_SERVER, 0U);
  EXPECT_EQ(alt_names(collector.get()),
            (std::vector<std::string>{"URI:urn:agentforge:collector:test-collector"}));
  EXPECT_NE(X509_get_extended_key_usage(collector.get()) & XKU_SSL_CLIENT, 0U);
  EXPECT_EQ(alt_names(load_certificate(pki.negative(dev_pki::kCollectorNoUri).certificate).get()),
            (std::vector<std::string>{"DNS:collector.invalid"}));
  EXPECT_EQ(alt_names(load_certificate(pki.negative(dev_pki::kCollectorTwoUris).certificate).get()),
            (std::vector<std::string>{"URI:urn:agentforge:collector:test-collector",
                                      "URI:urn:agentforge:collector:other-collector"}));
  EXPECT_EQ(alt_names(load_certificate(pki.negative(dev_pki::kCollectorOtherId).certificate).get()),
            (std::vector<std::string>{"URI:urn:agentforge:collector:other-collector"}));
  EXPECT_EQ(
      alt_names(load_certificate(pki.negative(dev_pki::kReceiverWrongName).certificate).get()),
      (std::vector<std::string>{"DNS:wrong-name.invalid"}));
}

TEST(DevPkiTest, KeysAreP256AndValidityIsShort) {
  const X509Ptr receiver = load_certificate(TestPki::get().receiver().certificate);
  ASSERT_TRUE(receiver);
  const EVP_PKEY* key = X509_get0_pubkey(receiver.get());
  ASSERT_NE(key, nullptr);
  EXPECT_TRUE(EVP_PKEY_is_a(key, "EC"));
  std::array<char, 64> group{};
  std::size_t length = 0;
  ASSERT_EQ(EVP_PKEY_get_group_name(key, group.data(), group.size(), &length), 1);
  EXPECT_EQ(std::string(group.data(), length), "prime256v1");
  int days = 0;
  int seconds = 0;
  ASSERT_EQ(ASN1_TIME_diff(&days, &seconds, nullptr, X509_get0_notAfter(receiver.get())), 1);
  EXPECT_GE(days, 29);
  EXPECT_LE(days, 30);
}

TEST(DevPkiTest, ChainsVerifyUnderStrictChecksAndNegativeFixturesFailAsIntended) {
  const TestPki& pki = TestPki::get();
  const fs::path ca = pki.ca();
  EXPECT_EQ(verify(ca, pki.receiver().certificate, X509_PURPOSE_SSL_SERVER), X509_V_OK);
  EXPECT_EQ(verify(ca, pki.collector().certificate, X509_PURPOSE_SSL_CLIENT), X509_V_OK);
  EXPECT_EQ(verify(ca, pki.collector(kSecondCollectorId).certificate, X509_PURPOSE_SSL_CLIENT),
            X509_V_OK);
  // Usages are not interchangeable.
  EXPECT_EQ(verify(ca, pki.receiver().certificate, X509_PURPOSE_SSL_CLIENT),
            X509_V_ERR_INVALID_PURPOSE);
  EXPECT_EQ(verify(ca, pki.collector().certificate, X509_PURPOSE_SSL_SERVER),
            X509_V_ERR_INVALID_PURPOSE);
  const auto negative = [&pki](std::string_view name) { return pki.negative(name).certificate; };
  EXPECT_EQ(verify(ca, negative(dev_pki::kCollectorOtherCa), X509_PURPOSE_SSL_CLIENT),
            X509_V_ERR_UNABLE_TO_GET_ISSUER_CERT_LOCALLY);
  EXPECT_EQ(verify(pki.other_ca(), negative(dev_pki::kCollectorOtherCa), X509_PURPOSE_SSL_CLIENT),
            X509_V_OK);
  EXPECT_EQ(verify(ca, negative(dev_pki::kCollectorExpired), X509_PURPOSE_SSL_CLIENT),
            X509_V_ERR_CERT_HAS_EXPIRED);
  EXPECT_EQ(verify(ca, negative(dev_pki::kCollectorNotYetValid), X509_PURPOSE_SSL_CLIENT),
            X509_V_ERR_CERT_NOT_YET_VALID);
  EXPECT_EQ(verify(ca, negative(dev_pki::kReceiverNotYetValid), X509_PURPOSE_SSL_SERVER),
            X509_V_ERR_CERT_NOT_YET_VALID);
  // These are well-formed and chain correctly; what is wrong with them is their names.
  for (const std::string_view name :
       {dev_pki::kCollectorNoUri, dev_pki::kCollectorTwoUris, dev_pki::kCollectorOtherId}) {
    EXPECT_EQ(verify(ca, negative(name), X509_PURPOSE_SSL_CLIENT), X509_V_OK) << name;
  }
  EXPECT_EQ(verify(ca, negative(dev_pki::kReceiverWrongName), X509_PURPOSE_SSL_SERVER), X509_V_OK);
}

// --- Overwrite and location rules ----------------------------------------------------------------

TEST(DevPkiTest, NeverReplacesFilesWithoutForce) {
  const TemporaryDirectory scratch;
  const auto options = options_for(scratch.path() / "pki");
  ASSERT_TRUE(dev_pki::generate(options));
  const fs::path receiver = dev_pki::pair(options.output_directory, dev_pki::kReceiver).key;
  const std::string before = read_file(receiver);
  auto again = dev_pki::generate(options);
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, ErrorCode::invalid_state) << again.error().message;
  EXPECT_EQ(read_file(receiver), before);
  auto forced = options;
  forced.force = true;
  auto replaced = dev_pki::generate(forced);
  ASSERT_TRUE(replaced) << replaced.error().message;
  EXPECT_NE(read_file(receiver), before);
  EXPECT_EQ(mode_of(receiver), 0600U);
}

TEST(DevPkiTest, RefusesADirectoryOthersCanEnter) {
  const TemporaryDirectory scratch;
  const fs::path directory = scratch.path() / "shared";
  fs::create_directory(directory);
  set_mode(directory, 0755U);
  auto generated = dev_pki::generate(options_for(directory));
  ASSERT_FALSE(generated);
  EXPECT_EQ(generated.error().code, ErrorCode::invalid_argument) << generated.error().message;
  EXPECT_TRUE(fs::is_empty(directory));
}

TEST(DevPkiTest, RefusesInvalidOptions) {
  const TemporaryDirectory scratch;
  const fs::path directory = scratch.path() / "pki";
  std::vector<dev_pki::Options> invalid;
  auto none = options_for(directory);
  none.collector_ids.clear();
  invalid.push_back(none);
  auto bad_id = options_for(directory);
  bad_id.collector_ids = {"bad id"};
  invalid.push_back(bad_id);
  auto duplicate = options_for(directory);
  duplicate.collector_ids = {"alpha", "alpha"};
  invalid.push_back(duplicate);
  auto other_in_list = options_for(directory);
  other_in_list.collector_ids = {"other-collector"};
  invalid.push_back(other_in_list);
  for (const char* name : {"127.0.0.1", "bad name", "-leading.example", "a..b", ""}) {
    auto bad_name = options_for(directory);
    bad_name.server_name = name;
    invalid.push_back(bad_name);
  }
  for (const auto validity :
       {std::chrono::hours{0}, dev_pki::kMaximumValidity + std::chrono::hours{1}}) {
    auto bad_validity = options_for(directory);
    bad_validity.validity = validity;
    invalid.push_back(bad_validity);
  }
  auto no_directory = options_for(directory);
  no_directory.output_directory.clear();
  invalid.push_back(no_directory);
  for (const auto& options : invalid) {
    auto generated = dev_pki::generate(options);
    ASSERT_FALSE(generated);
    EXPECT_EQ(generated.error().code, ErrorCode::invalid_argument) << generated.error().message;
  }
  EXPECT_FALSE(fs::exists(directory));
}

TEST(DevPkiTest, RefusesPathsInsideAGitWorkTreeExceptBelowBuild) {
  const TemporaryDirectory scratch;
  const fs::path repository = scratch.path() / "repository";
  fs::create_directories(repository / ".git");
  const fs::path linked = scratch.path() / "linked-work-tree";
  fs::create_directories(linked);
  std::ofstream(linked / ".git") << "gitdir: elsewhere\n";
  fs::create_directory_symlink(repository, scratch.path() / "via-link");

  for (const fs::path& refused :
       {repository, repository / "certs", repository / "build", repository / "src" / "build" / "x",
        linked / "pki", scratch.path() / "via-link" / "certs"}) {
    auto checked = dev_pki::check_output_location(refused);
    ASSERT_FALSE(checked) << refused;
    EXPECT_EQ(checked.error().code, ErrorCode::invalid_argument);
  }
  EXPECT_TRUE(dev_pki::check_output_location(repository / "build" / "dev-pki"));
  EXPECT_TRUE(dev_pki::check_output_location(linked / "build" / "pki"));
  EXPECT_TRUE(dev_pki::check_output_location(scratch.path() / "outside"));

  auto generated = dev_pki::generate(options_for(repository / "certs"));
  ASSERT_FALSE(generated);
  EXPECT_EQ(generated.error().code, ErrorCode::invalid_argument);
  EXPECT_FALSE(fs::exists(repository / "certs"));
  auto allowed = dev_pki::generate(options_for(repository / "build" / "dev-pki"));
  EXPECT_TRUE(allowed) << allowed.error().message;
}

// --- The tool ------------------------------------------------------------------------------------

struct ToolRun {
  int status{-1};
  std::string output;
};

/// Runs forge-dev-pki with `arguments` (already quoted); `output` is stdout, plus stderr when
/// `with_errors`.
ToolRun run_tool(const std::string& arguments, bool with_errors) {
  const std::string command = "'" + std::string(AGENTFORGE_DEV_PKI_TOOL) + "' " + arguments +
                              (with_errors ? " 2>&1" : " 2>/dev/null");
  // NOLINTNEXTLINE(cert-env33-c): the test runs the tool it built, with fixed arguments.
  FILE* pipe = ::popen(command.c_str(), "r");
  ToolRun run;
  if (pipe == nullptr) {
    return run;
  }
  std::array<char, 4096> buffer{};
  while (std::fgets(buffer.data(), static_cast<int>(buffer.size()), pipe) != nullptr) {
    run.output += buffer.data();
  }
  const int status = ::pclose(pipe);
  run.status = WIFEXITED(status) ? WEXITSTATUS(status) : -1;
  return run;
}

std::string quoted(const fs::path& path) { return "'" + path.string() + "'"; }

TEST(DevPkiToolTest, PrintsOnlyThePathsItWrote) {
  const TemporaryDirectory scratch;
  const fs::path directory = scratch.path() / "tool-pki";
  const ToolRun run =
      run_tool("--out " + quoted(directory) + " --collector c1 --days 7", /*with_errors=*/false);
  ASSERT_EQ(run.status, 0) << run.output;
  EXPECT_EQ(run.output.find("PRIVATE"), std::string::npos);
  EXPECT_EQ(run.output.find("BEGIN"), std::string::npos);
  std::istringstream lines(run.output);
  std::size_t count = 0;
  for (std::string line; std::getline(lines, line);) {
    EXPECT_TRUE(fs::is_regular_file(line)) << line;
    ++count;
  }
  EXPECT_EQ(count, 1U + 2U + 2U + 1U + 16U);
  const X509Ptr receiver =
      load_certificate(dev_pki::pair(directory, dev_pki::kReceiver).certificate);
  ASSERT_TRUE(receiver);
  int days = 0;
  int seconds = 0;
  ASSERT_EQ(ASN1_TIME_diff(&days, &seconds, nullptr, X509_get0_notAfter(receiver.get())), 1);
  EXPECT_GE(days, 6);
  EXPECT_LE(days, 7);
}

TEST(DevPkiToolTest, RefusesToReplaceWithoutForce) {
  const TemporaryDirectory scratch;
  const std::string arguments = "--out " + quoted(scratch.path() / "pki") + " --collector c1";
  ASSERT_EQ(run_tool(arguments, false).status, 0);
  const ToolRun again = run_tool(arguments, true);
  EXPECT_EQ(again.status, 1);
  EXPECT_NE(again.output.find("--force"), std::string::npos) << again.output;
  EXPECT_EQ(run_tool(arguments + " --force", false).status, 0);
}

TEST(DevPkiToolTest, RefusesARepositoryPath) {
  const TemporaryDirectory scratch;
  const fs::path repository = scratch.path() / "repository";
  fs::create_directories(repository / ".git");
  const ToolRun run = run_tool("--out " + quoted(repository / "keys") + " --collector c1", true);
  EXPECT_EQ(run.status, 1);
  EXPECT_NE(run.output.find("work tree"), std::string::npos) << run.output;
  EXPECT_FALSE(fs::exists(repository / "keys"));
}

TEST(DevPkiToolTest, ReportsUsageErrors) {
  const TemporaryDirectory scratch;
  const std::string out = "--out " + quoted(scratch.path() / "pki");
  for (const std::string& arguments :
       {std::string(), out, std::string("--collector c1"), out + " --collector c1 --days 0",
        out + " --collector c1 --days 91", out + " --collector c1 --days 7x",
        out + " --collector c1 --unknown", out + " --collector"}) {
    EXPECT_EQ(run_tool(arguments, false).status, 2) << arguments;
  }
  EXPECT_FALSE(fs::exists(scratch.path() / "pki"));
  EXPECT_EQ(run_tool("--help", false).status, 0);
}

}  // namespace
}  // namespace agentforge::sensor::tls::testing
