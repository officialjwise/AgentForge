// The command line of the test client, and the signed batches it writes to files.

#include "ingest_client.hpp"

#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/verification.hpp"
#include "agentforge/forensics/submission.hpp"
#include "signed_files.hpp"
#include "support.hpp"
#include "temporary_directory.hpp"

namespace agentforge::forensics {
namespace {

namespace fs = std::filesystem;
using Given = std::vector<std::string_view>;

[[nodiscard]] std::string content(const std::string& path) {
  std::ifstream file(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}

TEST(IngestClientTest, TheOptionsBecomeARun) {
  const auto options = parse_ingest_client(
      Given{"--connect", "[::1]:4433", "--tls-dir", "/pki", "--collector", "col-1", "--epoch", "3",
            "--nonce", "0123456789abcdef0123456789abcdef", "--batches", "7", "--records", "8",
            "--window", "2", "--patience-ms", "50"});
  ASSERT_TRUE(options) << testing::why(options);
  EXPECT_EQ(options.value().host, "::1");
  EXPECT_EQ(options.value().port, 4433);
  EXPECT_EQ(options.value().ca_file, "/pki/ca.crt");
  EXPECT_EQ(options.value().certificate_file, "/pki/collector-col-1.crt");
  EXPECT_EQ(options.value().stream_epoch, 3U);
  EXPECT_EQ(options.value().batches, 7U);
  EXPECT_EQ(options.value().records, 8U);
  EXPECT_EQ(options.value().window, 2U);
  EXPECT_EQ(options.value().patience.count(), 50);
  ASSERT_TRUE(options.value().stream_nonce.has_value());
}

TEST(IngestClientTest, AMistakeIsUsage) {
  const auto connect = [](const IngestClientOptions&) {
    ADD_FAILURE() << "nothing may be connected";
    return sensor::Result<std::unique_ptr<sensor::transport::Connector>,
                          sensor::transport::ConnectionError>::failure({});
  };
  const testing::TemporaryDirectory scratch;
  const auto path = scratch.at("files");
  for (const auto& mistake : std::vector<Given>{
           {},
           {"--connect", "127.0.0.1", "--tls-dir", "d", "--collector", "c"},
           {"--connect", "127.0.0.1:1", "--collector", "c"},
           {"--connect", "127.0.0.1:1", "--tls-dir", "d", "--collector", "c", "--nonce", "x"},
           {"--connect", "127.0.0.1:1", "--tls-dir", "d", "--collector", "c", "--batches", "0"},
           {"--signed-files", path},
           {"--signed-files", path, "--collector", "c", "--records", "1001"},
           {"--signed-files", path, "--collector", "c", "--connect", "127.0.0.1:1"},
       }) {
    std::ostringstream out;
    std::ostringstream err;
    EXPECT_EQ(ingest_client_main(mistake, connect, out, err), ExitStatus::usage) << err.str();
    EXPECT_EQ(out.str(), "");
  }
  EXPECT_FALSE(fs::exists(path));
}

TEST(IngestClientTest, SignedFilesAreOneStreamUnderOneNewKey) {
  const testing::TemporaryDirectory scratch;
  testing::TestSources sources;
  const auto written = write_signed_files({.directory = scratch.at("files"),
                                           .collector_id = "col-1",
                                           .source_id = "src-a",
                                           .stream_epoch = 2,
                                           .batches = 12,
                                           .records = 3},
                                          sources.get());
  ASSERT_TRUE(written) << testing::why(written);
  ASSERT_EQ(written.value().files.size(), 12U);
  EXPECT_TRUE(written.value().files.front().ends_with("/batch-01.jsonl"));

  const auto raw = evidence::from_base64url(written.value().public_key);
  ASSERT_TRUE(raw);
  const auto key = evidence::Ed25519PublicKey::from_raw(raw.value());
  ASSERT_TRUE(key);
  std::uint64_t next = 1;
  std::uint64_t bytes = 0;
  std::optional<evidence::Sha256Digest> previous;
  for (const auto& path : written.value().files) {
    auto received = content(path);
    bytes += received.size();
    const auto read = read_signed_batch(received);
    const auto* submission = std::get_if<Submission>(&read);
    ASSERT_NE(submission, nullptr) << path;
    EXPECT_EQ(submission->stream_nonce, written.value().stream_nonce);
    EXPECT_EQ(submission->covered, (SequenceRange{.first = next, .last = next + 2}));
    next += 3;
    const auto& manifest = *submission->manifest;
    EXPECT_EQ(manifest.manifest.key_id, written.value().key_id);
    EXPECT_EQ(manifest.manifest.prev_manifest_hash, previous);
    previous = evidence::manifest_hash(manifest.manifest).value();
    const auto holds =
        evidence::verify_in_domain(key.value(), evidence::SignatureTag::batch_manifest,
                                   evidence::canonical_manifest(manifest.manifest).value(),
                                   evidence::from_base64url(manifest.signature.value).value());
    ASSERT_TRUE(holds);
    EXPECT_TRUE(holds.value());
  }
  EXPECT_EQ(bytes, written.value().bytes);
}

TEST(IngestClientTest, SignedFilesNeverGoIntoADirectoryThatExists) {
  const testing::TemporaryDirectory scratch;
  const auto directory = scratch.at("files");
  std::ostringstream out;
  std::ostringstream err;
  const Given given{"--signed-files", directory, "--collector", "col-1",
                    "--batches",      "1",       "--records",   "1"};
  EXPECT_EQ(signed_files_main(given, out, err), ExitStatus::ok) << err.str();
  const auto first = content(directory + "/batch-1.jsonl");
  EXPECT_NE(first, "");
  EXPECT_EQ(signed_files_main(given, out, err), ExitStatus::run);
  EXPECT_EQ(content(directory + "/batch-1.jsonl"), first);
}

}  // namespace
}  // namespace agentforge::forensics
