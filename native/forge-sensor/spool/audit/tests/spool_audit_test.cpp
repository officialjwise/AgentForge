// Tests of the independent spool audit. Fixtures are written with the spool library (fixture
// creation only); the audit under test does not use it. Real files in a temporary directory.

#include "spool_audit.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <random>
#include <string>
#include <system_error>
#include <vector>

#include <gtest/gtest.h>
#include <openssl/evp.h>

#include "spool_audit_fixture.hpp"

namespace agentforge::sensor::spool_audit {
namespace {

namespace fs = std::filesystem;
namespace fixture = agentforge::sensor::spool::audit_fixture;
using fixture::FixtureBatch;

std::string sha256_hex(const std::vector<std::uint8_t>& bytes) {
  std::array<std::uint8_t, EVP_MAX_MD_SIZE> digest{};
  unsigned int length = 0;
  EXPECT_EQ(EVP_Digest(bytes.data(), bytes.size(), digest.data(), &length, EVP_sha256(), nullptr),
            1);
  std::string text;
  constexpr std::string_view kDigits = "0123456789abcdef";
  for (unsigned int index = 0; index < length; ++index) {
    text.push_back(kDigits[digest[index] >> 4U]);
    text.push_back(kDigits[digest[index] & 0x0FU]);
  }
  return text;
}

std::string hex_of(const std::array<std::uint8_t, 16>& bytes) {
  std::string text;
  constexpr std::string_view kDigits = "0123456789abcdef";
  for (const std::uint8_t byte : bytes) {
    text.push_back(kDigits[byte >> 4U]);
    text.push_back(kDigits[byte & 0x0FU]);
  }
  return text;
}

std::vector<std::uint8_t> read_all_bytes(const fs::path& path) {
  std::ifstream stream(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}

void write_all_bytes(const fs::path& path, const std::vector<std::uint8_t>& bytes) {
  std::ofstream stream(path, std::ios::binary | std::ios::trunc);
  std::copy(bytes.begin(), bytes.end(), std::ostreambuf_iterator<char>(stream));
}

std::string segment_file(std::uint32_t id) {
  std::string digits = std::to_string(id);
  digits.insert(0, 10 - digits.size(), '0');
  return "segment-" + digits + ".afs";
}

class SpoolAuditTest : public ::testing::Test {
 protected:
  void SetUp() override {
    std::random_device device;
    root_ = fs::temp_directory_path() /
            ("agentforge-spool-audit-test-" + std::to_string(device()) + std::to_string(device()));
    ASSERT_TRUE(fs::create_directory(root_));
    fs::permissions(root_, fs::perms::owner_all);
  }
  void TearDown() override {
    std::error_code ignored;
    fs::remove_all(root_, ignored);
  }

  [[nodiscard]] fs::path state() const { return root_ / "state"; }
  [[nodiscard]] fs::path path(const std::string& name) const { return root_ / name; }

  /// Writes `count` batches (default options: 5 per segment) and closes the spool.
  std::vector<FixtureBatch> write_batches(std::uint32_t count, bool encryption = true) {
    std::vector<FixtureBatch> written;
    fixture::FixtureSpool opened(fixture::options_for(state(), encryption));
    EXPECT_TRUE(opened.ok()) << opened.error();
    if (!opened.ok()) {
      return written;
    }
    EXPECT_EQ(fixture::append_batches(opened.spool(), count, written), "");
    EXPECT_TRUE(opened.spool().close());
    return written;
  }

  /// Reopens the spool and applies `action` (acknowledgments), then closes it.
  template <typename Action>
  void with_spool(Action action, bool encryption = true) {
    fixture::FixtureSpool opened(fixture::options_for(state(), encryption));
    ASSERT_TRUE(opened.ok()) << opened.error();
    action(opened.spool());
    ASSERT_TRUE(opened.spool().close());
  }

  /// A copy of the state directory, to tamper with.
  fs::path copy_state(const std::string& name) {
    const fs::path target = path(name);
    fs::copy(state(), target, fs::copy_options::recursive);
    return target;
  }

  static const AuditRecord* find(const AuditReport& report, const FixtureBatch& batch) {
    const auto found = std::find_if(
        report.records.begin(), report.records.end(),
        [&](const AuditRecord& record) { return record.record_id_hex == batch.id.hex(); });
    return found == report.records.end() ? nullptr : &*found;
  }

 private:
  fs::path root_;
};

TEST_F(SpoolAuditTest, ReportsExactlyTheRecordsTheLibraryWrote) {
  std::vector<FixtureBatch> written;
  fixture::FixtureSpool opened(fixture::options_for(state()));
  ASSERT_TRUE(opened.ok()) << opened.error();
  written.push_back(fixture::make_batch(1, 32));
  written.push_back(fixture::make_batch(2, 1));
  written.push_back(fixture::make_batch(3, 200));
  written.push_back(fixture::make_batch(4, 32));
  written.push_back(fixture::make_batch(5, 32));
  written.push_back(fixture::make_batch(6, 100));
  for (const FixtureBatch& batch : written) {
    ASSERT_TRUE(opened.spool().append(batch.input()));
  }
  ASSERT_TRUE(opened.spool().close());

  const AuditReport report = audit_state_directory(state(), std::nullopt);
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_EQ(report.integrity_findings(), 0U);
  ASSERT_TRUE(report.encrypted.has_value());
  EXPECT_TRUE(*report.encrypted);
  EXPECT_EQ(report.key_id_hex.size(), 32U);
  EXPECT_FALSE(report.commit.present) << "nothing was acknowledged";
  EXPECT_GE(report.segments.size(), 2U) << "the fixture spans segments";
  for (const SegmentReport& segment : report.segments) {
    EXPECT_TRUE(segment.encrypted);
    EXPECT_TRUE(segment.key_id_matches);
    EXPECT_EQ(segment.collector_id, fixture::kCollectorId);
    EXPECT_EQ(segment.key_id_hex, report.key_id_hex);
  }
  ASSERT_EQ(report.records.size(), written.size());
  EXPECT_EQ(report.summary.records, written.size());
  EXPECT_EQ(report.summary.batches, written.size());
  EXPECT_EQ(report.summary.unsettled, written.size());
  EXPECT_EQ(report.summary.unauthenticated, 0U);
  for (std::size_t index = 0; index < written.size(); ++index) {
    const FixtureBatch& batch = written[index];
    const AuditRecord& record = report.records[index];
    EXPECT_EQ(record.record_id_hex, batch.id.hex());
    EXPECT_EQ(record.kind, RecordKind::batch);
    EXPECT_EQ(record.loss_reason, "none");
    EXPECT_EQ(record.boot_id, batch.boot_id.to_string());
    EXPECT_EQ(record.stream_epoch, batch.stream_epoch);
    EXPECT_EQ(record.stream_nonce_hex, hex_of(batch.stream_nonce));
    EXPECT_EQ(record.first_sequence, batch.first);
    EXPECT_EQ(record.last_sequence, batch.last);
    EXPECT_EQ(record.event_count, batch.events);
    EXPECT_EQ(record.dropped_batches, 0U);
    EXPECT_EQ(record.created_monotonic_ns, batch.created);
    EXPECT_GT(record.created_monotonic_ns, std::uint64_t{1} << 53U);
    EXPECT_EQ(record.payload_length, batch.payload.size());
    EXPECT_EQ(record.payload_sha256_hex, sha256_hex(batch.payload));
    EXPECT_EQ(record.settled, SettledState::unsettled);
    EXPECT_FALSE(record.duplicate_record_id);
    EXPECT_TRUE(record.payload.empty()) << "payloads are kept only on request";
  }
  // With keep_payloads, each record holds exactly the payload that was written.
  const AuditReport with_payloads = audit_state_directory(state(), std::nullopt, true);
  ASSERT_EQ(with_payloads.records.size(), written.size());
  for (std::size_t index = 0; index < written.size(); ++index) {
    EXPECT_EQ(with_payloads.records[index].payload, written[index].payload) << index;
  }
  // Record indexes are consecutive within a segment, in segment order.
  EXPECT_EQ(report.records.front().segment_id, 1U);
  EXPECT_EQ(report.records.front().record_index, 0U);
  EXPECT_TRUE(std::is_sorted(report.records.begin(), report.records.end(),
                             [](const AuditRecord& left, const AuditRecord& right) {
                               return std::pair(left.segment_id, left.record_index) <
                                      std::pair(right.segment_id, right.record_index);
                             }));
}

TEST_F(SpoolAuditTest, AcknowledgmentsInAndOutOfOrderGiveTheSettledStates) {
  const auto written = write_batches(6);
  with_spool([&](spool::Spool& spool) {
    ASSERT_TRUE(spool.acknowledge(written[0].id, true));  // in order
    ASSERT_TRUE(spool.acknowledge(written[1].id, true));  // in order
    ASSERT_TRUE(spool.acknowledge(written[3].id, true));  // out of order
    ASSERT_TRUE(spool.quarantine(written[4].id));         // out of order, rejected
  });
  const AuditReport report = audit_state_directory(state(), std::nullopt);
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_EQ(report.integrity_findings(), 0U);
  ASSERT_TRUE(report.commit.present);
  ASSERT_TRUE(report.commit.valid) << report.commit.problem;
  ASSERT_TRUE(report.commit.settled_through.has_value());
  EXPECT_EQ(report.commit.settled_through->segment_id, 1U);
  EXPECT_EQ(report.commit.settled_through->record_index, 1U);
  ASSERT_EQ(report.commit.out_of_order.size(), 2U);
  ASSERT_EQ(report.records.size(), 6U);
  const std::array<SettledState, 6> expected{SettledState::acknowledged, SettledState::acknowledged,
                                             SettledState::unsettled,    SettledState::acknowledged,
                                             SettledState::quarantined,  SettledState::unsettled};
  for (std::size_t index = 0; index < expected.size(); ++index) {
    const AuditRecord* record = find(report, written[index]);
    ASSERT_NE(record, nullptr);
    EXPECT_EQ(record->settled, expected[index]) << "record " << index;
  }
  EXPECT_EQ(report.summary.acknowledged, 3U);
  EXPECT_EQ(report.summary.quarantined, 1U);
  EXPECT_EQ(report.summary.unsettled, 2U);
}

TEST_F(SpoolAuditTest, ALossMarkerIsReportedAsOne) {
  auto options = fixture::options_for(state());
  options.budget_bytes = 2048;
  std::vector<FixtureBatch> written;
  std::uint32_t first_dropped = 0;
  {
    fixture::FixtureSpool opened(options);
    ASSERT_TRUE(opened.ok()) << opened.error();
    for (std::uint32_t number = 1; number <= 100; ++number) {
      written.push_back(fixture::make_batch(number));
      auto appended = opened.spool().append(written.back().input());
      ASSERT_TRUE(appended);
      if (appended.value().outcome == spool::AppendOutcome::dropped) {
        first_dropped = number;
        break;
      }
    }
    ASSERT_NE(first_dropped, 0U) << "the small budget must force a drop";
    ASSERT_TRUE(opened.spool().close());
  }
  const AuditReport report = audit_state_directory(state(), std::nullopt);
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_EQ(report.integrity_findings(), 0U);
  ASSERT_EQ(report.summary.loss_markers, 1U);
  EXPECT_EQ(report.summary.batches, first_dropped - 1U);
  const AuditRecord& marker = report.records.back();
  EXPECT_EQ(marker.kind, RecordKind::loss_marker);
  EXPECT_EQ(marker.loss_reason, "spool_budget");
  EXPECT_EQ(marker.dropped_batches, 1U);
  EXPECT_EQ(marker.event_count, 10U);
  EXPECT_EQ(marker.first_sequence, std::uint64_t{first_dropped} * 10U);
  EXPECT_EQ(marker.last_sequence, std::uint64_t{first_dropped} * 10U + 9U);
  EXPECT_EQ(marker.payload_length, 0U);
  EXPECT_EQ(marker.payload_sha256_hex, sha256_hex({})) << "the digest of the empty payload";
  EXPECT_EQ(marker.record_id_hex.size(), 32U);
  EXPECT_EQ(marker.settled, SettledState::unsettled);
}

TEST_F(SpoolAuditTest, AFlippedCiphertextByteIsUnauthenticatedAndNotCounted) {
  const auto written = write_batches(6);
  const fs::path copy = copy_state("tampered");
  const fs::path segment = copy / segment_file(1);
  auto bytes = read_all_bytes(segment);
  // Record 2 (the third frame): length prefix, index, then the sealed body.
  const std::size_t frame = fixture::kHeaderBytes + 2 * fixture::kDefaultFrameBytes;
  ASSERT_LT(frame + 4 + 8 + 10, bytes.size());
  bytes[frame + 4 + 8 + 10] ^= 0x01U;
  write_all_bytes(segment, bytes);

  const AuditReport report = audit_state_directory(copy, state() / "spool.key");
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_GT(report.integrity_findings(), 0U);
  ASSERT_EQ(report.unauthenticated.size(), 1U);
  EXPECT_EQ(report.unauthenticated[0].segment_id, 1U);
  EXPECT_EQ(report.unauthenticated[0].offset, frame);
  EXPECT_EQ(report.unauthenticated[0].reason, "authentication_failed");
  EXPECT_EQ(report.summary.records, 5U) << "the tampered frame is not a record";
  EXPECT_EQ(find(report, written[2]), nullptr);
  EXPECT_NE(find(report, written[3]), nullptr);
  ASSERT_EQ(report.index_gaps.size(), 1U) << "record index 2 is absent";
  EXPECT_EQ(report.index_gaps[0].expected, 2U);
  EXPECT_EQ(report.index_gaps[0].found, 3U);
  // The original is untouched.
  EXPECT_EQ(audit_state_directory(state(), std::nullopt).integrity_findings(), 0U);
}

TEST_F(SpoolAuditTest, ATamperedHeaderByteAuthenticatesNoFrameOfTheSegment) {
  write_batches(3);
  const fs::path copy = copy_state("tampered");
  const fs::path segment = copy / segment_file(1);
  auto bytes = read_all_bytes(segment);
  bytes[20 + 7] ^= 0x01U;  // the stream epoch in the header: part of the associated data
  write_all_bytes(segment, bytes);
  const AuditReport report = audit_state_directory(copy, state() / "spool.key");
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_EQ(report.summary.records, 0U);
  EXPECT_EQ(report.unauthenticated.size(), 3U);
}

TEST_F(SpoolAuditTest, ATruncatedFinalFrameIsTornAndNotCounted) {
  const auto written = write_batches(6);
  const fs::path copy = copy_state("torn");
  const fs::path last = copy / segment_file(2);
  fs::resize_file(last, fs::file_size(last) - 10);
  const AuditReport report = audit_state_directory(copy, state() / "spool.key");
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_GT(report.integrity_findings(), 0U);
  ASSERT_EQ(report.torn.size(), 1U);
  EXPECT_EQ(report.torn[0].segment_id, 2U);
  EXPECT_EQ(report.torn[0].offset, fixture::kHeaderBytes);
  EXPECT_EQ(report.summary.records, 5U);
  EXPECT_EQ(find(report, written[5]), nullptr);
  EXPECT_TRUE(report.unauthenticated.empty());
}

TEST_F(SpoolAuditTest, ACutShortLengthPrefixIsTorn) {
  write_batches(2);
  const fs::path copy = copy_state("torn");
  const fs::path segment = copy / segment_file(1);
  auto bytes = read_all_bytes(segment);
  bytes.push_back(0x00);
  bytes.push_back(0x00);
  write_all_bytes(segment, bytes);
  const AuditReport report = audit_state_directory(copy, state() / "spool.key");
  ASSERT_EQ(report.torn.size(), 1U);
  EXPECT_EQ(report.summary.records, 2U);
}

TEST_F(SpoolAuditTest, AWrongKeyAuthenticatesNothing) {
  write_batches(6);
  const fs::path wrong = path("wrong.key");
  write_all_bytes(wrong, std::vector<std::uint8_t>(32, 0x42));
  const AuditReport report = audit_state_directory(state(), wrong);
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_EQ(report.summary.records, 0U);
  EXPECT_EQ(report.unauthenticated.size(), 6U);
  EXPECT_GT(report.integrity_findings(), 0U);
  for (const SegmentReport& segment : report.segments) {
    EXPECT_FALSE(segment.key_id_matches);
  }
  EXPECT_EQ(report.bad_segments.size(), report.segments.size());
}

TEST_F(SpoolAuditTest, AKeyFileOfTheWrongSizeCannotBeRead) {
  write_batches(2);
  const fs::path wrong = path("short.key");
  write_all_bytes(wrong, std::vector<std::uint8_t>(31, 0x42));
  EXPECT_TRUE(audit_state_directory(state(), wrong).fatal_error.has_value());
  EXPECT_TRUE(audit_state_directory(state(), path("absent.key")).fatal_error.has_value());
}

TEST_F(SpoolAuditTest, AnEncryptedSegmentWithoutAKeyCannotBeAudited) {
  write_batches(2);
  const fs::path copy = copy_state("nokey");
  fs::remove(copy / "spool.key");
  const AuditReport report = audit_state_directory(copy, std::nullopt);
  ASSERT_TRUE(report.fatal_error.has_value());
}

TEST_F(SpoolAuditTest, ACorruptedCommitChecksumLeavesEveryRecordUnsettled) {
  const auto written = write_batches(6);
  with_spool([&](spool::Spool& spool) {
    ASSERT_TRUE(spool.acknowledge(written[0].id, true));
    ASSERT_TRUE(spool.acknowledge(written[2].id, true));
  });
  {
    const AuditReport intact = audit_state_directory(state(), std::nullopt);
    ASSERT_TRUE(intact.commit.valid) << intact.commit.problem;
    EXPECT_EQ(intact.summary.acknowledged, 2U);
  }
  const fs::path copy = copy_state("commit");
  auto bytes = read_all_bytes(copy / "commit");
  bytes[30] ^= 0x01U;  // inside the checksummed bytes
  write_all_bytes(copy / "commit", bytes);
  const AuditReport report = audit_state_directory(copy, std::nullopt);
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_TRUE(report.commit.present);
  EXPECT_FALSE(report.commit.valid);
  EXPECT_EQ(report.commit.problem, "checksum mismatch");
  EXPECT_GT(report.integrity_findings(), 0U);
  EXPECT_EQ(report.summary.records, 6U);
  EXPECT_EQ(report.summary.unsettled, 6U);
}

TEST_F(SpoolAuditTest, ACommitStateBoundToAnotherKeyIsNotTrusted) {
  const auto written = write_batches(3);
  with_spool([&](spool::Spool& spool) { ASSERT_TRUE(spool.acknowledge(written[0].id, true)); });
  // With a different key the commit state's key ID no longer matches; the checksum is intact.
  const fs::path wrong = path("wrong.key");
  write_all_bytes(wrong, std::vector<std::uint8_t>(32, 0x42));
  const AuditReport report = audit_state_directory(state(), wrong);
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_TRUE(report.commit.present);
  EXPECT_FALSE(report.commit.valid);
  EXPECT_EQ(report.commit.problem, "the commit state belongs to another key");
  EXPECT_EQ(report.summary.unsettled, report.summary.records);
}

TEST_F(SpoolAuditTest, AnEmptyStateDirectoryHoldsNoRecords) {
  ASSERT_TRUE(fs::create_directory(state()));
  const AuditReport report = audit_state_directory(state(), std::nullopt);
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  EXPECT_EQ(report.summary.records, 0U);
  EXPECT_EQ(report.summary.segments, 0U);
  EXPECT_EQ(report.integrity_findings(), 0U);
  EXPECT_FALSE(report.commit.present);
  EXPECT_FALSE(report.encrypted.has_value());
}

TEST_F(SpoolAuditTest, AMissingStateDirectoryCannotBeRead) {
  EXPECT_TRUE(audit_state_directory(state(), std::nullopt).fatal_error.has_value());
}

TEST_F(SpoolAuditTest, ASymlinkedSegmentIsRefused) {
  write_batches(2);
  const fs::path copy = copy_state("linked");
  const fs::path target = path("elsewhere.afs");
  fs::copy_file(copy / segment_file(1), target);
  fs::create_symlink(target, copy / segment_file(2));
  const AuditReport report = audit_state_directory(copy, state() / "spool.key");
  ASSERT_TRUE(report.fatal_error.has_value());
  EXPECT_NE(report.fatal_error->find("symbolic link"), std::string::npos) << *report.fatal_error;
}

TEST_F(SpoolAuditTest, ASymlinkedStateDirectoryIsRefused) {
  write_batches(1);
  fs::create_directory_symlink(state(), path("alias"));
  const AuditReport report = audit_state_directory(path("alias"), std::nullopt);
  ASSERT_TRUE(report.fatal_error.has_value());
  EXPECT_NE(report.fatal_error->find("symbolic link"), std::string::npos);
}

TEST_F(SpoolAuditTest, ASegmentRenamedToAnotherIdIsABadSegment) {
  write_batches(6);
  const fs::path copy = copy_state("renamed");
  fs::rename(copy / segment_file(2), copy / segment_file(7));
  const AuditReport report = audit_state_directory(copy, state() / "spool.key");
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  ASSERT_EQ(report.bad_segments.size(), 1U);
  EXPECT_EQ(report.bad_segments[0].file_name, segment_file(7));
  EXPECT_EQ(report.summary.records, 5U) << "the segment with the wrong ID is not read";
}

TEST_F(SpoolAuditTest, ABadMagicIsABadSegment) {
  write_batches(6);
  const fs::path copy = copy_state("magic");
  auto bytes = read_all_bytes(copy / segment_file(2));
  bytes[0] = 'X';
  write_all_bytes(copy / segment_file(2), bytes);
  const AuditReport report = audit_state_directory(copy, state() / "spool.key");
  ASSERT_EQ(report.bad_segments.size(), 1U);
  EXPECT_EQ(report.summary.records, 5U);
}

TEST_F(SpoolAuditTest, ARepeatedFrameIsNotACountedRecord) {
  const auto written = write_batches(2);
  const fs::path copy = copy_state("repeated");
  const fs::path segment = copy / segment_file(1);
  auto bytes = read_all_bytes(segment);
  const std::vector<std::uint8_t> last_frame(bytes.end() - fixture::kDefaultFrameBytes,
                                             bytes.end());
  bytes.insert(bytes.end(), last_frame.begin(), last_frame.end());
  write_all_bytes(segment, bytes);
  const AuditReport report = audit_state_directory(copy, state() / "spool.key");
  ASSERT_EQ(report.unauthenticated.size(), 1U);
  EXPECT_EQ(report.unauthenticated[0].reason, "repeated_or_decreasing_index");
  EXPECT_EQ(report.summary.records, 2U);
}

TEST_F(SpoolAuditTest, AnImpossibleLengthStopsTheSegment) {
  write_batches(3);
  const fs::path copy = copy_state("length");
  const fs::path segment = copy / segment_file(1);
  auto bytes = read_all_bytes(segment);
  const std::size_t second = fixture::kHeaderBytes + fixture::kDefaultFrameBytes;
  bytes[second] = 0xFF;  // a length of at least 4 GiB
  write_all_bytes(segment, bytes);
  const AuditReport report = audit_state_directory(copy, state() / "spool.key");
  ASSERT_EQ(report.unauthenticated.size(), 1U);
  EXPECT_EQ(report.unauthenticated[0].reason, "impossible_length");
  EXPECT_EQ(report.summary.records, 1U) << "only the frame before the damage is read";
}

TEST_F(SpoolAuditTest, UnencryptedTestModeIsAuditedWithItsChecksums) {
  const auto written = write_batches(4, /*encryption=*/false);
  AuditReport report = audit_state_directory(state(), std::nullopt);
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  ASSERT_TRUE(report.encrypted.has_value());
  EXPECT_FALSE(*report.encrypted);
  EXPECT_EQ(report.integrity_findings(), 0U);
  ASSERT_EQ(report.records.size(), 4U);
  for (std::size_t index = 0; index < written.size(); ++index) {
    EXPECT_EQ(report.records[index].record_id_hex, written[index].id.hex());
    EXPECT_EQ(report.records[index].payload_sha256_hex, sha256_hex(written[index].payload));
  }
  with_spool([&](spool::Spool& spool) { ASSERT_TRUE(spool.acknowledge(written[0].id, true)); },
             false);
  report = audit_state_directory(state(), std::nullopt);
  EXPECT_TRUE(report.commit.valid) << report.commit.problem;
  EXPECT_EQ(report.summary.acknowledged, 1U);

  const fs::path copy = copy_state("plain-tampered");
  const fs::path segment = copy / segment_file(1);
  auto bytes = read_all_bytes(segment);
  const std::size_t first_frame = bytes.size() - std::size_t{3} * (4 + 8 + 96 + 32 + 32);
  bytes[first_frame + 4 + 8 + 100] ^= 0x01U;  // inside the plaintext body of the second record
  write_all_bytes(segment, bytes);
  report = audit_state_directory(copy, std::nullopt);
  ASSERT_FALSE(report.fatal_error) << *report.fatal_error;
  ASSERT_EQ(report.unauthenticated.size(), 1U);
  EXPECT_EQ(report.unauthenticated[0].reason, "checksum_mismatch");
  EXPECT_EQ(report.summary.records, 3U);
}

TEST_F(SpoolAuditTest, TheAuditWritesNothing) {
  const auto written = write_batches(6);
  with_spool([&](spool::Spool& spool) { ASSERT_TRUE(spool.acknowledge(written[0].id, true)); });
  const auto snapshot = [&] {
    std::vector<std::pair<std::string, std::vector<std::uint8_t>>> files;
    for (const auto& entry : fs::recursive_directory_iterator(state())) {
      files.emplace_back(entry.path().filename().string(), entry.is_regular_file()
                                                               ? read_all_bytes(entry.path())
                                                               : std::vector<std::uint8_t>{});
    }
    std::sort(files.begin(), files.end());
    return files;
  };
  const auto before = snapshot();
  const auto times_before = fs::last_write_time(state() / "commit");
  static_cast<void>(audit_state_directory(state(), std::nullopt));
  EXPECT_EQ(snapshot(), before);
  EXPECT_EQ(fs::last_write_time(state() / "commit"), times_before);
}

}  // namespace
}  // namespace agentforge::sensor::spool_audit
