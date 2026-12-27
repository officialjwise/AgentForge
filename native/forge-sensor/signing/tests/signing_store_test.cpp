#include "agentforge/sensor/signing/signing_store.hpp"

#include <algorithm>
#include <string>

#include <gtest/gtest.h>

#include "agentforge/evidence/testing.hpp"
#include "memory_file_system.hpp"

namespace agentforge::sensor::signing {
namespace {

using evidence::testing::DeterministicRandom;
using evidence::testing::FailingRandom;
using evidence::testing::utc;

const std::string kDirectory = "/state";  // NOLINT(cert-err58-cpp)

class SigningStoreTest : public ::testing::Test {
 protected:
  [[nodiscard]] PublicSigningKey create() {
    auto key = store_.create_key(random_, utc("2026-03-01T12:00:00Z"));
    EXPECT_TRUE(key) << (key ? "" : key.error().message);
    return key ? std::move(key).value() : PublicSigningKey();
  }
  [[nodiscard]] std::string content(std::string_view name) const {
    const auto bytes = files_.contents(kDirectory + "/" + std::string(name));
    return bytes.has_value() ? std::string(bytes->begin(), bytes->end()) : std::string();
  }
  void write(std::string_view name, std::string_view text) {
    files_.overwrite(kDirectory + "/" + std::string(name), spool::Bytes(text.begin(), text.end()));
  }

  spool::testing::MemoryFileSystem files_;
  SigningStore store_{kDirectory, files_};
  DeterministicRandom random_{"signing"};
};

const ChainEnd kSomeEnd{
    .source_id = "col-1", .stream_epoch = 3, .last_sequence = 42, .last_record_hash = {}};

TEST_F(SigningStoreTest, AKeyIsMadeOnceAndReadBack) {
  const auto made = create();
  const auto loaded = store_.load_key();
  ASSERT_TRUE(loaded) << loaded.error().message;
  EXPECT_EQ(loaded.value().published.key_id, made.key_id);
  EXPECT_EQ(loaded.value().published.public_key, made.public_key);
  EXPECT_EQ(loaded.value().published.created_utc, "2026-03-01T12:00:00Z");
  EXPECT_EQ(files_.status(kDirectory + "/batch-signing.key").value().permissions, 0600U);

  const auto again = store_.create_key(random_, utc("2026-03-02T12:00:00Z"));
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, ErrorCode::invalid_state);
  EXPECT_EQ(store_.load_key().value().published.key_id, made.key_id);
}

TEST_F(SigningStoreTest, ANewKeyHasAnEmptyChainAndNotALostOne) {
  static_cast<void>(create());
  const auto chain = store_.load_chain();
  ASSERT_TRUE(chain);
  ASSERT_TRUE(chain.value().has_value());
  EXPECT_EQ(*chain.value(), ChainEnd());
}

TEST_F(SigningStoreTest, RotationReplacesTheKeyAndKeepsTheChain) {
  const auto first = create();
  ASSERT_TRUE(store_.save_chain(kSomeEnd));
  const auto rotation = store_.rotate_key(random_, utc("2026-04-01T00:00:00Z"));
  ASSERT_TRUE(rotation) << rotation.error().message;
  EXPECT_EQ(rotation.value().retired.key_id, first.key_id);
  EXPECT_NE(rotation.value().active.key_id, first.key_id);
  EXPECT_EQ(store_.load_key().value().published.key_id, rotation.value().active.key_id);
  EXPECT_EQ(store_.load_chain().value(), kSomeEnd);
}

TEST_F(SigningStoreTest, WhatIsOpenToOthersIsRefused) {
  static_cast<void>(create());
  const auto expect_refused = [this] {
    const auto loaded = store_.load_key();
    ASSERT_FALSE(loaded);
    EXPECT_EQ(loaded.error().code, ErrorCode::invalid_state);
  };
  for (const auto& path : {kDirectory + "/batch-signing.key", kDirectory}) {
    const auto before = files_.status(path).value().permissions;
    for (const std::uint32_t open : {0040U, 0004U, 0020U, 0001U}) {
      files_.set_permissions(path, before | open);
      expect_refused();
    }
    files_.set_permissions(path, before);
    files_.set_owned_by_process_user(path, false);
    expect_refused();
    files_.set_owned_by_process_user(path, true);
    EXPECT_TRUE(store_.load_key());
  }
}

TEST_F(SigningStoreTest, ADamagedKeyIsRefused) {
  static_cast<void>(create());
  const auto good = content("batch-signing.key");
  SigningStore other("/other", files_);
  ASSERT_TRUE(other.create_key(random_, utc("2026-03-01T12:00:00Z")));
  const auto other_bytes = *files_.contents("/other/batch-signing.key");
  const std::string other_key(other_bytes.begin(), other_bytes.end());
  // The seed of one key under the name of another.
  const auto last_line = [](const std::string& text) {
    return text.rfind('\n', text.size() - 2) + 1;
  };
  const auto mixed = good.substr(0, last_line(good)) + other_key.substr(last_line(other_key));
  for (const auto& text : {std::string(), good.substr(0, good.size() - 1), good + "x\n", "x" + good,
                           good.substr(0, good.size() - 3) + "\n", mixed}) {
    write("batch-signing.key", text);
    EXPECT_FALSE(store_.load_key());
  }
  write("batch-signing.key", good);
  EXPECT_TRUE(store_.load_key());
}

/// An unreadable record of the chain is the same as none: the state was lost.
TEST_F(SigningStoreTest, ADamagedChainIsALostOne) {
  static_cast<void>(create());
  ASSERT_TRUE(store_.save_chain(kSomeEnd));
  const auto good = content("batch-signing.chain");
  for (const auto& text :
       {std::string(), good.substr(0, good.size() / 2), std::string("{}"), std::string("null")}) {
    write("batch-signing.chain", text);
    const auto chain = store_.load_chain();
    ASSERT_TRUE(chain);
    EXPECT_FALSE(chain.value().has_value());
  }
  ASSERT_TRUE(files_.remove(kDirectory + "/batch-signing.chain"));
  EXPECT_FALSE(store_.load_chain().value().has_value());
}

TEST_F(SigningStoreTest, ACrashLeavesTheOldChainOrTheNewOne) {
  static_cast<void>(create());
  ASSERT_TRUE(store_.save_chain(kSomeEnd));
  auto next = kSomeEnd;
  next.last_sequence = 99;
  const auto start = files_.mutating_operations();
  ASSERT_TRUE(store_.save_chain(next));
  const auto count = files_.mutating_operations() - start;
  ASSERT_GE(count, 4U);
  for (std::size_t step = 0; step < count; ++step) {
    SCOPED_TRACE(step);
    files_.stop_failing();
    ASSERT_TRUE(store_.save_chain(kSomeEnd));
    files_.fail_from(files_.mutating_operations() + step, true);
    EXPECT_FALSE(store_.save_chain(next));
    files_.stop_failing();
    files_.crash();
    const auto chain = store_.load_chain();
    ASSERT_TRUE(chain);
    ASSERT_TRUE(chain.value().has_value());
    EXPECT_TRUE(*chain.value() == kSomeEnd || *chain.value() == next);
  }
}

TEST_F(SigningStoreTest, ANewKeyKeepsWhatIsKnownOfTheChain) {
  static_cast<void>(create());
  ASSERT_TRUE(store_.save_chain(kSomeEnd));
  ASSERT_TRUE(files_.remove(kDirectory + "/batch-signing.key"));
  // It is there, so it is not lost.
  EXPECT_FALSE(store_.create_key(random_, utc("2026-04-01T00:00:00Z"), SourceHistory::lost));
  EXPECT_FALSE(store_.load_key());
  static_cast<void>(create());
  EXPECT_EQ(store_.load_chain().value(), kSomeEnd);
}

TEST_F(SigningStoreTest, ALostHistoryLeavesNoChain) {
  ASSERT_TRUE(store_.create_key(random_, utc("2026-04-01T00:00:00Z"), SourceHistory::lost));
  EXPECT_TRUE(store_.load_key());
  EXPECT_FALSE(store_.load_chain().value().has_value());
}

/// A write that fails takes its temporary file away: it can hold a part of the key.
TEST_F(SigningStoreTest, AFailedWriteLeavesNoPartOfAKey) {
  static_cast<void>(create());
  const auto before = store_.load_key().value().published.key_id;
  const auto start = files_.mutating_operations();
  ASSERT_TRUE(store_.rotate_key(random_, utc("2026-04-01T00:00:00Z")));
  const auto count = files_.mutating_operations() - start;
  EXPECT_NE(store_.load_key().value().published.key_id, before);
  for (std::size_t step = 0; step < count; ++step) {
    SCOPED_TRACE(step);
    files_.fail_once(files_.mutating_operations() + step, true);
    EXPECT_FALSE(store_.rotate_key(random_, utc("2026-05-01T00:00:00Z")));
    files_.stop_failing();
    EXPECT_FALSE(files_.status(kDirectory + "/batch-signing.key.tmp").value().exists);
    EXPECT_TRUE(store_.load_key());
  }
}

TEST_F(SigningStoreTest, WithoutRandomnessThereIsNoKey) {
  FailingRandom none;
  EXPECT_FALSE(store_.create_key(none, utc("2026-03-01T12:00:00Z")));
  EXPECT_FALSE(store_.load_key());
}

}  // namespace
}  // namespace agentforge::sensor::signing
