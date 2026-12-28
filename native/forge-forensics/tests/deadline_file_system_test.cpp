#include "agentforge/forensics/deadline_file_system.hpp"

#include <chrono>
#include <future>
#include <memory>
#include <string>
#include <thread>
#include <utility>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/forensics/access.hpp"
#include "agentforge/forensics/recovery.hpp"
#include "agentforge/forensics/tenant_store.hpp"
#include "support.hpp"
#include "vault_fixture.hpp"

namespace agentforge::forensics {
namespace {

using testing::MemoryFileSystem;
using testing::why;
using Clock = std::chrono::steady_clock;

constexpr std::chrono::milliseconds kUsualWait{5'000};

/// What a call that ended with this error is answered with.
template <typename T>
[[nodiscard]] evidence::access::AccessErrorCode code_of_call(const VaultResult<T>& result) {
  EXPECT_FALSE(result);
  if (result) {
    return evidence::access::AccessErrorCode::internal_error;
  }
  EXPECT_EQ(result.error().code, VaultErrorCode::lock_timeout) << result.error().detail;
  return refusal_of(result.error()).code;
}

class DeadlineFileSystemTest : public ::testing::Test {
 protected:
  void SetUp() override {
    auto memory = testing::new_file_system();
    memory_ = memory.get();
    files_ = std::make_unique<DeadlineFileSystem>(std::move(memory));
    auto file = files_->create_file("/lab/file");
    ASSERT_TRUE(file) << why(file);
    const std::string text = "content";
    ASSERT_TRUE(file.value()->append(evidence::as_bytes(text)));
    ASSERT_TRUE(file.value()->sync());
    auto lock = files_->create_file("/lab/lock");
    ASSERT_TRUE(lock) << why(lock);
  }
  /// Holds the lock from another thread, as another process would, until release() is called.
  void hold_lock() {
    holder_ = std::thread([this] {
      auto lock = memory_->lock("/lab/lock", std::chrono::milliseconds(0), "another process");
      EXPECT_TRUE(lock) << why(lock);
      held_.set_value();
      release_.get_future().wait();
    });
    held_.get_future().wait();
  }
  void release() {
    release_.set_value();
    holder_.join();
  }
  void TearDown() override {
    if (holder_.joinable()) {
      release();
    }
  }
  template <typename T>
  [[nodiscard]] static VaultErrorCode code_of(const VaultResult<T>& result) {
    EXPECT_FALSE(result);
    return result ? VaultErrorCode::internal_error : result.error().code;
  }

  MemoryFileSystem* memory_ = nullptr;
  std::unique_ptr<DeadlineFileSystem> files_;
  std::thread holder_;
  std::promise<void> held_;
  std::promise<void> release_;
};

TEST_F(DeadlineFileSystemTest, WithoutATimeItChangesNothing) {
  EXPECT_EQ(files_->sync_mode(), memory_->sync_mode());
  const auto status = files_->status("/lab/file");
  ASSERT_TRUE(status) << why(status);
  EXPECT_EQ(status.value().size, 7U);
  const auto listed = files_->list("/lab");
  ASSERT_TRUE(listed) << why(listed);
  EXPECT_EQ(listed.value().size(), 2U);
  const auto read = files_->read_range("/lab/file", 0, 100);
  ASSERT_TRUE(read) << why(read);
  EXPECT_EQ(read.value().size(), 7U);
  EXPECT_TRUE(files_->create_directory("/lab/directory"));
  EXPECT_TRUE(files_->sync_directory("/lab"));
  EXPECT_TRUE(files_->publish("/lab/file", "/lab/published"));
  EXPECT_TRUE(files_->seal("/lab/published"));
  EXPECT_TRUE(files_->resolve("/lab"));
  EXPECT_TRUE(files_->volume("/lab"));
  EXPECT_TRUE(files_->lock("/lab/lock", std::chrono::milliseconds(0), "a test"));
}

TEST_F(DeadlineFileSystemTest, AfterItsTimeNothingIsReadAndEverythingIsStillWritten) {
  files_->read_until(Clock::now() - std::chrono::milliseconds(1));

  EXPECT_EQ(code_of(files_->status("/lab/file")), VaultErrorCode::lock_timeout);
  EXPECT_EQ(code_of(files_->list("/lab")), VaultErrorCode::lock_timeout);
  EXPECT_EQ(code_of(files_->read_range("/lab/file", 0, 100)), VaultErrorCode::lock_timeout);
  // What a program began to write it finishes: the limit leaves no half-written record.
  auto file = files_->open_append("/lab/file");
  ASSERT_TRUE(file) << why(file);
  const std::string more = " and more";
  EXPECT_TRUE(file.value()->append(evidence::as_bytes(more)));
  EXPECT_TRUE(file.value()->sync());
  EXPECT_TRUE(files_->create_file("/lab/new"));
  EXPECT_TRUE(files_->sync_directory("/lab"));
  EXPECT_TRUE(files_->truncate_tail("/lab/file", 7));
  EXPECT_TRUE(files_->remove("/lab/new"));

  files_->read_until(Clock::now() + std::chrono::hours(1));
  EXPECT_TRUE(files_->status("/lab/file"));
  files_->read_until(std::nullopt);
  EXPECT_TRUE(files_->read_range("/lab/file", 0, 100));
}

TEST_F(DeadlineFileSystemTest, NoLockIsWaitedForPastTheTime) {
  hold_lock();
  files_->wait_for_locks_until(Clock::now() + std::chrono::milliseconds(150));

  const auto began = Clock::now();
  const auto refused = files_->lock("/lab/lock", kUsualWait, "a test");
  const auto waited = Clock::now() - began;

  EXPECT_EQ(code_of(refused), VaultErrorCode::lock_timeout);
  EXPECT_GE(waited, std::chrono::milliseconds(100));
  EXPECT_LT(waited, std::chrono::milliseconds(2'000)) << "it waited as if it had no limit";

  // After the time a lock is tried once, and not waited for at all.
  const auto again = Clock::now();
  EXPECT_FALSE(files_->lock("/lab/lock", kUsualWait, "a test"));
  EXPECT_LT(Clock::now() - again, std::chrono::milliseconds(1'000));
  release();
  EXPECT_TRUE(files_->lock("/lab/lock", kUsualWait, "a test")) << "a free lock is still given";
}

TEST_F(DeadlineFileSystemTest, ACallersShorterWaitStaysShorter) {
  hold_lock();
  files_->wait_for_locks_until(Clock::now() + std::chrono::hours(1));

  const auto began = Clock::now();
  EXPECT_FALSE(files_->lock("/lab/lock", std::chrono::milliseconds(50), "a test"));
  EXPECT_LT(Clock::now() - began, std::chrono::milliseconds(2'000));

  release();
}

TEST_F(DeadlineFileSystemTest, NoSingleLockIsWaitedForLongerThanTheLongestWait) {
  hold_lock();
  files_->wait_for_locks_until(Clock::now() + std::chrono::hours(1));
  files_->wait_for_a_lock_at_most(std::chrono::milliseconds(150));

  const auto began = Clock::now();
  EXPECT_EQ(code_of(files_->lock("/lab/lock", kUsualWait, "a test")), VaultErrorCode::lock_timeout);
  const auto waited = Clock::now() - began;

  EXPECT_GE(waited, std::chrono::milliseconds(100));
  EXPECT_LT(waited, std::chrono::milliseconds(2'000)) << "it waited as if it had no longest wait";
  // The end of the call still counts when it comes first.
  files_->wait_for_locks_until(Clock::now());
  files_->wait_for_a_lock_at_most(std::chrono::hours(1));
  const auto again = Clock::now();
  EXPECT_FALSE(files_->lock("/lab/lock", kUsualWait, "a test"));
  EXPECT_LT(Clock::now() - again, std::chrono::milliseconds(1'000));
  release();
}

TEST_F(DeadlineFileSystemTest, ALockThatComesFreeInTimeIsTaken) {
  hold_lock();
  files_->wait_for_locks_until(Clock::now() + std::chrono::seconds(5));
  std::thread releases([this] {
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    release();
  });

  EXPECT_TRUE(files_->lock("/lab/lock", kUsualWait, "a test"));

  releases.join();
}

/// A vault that is opened through the limit, as `forge-evidence access` opens it.
class CallLimitTest : public testing::VaultFixture {};

// The time limit of a call covers the reading of the logs when the vault is opened. A vault that
// could not be read in time is busy: it is not reported as damaged, and nothing was written.
TEST_F(CallLimitTest, AVaultThatCannotBeOpenedInTimeIsBusyAndNotBroken) {
  testing::SimulatedSource source;
  source.produce(3);
  expect_accepted(source, source.batch(1, 3, 1));
  const std::string tenant(testing::kTenantA);
  ingestor_.reset();
  vault_.reset();
  const auto* memory = files_.get();
  DeadlineFileSystem limited(std::move(files_));
  {
    auto in_time = recover_vault(limited, testing::kRoot, sources_->get(), testing::test_tool());
    ASSERT_TRUE(in_time) << why(in_time);
    ASSERT_TRUE(TenantStore::open(*in_time.value().vault, tenant));
  }
  const auto before = memory->fingerprint();

  limited.read_until(Clock::now() - std::chrono::milliseconds(1));
  const auto late = recover_vault(limited, testing::kRoot, sources_->get(), testing::test_tool());
  EXPECT_EQ(code_of_call(late), evidence::access::AccessErrorCode::lock_timeout);

  // The vault is open and the tenant's logs are not read yet when the time is over.
  limited.read_until(std::nullopt);
  auto opened = recover_vault(limited, testing::kRoot, sources_->get(), testing::test_tool());
  ASSERT_TRUE(opened) << why(opened);
  limited.read_until(Clock::now() - std::chrono::milliseconds(1));
  const auto store = TenantStore::open(*opened.value().vault, tenant);
  EXPECT_EQ(code_of_call(store), evidence::access::AccessErrorCode::lock_timeout);
  // A log that could not be read is not read on. So recovery gets a vault of its own, as every call
  // of the command does.
  limited.read_until(std::nullopt);
  opened = recover_vault(limited, testing::kRoot, sources_->get(), testing::test_tool());
  ASSERT_TRUE(opened) << why(opened);
  limited.read_until(Clock::now() - std::chrono::milliseconds(1));
  const auto recovered = recover_tenant(*opened.value().vault, tenant);
  EXPECT_EQ(code_of_call(recovered), evidence::access::AccessErrorCode::lock_timeout);

  limited.read_until(std::nullopt);
  EXPECT_EQ(memory->fingerprint(), before) << "nothing was written";
  auto again = recover_vault(limited, testing::kRoot, sources_->get(), testing::test_tool());
  ASSERT_TRUE(again) << why(again);
  EXPECT_TRUE(TenantStore::open(*again.value().vault, tenant)) << "and every lock is free";
}

}  // namespace
}  // namespace agentforge::forensics
