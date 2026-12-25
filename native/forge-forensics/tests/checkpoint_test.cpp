#include "agentforge/evidence/checkpoint.hpp"

#include <algorithm>
#include <cstddef>
#include <iterator>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/ledger_anchor.hpp"
#include "vault_fixture.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using testing::Fault;
using testing::kRoot;
using testing::kTenantA;
using testing::MemoryFileSystem;
using testing::Operation;
using testing::OperationKind;
using testing::SimulatedSource;
using testing::why;

constexpr std::uint32_t kInterval = 10'000;

class CheckpointTest : public testing::VaultFixture {
 protected:
  void SetUp() override {
    VaultFixture::SetUp();
    source_.produce(12);
  }

  [[nodiscard]] static std::string anchors(std::string_view tenant = kTenantA) {
    return "/lab/anchors/" + std::string(tenant);
  }
  [[nodiscard]] VaultErrorCode blocked_code() const {
    const auto found = ingestor_->blocked().find(kTenantA);
    return found == ingestor_->blocked().end() ? VaultErrorCode::invalid_argument
                                               : found->second.code;
  }
  void checkpoint() {
    const auto written = ingestor_->checkpoint(true);
    ASSERT_TRUE(written) << why(written);
  }
  /// The newest file of a log, without its last `count` lines.
  void cut_lines(const std::string& directory, std::size_t count) {
    const auto path = files_->files_under(directory).back();
    auto text = files_->content(path);
    for (std::size_t cut = 0; cut < count; ++cut) {
      text.pop_back();
      text.erase(text.rfind('\n') + 1);
    }
    files_->overwrite(path, text);
  }

  SimulatedSource source_;
};

// ---- What a checkpoint says ------------------------------------------------------------------

TEST_F(CheckpointTest, ItCoversTheLedgerAndNamesTheOtherLogs) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  const auto covered = store().ledger().log().head();
  const auto custody = store().custody().log().head();
  checkpoint();

  const auto written = entries("checkpoint_written");
  ASSERT_EQ(written.size(), 1U);
  const auto decoded = evidence::decode_signed_checkpoint(*written[0].find("signed_checkpoint"));
  ASSERT_TRUE(decoded);
  const auto& stated = decoded.value().checkpoint;
  EXPECT_EQ(stated.position, covered.position);
  EXPECT_EQ(stated.head_hash, covered.entry_hash);
  EXPECT_EQ(stated.prev_checkpoint_hash, std::nullopt);
  EXPECT_EQ(stated.key_id, vault_->keys().checkpoint.key_id);
  EXPECT_EQ(text(*written[0].find("custody_head"), "position"),
            evidence::to_decimal(custody.position));
  EXPECT_EQ(text(*written[0].find("custody_head"), "entry_hash"), custody.entry_hash.to_string());

  const auto& receipts = *written[0].find("anchor_receipts")->if_array();
  ASSERT_EQ(receipts.size(), 1U);
  const auto receipt = evidence::decode_anchor_receipt(receipts[0]);
  ASSERT_TRUE(receipt);
  EXPECT_FALSE(receipt.value().independent);
  const auto judged = evidence::verify_anchor_receipt(receipt.value(), decoded.value());
  ASSERT_TRUE(judged);
  EXPECT_EQ(judged.value().reason, evidence::ReasonCode::anchor_not_independent);
  EXPECT_EQ(files_->files_under(anchors()).size(), 2U);
}

TEST_F(CheckpointTest, EachOneNamesTheOneBeforeAlsoAfterARestart) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  checkpoint();
  const auto first = ledger().checkpoint()->hash;
  restart_on(files_->after_power_loss());
  ASSERT_TRUE(ingestor_->blocked().empty()) << ingestor_->blocked().begin()->second.detail;
  expect_accepted(source_, source_.batch(4, 6, 2));
  checkpoint();
  const auto written = entries("checkpoint_written");
  ASSERT_EQ(written.size(), 2U);
  const auto second = evidence::decode_signed_checkpoint(*written[1].find("signed_checkpoint"));
  ASSERT_TRUE(second);
  EXPECT_EQ(second.value().checkpoint.prev_checkpoint_hash, first);
}

// ---- When one is due -------------------------------------------------------------------------

TEST_F(CheckpointTest, OneIsDueAfterEnoughTime) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  sources_->advance(59);
  ASSERT_TRUE(ingestor_->checkpoint(false));
  EXPECT_TRUE(entries("checkpoint_written").empty());
  sources_->advance(1);
  ASSERT_TRUE(ingestor_->checkpoint(false));
  EXPECT_EQ(entries("checkpoint_written").size(), 1U);
  // Nothing happened since, so nothing is left to cover.
  sources_->advance(3'600);
  ASSERT_TRUE(ingestor_->checkpoint(false));
  ASSERT_TRUE(ingestor_->checkpoint(true));
  EXPECT_EQ(entries("checkpoint_written").size(), 1U);
}

TEST_F(CheckpointTest, OneIsDueAfterEnoughEntries) {
  auto request = testing::init_request();
  request.config.checkpoint_entries = 10;
  build(std::move(request));
  expect_accepted(source_, source_.batch(1, 3, 1));  // Five entries.
  ASSERT_TRUE(ingestor_->checkpoint(false));
  EXPECT_TRUE(entries("checkpoint_written").empty());
  expect_accepted(source_, source_.batch(4, 6, 2));
  ASSERT_TRUE(ingestor_->checkpoint(false));
  EXPECT_EQ(entries("checkpoint_written").size(), 1U);
}

// ---- What it shows ---------------------------------------------------------------------------

TEST_F(CheckpointTest, ALedgerThatLostItsEndIsRefused) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  checkpoint();
  // Without the checkpoint's entry and the commit before it: a valid, shorter log.
  cut_lines(layout().ledger, 2);
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::log_truncated);
  // The other tenant is not affected.
  EXPECT_NE(ingestor_->store(testing::kTenantB), nullptr);
}

TEST_F(CheckpointTest, ARewrittenLedgerIsRefused) {
  const auto before = files_->after_process_death();
  expect_accepted(source_, source_.batch(1, 3, 1));
  checkpoint();
  std::vector<std::pair<std::string, std::string>> anchored;
  for (const auto& path : files_->files_under(anchors())) {
    anchored.emplace_back(path, files_->content(path));
  }
  // The same vault with another history that is valid in itself.
  restart_on(before->after_process_death());
  expect_accepted(source_, source_.batch(1, 8, 1));
  checkpoint();
  for (const auto& path : files_->files_under(anchors())) {
    ASSERT_TRUE(files_->remove(path));
  }
  for (const auto& [path, content] : anchored) {
    ASSERT_TRUE(write_new_file(*files_, anchors(), path.substr(path.rfind('/') + 1),
                               evidence::as_bytes(content)));
  }
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::log_corrupt);
}

TEST_F(CheckpointTest, RecordsRemovedFromTheOtherLogsAreFound) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  auto altered = source_.batch(4, 6, 2);
  altered.received.back() = ' ';
  SimulatedSource stranger({.collector_id = "col-1", .source_id = "not-owned"});
  stranger.produce(1);
  expect_refused(stranger, stranger.batch(1, 1, 9), "source_not_owned");
  checkpoint();
  const auto intact = files_->after_process_death();
  cut_lines(layout().custody, 1);
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::log_truncated);

  restart_on(intact->after_process_death());
  ASSERT_TRUE(ingestor_->blocked().empty());
  cut_lines(layout().rejections, 1);
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::log_truncated);
}

TEST_F(CheckpointTest, AnAlteredAnchorIsRefused) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  checkpoint();
  const auto path = files_->files_under(anchors()).front();
  ASSERT_TRUE(path.ends_with(".checkpoint.json"));
  auto text = files_->content(path);
  const auto digit = text.find(R"("position":")") + 12;
  text[digit] = text[digit] == '1' ? '2' : '1';
  files_->overwrite(path, text);
  restart_on(files_->after_process_death());
  EXPECT_EQ(blocked_code(), VaultErrorCode::anchor_invalid);
}

TEST_F(CheckpointTest, TheEndOfTheRefusalsWithoutATenantIsInTheRegistry) {
  SimulatedSource unknown({.collector_id = "nobody"});
  unknown.produce(1);
  expect_refused(unknown, unknown.batch(1, 1, 1), "unknown_collector");
  checkpoint();
  const auto& recorded = vault_->registry().state().unattributed_head();
  ASSERT_TRUE(recorded.has_value());
  EXPECT_EQ(*recorded, ingestor_->unattributed().log().head());
  cut_lines(kRoot + "/_unattributed/rejections", 1);
  ingestor_.reset();
  const auto again = Ingestor::open(*vault_);
  ASSERT_FALSE(again);
  EXPECT_EQ(again.error().code, VaultErrorCode::log_truncated);
}

// ---- When the anchor or the process fails ----------------------------------------------------

TEST_F(CheckpointTest, NothingIsSignedThatAPowerLossCouldTakeBack) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  files_->clear_operations();
  checkpoint();
  // The newest ledger entries were flushed by the ingestion. Every file of the anchor is flushed
  // and published before the ledger names it.
  const auto& operations = files_->operations();
  const auto ledger_written = std::ranges::find_if(operations, [this](const Operation& operation) {
    return operation.kind == OperationKind::append && operation.path.starts_with(layout().ledger);
  });
  ASSERT_NE(ledger_written, operations.end());
  const auto on_anchor = [](const Operation& operation) {
    return operation.path.starts_with("/lab/anchors");
  };
  EXPECT_EQ(std::find_if(ledger_written, operations.end(), on_anchor), operations.end());
  const auto before =
      std::find_if(std::make_reverse_iterator(ledger_written), operations.rend(), on_anchor);
  ASSERT_NE(before, operations.rend());
  EXPECT_EQ(before->kind, OperationKind::sync_directory);
}

TEST_F(CheckpointTest, AnAnchorThatFailsStopsNoIngestion) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  files_->set_fault_plan([](std::size_t, const Operation& operation) {
    const bool receipt = operation.path.find(".receipt.json") != std::string::npos;
    return Fault{.kind = receipt ? Fault::Kind::fail : Fault::Kind::none};
  });
  const auto failed = ingestor_->checkpoint(true);
  ASSERT_FALSE(failed);
  EXPECT_EQ(failed.error().code, VaultErrorCode::anchor_failed);
  EXPECT_TRUE(ingestor_->blocked().empty());
  EXPECT_TRUE(store().anchor_problem().has_value());
  expect_accepted(source_, source_.batch(4, 6, 2));
  // It is not tried again at once.
  ASSERT_TRUE(ingestor_->checkpoint(false));
  files_->set_fault_plan({});
  sources_->advance(60);
  ASSERT_TRUE(ingestor_->checkpoint(false));
  EXPECT_FALSE(store().anchor_problem().has_value());
  EXPECT_EQ(entries("checkpoint_written").size(), 1U);
  // What arrived in between is covered by the next one, and the vault opens again.
  checkpoint();
  EXPECT_EQ(entries("checkpoint_written").size(), 2U);
  restart_on(files_->after_power_loss());
  EXPECT_TRUE(ingestor_->blocked().empty());
}

// ---- Heartbeats ------------------------------------------------------------------------------

class HeartbeatTest : public CheckpointTest {
 protected:
  void hear(const SimulatedSource& source) {
    ASSERT_TRUE(ingestor_->heard(source.submitter(), source.stream(), kInterval));
  }
  void look() {
    const auto checked = ingestor_->check_heartbeats();
    ASSERT_TRUE(checked) << why(checked);
  }
};

TEST_F(HeartbeatTest, ASilentStreamIsRecordedOnceAndItsReturnToo) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  hear(source_);
  sources_->advance(30);
  look();
  EXPECT_TRUE(entries("heartbeat_missing").empty());
  sources_->advance(1);
  look();
  look();
  const auto missing = entries("heartbeat_missing");
  ASSERT_EQ(missing.size(), 1U);
  EXPECT_EQ(text(missing[0], "last_heartbeat_utc"), "2026-03-01T12:00:00Z");
  EXPECT_EQ(*missing[0].find("interval_ms"), JsonValue(10'000));

  hear(source_);
  hear(source_);
  const auto resumed = entries("heartbeat_resumed");
  ASSERT_EQ(resumed.size(), 1U);
  sources_->advance(31);
  look();
  EXPECT_EQ(entries("heartbeat_missing").size(), 2U);
}

TEST_F(HeartbeatTest, AnEarlierEpochIsNotMissedOnceALaterOneIsHeard) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  hear(source_);
  SimulatedSource next({.epoch = 2, .nonce_digit = 'b'});
  hear(next);
  hear(source_);  // A late frame of the old one changes nothing.
  sources_->advance(31);
  look();
  const auto missing = entries("heartbeat_missing");
  ASSERT_EQ(missing.size(), 1U);
  EXPECT_EQ(text(missing[0], "stream_epoch"), "2");
  // The stream has a ledger entry and no batch yet. Its first batch is treated like any other.
  next.produce(2);
  next.follows(source_.end());
  EXPECT_EQ(ingest(next, next.batch(1, 2, 7)).status, IngestStatus::accepted);
}

TEST_F(HeartbeatTest, AfterAStartTheNewestEpochsAreWaitedFor) {
  expect_accepted(source_, source_.batch(1, 3, 1));
  sources_->advance(600);
  restart_on(files_->after_process_death());
  look();
  EXPECT_TRUE(entries("heartbeat_missing").empty());
  sources_->advance(181);
  look();
  const auto missing = entries("heartbeat_missing");
  ASSERT_EQ(missing.size(), 1U);
  // When it was last heard, and not when this process began to wait.
  EXPECT_EQ(text(missing[0], "last_heartbeat_utc"), "2026-03-01T12:00:00Z");
}

TEST_F(HeartbeatTest, NobodyWaitsForASourceTheCollectorDoesNotOwn) {
  SimulatedSource foreign({.source_id = "not-owned"});
  hear(foreign);
  sources_->advance(3'600);
  look();
  EXPECT_TRUE(entries("heartbeat_missing").empty());
}

}  // namespace
}  // namespace agentforge::forensics
