#include "agentforge/forensics/recovery.hpp"

#include <algorithm>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/forensics/deadline_file_system.hpp"
#include "agentforge/forensics/tenant_store.hpp"
#include "vault_fixture.hpp"

// The program is stopped at every single operation, in every way the model of the file system
// knows, and started again. Stops that leave the same files after the same answers are one case,
// which is looked at once. The model says nothing about a real disk or a real loss of power.
namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::Fault;
using testing::kTenantA;
using testing::MemoryFileSystem;
using testing::Operation;
using testing::OperationKind;
using testing::SimulatedCrash;
using testing::SimulatedSource;
using testing::why;

constexpr std::uint32_t kConflicting = 90;

class RecoveryTest : public testing::VaultFixture {
 protected:
  struct Answer {
    std::uint32_t number = 0;
    IngestOutcome outcome;
  };

  void SetUp() override {
    source_.produce(12);
    foreign_ = std::make_unique<SimulatedSource>(
        SimulatedSource::Options{.collector_id = "col-9", .source_id = "src-a"});
    foreign_->produce(1);
    prepare(testing::init_request());
  }
  /// The vault that every case begins with: one batch and a checkpoint.
  void prepare(InitRequest request) {
    ASSERT_NO_FATAL_FAILURE(build(std::move(request)));
    before_.clear();
    before_.push_back({.number = 1, .outcome = ingest(source_, source_.batch(1, 2, 1))});
    ASSERT_TRUE(ingestor_->checkpoint(true));
    base_ = files_->after_process_death();
  }

  /// Ends the program. The next one gets identifiers, random values and times that no earlier one
  /// had, and that are the same whenever `run` is the same.
  void stop_and_renew_sources(std::uint32_t run) {
    constexpr std::uint32_t kIdentifiersPerRun = 1'000;
    ingestor_.reset();
    vault_.reset();
    sources_ = std::make_unique<testing::TestSources>("run " + std::to_string(run));
    sources_->advance(std::int64_t{run} * 60);
    for (std::uint32_t used = 0; used < run * kIdentifiersPerRun; ++used) {
      static_cast<void>(sources_->ids.next());
    }
  }
  /// A copy of the prepared vault with a running ingestor, and no answers yet.
  void start_over() {
    stop_and_renew_sources(1);
    restart_on(base_->after_process_death());
    ASSERT_TRUE(ingestor_->blocked().empty());
    answers_ = before_;
    files_->clear_operations();
  }
  void submit(Submission submission, std::uint32_t number) {
    const auto outcome = ingestor_->ingest(source_.submitter(), std::move(submission));
    if (outcome && outcome.value().status == IngestStatus::accepted) {
      answers_.push_back({.number = number, .outcome = outcome.value()});
    }
  }
  /// A bit of everything that writes. It ends with an exception when the plan says so.
  void work() {
    submit(source_.batch(3, 4, 2), 2);
    submit(source_.batch(7, 8, 3), 3);
    submit(source_.batch(5, 6, 4), 4);
    submit(source_.batch(3, 4, 2), 2);
    submit(source_.batch(9, 10, 1), kConflicting);
    static_cast<void>(ingestor_->ingest(foreign_->submitter(), foreign_->batch(1, 1, 7)));
    static_cast<void>(ingestor_->checkpoint(true));
    submit(source_.batch(9, 10, 5), 5);
  }
  /// The number of operations of work().
  [[nodiscard]] std::size_t operations_of_work() {
    start_over();
    work();
    EXPECT_EQ(answers_.size(), 5U);
    return files_->operations().size();
  }
  using FaultAt = std::function<Fault(const Operation&)>;
  /// Stops, or fails, at one operation counted from now.
  void plan(std::size_t stop, FaultAt fault) {
    auto number = std::make_shared<std::size_t>(0);
    files_->set_fault_plan(
        [number, stop, fault = std::move(fault)](std::size_t, const Operation& operation) {
          return (*number)++ == stop ? fault(operation) : Fault{};
        });
  }
  template <typename Program>
  void run_until_crash(const Program& program) {
    try {
      program();
    } catch (const SimulatedCrash&) {
      return;
    }
  }

  /// Is this the first time that a new process finds these files after these answers?
  [[nodiscard]] bool is_new_case(const MemoryFileSystem& files) {
    auto name = files.fingerprint();
    for (const auto& answer : answers_) {
      name += "," + std::to_string(answer.number);
    }
    return cases_.insert(std::move(name)).second;
  }

  /// Everything that was answered is held, unchanged, once, with its custody record; and nothing
  /// that recovery moved is unrecorded.
  void expect_everything_answered_is_held() {
    ASSERT_TRUE(ingestor_->blocked().empty())
        << to_string(ingestor_->blocked().begin()->second.code) << ": "
        << ingestor_->blocked().begin()->second.detail;
    const auto& state = ledger();
    for (const auto& answer : answers_) {
      const auto* batch = state.batch(SimulatedSource::batch_id(answer.number));
      ASSERT_NE(batch, nullptr) << "batch " << answer.number;
      EXPECT_EQ(batch->commit_position, answer.outcome.ledger_position);
      EXPECT_EQ(batch->first_evidence_id, answer.outcome.first_evidence_id);
      EXPECT_TRUE(read_held(store().derived(), *batch));
    }
    for (const auto& batch : state.batches()) {
      const auto original = store().acquired().get(batch.acquired.hash, batch.acquired.bytes);
      EXPECT_TRUE(original) << why(original);
    }
    EXPECT_FALSE(state.unfinished().has_value());
    EXPECT_EQ(acquisitions().size(), state.batches().size());
    EXPECT_EQ(store().custody().state().acquired_commits().size(), state.batches().size());
    std::uint64_t recorded = 0;
    for (const auto& [end, count] : state.moved_ends()) {
      recorded += count;
    }
    EXPECT_EQ(files_->files_under(layout().recovery).size(), recorded);
  }
  /// The collector sends everything again. What was answered is a duplicate at its old place, and
  /// the end is the same as without the crash.
  void expect_that_a_resend_completes_it() {
    const std::vector<std::pair<std::uint32_t, SequenceRange>> sent{
        {1, {1, 2}}, {2, {3, 4}}, {3, {7, 8}}, {4, {5, 6}}, {5, {9, 10}}};
    for (const auto& [number, range] : sent) {
      const auto outcome =
          ingestor_->ingest(source_.submitter(), source_.batch(range.first, range.last, number));
      ASSERT_TRUE(outcome) << why(outcome);
      const auto answered = std::ranges::find(answers_, number, &Answer::number);
      if (answered == answers_.end()) {
        EXPECT_NE(outcome.value().status, IngestStatus::refused) << outcome.value().reason;
      } else {
        EXPECT_EQ(outcome.value().status, IngestStatus::duplicate);
        EXPECT_EQ(outcome.value().ledger_position, answered->outcome.ledger_position);
      }
    }
    EXPECT_EQ(ledger().batches().size(), sent.size());
    EXPECT_TRUE(ledger().stream(source_.stream())->open_gaps.empty());
    EXPECT_EQ(ledger().coverage(source_.stream(), "col-1", source_.nonce()), 10U);
    ASSERT_TRUE(ingestor_->checkpoint(true));
    EXPECT_FALSE(ledger().uncovered_since().has_value());
  }
  /// A start after a start has nothing left to do.
  void expect_that_recovery_is_finished() {
    restart_on(files_->after_process_death());
    EXPECT_TRUE(moved_.empty());
    EXPECT_TRUE(ingestor_->recovered().empty());
    ASSERT_TRUE(ingestor_->blocked().empty());
  }
  /// What a program with a time limit leaves behind.
  struct Limited {
    std::unique_ptr<MemoryFileSystem> left;
    /// How often it looked at the disk: a status, a listing or a read.
    std::size_t looks = 0;
    bool stopped = false;
    /// The error's own words. Of a refused look they end with the path.
    std::string why;
  };
  /// The program of a call with a time limit, on a copy of `from`: it opens the vault and the
  /// tenant as `forge-evidence access` does, and from its look number `allowed` on its time is
  /// over. Whatever stops it must be the limit, and say so; or it must be `finding`, for files
  /// that are damaged.
  [[nodiscard]] Limited open_within(const MemoryFileSystem& from,
                                    std::optional<std::size_t> allowed,
                                    VaultErrorCode finding = VaultErrorCode::lock_timeout) {
    using Time = DeadlineFileSystem::Time;
    constexpr std::chrono::hours kNever{1'000};
    auto copy = from.after_process_death();
    const auto* memory = copy.get();
    const auto looks = std::make_shared<std::size_t>(0);
    DeadlineFileSystem limited(std::move(copy), [looks] {
      return Time{} + std::chrono::nanoseconds(static_cast<std::int64_t>((*looks)++));
    });
    limited.read_until(allowed.has_value()
                           ? Time{} + std::chrono::nanoseconds(static_cast<std::int64_t>(*allowed))
                           : Time{} + kNever);
    Limited result;
    const auto note = [&result, finding](const VaultError& error) {
      result.stopped = true;
      result.why = error.detail;
      EXPECT_EQ(error.code, finding) << to_string(error.code) << ": " << error.detail;
    };
    {
      const std::string tenant(kTenantA);
      auto opened = recover_vault(limited, testing::kRoot, sources_->get(), testing::test_tool());
      if (!opened) {
        note(opened.error());
      } else if (const auto recovered = recover_tenant(*opened.value().vault, tenant); !recovered) {
        note(recovered.error());
      } else if (const auto store = TenantStore::open(*opened.value().vault, tenant); !store) {
        note(store.error());
      }
    }
    result.left = memory->after_process_death();
    result.looks = *looks;
    return result;
  }
  /// A run finds a damaged end of the custody log, keeps it and stops before it cuts it off. The
  /// path of the kept end.
  [[nodiscard]] std::string leave_an_end_kept_and_uncut() {
    const auto path = newest_file(layout().custody);
    const auto damaged = files_->content(path) + R"({"half":)";
    files_->overwrite(path, damaged);
    auto next = files_->after_process_death();
    next->set_fault_plan([](std::size_t, const Operation& operation) {
      const bool hit = operation.kind == OperationKind::truncate_tail;
      return Fault{.kind = hit ? Fault::Kind::crash : Fault::Kind::none};
    });
    run_until_crash([&] { restart_on(std::move(next)); });
    files_->set_fault_plan({});
    const auto kept = files_->files_under(layout().recovery);
    EXPECT_EQ(kept.size(), 1U);
    EXPECT_EQ(files_->content(path), damaged);
    return kept.empty() ? std::string() : kept.front();
  }
  [[nodiscard]] VaultErrorCode blocked_code() const {
    const auto found = ingestor_->blocked().find(kTenantA);
    return found == ingestor_->blocked().end() ? VaultErrorCode::invalid_argument
                                               : found->second.code;
  }
  [[nodiscard]] std::string newest_file(const std::string& directory) const {
    return files_->files_under(directory).back();
  }
  /// Replaces the last line of a log, given without its newline.
  void change_last_line(const std::string& directory,
                        const std::function<std::string(std::string)>& change) {
    const auto path = newest_file(directory);
    auto text = files_->content(path);
    text.pop_back();
    const auto start = text.rfind('\n') + 1;
    text = text.substr(0, start) + change(text.substr(start)) + "\n";
    files_->overwrite(path, text);
  }

  SimulatedSource source_;
  std::unique_ptr<SimulatedSource> foreign_;
  std::unique_ptr<MemoryFileSystem> base_;

  std::vector<Answer> before_;
  std::vector<Answer> answers_;
  std::set<std::string> cases_;
};

// ---- A stop at every operation ---------------------------------------------------------------

struct Stop {
  std::string name;
  /// How much of an append reaches the file before the process ends.
  std::function<std::size_t(std::size_t)> written;
  /// Set: the power fails too, and each file keeps up to this much of what was not flushed.
  std::optional<std::size_t> torn;
  Fault::Kind kind = Fault::Kind::crash;
};

class StopAnywhereTest : public RecoveryTest, public ::testing::WithParamInterface<Stop> {
 protected:
  [[nodiscard]] static Fault fault(const Operation& operation) {
    const auto& stop = GetParam();
    return {.kind = stop.kind,
            .error = operation.kind == OperationKind::sync_file ? VaultErrorCode::flush_failed
                                                                : VaultErrorCode::io_error,
            .partial_bytes = stop.written(operation.bytes)};
  }
  [[nodiscard]] std::unique_ptr<MemoryFileSystem> what_is_left() const {
    const auto& torn = GetParam().torn;
    return torn.has_value() ? files_->after_power_loss(*torn) : files_->after_process_death();
  }
};

TEST_P(StopAnywhereTest, NothingAnsweredIsLostAndAResendCompletesTheRest) {
  const auto operations = operations_of_work();
  ASSERT_GT(operations, 100U);
  std::size_t repaired = 0;
  for (std::size_t stop = 0; stop < operations; ++stop) {
    start_over();
    SCOPED_TRACE("operation " + std::to_string(stop));
    plan(stop, fault);
    run_until_crash([this] { work(); });
    auto left = what_is_left();
    if (!is_new_case(*left)) {
      continue;
    }
    restart_on(std::move(left));
    ASSERT_NO_FATAL_FAILURE(expect_everything_answered_is_held());
    if (!ingestor_->recovered().empty() || !moved_.empty()) {
      ++repaired;
      ASSERT_NO_FATAL_FAILURE(expect_that_recovery_is_finished());
    }
    ASSERT_NO_FATAL_FAILURE(expect_that_a_resend_completes_it());
    if (HasFailure()) {
      return;
    }
  }
  EXPECT_GT(repaired, 0U);
  RecordProperty("cases", static_cast<int>(cases_.size()));
}

INSTANTIATE_TEST_SUITE_P(
    Recovery, StopAnywhereTest,
    ::testing::Values(
        Stop{.name = "ProcessBeforeTheWrite",
             .written = [](std::size_t) { return std::size_t{0}; },
             .torn = std::nullopt},
        Stop{.name = "ProcessInTheMiddleOfAWrite",
             .written = [](std::size_t bytes) { return bytes / 2; },
             .torn = std::nullopt},
        Stop{.name = "ProcessBeforeTheLastByte",
             .written = [](std::size_t bytes) { return bytes - std::min<std::size_t>(bytes, 1); },
             .torn = std::nullopt},
        Stop{.name = "ProcessAfterTheWrite",
             .written = [](std::size_t bytes) { return bytes; },
             .torn = std::nullopt},
        Stop{.name = "PowerWithNothingKept",
             .written = [](std::size_t bytes) { return bytes; },
             .torn = 0},
        Stop{.name = "PowerWithAFewBytesKept",
             .written = [](std::size_t bytes) { return bytes; },
             .torn = 100},
        Stop{.name = "PowerWithSomeLinesKept",
             .written = [](std::size_t bytes) { return bytes; },
             .torn = 1'700},
        Stop{.name = "AnErrorInsteadOfAStop",
             .written = [](std::size_t bytes) { return bytes / 3; },
             .torn = std::nullopt,
             .kind = Fault::Kind::fail}),
    [](const auto& parameter) { return parameter.param.name; });

// Two long searches, in parts that can run side by side. The parameter is the part.
constexpr std::size_t kParts = 8;
class RecoveryPartsTest : public RecoveryTest, public ::testing::WithParamInterface<std::size_t> {};
INSTANTIATE_TEST_SUITE_P(Recovery, RecoveryPartsTest, ::testing::Range(std::size_t{0}, kParts));

// Recovery is stopped too, at each of its own operations.
TEST_P(RecoveryPartsTest, AStoppedRecoveryIsContinued) {
  const auto operations = operations_of_work();
  const auto half = [](const Operation& operation) {
    return Fault{.kind = Fault::Kind::crash, .partial_bytes = operation.bytes / 2};
  };
  std::size_t stops = 0;
  for (std::size_t stop = GetParam(); stop < operations; stop += kParts) {
    start_over();
    plan(stop, half);
    run_until_crash([this] { work(); });
    const auto left = files_->after_process_death();
    if (!is_new_case(*left)) {
      continue;
    }
    stop_and_renew_sources(2);
    restart_on(left->after_process_death());
    if (ingestor_->recovered().empty() && moved_.empty()) {
      continue;
    }
    const auto of_recovery = files_->operations().size();
    for (std::size_t second = 0; second < of_recovery; ++second) {
      SCOPED_TRACE("operation " + std::to_string(stop) + ", then " + std::to_string(second));
      stop_and_renew_sources(2);
      files_ = left->after_process_death();
      plan(second, half);
      run_until_crash([this] {
        open_vault();
        open_ingestor();
      });
      ingestor_.reset();
      vault_.reset();
      const auto stopped = std::move(files_);
      for (const bool power : {false, true}) {
        auto found = power ? stopped->after_power_loss(100) : stopped->after_process_death();
        if (!is_new_case(*found)) {
          continue;
        }
        restart_on(std::move(found));
        ASSERT_NO_FATAL_FAILURE(expect_everything_answered_is_held());
        ASSERT_NO_FATAL_FAILURE(expect_that_recovery_is_finished());
        ++stops;
        if (HasFailure()) {
          return;
        }
      }
    }
  }
  EXPECT_GT(stops, 10U);
  RecordProperty("cases", static_cast<int>(stops));
}

// A call with a time limit stops looking at the vault when its time is over, wherever recovery is
// then (DeadlineFileSystem). That is not the death of a process: the program goes on, with an
// error in its hand. It must not take the error for damage, and what it had begun to write it
// finishes. The next start continues, as after any other stop.
TEST_P(RecoveryPartsTest, AStoppedRecoveryAtTheTimeLimitOfACallIsContinued) {
  const auto operations = operations_of_work();
  const auto half = [](const Operation& operation) {
    return Fault{.kind = Fault::Kind::crash, .partial_bytes = operation.bytes / 2};
  };
  std::size_t stops = 0;
  std::size_t left_half_done = 0;
  for (std::size_t stop = GetParam(); stop < operations; stop += kParts) {
    start_over();
    plan(stop, half);
    run_until_crash([this] { work(); });
    const auto left = files_->after_process_death();
    if (!is_new_case(*left)) {
      continue;
    }
    stop_and_renew_sources(2);
    restart_on(left->after_process_death());
    if (ingestor_->recovered().empty() && moved_.empty()) {
      continue;
    }
    stop_and_renew_sources(2);
    const auto whole = open_within(*left, std::nullopt);
    ASSERT_FALSE(whole.stopped);
    for (std::size_t allowed = 0; allowed < whole.looks; ++allowed) {
      SCOPED_TRACE("operation " + std::to_string(stop) + ", then time over at look " +
                   std::to_string(allowed));
      stop_and_renew_sources(2);
      auto limited = open_within(*left, allowed);
      EXPECT_TRUE(limited.stopped);
      ++stops;
      if (!is_new_case(*limited.left)) {
        continue;  // It left the files as it found them.
      }
      ++left_half_done;
      restart_on(std::move(limited.left));
      ASSERT_NO_FATAL_FAILURE(expect_everything_answered_is_held());
      ASSERT_NO_FATAL_FAILURE(expect_that_recovery_is_finished());
    }
  }
  EXPECT_GT(stops, 10U);
  RecordProperty("cases", static_cast<int>(stops));
  RecordProperty("left_half_done", static_cast<int>(left_half_done));
}

// The last entry of a batch, cut at each of its bytes before its flush.
TEST_P(RecoveryPartsTest, ACommitCutAnywhereAbortsItsBatchOrCompletesIt) {
  start_over();
  const auto ledger_directory = layout().ledger;
  const auto before = files_->content(newest_file(ledger_directory)).size();
  files_->set_fault_plan([&](std::size_t, const Operation& operation) {
    const bool flush =
        operation.kind == OperationKind::sync_file && operation.path.starts_with(ledger_directory);
    return Fault{.kind = flush ? Fault::Kind::crash : Fault::Kind::none};
  });
  run_until_crash([this] { submit(source_.batch(3, 4, 2), 2); });
  const auto left = files_->after_process_death();
  const auto path = newest_file(ledger_directory);
  const auto whole = left->content(path);
  const auto last_line = whole.rfind('\n', whole.size() - 2) + 1;
  const auto first_entry_end = whole.find('\n', before) + 1;
  ASSERT_GT(last_line, before);
  std::size_t number = 0;
  for (auto size = before; size <= whole.size(); size += size < last_line ? 29U : 1U) {
    if (number++ % kParts != GetParam()) {
      continue;
    }
    SCOPED_TRACE(size);
    auto copy = left->after_process_death();
    copy->overwrite(path, whole.substr(0, size));
    restart_on(std::move(copy));
    ASSERT_NO_FATAL_FAILURE(expect_everything_answered_is_held());
    const auto& recovered = ingestor_->recovered();
    ASSERT_TRUE(recovered.contains(kTenantA));
    const auto& report = recovered.find(kTenantA)->second;
    const bool complete = size == whole.size();
    EXPECT_EQ(ledger().batches().size(), complete ? 2U : 1U);
    EXPECT_EQ(report.acquisitions_recorded, complete ? 1U : 0U);
    // The first entry names the original, the commit the envelopes.
    EXPECT_EQ(report.orphans_listed, complete ? 0U : size >= first_entry_end ? 1U : 2U);
    if (HasFailure()) {
      return;
    }
  }
}

// ---- What it records -------------------------------------------------------------------------

TEST_F(RecoveryTest, ABatchWithoutItsCustodyRecordGetsOneThatSaysSo) {
  start_over();
  files_->set_fault_plan([&](std::size_t, const Operation& operation) {
    const bool custody = operation.path.starts_with(layout().custody);
    return Fault{.kind = custody ? Fault::Kind::crash : Fault::Kind::none};
  });
  run_until_crash([this] { submit(source_.batch(3, 4, 2), 2); });
  restart_on(files_->after_power_loss());
  const auto records = acquisitions();
  ASSERT_EQ(records.size(), 2U);
  EXPECT_EQ(text(*records[0].find("details"), "basis"), "ingestion");
  EXPECT_EQ(text(*records[1].find("details"), "basis"), "recovery");
  EXPECT_EQ(ingest(source_, source_.batch(3, 4, 2)).status, IngestStatus::duplicate);
}

TEST_F(RecoveryTest, WhatIsMovedStaysReadableAndIsNamedInTheLedger) {
  start_over();
  const auto path = newest_file(layout().custody);
  const std::string half = R"({"half":)";
  files_->overwrite(path, files_->content(path) + half);
  restart_on(files_->after_process_death());
  ASSERT_TRUE(ingestor_->blocked().empty());
  const auto kept = files_->files_under(layout().recovery);
  ASSERT_EQ(kept.size(), 1U);
  EXPECT_EQ(files_->content(kept.front()), half);
  const auto recorded = entries("recovery");
  ASSERT_EQ(recorded.size(), 1U);
  EXPECT_EQ(text(recorded.front(), "kind"), "partial_line_moved");
  EXPECT_EQ(text(recorded.front(), "log_id"), store().custody().log().options().log_id);
  EXPECT_EQ(text(recorded.front(), "moved_bytes"), std::to_string(half.size()));
  EXPECT_NE(kept.front().find(text(recorded.front(), "moved_bytes_hash").substr(7)),
            std::string::npos);
}

TEST_F(RecoveryTest, OrphansAreListedOnceAndStillCountAsStorage) {
  start_over();
  files_->set_fault_plan([&](std::size_t, const Operation& operation) {
    const bool ledger_write =
        operation.kind == OperationKind::append && operation.path.starts_with(layout().ledger);
    return Fault{.kind = ledger_write ? Fault::Kind::crash : Fault::Kind::none};
  });
  const auto before = store().evidence_bytes();
  run_until_crash([this] { submit(source_.batch(3, 4, 2), 2); });
  restart_on(files_->after_power_loss());
  const auto recorded = entries("recovery");
  ASSERT_EQ(recorded.size(), 1U);
  EXPECT_EQ(text(recorded.front(), "kind"), "orphan_objects_listed");
  EXPECT_EQ(recorded.front().find("orphan_object_hashes")->if_array()->size(), 2U);
  EXPECT_GT(store().evidence_bytes(), before + 1'000);
  ASSERT_NO_FATAL_FAILURE(expect_that_recovery_is_finished());
  EXPECT_EQ(entries("recovery").size(), 1U);
  EXPECT_GT(store().evidence_bytes(), before + 1'000);
}

TEST_F(RecoveryTest, TemporaryFilesAreCountedAndLeft) {
  start_over();
  files_->set_fault_plan([&](std::size_t, const Operation& operation) {
    return Fault{.kind = operation.kind == OperationKind::publish ? Fault::Kind::crash
                                                                  : Fault::Kind::none};
  });
  run_until_crash([this] { submit(source_.batch(3, 4, 2), 2); });
  files_ = files_->after_process_death();
  ingestor_.reset();
  vault_.reset();
  open_vault();
  for (int start = 0; start < 2; ++start) {
    const auto recovery = recover_tenant(*vault_, std::string(kTenantA));
    ASSERT_TRUE(recovery) << why(recovery);
    EXPECT_FALSE(recovery.value().changed_something());
    EXPECT_EQ(recovery.value().temporary_files, 1U);
    EXPECT_GT(recovery.value().temporary_bytes, 500U);
  }
}

// ---- What no crash explains ------------------------------------------------------------------

TEST_F(RecoveryTest, ADamagedCommitThatWasAnsweredBlocksTheTenant) {
  start_over();
  submit(source_.batch(3, 4, 2), 2);
  change_last_line(layout().ledger, [](std::string line) {
    line[line.size() / 2] ^= 1;
    return line;
  });
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::log_truncated);
  EXPECT_TRUE(files_->files_under(layout().recovery).empty());
  EXPECT_FALSE(ingestor_->ingest(source_.submitter(), source_.batch(5, 6, 3)));
  // The other tenant goes on.
  SimulatedSource other({.collector_id = "col-2", .source_id = "src-a", .key_label = "key-2"});
  other.produce(1);
  expect_accepted(other, other.batch(1, 1, 1));
}

TEST_F(RecoveryTest, AWrongSignatureAtTheEndOfTheCustodyLedgerBlocksTheTenant) {
  start_over();
  submit(source_.batch(3, 4, 2), 2);
  change_last_line(layout().custody, [this](const std::string& line) {
    auto entry = evidence::parse_json(line).value();
    auto lines = files_->content(newest_file(layout().custody));
    const auto first = evidence::parse_json(lines.substr(0, lines.find('\n'))).value();
    entry.set("signature", *first.find("signature"));
    return evidence::canonicalize(entry).value();
  });
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::log_corrupt);
}

TEST_F(RecoveryTest, TwoDamagedLedgersBlockTheTenant) {
  start_over();
  for (const auto& directory : {layout().ledger, layout().custody}) {
    const auto path = newest_file(directory);
    files_->overwrite(path, files_->content(path) + "{");
  }
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::log_corrupt);
  EXPECT_TRUE(files_->files_under(layout().recovery).empty());
}

TEST_F(RecoveryTest, ALostRejectionThatAConflictNamesBlocksTheTenant) {
  start_over();
  submit(source_.batch(9, 10, 1), kConflicting);
  ASSERT_EQ(entries("conflict_detected").size(), 1U);
  change_last_line(layout().rejections, [](const std::string& line) { return line + "x"; });
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::log_truncated);
}

TEST_F(RecoveryTest, AMissingObjectBlocksTheTenant) {
  for (const bool original : {true, false}) {
    SCOPED_TRACE(original);
    start_over();
    const auto& batch = ledger().batches().front();
    const auto path = original ? store().acquired().path_of(batch.acquired.hash)
                               : store().derived().path_of(batch.envelopes.hash);
    ASSERT_TRUE(files_->remove(path));
    restart_on(files_->after_process_death());
    EXPECT_EQ(blocked_code(), VaultErrorCode::log_corrupt);
  }
}

/// The last writer may have died between writing a custody record and flushing it. Recovery
/// makes the custody log durable before it writes or removes anything, so nothing it does rests
/// on a record that a loss of power could still take.
TEST_F(RecoveryTest, TheCustodyLogIsFlushedBeforeRecoveryWritesAnything) {
  start_over();
  const auto custody = layout().custody;
  bool recorded = false;
  files_->set_fault_plan([&](std::size_t, const Operation& operation) {
    if (!operation.path.starts_with(custody)) {
      return Fault{};
    }
    if (operation.kind == OperationKind::append) {
      recorded = true;
    }
    const bool hit = recorded && operation.kind == OperationKind::sync_file;
    return Fault{.kind = hit ? Fault::Kind::crash : Fault::Kind::none};
  });
  run_until_crash([this] { submit(source_.batch(3, 4, 2), 2); });
  ASSERT_TRUE(recorded);
  auto next = files_->after_process_death();
  next->clear_operations();
  restart_on(std::move(next));
  ASSERT_TRUE(ingestor_->blocked().empty());
  const auto tenant = layout();
  const auto first = [&](OperationKind kind, const std::string& directory) {
    const auto& operations = files_->operations();
    for (std::size_t index = 0; index < operations.size(); ++index) {
      if (operations[index].kind == kind && operations[index].path.starts_with(directory)) {
        return static_cast<std::ptrdiff_t>(index);
      }
    }
    return std::ptrdiff_t{-1};
  };
  const auto custody_flushed = first(OperationKind::sync_file, tenant.custody);
  ASSERT_GE(custody_flushed, 0);
  for (const auto kind : {OperationKind::append, OperationKind::remove, OperationKind::publish,
                          OperationKind::truncate_tail}) {
    const auto changed = first(kind, tenant.directory);
    if (changed >= 0) {
      EXPECT_LT(custody_flushed, changed) << to_string(kind);
    }
  }
  const auto left = files_->after_power_loss();
  for (const auto& path : files_->files_under(tenant.custody)) {
    EXPECT_EQ(left->content(path), files_->content(path)) << path;
  }
  EXPECT_EQ(ingest(source_, source_.batch(3, 4, 2)).status, IngestStatus::duplicate);
}

/// A batch whose commit is durable and whose custody record was never written is confirmed by
/// recovery. Before that, recovery reads the batch as it was received and its envelopes once
/// more: with an object that no longer has the bytes of its address the batch is not confirmed.
TEST_F(RecoveryTest, ABatchWithoutItsCustodyRecordIsNotConfirmedWhenAnObjectIsDamaged) {
  for (const bool original : {true, false}) {
    SCOPED_TRACE(original);
    start_over();
    const auto tenant = layout();
    files_->set_fault_plan([&](std::size_t, const Operation& operation) {
      const bool hit = operation.path.starts_with(tenant.custody);
      return Fault{.kind = hit ? Fault::Kind::crash : Fault::Kind::none};
    });
    run_until_crash([this] { submit(source_.batch(3, 4, 2), 2); });
    // The same length, one bit different, in every object of the one kind that the batch added.
    std::size_t damaged = 0;
    for (const auto& path : files_->files_under(original ? tenant.acquired : tenant.derived)) {
      if (base_->exists(path)) {
        continue;
      }
      auto content = files_->content(path);
      ASSERT_FALSE(content.empty());
      content[content.size() / 2] = static_cast<char>(content[content.size() / 2] ^ 1);
      files_->overwrite(path, content);
      ++damaged;
    }
    ASSERT_GT(damaged, 0U);
    restart_on(files_->after_process_death());
    EXPECT_EQ(blocked_code(), VaultErrorCode::log_corrupt);
    // Only the batch from before has its custody record.
    EXPECT_EQ(acquisitions().size(), 1U);
  }
}

/// A damaged end is cut off only after it has been kept. When it cannot be kept, the log stays as
/// it is and the tenant is not served; with room again the next start keeps it and goes on.
TEST_F(RecoveryTest, AnEndThatCannotBeKeptIsNotCutOff) {
  start_over();
  const auto path = newest_file(layout().custody);
  const std::string half = R"({"half":)";
  const auto damaged = files_->content(path) + half;
  files_->overwrite(path, damaged);
  auto next = files_->after_process_death();
  next->set_fault_plan([recovery = layout().recovery](std::size_t, const Operation& operation) {
    const bool hit =
        operation.kind == OperationKind::create_file && operation.path.starts_with(recovery);
    return Fault{.kind = hit ? Fault::Kind::fail : Fault::Kind::none,
                 .error = VaultErrorCode::out_of_space};
  });
  restart_on(std::move(next));
  EXPECT_EQ(blocked_code(), VaultErrorCode::out_of_space);
  EXPECT_EQ(files_->content(path), damaged);

  files_->set_fault_plan({});
  restart_on(files_->after_process_death());
  ASSERT_TRUE(ingestor_->blocked().empty());
  const auto kept = files_->files_under(layout().recovery);
  ASSERT_EQ(kept.size(), 1U);
  EXPECT_EQ(files_->content(kept.front()), half);
}

/// A run kept a damaged end and stopped before it cut the log. The next run finds the kept file
/// and compares it with the end before it cuts: a kept file with other bytes is no copy, and the
/// end stays where it is.
TEST_F(RecoveryTest, AnEndIsNotCutOffWhenItsKeptCopyHasOtherBytes) {
  start_over();
  const auto path = newest_file(layout().custody);
  const std::string half = R"({"half":)";
  const auto damaged = files_->content(path) + half;
  files_->overwrite(path, damaged);
  auto next = files_->after_process_death();
  next->set_fault_plan([](std::size_t, const Operation& operation) {
    const bool hit = operation.kind == OperationKind::truncate_tail;
    return Fault{.kind = hit ? Fault::Kind::crash : Fault::Kind::none};
  });
  run_until_crash([&] { restart_on(std::move(next)); });
  files_->set_fault_plan({});
  const auto kept = files_->files_under(layout().recovery);
  ASSERT_EQ(kept.size(), 1U);
  ASSERT_EQ(files_->content(kept.front()), half);
  ASSERT_EQ(files_->content(path), damaged);
  // Behind the vault's back: the same length, other bytes.
  auto other = half;
  other.back() = '9';
  files_->overwrite(kept.front(), other);
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::log_corrupt);
  EXPECT_EQ(files_->content(path), damaged);
}

/// The time of a call can run out at any look at the disk, also in the vault of the test above,
/// where a damaged end is kept and not yet cut off. The answer is then that the time is over, and
/// never that a file is damaged: nothing was found out about it. The next start finishes the work.
TEST_F(RecoveryTest, TimeThatRanOutIsNeverTakenForADamagedFile) {
  start_over();
  const auto path = newest_file(layout().custody);
  const auto whole_log = files_->content(path);
  const auto kept = leave_an_end_kept_and_uncut();
  const auto damaged = files_->content(path);
  const auto left = files_->after_process_death();

  stop_and_renew_sources(2);
  const auto unlimited = open_within(*left, std::nullopt);
  ASSERT_FALSE(unlimited.stopped);
  std::size_t at_format = 0;
  std::size_t at_keystore = 0;
  std::size_t at_kept_end = 0;
  for (std::size_t allowed = 0; allowed < unlimited.looks; ++allowed) {
    SCOPED_TRACE("time over at look " + std::to_string(allowed));
    stop_and_renew_sources(2);
    auto limited = open_within(*left, allowed);
    EXPECT_TRUE(limited.stopped);
    at_format += limited.why.ends_with("/VAULT_FORMAT") ? 1U : 0U;
    at_keystore += limited.why.ends_with("/keystore.json") ? 1U : 0U;
    const bool uncut = limited.left->content(path) == damaged;
    at_kept_end += uncut && limited.why.ends_with(kept) ? 1U : 0U;
    restart_on(std::move(limited.left));
    ASSERT_NO_FATAL_FAILURE(expect_everything_answered_is_held());
    ASSERT_NO_FATAL_FAILURE(expect_that_recovery_is_finished());
    EXPECT_TRUE(files_->content(path).starts_with(whole_log));
  }
  // Three files whose reading has a finding of its own were met. The first is looked for and then
  // read; the kept end is looked at before the cut only to compare it.
  EXPECT_GE(at_format, 2U);
  EXPECT_GE(at_keystore, 1U);
  EXPECT_GE(at_kept_end, 1U);
}

/// The other way round: what a look has found stays what was found, also when the time is over
/// right after it, so that every further look would be refused. Before that look it is the time.
TEST_F(RecoveryTest, DamageThatWasFoundIsNeverCalledTimeThatRanOut) {
  const std::string too_long(20'000, 'x');
  struct Damage {
    std::string name;
    VaultErrorCode finding;
    std::function<void()> make;
  };
  const std::vector<Damage> cases{
      {"VAULT_FORMAT", VaultErrorCode::vault_format_invalid,
       [&] { files_->overwrite(vault_->layout().format_file(), too_long); }},
      {"keystore.json", VaultErrorCode::keystore_invalid,
       [&] {
         files_->overwrite(vault_->config().keystore_directory + "/keystore.json", too_long);
       }},
      {"a kept end", VaultErrorCode::log_corrupt,
       [&] {
         // First the run, which replaces files_.
         const auto kept = leave_an_end_kept_and_uncut();
         files_->overwrite(kept, too_long);
       }},
      {"an anchored receipt", VaultErrorCode::anchor_failed,
       [&] {
         // Without its last entry the ledger does not name its newest checkpoint yet.
         const auto path = newest_file(layout().ledger);
         const auto whole = files_->content(path);
         const auto last_line = whole.rfind('\n', whole.size() - 2) + 1;
         ASSERT_NE(whole.find("checkpoint_written", last_line), std::string::npos);
         files_->overwrite(path, whole.substr(0, last_line));
         std::size_t receipts = 0;
         for (const auto& name : files_->files_under(vault_->config().anchor_directory)) {
           if (name.ends_with(".receipt.json")) {
             files_->overwrite(name, too_long);
             ++receipts;
           }
         }
         ASSERT_GT(receipts, 0U);
       }},
  };
  for (const auto& damage : cases) {
    SCOPED_TRACE(damage.name);
    start_over();
    ASSERT_NO_FATAL_FAILURE(damage.make());
    const auto left = files_->after_process_death();
    stop_and_renew_sources(2);
    const auto unlimited = open_within(*left, std::nullopt, damage.finding);
    ASSERT_TRUE(unlimited.stopped);
    ASSERT_GT(unlimited.looks, 0U);
    for (std::size_t allowed = 0; allowed <= unlimited.looks; ++allowed) {
      SCOPED_TRACE("time over at look " + std::to_string(allowed));
      const bool found = allowed == unlimited.looks;
      stop_and_renew_sources(2);
      EXPECT_TRUE(open_within(*left, allowed, found ? damage.finding : VaultErrorCode::lock_timeout)
                      .stopped);
    }
  }
}

/// The start looks at the size of every object that the ledger names, without reading it: an
/// object that lost its end counts as missing.
TEST_F(RecoveryTest, AnObjectOfAnotherSizeBlocksTheTenant) {
  for (const bool original : {true, false}) {
    SCOPED_TRACE(original);
    start_over();
    const auto& batch = ledger().batches().front();
    const auto path = original ? store().acquired().path_of(batch.acquired.hash)
                               : store().derived().path_of(batch.envelopes.hash);
    const auto content = files_->content(path);
    ASSERT_GT(content.size(), 1U);
    files_->overwrite(path, content.substr(0, content.size() - 1));
    restart_on(files_->after_process_death());
    EXPECT_EQ(blocked_code(), VaultErrorCode::log_corrupt);
  }
}

// ---- The logs without a tenant ---------------------------------------------------------------

TEST_F(RecoveryTest, TheEndOfTheRegistryLogIsMovedAndRecorded) {
  start_over();
  const auto registry = vault_->layout().registry();
  const auto path = newest_file(registry);
  files_->overwrite(path, files_->content(path) + "cut off");
  ASSERT_FALSE(Vault::open(*files_, testing::kRoot, sources_->get(), testing::test_tool()));
  restart_on(files_->after_process_death());
  ASSERT_EQ(moved_.size(), 1U);
  EXPECT_EQ(moved_.front().kind, "partial_line_moved");
  EXPECT_EQ(moved_.front().log_id, "registry:test-vault");
  const auto event = bodies(registry).back();
  EXPECT_EQ(text(event, "event_type"), "recovery");
  EXPECT_EQ(files_->files_under(vault_->layout().recovery()).size(), 1U);
  ASSERT_NO_FATAL_FAILURE(expect_that_recovery_is_finished());
}

TEST_F(RecoveryTest, ARegistryEventInACustodyLedgerIsNotAnInterruptedWrite) {
  start_over();
  const auto registry = vault_->layout().registry();
  change_last_line(registry, [](const std::string& line) { return line + " "; });
  auto files = files_->after_process_death();
  const auto recovered =
      recover_vault(*files, testing::kRoot, sources_->get(), testing::test_tool());
  ASSERT_FALSE(recovered);
  EXPECT_EQ(recovered.error().code, VaultErrorCode::log_truncated);
  EXPECT_TRUE(files->files_under(vault_->layout().recovery()).empty());
}

TEST_F(RecoveryTest, TheEndOfTheUnattributedRefusalsIsMovedAndRecorded) {
  start_over();
  static_cast<void>(ingestor_->ingest(foreign_->submitter(), foreign_->batch(1, 1, 7)));
  const auto path = newest_file(vault_->layout().unattributed_rejections());
  files_->overwrite(path, files_->content(path) + "{\"x\"\n");
  restart_on(files_->after_process_death());
  ASSERT_EQ(moved_.size(), 1U);
  EXPECT_EQ(moved_.front().kind, "invalid_line_moved");
  EXPECT_EQ(moved_.front().log_id, "rejections:test-vault:unattributed");
  ASSERT_NO_FATAL_FAILURE(expect_that_recovery_is_finished());
  EXPECT_EQ(ingestor_->unattributed().counts().listed.size(), 1U);
}

// An enrollment is written in several places. A stop between any two leaves an enrollment that is
// either not there or complete, after the next start.
TEST_F(RecoveryTest, AnInterruptedEnrollmentGetsItsCustodyRecords) {
  constexpr std::string_view kTenantC = "tnt_01j0000000e008000000000003";
  const auto enroll_new = [&] {
    auto request = testing::enrollment_request(kTenantC, "col-3", "key-3");
    return enroll_collector(*vault_, request, actor(), testing::because("a test"));
  };
  start_over();
  ASSERT_TRUE(enroll_new());
  const auto operations = files_->operations().size();
  std::size_t completed = 0;
  for (std::size_t stop = 0; stop < operations; ++stop) {
    SCOPED_TRACE(stop);
    start_over();
    plan(stop, [](const Operation& operation) {
      return Fault{.kind = Fault::Kind::crash, .partial_bytes = operation.bytes / 2};
    });
    run_until_crash([&] { static_cast<void>(enroll_new()); });
    auto left = files_->after_power_loss(stop % 2 == 0 ? 0 : 100);
    if (!is_new_case(*left)) {
      continue;
    }
    restart_on(std::move(left));
    ASSERT_TRUE(ingestor_->blocked().empty()) << ingestor_->blocked().begin()->second.detail;
    const auto& recovered = ingestor_->recovered();
    if (const auto found = recovered.find(kTenantC); found != recovered.end()) {
      completed += found->second.changes_recorded > 0 ? 1U : 0U;
    }
    const auto again = enroll_new();
    ASSERT_TRUE(again) << why(again);
    restart_on(files_->after_process_death());
    // One record for each registry event of the tenant, whoever wrote it.
    std::size_t events = 0;
    for (const auto& body : bodies(vault_->layout().registry())) {
      const auto* details = body.find("details");
      const auto* key = details->find("key_record");
      const auto* enrollment = details->find("enrollment");
      events += (key != nullptr && text(*key->find("owner"), "id") == "col-3") ||
                        (enrollment != nullptr && text(*enrollment, "submitter_id") == "col-3")
                    ? 1U
                    : 0U;
    }
    EXPECT_GE(events, 2U);  // Its key and its enrollment.
    EXPECT_EQ(bodies(layout(kTenantC).custody).size(), events);
    EXPECT_EQ(store(kTenantC).custody().state().registry_positions().size(), events);
    if (HasFailure()) {
      return;
    }
  }
  EXPECT_GT(completed, 0U);
}

// ---- What an answer after a stop rests on -----------------------------------------------------
// A HELLO answer says how far a run is held, and the collector deletes its copies up to there. So
// everything the answer names must have been flushed. Four flushes stand for that: of the ledger
// and of the custody ledger in recovery, and of both again before the answer. The independent
// review (2026-12-24) found that no test noticed when a flush before the answer was removed, and
// that the two flushes of the ledger are each other's only cover. The first test is the review's
// probe. A killed process does not show a loss of power, so the test also records which flush came
// before which answer. The same holds for the answer to a batch that is sent again: the second
// and the third test.
class AnswerAfterAStopTest : public RecoveryTest {
 protected:
  /// The first operation of this kind below `directory` among those numbered `from` to `to`.
  [[nodiscard]] std::ptrdiff_t first(OperationKind kind, const std::string& directory,
                                     std::size_t from, std::size_t to) const {
    const auto& all = files_->operations();
    for (std::size_t index = from; index < to && index < all.size(); ++index) {
      if (all[index].kind == kind && all[index].path.starts_with(directory)) {
        return static_cast<std::ptrdiff_t>(index);
      }
    }
    return -1;
  }
  /// A vault whose logs begin a new segment as often as the configuration allows.
  void prepare_small_segments() {
    auto request = testing::init_request();
    request.config.segment_bytes = 4'096;
    prepare(std::move(request));
  }
  struct Segments {
    std::size_t ledger = 0;
    std::size_t custody = 0;
  };
  [[nodiscard]] Segments segments() const {
    return {.ledger = files_->files_under(layout().ledger).size(),
            .custody = files_->files_under(layout().custody).size()};
  }
  void expect_answers_after_a_resend_to_survive();
  void expect_a_batch_answered_after_a_stop_to_survive(SimulatedSource& more, std::uint32_t number);
};

// The program is stopped after each of its operations: what it wrote stays, and what it did not
// flush is not durable. It is started again as the service starts and asked for its coverage as a
// HELLO does. Then the power fails and nothing unflushed is kept. What the answer called held must
// still be held.
TEST_F(AnswerAfterAStopTest, WhatAHelloCallsHeldWasFlushedAndSurvivesALossOfPower) {
  const auto operations = operations_of_work();
  std::size_t completed_by_recovery = 0;
  // The owner's second case: the commit and its custody record are written, and the process is
  // killed at the flush of that custody record.
  std::size_t killed_at_custody_flush = 0;
  for (std::size_t stop = 0; stop < operations; ++stop) {
    start_over();
    SCOPED_TRACE("operation " + std::to_string(stop));
    const auto at_custody_flush = std::make_shared<bool>(false);
    {
      auto number = std::make_shared<std::size_t>(0);
      files_->set_fault_plan([number, stop, at_custody_flush, custody = layout().custody](
                                 std::size_t, const Operation& operation) {
        if ((*number)++ != stop) {
          return Fault{};
        }
        *at_custody_flush =
            operation.kind == OperationKind::sync_file && operation.path.starts_with(custody);
        return Fault{.kind = Fault::Kind::crash, .partial_bytes = operation.bytes};
      });
    }
    run_until_crash([this] { work(); });
    auto left = files_->after_process_death();
    stop_and_renew_sources(2);
    ASSERT_NO_FATAL_FAILURE(restart_on(std::move(left)));
    ASSERT_TRUE(ingestor_->blocked().empty());

    // The start. It flushes both logs whether or not it finds something to repair, and it flushes
    // the ledger before a custody record names a commit of it.
    const auto of_start = files_->operations().size();
    const auto ledger_flushed = first(OperationKind::sync_file, layout().ledger, 0, of_start);
    EXPECT_GE(ledger_flushed, 0) << "a start that did not flush the ledger";
    EXPECT_GE(first(OperationKind::sync_file, layout().custody, 0, of_start), 0)
        << "a start that did not flush the custody ledger";
    killed_at_custody_flush += *at_custody_flush ? 1U : 0U;
    const auto recovered = ingestor_->recovered().find(kTenantA);
    if (recovered != ingestor_->recovered().end() && recovered->second.acquisitions_recorded > 0) {
      ++completed_by_recovery;
      const auto named = first(OperationKind::append, layout().custody, 0, of_start);
      EXPECT_TRUE(ledger_flushed >= 0 && named >= 0 && ledger_flushed < named)
          << "a start named a commit in custody before it flushed the ledger";
    }

    // The answer. This process flushes both logs before it says what is held.
    const auto said = ingestor_->coverage(source_.submitter(), source_.stream(), source_.nonce());
    ASSERT_TRUE(said) << why(said);
    const auto of_hello = files_->operations().size();
    EXPECT_GE(first(OperationKind::sync_file, layout().ledger, of_start, of_hello), 0)
        << "an answer without a flush of the ledger before it";
    EXPECT_GE(first(OperationKind::sync_file, layout().custody, of_start, of_hello), 0)
        << "an answer without a flush of the custody ledger before it";

    // The answer has left, and the collector may delete what it names. Now the power fails.
    auto dark = files_->after_power_loss(0);
    stop_and_renew_sources(3);
    ASSERT_NO_FATAL_FAILURE(restart_on(std::move(dark)));
    ASSERT_TRUE(ingestor_->blocked().empty()) << "after the loss of power the tenant does not open";
    EXPECT_GE(ledger().coverage(source_.stream(), "col-1", source_.nonce()).value_or(0),
              said.value().value_or(0))
        << "an answer named something that a loss of power then took";
    const auto redone = ingestor_->recovered().find(kTenantA);
    EXPECT_FALSE(redone != ingestor_->recovered().end() && redone->second.acquisitions_recorded > 0)
        << "a custody record that the answer rested on was gone after the loss of power";
    if (HasFailure()) {
      return;
    }
  }
  EXPECT_GT(completed_by_recovery, 0U);
  EXPECT_GT(killed_at_custody_flush, 0U);
  RecordProperty("stops", static_cast<int>(operations));
  RecordProperty("completed_by_recovery", static_cast<int>(completed_by_recovery));
  RecordProperty("killed_at_custody_flush", static_cast<int>(killed_at_custody_flush));
}

// A tenant whose lock another program holds during the start is opened later. That opening must do
// what a start does: the program is stopped after each of its operations, started again while the
// lock is held, and opens the tenant afterwards, in turn by the next round of upkeep and by a
// HELLO. Then the power fails. Everything that was answered must be held, each time. (From the
// second independent check: no test noticed when a later opening left out the recovery.)
TEST_F(AnswerAfterAStopTest, ATenantThatIsOpenedLaterIsRecoveredAndFlushedAsAtAStart) {
  const auto operations = operations_of_work();
  std::size_t repaired = 0;
  for (std::size_t stop = 0; stop < operations; ++stop) {
    start_over();
    SCOPED_TRACE("operation " + std::to_string(stop));
    plan(stop, [](const Operation& operation) {
      return Fault{.kind = Fault::Kind::crash, .partial_bytes = operation.bytes};
    });
    run_until_crash([this] { work(); });
    auto left = files_->after_process_death();
    stop_and_renew_sources(2);
    files_ = std::move(left);
    ASSERT_NO_FATAL_FAILURE(open_vault());
    {
      const auto held = vault_->lock_tenant(kTenantA);
      ASSERT_TRUE(held);
      ASSERT_NO_FATAL_FAILURE(open_ingestor());
      ingestor_->store_for_many_tenants();
      ASSERT_TRUE(ingestor_->not_yet_opened().contains(kTenantA));
      EXPECT_FALSE(ingestor_->close_releases());
      ASSERT_TRUE(ingestor_->blocked().empty()) << "a held lock says nothing about the tenant";
    }

    if (stop % 2 == 0) {
      const auto from = files_->operations().size();
      const auto opened = ingestor_->close_releases();
      ASSERT_TRUE(opened) << why(opened);
      const auto to = files_->operations().size();
      EXPECT_GE(first(OperationKind::sync_file, layout().ledger, from, to), 0)
          << "a later opening that did not flush the ledger";
      EXPECT_GE(first(OperationKind::sync_file, layout().custody, from, to), 0)
          << "a later opening that did not flush the custody ledger";
    }
    const auto said = ingestor_->coverage(source_.submitter(), source_.stream(), source_.nonce());
    ASSERT_TRUE(said) << why(said);
    ASSERT_NO_FATAL_FAILURE(expect_everything_answered_is_held());
    repaired += ingestor_->recovered().contains(kTenantA) ? 1U : 0U;

    auto dark = files_->after_power_loss(0);
    stop_and_renew_sources(3);
    ASSERT_NO_FATAL_FAILURE(restart_on(std::move(dark)));
    ASSERT_TRUE(ingestor_->blocked().empty()) << "after the loss of power the tenant does not open";
    ASSERT_NO_FATAL_FAILURE(expect_everything_answered_is_held());
    EXPECT_GE(ledger().coverage(source_.stream(), "col-1", source_.nonce()).value_or(0),
              said.value().value_or(0))
        << "an answer named something that a loss of power then took";
    if (HasFailure()) {
      return;
    }
  }
  EXPECT_GT(repaired, 0U);
  RecordProperty("stops", static_cast<int>(operations));
  RecordProperty("repaired", static_cast<int>(repaired));
}

// The review's second probe. A tenant gets its first batch, so each of its logs gets its first
// segment: a new name in a directory. The program is stopped after each operation of that and
// started again. The collector sends the batch again and gets an answer. Then the power fails and
// nothing unflushed is kept, a directory's unflushed names included. The batch must be held. The
// review found that no test noticed when a log no longer flushed the directory of a segment that
// its process found and did not create (SegmentedLog::flush).
TEST_F(AnswerAfterAStopTest, AFirstBatchAnsweredAfterARestartSurvivesALossOfPower) {
  SimulatedSource other({.collector_id = "col-2", .source_id = "src-a", .key_label = "key-2"});
  other.produce(2);
  start_over();
  expect_accepted(other, other.batch(1, 2, 1));
  const auto operations = files_->operations().size();
  std::size_t answered = 0;
  for (std::size_t stop = 0; stop < operations; ++stop) {
    start_over();
    SCOPED_TRACE("operation " + std::to_string(stop));
    plan(stop, [](const Operation& operation) {
      return Fault{.kind = Fault::Kind::crash, .partial_bytes = operation.bytes};
    });
    run_until_crash([this, &other] {
      static_cast<void>(ingestor_->ingest(other.submitter(), other.batch(1, 2, 1)));
    });
    auto left = files_->after_process_death();
    stop_and_renew_sources(2);
    ASSERT_NO_FATAL_FAILURE(restart_on(std::move(left)));
    ASSERT_TRUE(ingestor_->blocked().empty());

    const auto outcome = ingestor_->ingest(other.submitter(), other.batch(1, 2, 1));
    ASSERT_TRUE(outcome) << why(outcome);
    ASSERT_NE(outcome.value().status, IngestStatus::refused) << outcome.value().reason;
    ++answered;

    // The answer has left, and the collector may delete the batch. Now the power fails.
    auto dark = files_->after_power_loss(0);
    stop_and_renew_sources(3);
    ASSERT_NO_FATAL_FAILURE(restart_on(std::move(dark)));
    ASSERT_TRUE(ingestor_->blocked().empty()) << "after the loss of power the tenant does not open";
    ASSERT_NE(ingestor_->store(testing::kTenantB), nullptr);
    EXPECT_EQ(ledger(testing::kTenantB).batches().size(), 1U)
        << "an answered batch that a loss of power then took";
    if (HasFailure()) {
      return;
    }
  }
  EXPECT_EQ(answered, operations);
  RecordProperty("stops", static_cast<int>(operations));
}

// The step that the review asked the crash matrix for. After each stop the program is started
// again, the collector sends everything again and then asks, as a HELLO does, what is held. Then
// the power fails and nothing unflushed is kept. Everything that was answered, by the stopped
// program or by the one after it, must be held.
void AnswerAfterAStopTest::expect_answers_after_a_resend_to_survive() {
  const auto operations = operations_of_work();
  std::size_t cases = 0;
  for (std::size_t stop = 0; stop < operations; ++stop) {
    start_over();
    SCOPED_TRACE("operation " + std::to_string(stop));
    plan(stop, [](const Operation& operation) {
      return Fault{.kind = Fault::Kind::crash, .partial_bytes = operation.bytes};
    });
    run_until_crash([this] { work(); });
    auto left = files_->after_process_death();
    if (!is_new_case(*left)) {
      continue;
    }
    ++cases;
    stop_and_renew_sources(2);
    ASSERT_NO_FATAL_FAILURE(restart_on(std::move(left)));
    ASSERT_NO_FATAL_FAILURE(expect_that_a_resend_completes_it());
    const auto said = ingestor_->coverage(source_.submitter(), source_.stream(), source_.nonce());
    ASSERT_TRUE(said) << why(said);
    EXPECT_EQ(said.value(), 10U);

    // Every answer has left. Now the power fails.
    auto dark = files_->after_power_loss(0);
    stop_and_renew_sources(3);
    ASSERT_NO_FATAL_FAILURE(restart_on(std::move(dark)));
    ASSERT_NO_FATAL_FAILURE(expect_everything_answered_is_held());
    EXPECT_EQ(ledger().batches().size(), 5U) << "a batch answered after the restart is gone";
    EXPECT_EQ(ledger().coverage(source_.stream(), "col-1", source_.nonce()), 10U);
    if (HasFailure()) {
      return;
    }
  }
  EXPECT_GT(cases, 0U);
  RecordProperty("stops", static_cast<int>(operations));
  RecordProperty("cases", static_cast<int>(cases));
}

TEST_F(AnswerAfterAStopTest, WhatWasAnsweredAfterARestartAndAResendSurvivesALossOfPower) {
  expect_answers_after_a_resend_to_survive();
}

// The same walk in a vault whose logs change their segment while the program works.
TEST_F(AnswerAfterAStopTest, WhatWasAnsweredAcrossAChangeOfSegmentSurvivesALossOfPower) {
  ASSERT_NO_FATAL_FAILURE(prepare_small_segments());
  start_over();
  const auto before = segments();
  work();
  EXPECT_GT(segments().ledger, before.ledger) << "the work does not change the ledger's segment";
  EXPECT_GT(segments().custody, before.custody) << "the work does not change custody's segment";
  expect_answers_after_a_resend_to_survive();
}

// Batch `number` of `more` on the state in base_, where `number` - 1 batches of it are held.
void AnswerAfterAStopTest::expect_a_batch_answered_after_a_stop_to_survive(SimulatedSource& more,
                                                                           std::uint32_t number) {
  const auto batch = [&more, number] { return more.batch(number, number, 100 + number); };
  start_over();
  const auto held_before = ledger().batches().size();
  const auto before = segments();
  expect_accepted(more, batch());
  const auto after = segments();
  EXPECT_TRUE(after.ledger > before.ledger || after.custody > before.custody);
  const auto operations = files_->operations().size();
  for (std::size_t stop = 0; stop < operations; ++stop) {
    start_over();
    SCOPED_TRACE("operation " + std::to_string(stop));
    plan(stop, [](const Operation& operation) {
      return Fault{.kind = Fault::Kind::crash, .partial_bytes = operation.bytes};
    });
    run_until_crash(
        [this, &more, &batch] { static_cast<void>(ingestor_->ingest(more.submitter(), batch())); });
    auto left = files_->after_process_death();
    stop_and_renew_sources(2);
    ASSERT_NO_FATAL_FAILURE(restart_on(std::move(left)));
    ASSERT_TRUE(ingestor_->blocked().empty());
    const auto outcome = ingestor_->ingest(more.submitter(), batch());
    ASSERT_TRUE(outcome) << why(outcome);
    ASSERT_NE(outcome.value().status, IngestStatus::refused) << outcome.value().reason;

    auto dark = files_->after_power_loss(0);
    stop_and_renew_sources(3);
    ASSERT_NO_FATAL_FAILURE(restart_on(std::move(dark)));
    ASSERT_TRUE(ingestor_->blocked().empty()) << "after the loss of power the tenant does not open";
    EXPECT_NE(ledger().batch(SimulatedSource::batch_id(100 + number)), nullptr)
        << "an answered batch that a loss of power then took";
    EXPECT_EQ(ledger().batches().size(), held_before + 1);
    if (HasFailure()) {
      return;
    }
  }
  RecordProperty("stops", static_cast<int>(operations));
}

// The second probe again, for a batch that begins a new segment: once of the evidence ledger and
// once of the custody ledger. The program is stopped after each operation of that batch and started
// again. The collector sends this one batch again and nothing after it, so that no later flush can
// hide a name that the answer needed. Then the power fails.
TEST_F(AnswerAfterAStopTest, ABatchThatBeginsANewSegmentSurvivesALossOfPowerAfterItsAnswer) {
  ASSERT_NO_FATAL_FAILURE(prepare_small_segments());
  SimulatedSource more({.epoch = 2, .nonce_digit = 'b'});
  more.produce(40);
  struct Turning {
    std::uint32_t number = 0;
    std::unique_ptr<MemoryFileSystem> before;
  };
  Turning in_ledger;
  Turning in_custody;
  for (std::uint32_t number = 1; number <= 40 && (in_ledger.number == 0 || in_custody.number == 0);
       ++number) {
    const auto left = files_->after_process_death();
    const auto before = segments();
    expect_accepted(more, more.batch(number, number, 100 + number));
    const auto after = segments();
    if (in_ledger.number == 0 && after.ledger > before.ledger) {
      in_ledger = {.number = number, .before = left->after_process_death()};
    }
    if (in_custody.number == 0 && after.custody > before.custody) {
      in_custody = {.number = number, .before = left->after_process_death()};
    }
  }
  ASSERT_GT(in_ledger.number, 0U) << "no batch began a new segment of the evidence ledger";
  ASSERT_GT(in_custody.number, 0U) << "no batch began a new segment of the custody ledger";
  {
    SCOPED_TRACE("a new segment of the evidence ledger");
    base_ = std::move(in_ledger.before);
    expect_a_batch_answered_after_a_stop_to_survive(more, in_ledger.number);
  }
  {
    SCOPED_TRACE("a new segment of the custody ledger");
    base_ = std::move(in_custody.before);
    expect_a_batch_answered_after_a_stop_to_survive(more, in_custody.number);
  }
}

}  // namespace
}  // namespace agentforge::forensics
