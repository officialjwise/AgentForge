#include "agentforge/sensor/signing/batch_signer.hpp"

#include <algorithm>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/chain.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/testing.hpp"
#include "memory_file_system.hpp"

namespace agentforge::sensor::signing {
namespace {

using evidence::ReasonCode;
using evidence::VerificationStatus;
using evidence::testing::DeterministicRandom;
using evidence::testing::SequentialIdGenerator;
using evidence::testing::utc;

constexpr std::string_view kBootId = "00000000-0000-4000-8000-000000000001";

/// A batch as its reader sees it.
struct ReadBatch {
  evidence::SignedManifest manifest;
  std::vector<evidence::SourceRecord> records;
};
[[nodiscard]] ReadBatch read(const SignedBatch& batch) {
  ReadBatch found;
  std::string_view rest = batch.document;
  bool first = true;
  while (!rest.empty()) {
    const auto end = rest.find('\n');
    const auto line = evidence::parse_json(rest.substr(0, end));
    EXPECT_TRUE(line);
    if (first) {
      found.manifest =
          evidence::decode_signed_manifest(*line.value().find("signed_manifest")).value();
    } else {
      found.records.push_back(evidence::decode_source_record(line.value()).value());
    }
    first = false;
    rest.remove_prefix(end + 1);
  }
  return found;
}

class BatchSignerTest : public ::testing::Test {
 protected:
  void SetUp() override {
    ASSERT_TRUE(store_.create_key(random_, utc("2026-03-01T12:00:00Z")));
    open();
  }
  /// As a new process would.
  void open() {
    signer_.reset();  // The old process is gone, and its lock with it.
    auto signer = BatchSigner::open(store_,
                                    {.collector_id = "col-1",
                                     .source_id = "col-1",
                                     .source_type = "synthetic_fixture",
                                     .collector_version = "0.1.0",
                                     .collector_binary_digest = std::nullopt,
                                     .config_version = "test-config-1"},
                                    random_, ids_);
    ASSERT_TRUE(signer) << signer.error().message;
    signer_ = std::move(signer).value();
  }
  [[nodiscard]] Result<void> begin(std::uint64_t epoch) {
    return signer_->begin({.boot_id = std::string(kBootId),
                           .stream_epoch = epoch,
                           .stream_nonce = std::string(32, 'a')});
  }
  [[nodiscard]] static std::vector<EventToSign> events(std::uint64_t first, std::uint64_t last) {
    std::vector<EventToSign> made;
    for (auto sequence = first; sequence <= last; ++sequence) {
      made.push_back({.sequence = sequence,
                      .event_type = "sensor.process",
                      .event = evidence::JsonValue::object({{"note", "the same every time"}})});
    }
    return made;
  }
  void expect_signed(std::uint64_t first, std::uint64_t last) {
    auto batch = signer_->sign(events(first, last));
    ASSERT_TRUE(batch) << batch.error().message;
    EXPECT_EQ(batch.value().first_sequence, first);
    EXPECT_EQ(batch.value().last_sequence, last);
    batches_.push_back(read(batch.value()));
  }
  /// What a verifier says about all of it.
  [[nodiscard]] evidence::StreamVerification verified() const {
    std::vector<evidence::SignedManifest> manifests;
    std::vector<evidence::SourceRecord> records;
    for (const auto& batch : batches_) {
      manifests.push_back(batch.manifest);
      records.insert(records.end(), batch.records.begin(), batch.records.end());
    }
    return evidence::verify_streams(records, manifests, {}, {}, true).value();
  }
  [[nodiscard]] static std::size_t count(const evidence::StreamVerification& result,
                                         ReasonCode reason) {
    return static_cast<std::size_t>(
        std::ranges::count(result.items, reason, &evidence::VerificationItem::reason));
  }
  static void expect_no_failure(const evidence::StreamVerification& result) {
    for (const auto& item : result.items) {
      EXPECT_NE(item.status, VerificationStatus::failed)
          << item.subject << " " << item.check << " " << item.detail;
    }
  }

  spool::testing::MemoryFileSystem files_;
  SigningStore store_{"/state", files_};
  DeterministicRandom random_{"signer"};
  SequentialIdGenerator ids_;
  std::unique_ptr<BatchSigner> signer_;
  std::vector<ReadBatch> batches_;
};

TEST_F(BatchSignerTest, EveryBatchIsSignedAndChained) {
  ASSERT_TRUE(begin(1));
  expect_signed(1, 3);
  expect_signed(4, 4);
  expect_signed(5, 9);
  evidence::KeyRegistry trust;
  const auto raw = evidence::from_base64url(signer_->key().public_key).value();
  ASSERT_TRUE(trust.add(evidence::make_key_record(evidence::Ed25519PublicKey::from_raw(raw).value(),
                                                  evidence::KeyPurpose::batch_signing,
                                                  evidence::KeyOwnerType::collector, "col-1",
                                                  utc("2026-01-01T00:00:00Z"), std::nullopt, false)
                            .value()));
  for (const auto& batch : batches_) {
    const auto items = evidence::verify_batch(batch.manifest, batch.records, {}, trust, {}).value();
    EXPECT_EQ(items.size(), 3U);
    for (const auto& item : items) {
      EXPECT_EQ(item.status, VerificationStatus::verified) << item.check << " " << item.detail;
    }
    EXPECT_EQ(batch.manifest.manifest.collector_version, "0.1.0");
  }
  const auto result = verified();
  expect_no_failure(result);
  EXPECT_EQ(count(result, ReasonCode::first_epoch_declared), 1U);
  EXPECT_EQ(count(result, ReasonCode::sequence_gap_undeclared), 0U);
}

TEST_F(BatchSignerTest, EqualEventsHaveDifferentHashes) {
  ASSERT_TRUE(begin(1));
  expect_signed(1, 2);
  EXPECT_NE(batches_[0].records[0].salt, batches_[0].records[1].salt);
}

TEST_F(BatchSignerTest, ANewRunNamesTheEndOfTheLastOne) {
  ASSERT_TRUE(begin(1));
  expect_signed(1, 3);
  expect_signed(4, 6);
  open();
  ASSERT_TRUE(begin(2));
  expect_signed(1, 2);
  const auto result = verified();
  expect_no_failure(result);
  EXPECT_EQ(count(result, ReasonCode::epoch_link_verified), 1U);
}

TEST_F(BatchSignerTest, ARotatedKeySignsTheSameChain) {
  ASSERT_TRUE(begin(1));
  expect_signed(1, 3);
  signer_.reset();
  ASSERT_TRUE(store_.rotate_key(random_, utc("2026-04-01T00:00:00Z")));
  open();
  ASSERT_TRUE(begin(2));
  expect_signed(1, 2);
  EXPECT_NE(batches_[0].manifest.manifest.key_id, batches_[1].manifest.manifest.key_id);
  EXPECT_EQ(count(verified(), ReasonCode::epoch_link_verified), 1U);
}

/// It never says "first epoch" when it does not know that.
TEST_F(BatchSignerTest, ALostStateIsSaidToBeLost) {
  ASSERT_TRUE(begin(1));
  expect_signed(1, 3);
  ASSERT_TRUE(files_.remove("/state/batch-signing.chain"));
  open();
  ASSERT_TRUE(begin(2));
  expect_signed(1, 2);
  EXPECT_EQ(batches_[1].manifest.manifest.previous_epoch_reason, "source_state_lost");
  const auto result = verified();
  expect_no_failure(result);
  EXPECT_EQ(count(result, ReasonCode::epoch_link_missing), 1U);
}

TEST_F(BatchSignerTest, AnEpochIsUsedOnlyOnce) {
  ASSERT_TRUE(begin(4));
  expect_signed(1, 1);
  EXPECT_FALSE(begin(4));
  EXPECT_FALSE(begin(3));
  EXPECT_FALSE(begin(0));
  open();
  EXPECT_FALSE(begin(4));
  EXPECT_TRUE(begin(5));
}

TEST_F(BatchSignerTest, NumbersOnlyGoUp) {
  ASSERT_TRUE(begin(1));
  EXPECT_FALSE(signer_->sign({}));
  expect_signed(1, 3);
  EXPECT_FALSE(signer_->sign(events(3, 4)));
  expect_signed(7, 8);  // Numbers that were lost before the signer leave a gap.
  const auto result = verified();
  expect_no_failure(result);
  EXPECT_GE(count(result, ReasonCode::sequence_gap_undeclared), 1U);
}

/// Whatever fails while a batch is signed, the next one continues where the last good one ended.
TEST_F(BatchSignerTest, AFailureLeavesTheChainWhereItWas) {
  ASSERT_TRUE(begin(1));
  const auto start = files_.mutating_operations();
  expect_signed(1, 3);
  const auto operations = files_.mutating_operations() - start;
  ASSERT_GE(operations, 4U);
  for (std::size_t step = 0; step < operations; ++step) {
    files_.fail_from(files_.mutating_operations() + step);
    EXPECT_FALSE(signer_->sign(events(4, 5))) << step;
    files_.stop_failing();
  }
  expect_signed(4, 5);
  const auto result = verified();
  expect_no_failure(result);
  EXPECT_EQ(count(result, ReasonCode::sequence_gap_undeclared), 0U);
}

/// The batch was signed, its end is durable, and then the process died before anybody got it.
TEST_F(BatchSignerTest, ABatchThatDiedWithItsProcessIsMissingAndNotDenied) {
  ASSERT_TRUE(begin(1));
  expect_signed(1, 3);
  ASSERT_TRUE(signer_->sign(events(4, 6)));  // Nobody keeps it.
  open();
  ASSERT_TRUE(begin(2));
  expect_signed(1, 2);
  const auto result = verified();
  expect_no_failure(result);
  EXPECT_EQ(count(result, ReasonCode::sequence_gap_undeclared), 1U);
}

TEST_F(BatchSignerTest, WithoutAKeyNothingOpens) {
  signer_.reset();
  ASSERT_TRUE(files_.remove("/state/batch-signing.key"));
  EXPECT_FALSE(BatchSigner::open(store_, {}, random_, ids_));
}

/// The key file is lost or damaged and the operator makes a new one. The source still has a past,
/// and a first epoch that is not the first would look like tampering with honest evidence.
TEST_F(BatchSignerTest, ANewKeyAfterALostOneGoesOnWithTheChain) {
  ASSERT_TRUE(begin(1));
  expect_signed(1, 3);
  signer_.reset();
  ASSERT_TRUE(files_.remove("/state/batch-signing.key"));
  ASSERT_TRUE(store_.create_key(random_, utc("2026-04-01T00:00:00Z")));
  open();
  ASSERT_TRUE(begin(2));
  expect_signed(1, 2);
  EXPECT_NE(batches_[0].manifest.manifest.key_id, batches_[1].manifest.manifest.key_id);
  const auto result = verified();
  expect_no_failure(result);
  EXPECT_EQ(count(result, ReasonCode::epoch_link_verified), 1U);
}

/// The chain is damaged too, or the whole directory is gone and the operator says so.
TEST_F(BatchSignerTest, ANewKeyNeverMakesALostPastAFirstEpoch) {
  ASSERT_TRUE(begin(1));
  expect_signed(1, 3);
  signer_.reset();
  ASSERT_TRUE(files_.remove("/state/batch-signing.key"));
  files_.overwrite("/state/batch-signing.chain", {'{'});
  ASSERT_TRUE(store_.create_key(random_, utc("2026-04-01T00:00:00Z")));
  open();
  ASSERT_TRUE(begin(2));
  expect_signed(1, 1);
  EXPECT_EQ(batches_.back().manifest.manifest.previous_epoch_reason, "source_state_lost");

  signer_.reset();
  for (const auto* name : {"key", "chain", "lock"}) {
    ASSERT_TRUE(files_.remove("/state/batch-signing." + std::string(name)));
  }
  ASSERT_TRUE(store_.create_key(random_, utc("2026-05-01T00:00:00Z"), SourceHistory::lost));
  open();
  ASSERT_TRUE(begin(3));
  expect_signed(1, 1);
  EXPECT_EQ(batches_.back().manifest.manifest.previous_epoch_reason, "source_state_lost");
  expect_no_failure(verified());
}

/// A signer has its key in memory. A rotation under it would change nothing for it.
TEST_F(BatchSignerTest, NothingChangesTheKeyUnderARunningSigner) {
  const auto expect_locked = [](const auto& result) {
    ASSERT_FALSE(result);
    EXPECT_EQ(result.error().code, ErrorCode::invalid_state);
    EXPECT_NE(result.error().message.find("stop it first"), std::string::npos)
        << result.error().message;
  };
  const auto key_id = signer_->key().key_id;
  SigningStore other("/state", files_);
  expect_locked(other.rotate_key(random_, utc("2026-04-01T00:00:00Z")));
  expect_locked(BatchSigner::open(other, {}, random_, ids_));
  // Also when somebody took the key away.
  ASSERT_TRUE(files_.remove("/state/batch-signing.key"));
  expect_locked(other.create_key(random_, utc("2026-04-01T00:00:00Z")));
  ASSERT_TRUE(begin(1));
  expect_signed(1, 1);
  EXPECT_EQ(batches_.back().manifest.manifest.key_id, key_id);
  signer_.reset();
  EXPECT_TRUE(other.create_key(random_, utc("2026-04-01T00:00:00Z")));
}

/// Whatever ends the process gives the lock back.
TEST_F(BatchSignerTest, ACrashLeavesNoLock) {
  files_.crash();
  EXPECT_TRUE(store_.rotate_key(random_, utc("2026-04-01T00:00:00Z")));
}

TEST_F(BatchSignerTest, TheStateOfAnotherSourceIsRefused) {
  ASSERT_TRUE(begin(1));
  expect_signed(1, 1);
  signer_.reset();
  EXPECT_FALSE(BatchSigner::open(store_,
                                 {.collector_id = "col-2",
                                  .source_id = "col-2",
                                  .source_type = "forge_sensor",
                                  .collector_version = std::nullopt,
                                  .collector_binary_digest = std::nullopt,
                                  .config_version = std::nullopt},
                                 random_, ids_));
}

}  // namespace
}  // namespace agentforge::sensor::signing
