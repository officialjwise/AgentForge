#include <algorithm>
#include <array>
#include <cerrno>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <memory>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/verification.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/forensics/memory_file_system.hpp"
#include "agentforge/forensics/recovery.hpp"
#include "agentforge/forensics/vault.hpp"
#include "agentforge/forensics/verification.hpp"
#include "simulated_source.hpp"
#include "support.hpp"
#include "temporary_directory.hpp"

// The matrix of recovery_test.cpp once more with real processes and real files: a child process
// takes batches in and ends with _exit() at one operation, at every operation in turn. The parent
// starts again on what it left. This shows what the death of a process does. A loss of power is
// something else, and nothing here says anything about it.
namespace agentforge::forensics {
namespace {

namespace fs = std::filesystem;
using testing::because;
using testing::kTenantA;
using testing::OperationKind;
using testing::SimulatedSource;
using testing::TemporaryDirectory;
using testing::TestSources;
using testing::why;

constexpr int kFinished = 0;
constexpr int kStopped = 9;
constexpr int kBroken = 3;

/// Ends the process at one operation, after telling the parent which one it was.
class Stopper {
 public:
  Stopper(std::size_t stop_at, int pipe) : stop_at_(stop_at), pipe_(pipe) {}

  void tell(const std::string& line) const {
    const auto text = line + "\n";
    if (::write(pipe_, text.data(), text.size()) != static_cast<ssize_t>(text.size())) {
      ::_exit(kBroken);
    }
  }
  /// Opening the vault is not counted: recovery_test.cpp stops recovery itself.
  void start_counting() { counting_ = true; }
  [[nodiscard]] bool is_now() { return counting_ && operations_++ == stop_at_; }
  [[noreturn]] void stop(OperationKind kind, const std::string& path) const {
    tell("stopped " + std::string(to_string(kind)) + " " + area_of(path));
    ::_exit(kStopped);
  }

 private:
  /// The directory of the tenant that the file is in.
  [[nodiscard]] static std::string area_of(const std::string& path) {
    for (const std::string_view area :
         {"ledger", "custody", "rejections", "acquired", "derived", "quarantine", "anchors"}) {
      if (path.find("/" + std::string(area)) != std::string::npos) {
        return std::string(area);
      }
    }
    return "other";
  }

  std::size_t stop_at_;
  int pipe_;
  bool counting_ = false;
  std::size_t operations_ = 0;
};

class StoppingFile final : public AppendFile {
 public:
  StoppingFile(std::unique_ptr<AppendFile> file, std::string path, Stopper& stopper)
      : file_(std::move(file)), path_(std::move(path)), stopper_(&stopper) {}

  /// The process dies in the middle of the write: half of the bytes are in the file.
  [[nodiscard]] VaultResult<void> append(ByteView data) override {
    if (stopper_->is_now()) {
      static_cast<void>(file_->append(data.first(data.size() / 2)));
      stopper_->stop(OperationKind::append, path_);
    }
    return file_->append(data);
  }
  [[nodiscard]] VaultResult<void> sync() override {
    if (stopper_->is_now()) {
      stopper_->stop(OperationKind::sync_file, path_);
    }
    return file_->sync();
  }
  [[nodiscard]] VaultResult<FileStatus> status() override { return file_->status(); }

 private:
  std::unique_ptr<AppendFile> file_;
  std::string path_;
  Stopper* stopper_;
};

/// The real file system, up to the operation where the process ends.
class StoppingFileSystem final : public VaultFileSystem {
 public:
  explicit StoppingFileSystem(Stopper& stopper) : stopper_(&stopper) {}

  [[nodiscard]] SyncMode sync_mode() const noexcept override { return files_->sync_mode(); }
  [[nodiscard]] VaultResult<FileStatus> status(const std::string& path) override {
    return files_->status(path);
  }
  [[nodiscard]] VaultResult<void> create_directory(const std::string& path) override {
    check(OperationKind::create_directory, path);
    return files_->create_directory(path);
  }
  [[nodiscard]] VaultResult<std::vector<std::string>> list(const std::string& path) override {
    return files_->list(path);
  }
  [[nodiscard]] VaultResult<std::unique_ptr<AppendFile>> create_file(
      const std::string& path) override {
    check(OperationKind::create_file, path);
    return watched(files_->create_file(path), path);
  }
  [[nodiscard]] VaultResult<std::unique_ptr<AppendFile>> open_append(
      const std::string& path) override {
    return watched(files_->open_append(path), path);
  }
  [[nodiscard]] VaultResult<Bytes> read_range(const std::string& path, std::uint64_t offset,
                                              std::size_t max_bytes) override {
    return files_->read_range(path, offset, max_bytes);
  }
  [[nodiscard]] VaultResult<void> publish(const std::string& from, const std::string& to) override {
    check(OperationKind::publish, to);
    return files_->publish(from, to);
  }
  [[nodiscard]] VaultResult<void> seal(const std::string& path) override {
    check(OperationKind::seal, path);
    return files_->seal(path);
  }
  [[nodiscard]] VaultResult<void> truncate_tail(const std::string& path,
                                                std::uint64_t size) override {
    check(OperationKind::truncate_tail, path);
    return files_->truncate_tail(path, size);
  }
  [[nodiscard]] VaultResult<void> remove(const std::string& path) override {
    check(OperationKind::remove, path);
    return files_->remove(path);
  }
  [[nodiscard]] VaultResult<void> sync_directory(const std::string& path) override {
    check(OperationKind::sync_directory, path);
    return files_->sync_directory(path);
  }
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock(const std::string& path,
                                                            std::chrono::milliseconds timeout,
                                                            std::string_view holder) override {
    return files_->lock(path, timeout, holder);
  }
  [[nodiscard]] VaultResult<VolumeInfo> volume(const std::string& path) override {
    return files_->volume(path);
  }
  [[nodiscard]] VaultResult<std::string> resolve(const std::string& path) override {
    return files_->resolve(path);
  }

 private:
  void check(OperationKind kind, const std::string& path) {
    if (stopper_->is_now()) {
      stopper_->stop(kind, path);
    }
  }
  [[nodiscard]] VaultResult<std::unique_ptr<AppendFile>> watched(
      VaultResult<std::unique_ptr<AppendFile>> opened, const std::string& path) {
    if (!opened) {
      return opened;
    }
    return VaultResult<std::unique_ptr<AppendFile>>::success(
        std::make_unique<StoppingFile>(std::move(opened).value(), path, *stopper_));
  }

  // After the death of a process alone, what was written is there with or without a flush.
  std::unique_ptr<VaultFileSystem> files_ = make_posix_file_system(SyncMode::process_crash_only);
  Stopper* stopper_;
};

class ProcessDeathTest : public ::testing::Test {
 protected:
  /// What the parent heard of one child.
  struct Heard {
    int exit_status = -1;
    /// Batch number, position of the commit and first evidence ID, as they were answered.
    std::vector<std::array<std::string, 3>> answers;
    std::string stopped_at;
  };
  struct Opened {
    std::unique_ptr<TestSources> sources;
    std::unique_ptr<VaultFileSystem> files;
    std::unique_ptr<Vault> vault;
    std::unique_ptr<Ingestor> ingestor;
  };
  struct Sent {
    std::uint32_t number = 0;
    SequenceRange range;
  };

  void SetUp() override {
    source_.produce(8);
    foreign_.produce(1);
    ASSERT_TRUE(fs::create_directory(now()));
    fs::permissions(now(), fs::perms::owner_all);
    TestSources sources("run 0");
    const auto files = make_posix_file_system(SyncMode::process_crash_only);
    auto request = testing::init_request();
    request.root = vault_root();
    request.config.keystore_directory = now() + "/keys";
    request.config.anchor_directory = now() + "/anchors";
    request.config.sync_mode = SyncMode::process_crash_only;
    const auto made = init_vault(*files, std::move(request), sources.get());
    ASSERT_TRUE(made) << why(made);
    auto opened = open(1);
    ASSERT_NE(opened.vault, nullptr);
    const auto enrolled =
        enroll_collector(*opened.vault, testing::enrollment_request(kTenantA, "col-1", "key-1"),
                         opened.vault->tool_user(), because("a test"));
    ASSERT_TRUE(enrolled) << why(enrolled);
    opened = {};
    fs::copy(now(), before(), fs::copy_options::recursive);
  }

  [[nodiscard]] std::string now() const { return directory_.at("now"); }
  [[nodiscard]] std::string before() const { return directory_.at("before"); }
  [[nodiscard]] std::string vault_root() const { return now() + "/vault"; }

  /// Opens the vault as every program that writes does. Each run has its own identifiers.
  [[nodiscard]] Opened open(std::uint32_t run,
                            std::unique_ptr<VaultFileSystem> files =
                                make_posix_file_system(SyncMode::process_crash_only)) const {
    Opened opened;
    opened.sources = std::make_unique<TestSources>("run " + std::to_string(run));
    opened.sources->advance(std::int64_t{run} * 60);
    for (std::uint32_t used = 0; used < run * 1'000; ++used) {
      static_cast<void>(opened.sources->ids.next());
    }
    opened.files = std::move(files);
    auto recovered =
        recover_vault(*opened.files, vault_root(), opened.sources->get(), testing::test_tool());
    EXPECT_TRUE(recovered) << why(recovered);
    if (!recovered) {
      return opened;
    }
    opened.vault = std::move(recovered.value().vault);
    auto ingestor = Ingestor::open(*opened.vault);
    EXPECT_TRUE(ingestor) << why(ingestor);
    if (ingestor) {
      opened.ingestor = std::move(ingestor).value();
    }
    return opened;
  }

  /// The life of the child. It never returns to the test program.
  [[noreturn]] void live(std::size_t stop_at, int pipe) const {
    Stopper stopper(stop_at, pipe);
    const auto opened = open(2, std::make_unique<StoppingFileSystem>(stopper));
    if (opened.ingestor == nullptr || !opened.ingestor->blocked().empty()) {
      ::_exit(kBroken);
    }
    stopper.start_counting();
    for (const auto& sent : kSent) {
      const auto outcome = opened.ingestor->ingest(source_.submitter(), batch(sent));
      if (!outcome || outcome.value().status != IngestStatus::accepted) {
        ::_exit(kBroken);
      }
      stopper.tell("answered " + std::to_string(sent.number) + " " +
                   std::to_string(outcome.value().ledger_position) + " " +
                   outcome.value().first_evidence_id);
    }
    const auto refused = opened.ingestor->ingest(foreign_.submitter(), foreign_.batch(1, 1, 7));
    if (!refused || refused.value().status != IngestStatus::refused ||
        !opened.ingestor->checkpoint(true)) {
      ::_exit(kBroken);
    }
    ::_exit(kFinished);
  }
  [[nodiscard]] Submission batch(const Sent& sent) const {
    return source_.batch(sent.range.first, sent.range.last, sent.number);
  }

  /// Runs a child on a fresh copy of the prepared vault until it ends.
  void run_child(std::size_t stop_at, Heard& heard) const {
    fs::remove_all(now());
    fs::copy(before(), now(), fs::copy_options::recursive);
    std::array<int, 2> ends{};
    ASSERT_EQ(::pipe(ends.data()), 0);
    const pid_t child = ::fork();
    ASSERT_GE(child, 0);
    if (child == 0) {
      ::close(ends[0]);
      live(stop_at, ends[1]);
    }
    ::close(ends[1]);
    std::string text;
    std::array<char, 512> buffer{};
    ssize_t count = 0;
    while ((count = ::read(ends[0], buffer.data(), buffer.size())) > 0) {
      text.append(buffer.data(), static_cast<std::size_t>(count));
    }
    ::close(ends[0]);
    int status = 0;
    pid_t ended = 0;
    while ((ended = ::waitpid(child, &status, 0)) < 0 && errno == EINTR) {
    }
    ASSERT_EQ(ended, child);
    ASSERT_TRUE(WIFEXITED(status)) << "the child was ended by a signal";
    heard.exit_status = WEXITSTATUS(status);
    std::istringstream lines(text);
    std::string word;
    while (lines >> word) {
      if (word == "answered") {
        auto& answer = heard.answers.emplace_back();
        lines >> answer[0] >> answer[1] >> answer[2];
      } else {
        std::string area;
        lines >> word >> area;
        heard.stopped_at = word.append(" ").append(area);
      }
    }
  }

  /// Everything that was answered is there once and unchanged, and every log verifies.
  static void expect_answers_are_held(const Heard& heard, const Opened& opened) {
    ASSERT_NE(opened.ingestor, nullptr);
    ASSERT_TRUE(opened.ingestor->blocked().empty())
        << opened.ingestor->blocked().begin()->second.detail;
    auto& store = *opened.ingestor->store(kTenantA);
    const auto& state = store.ledger().state();
    for (const auto& [number, position, evidence_id] : heard.answers) {
      const auto id = SimulatedSource::batch_id(static_cast<std::uint32_t>(std::stoul(number)));
      const auto* held = state.batch(id);
      ASSERT_NE(held, nullptr) << "the answered batch " << number << " is gone";
      EXPECT_EQ(std::to_string(held->commit_position), position);
      EXPECT_EQ(held->first_evidence_id, evidence_id);
    }
    EXPECT_GE(state.batches().size(), heard.answers.size());
    EXPECT_FALSE(state.unfinished().has_value());
    EXPECT_EQ(store.custody().state().acquired_commits().size(), state.batches().size());
  }
  /// The collector did not get every answer, so it sends all of it again.
  void expect_that_a_resend_completes_it(const Heard& heard, const Opened& opened) const {
    for (const auto& sent : kSent) {
      const auto outcome = opened.ingestor->ingest(source_.submitter(), batch(sent));
      ASSERT_TRUE(outcome) << why(outcome);
      const auto answered = std::ranges::find(heard.answers, std::to_string(sent.number),
                                              [](const auto& answer) { return answer[0]; });
      if (answered == heard.answers.end()) {
        EXPECT_NE(outcome.value().status, IngestStatus::refused) << outcome.value().reason;
      } else {
        EXPECT_EQ(outcome.value().status, IngestStatus::duplicate);
        EXPECT_EQ(std::to_string(outcome.value().ledger_position), (*answered)[1]);
      }
    }
    auto& store = *opened.ingestor->store(kTenantA);
    EXPECT_EQ(store.ledger().state().batches().size(), kSent.size());
    for (const auto& sent : kSent) {
      const auto* held = store.ledger().state().batch(SimulatedSource::batch_id(sent.number));
      ASSERT_NE(held, nullptr);
      const auto original = store.acquired().get(held->acquired.hash, held->acquired.bytes);
      ASSERT_TRUE(original) << why(original);
      const auto submitted = batch(sent).received;
      EXPECT_TRUE(std::ranges::equal(original.value(), evidence::as_bytes(submitted)))
          << "not the bytes that were sent";
    }
    ASSERT_TRUE(opened.ingestor->checkpoint(true));
  }

  static constexpr std::array kSent{Sent{.number = 1, .range = {1, 2}},
                                    Sent{.number = 2, .range = {5, 6}},
                                    Sent{.number = 3, .range = {3, 4}}};
  TemporaryDirectory directory_;
  SimulatedSource source_;
  SimulatedSource foreign_{{.collector_id = "col-9", .source_id = "src-a"}};
};

TEST_F(ProcessDeathTest, NothingAnsweredIsLostAndAResendCompletesTheRest) {
  std::set<std::string> stopped_at;
  std::set<std::size_t> answers_before_the_stop;
  std::size_t repaired = 0;
  std::size_t stop = 0;
  for (bool finished = false; !finished; ++stop) {
    ASSERT_LT(stop, 1'000U);
    SCOPED_TRACE("operation " + std::to_string(stop));
    Heard heard;
    ASSERT_NO_FATAL_FAILURE(run_child(stop, heard));
    finished = heard.exit_status == kFinished;
    ASSERT_TRUE(finished || heard.exit_status == kStopped) << heard.exit_status;
    stopped_at.insert(heard.stopped_at);
    answers_before_the_stop.insert(heard.answers.size());

    auto opened = open(3);
    ASSERT_NO_FATAL_FAILURE(expect_answers_are_held(heard, opened));
    repaired += opened.ingestor->recovered().empty() ? 0U : 1U;
    ASSERT_NO_FATAL_FAILURE(expect_that_a_resend_completes_it(heard, opened));
    opened = {};
    // The next start finds nothing to repair, and every entry and object verifies.
    opened = open(4);
    ASSERT_NE(opened.ingestor, nullptr);
    EXPECT_TRUE(opened.ingestor->recovered().empty());
    const auto verified =
        verify_tenant(*opened.vault, std::string(kTenantA), VerificationScope::logs_and_objects,
                      opened.vault->tool_user());
    ASSERT_TRUE(verified) << why(verified);
    EXPECT_EQ(verified.value().verdict, evidence::Verdict::pass) << verified.value().report;
    if (HasFailure()) {
      return;
    }
  }
  EXPECT_GT(repaired, 0U);
  EXPECT_EQ(answers_before_the_stop, (std::set<std::size_t>{0, 1, 2, 3}));
  // The points that the phase prompt names, and the ones of a refusal and a checkpoint.
  for (const std::string point :
       {"append acquired", "sync_file acquired", "publish acquired", "sync_directory acquired",
        "append derived", "sync_file derived", "append ledger", "sync_file ledger",
        "append custody", "sync_file custody", "append rejections", "publish anchors"}) {
    EXPECT_TRUE(stopped_at.contains(point)) << point;
  }
  RecordProperty("stops", static_cast<int>(stop - 1));
}

}  // namespace
}  // namespace agentforge::forensics
