// Crash-point tests: a failure is injected at every mutating file operation of a workload (write,
// fsync, rename, directory fsync, counter and commit persistence, removal), the machine "crashes",
// and the reopened spool must have lost no record that was stored and not durably acknowledged,
// and must not return a record whose durable acknowledgment succeeded.

#include <cstddef>
#include <cstdint>
#include <map>
#include <memory>
#include <set>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/spool/spool.hpp"
#include "memory_file_system.hpp"
#include "spool_test_support.hpp"

namespace agentforge::sensor::spool::testing {
namespace {

struct Outcome {
  std::set<RecordId> attempted;
  std::set<RecordId> stored;
  /// Settlement attempted: an acknowledgment or quarantine that failed may still have become
  /// durable before the failure (for example a rename that reached the disk), so these records
  /// may or may not come back.
  std::set<RecordId> settle_attempted;
  /// Settlement reported as applied: these never come back.
  std::set<RecordId> settled;
  /// Settlement reported as failed.
  std::set<RecordId> settle_failed;
};

// The workload: two rotations, in-order and out-of-order acknowledgments, a quarantine, a trim.
void run_workload(SpoolFileSystem& fs, Outcome& outcome) {
  auto opened = Spool::open(small_options(), fs);
  if (!opened) {
    return;
  }
  auto& spool = *opened.value();
  const auto append = [&](std::uint32_t number) {
    const auto batch = make_batch(number);
    outcome.attempted.insert(batch.id);
    auto result = spool.append(batch.input());
    if (result && result.value().outcome == AppendOutcome::stored) {
      outcome.stored.insert(batch.id);
    }
  };
  const auto settle = [&](std::uint32_t number, bool quarantine) {
    outcome.settle_attempted.insert(record_id(number));
    auto result = quarantine ? spool.quarantine(record_id(number))
                             : spool.acknowledge(record_id(number), true);
    if (result && result.value() == AckOutcome::applied) {
      outcome.settled.insert(record_id(number));
    } else if (!result) {
      outcome.settle_failed.insert(record_id(number));
    }
  };
  for (std::uint32_t number = 1; number <= 8; ++number) {
    append(number);
  }
  for (const std::uint32_t number : {3U, 1U, 2U}) {
    settle(number, false);
  }
  for (std::uint32_t number = 9; number <= 14; ++number) {
    append(number);
  }
  for (std::uint32_t number = 4; number <= 8; ++number) {
    settle(number, false);
  }
  settle(9, true);
  append(15);
  static_cast<void>(spool.close());
}

void check_after_crash(MemoryFileSystem& fs, const Outcome& outcome, const std::string& label) {
  auto opened = Spool::open(small_options(), fs);
  ASSERT_TRUE(opened) << label << ": " << opened.error().message;
  auto& spool = *opened.value();
  std::set<RecordId> pending;
  for (const auto& record : read_all(spool)) {
    ASSERT_TRUE(outcome.attempted.contains(record.meta.id)) << label;
    ASSERT_TRUE(pending.insert(record.meta.id).second) << label << ": returned twice";
    std::uint32_t number = record.meta.id.bytes[15];
    expect_matches(record, make_batch(number));
  }
  for (const auto& id : outcome.stored) {
    if (!outcome.settle_attempted.contains(id)) {
      EXPECT_TRUE(pending.contains(id)) << label << ": lost unacknowledged record " << id.hex();
    }
  }
  for (const auto& id : outcome.settled) {
    EXPECT_FALSE(pending.contains(id)) << label << ": durably settled record returned " << id.hex();
  }
  EXPECT_EQ(spool.usage().unauthenticated_records, 0U) << label;
  // The spool is usable after recovery.
  auto appended = spool.append(make_batch(200).input());
  ASSERT_TRUE(appended) << label << ": " << appended.error().message;
  EXPECT_EQ(appended.value().outcome, AppendOutcome::stored) << label;
}

std::size_t workload_operations() {
  MemoryFileSystem fs;
  Outcome outcome;
  run_workload(fs, outcome);
  EXPECT_EQ(outcome.stored.size(), 15U);
  EXPECT_EQ(outcome.settled.size(), 9U);
  return fs.mutating_operations();
}

struct CrashCase {
  const char* name;
  bool torn;
  CrashMode mode;
};

const std::vector<CrashCase>& crash_cases() {
  static const std::vector<CrashCase> cases{
      {"lose-volatile", false, CrashMode::lose_volatile},
      {"keep-volatile", false, CrashMode::keep_volatile},
      {"torn-lose-volatile", true, CrashMode::lose_volatile},
      {"torn-keep-volatile", true, CrashMode::keep_volatile},
  };
  return cases;
}

TEST(SpoolCrash, NoUnacknowledgedRecordIsLostAtAnyFailurePoint) {
  const std::size_t total = workload_operations();
  ASSERT_GT(total, 50U);
  for (const auto& item : crash_cases()) {
    for (std::size_t point = 0; point <= total; ++point) {
      MemoryFileSystem fs;
      fs.fail_from(point, item.torn);
      Outcome outcome;
      run_workload(fs, outcome);
      fs.crash(item.mode);
      const std::string label = std::string(item.name) + " at operation " + std::to_string(point);
      check_after_crash(fs, outcome, label);
      if (::testing::Test::HasFatalFailure()) {
        return;
      }
    }
  }
}

// One failed operation, then the workload carries on: a failed acknowledgment must not be
// settled by a later successful one, and a failed append must not damage later records.
TEST(SpoolCrash, TransientFailuresLoseNothing) {
  const std::size_t total = workload_operations();
  for (const auto& item : crash_cases()) {
    for (std::size_t point = 0; point <= total; ++point) {
      MemoryFileSystem fs;
      fs.fail_once(point, item.torn);
      Outcome outcome;
      run_workload(fs, outcome);
      // A settlement that failed before its rename cannot have become durable: it must come back.
      const auto log = fs.operation_log();
      if (point < log.size() && log[point] != "rename" && log[point] != "sync_directory") {
        for (const auto& id : outcome.settle_failed) {
          outcome.settle_attempted.erase(id);
        }
      }
      fs.crash(item.mode);
      check_after_crash(
          fs, outcome,
          std::string("transient ") + item.name + " at operation " + std::to_string(point));
      if (::testing::Test::HasFatalFailure()) {
        return;
      }
    }
  }
}

// A second crash during recovery itself.
TEST(SpoolCrash, RecoveryIsItselfCrashSafe) {
  const std::size_t total = workload_operations();
  for (std::size_t point = 0; point <= total; point += 3) {
    // Count the operations of a clean recovery from this state.
    std::size_t recovery_operations = 0;
    {
      MemoryFileSystem fs;
      fs.fail_from(point);
      Outcome outcome;
      run_workload(fs, outcome);
      fs.crash();
      const auto before = fs.mutating_operations();
      { static_cast<void>(Spool::open(small_options(), fs)); }
      recovery_operations = fs.mutating_operations() - before;
    }
    for (std::size_t second = 0; second < recovery_operations; ++second) {
      MemoryFileSystem fs;
      fs.fail_from(point);
      Outcome outcome;
      run_workload(fs, outcome);
      fs.crash();
      fs.fail_from(second, true);
      { static_cast<void>(Spool::open(small_options(), fs)); }
      fs.crash();
      check_after_crash(
          fs, outcome,
          "operation " + std::to_string(point) + ", recovery operation " + std::to_string(second));
      if (::testing::Test::HasFatalFailure()) {
        return;
      }
    }
  }
}

// Records every (segment ID, record index) pair the spool ever tries to write, failed and torn
// writes included: the AES-GCM nonce of each record.
class NonceRecorder final : public SpoolFileSystem {
 public:
  explicit NonceRecorder(SpoolFileSystem& inner) : inner_(inner) {}

  Result<FileStatus> status(const std::string& path) override { return inner_.status(path); }
  Result<void> create_private_directory(const std::string& path) override {
    return inner_.create_private_directory(path);
  }
  Result<std::vector<std::string>> list(const std::string& directory) override {
    return inner_.list(directory);
  }
  Result<std::unique_ptr<WritableFile>> create_file(const std::string& path,
                                                    CreateMode mode) override {
    auto file = inner_.create_file(path, mode);
    if (!file || path.find("/segment-") == std::string::npos) {
      return file;
    }
    return Result<std::unique_ptr<WritableFile>>::success(
        std::make_unique<Recording>(*this, std::move(file).value()));
  }
  Result<Bytes> read_file(const std::string& path, std::uint64_t max_bytes) override {
    return inner_.read_file(path, max_bytes);
  }
  Result<Bytes> read_range(const std::string& path, std::uint64_t offset,
                           std::uint64_t length) override {
    return inner_.read_range(path, offset, length);
  }
  Result<void> rename(const std::string& from, const std::string& to) override {
    return inner_.rename(from, to);
  }
  Result<void> remove(const std::string& path) override { return inner_.remove(path); }
  Result<void> sync_directory(const std::string& path) override {
    return inner_.sync_directory(path);
  }
  Result<std::unique_ptr<FileLock>> try_lock(const std::string& path) override {
    return inner_.try_lock(path);
  }

  [[nodiscard]] std::size_t segments() const { return segments_; }
  [[nodiscard]] std::size_t records() const { return records_; }
  [[nodiscard]] std::size_t reused_segment_ids() const { return reused_segment_ids_; }
  [[nodiscard]] std::size_t reused_nonces() const { return reused_nonces_; }

 private:
  class Recording final : public WritableFile {
   public:
    Recording(NonceRecorder& owner, std::unique_ptr<WritableFile> inner)
        : owner_(owner), inner_(std::move(inner)) {}
    Result<void> append(std::span<const std::uint8_t> data) override {
      if (!segment_id_) {
        auto parsed = parse_segment_header(data);
        if (parsed) {
          segment_id_ = parsed.value().header.segment_id;
          ++owner_.segments_;
          if (!owner_.segment_ids_.insert(*segment_id_).second) {
            ++owner_.reused_segment_ids_;
          }
        }
      } else {
        const auto frame = next_record_frame(data, kMaxRecordPayloadBytes, true);
        if (frame.status == FrameStatus::complete) {
          ++owner_.records_;
          if (!owner_.nonces_.emplace(*segment_id_, frame.record_index).second) {
            ++owner_.reused_nonces_;
          }
        }
      }
      return inner_->append(data);
    }
    Result<void> sync() override { return inner_->sync(); }
    Result<void> close() override { return inner_->close(); }

   private:
    NonceRecorder& owner_;
    std::unique_ptr<WritableFile> inner_;
    std::optional<std::uint32_t> segment_id_;
  };

  SpoolFileSystem& inner_;
  std::set<std::uint32_t> segment_ids_;
  std::set<std::pair<std::uint32_t, std::uint64_t>> nonces_;
  std::size_t segments_{0};
  std::size_t records_{0};
  std::size_t reused_segment_ids_{0};
  std::size_t reused_nonces_{0};
};

TEST(SpoolCrash, NoncesAreNeverReusedAcrossSegmentsRestartsAndCrashes) {
  MemoryFileSystem memory;
  NonceRecorder fs(memory);
  std::uint32_t number = 0;
  std::uint32_t random = 12345;
  const auto next_random = [&random] {
    random = random * 1103515245U + 12345U;
    return random >> 16U;
  };
  for (int session = 0; session < 60; ++session) {
    auto opened = Spool::open(small_options(), fs);
    ASSERT_TRUE(opened) << session << ": " << opened.error().message;
    auto& spool = *opened.value();
    const bool crash = session % 3 != 0;
    if (crash) {
      memory.fail_from(memory.mutating_operations() + next_random() % 40, session % 2 == 0);
    }
    const auto count = 5 + next_random() % 10;
    for (std::uint32_t index = 0; index < count; ++index) {
      static_cast<void>(spool.append(make_batch(++number).input()));
    }
    for (const auto& record : read_all(spool)) {
      if (next_random() % 2 == 0) {
        static_cast<void>(spool.acknowledge(record.meta.id, true));
      }
    }
    if (crash) {
      opened.value().reset();
      memory.crash(session % 4 == 1 ? CrashMode::keep_volatile : CrashMode::lose_volatile);
    } else {
      ASSERT_TRUE(spool.close());
    }
  }
  EXPECT_GT(fs.segments(), 60U);
  EXPECT_GT(fs.records(), 300U);
  EXPECT_EQ(fs.reused_segment_ids(), 0U);
  EXPECT_EQ(fs.reused_nonces(), 0U);
}

// Every file of the state directory, as a VM snapshot or a backup would keep it.
std::map<std::string, Bytes> snapshot_files(MemoryFileSystem& fs) {
  std::map<std::string, Bytes> files;
  auto names = fs.list(kDirectory);
  EXPECT_TRUE(names);
  for (const auto& name : names.value()) {
    const std::string path = std::string(kDirectory) + "/" + name;
    if (auto bytes = fs.contents(path)) {
      files.emplace(path, std::move(*bytes));
    }
  }
  return files;
}

// Restoring a snapshot of the state directory rolls back the segment counter together with the
// key, so the spool creates a segment ID it has used before. The reused segment must not reuse a
// keystream: before the per-segment key, the same batch at the same position gave the same bytes.
TEST(SpoolCrash, RollingBackTheStateDirectoryNeverReusesAKeystream) {
  MemoryFileSystem fs;
  const auto options = small_options();
  {
    auto spool = open_spool(fs, options);
    ASSERT_TRUE(spool);
    ASSERT_TRUE(spool->append(make_batch(1).input()));
    ASSERT_TRUE(spool->close());
  }
  const auto snapshot = snapshot_files(fs);
  const auto batch = make_batch(2, 64);
  const auto write_after_snapshot = [&]() -> std::pair<std::string, Bytes> {
    auto spool = open_spool(fs, options);
    EXPECT_TRUE(spool);
    EXPECT_TRUE(spool->append(batch.input()));
    EXPECT_TRUE(spool->close());
    for (const auto& [path, bytes] : snapshot_files(fs)) {
      if (!snapshot.contains(path) && path.ends_with(".afs")) {
        return {path, bytes};
      }
    }
    ADD_FAILURE() << "no new segment";
    return {};
  };
  const auto [first_path, first] = write_after_snapshot();

  // Roll back: remove what was created after the snapshot and restore the rest.
  for (const auto& [path, bytes] : snapshot_files(fs)) {
    if (!snapshot.contains(path)) {
      ASSERT_TRUE(fs.remove(path));
    }
  }
  for (const auto& [path, bytes] : snapshot) {
    fs.overwrite(path, bytes);
  }
  const auto [second_path, second] = write_after_snapshot();

  ASSERT_EQ(first_path, second_path) << "the rollback reuses the segment ID";
  ASSERT_EQ(first.size(), second.size());
  const std::size_t header = kSegmentHeaderFixedBytes + std::string(kCollector).size();
  const std::size_t body = kRecordBodyFixedBytes + batch.payload.size();
  ASSERT_GE(first.size(), header + kRecordPrefixBytes + body);
  const auto first_body =
      std::span<const std::uint8_t>(first).subspan(header + kRecordPrefixBytes, body);
  const auto second_body =
      std::span<const std::uint8_t>(second).subspan(header + kRecordPrefixBytes, body);
  std::size_t equal = 0;
  for (std::size_t index = 0; index < body; ++index) {
    equal += first_body[index] == second_body[index] ? 1U : 0U;
  }
  EXPECT_LT(equal, body / 8) << "a reused segment ID reused the keystream";

  // The restored spool still reads its records.
  auto spool = open_spool(fs, options);
  ASSERT_TRUE(spool);
  const auto records = read_all(*spool);
  ASSERT_EQ(records.size(), 2U);
  expect_matches(records[1], batch);
}

}  // namespace
}  // namespace agentforge::sensor::spool::testing
