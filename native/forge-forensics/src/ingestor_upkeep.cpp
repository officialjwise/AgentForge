// What the ingestion service does between two submissions: checkpoints and heartbeats.

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <iterator>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/ingestor.hpp"
#include "agentforge/forensics/release.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::StreamKey;
using evidence::UtcTime;

/// How many silent intervals are recorded as a missing heartbeat.
constexpr std::int64_t kSilentIntervals = 3;
/// What two sides agreed on is not kept across a start. Until a collector is heard again, the
/// longest interval of the transport protocol applies, so nobody is called silent too early.
constexpr std::uint32_t kLongestIntervalMs = 60'000;

[[nodiscard]] std::int64_t milliseconds_between(const UtcTime& start, const UtcTime& end) {
  constexpr std::int64_t kPerSecond = 1'000;
  constexpr std::int64_t kNanoseconds = 1'000'000;
  return (end.seconds - start.seconds) * kPerSecond +
         (std::int64_t{end.nanoseconds} - std::int64_t{start.nanoseconds}) / kNanoseconds;
}

void keep_first(VaultResult<void>& result, VaultResult<void> next) {
  if (result && !next) {
    result = std::move(next);
  }
}

/// While it lives, the registry's lock is tried once and not waited for.
class RegistryTriedOnce {
 public:
  explicit RegistryTriedOnce(Registry& registry) noexcept
      : registry_(&registry), before_(registry.wait_for_lock_at_most({})) {}
  RegistryTriedOnce(const RegistryTriedOnce&) = delete;
  RegistryTriedOnce& operator=(const RegistryTriedOnce&) = delete;
  RegistryTriedOnce(RegistryTriedOnce&&) = delete;
  RegistryTriedOnce& operator=(RegistryTriedOnce&&) = delete;
  ~RegistryTriedOnce() { static_cast<void>(registry_->wait_for_lock_at_most(before_)); }

 private:
  Registry* registry_;
  std::chrono::milliseconds before_;
};

}  // namespace

VaultResult<void> Ingestor::checkpoint(bool all) {
  auto result = VaultResult<void>::success();
  std::vector<std::string> due;
  for (const auto& [tenant_id, store] : stores_) {
    if (store->checkpoint_due(vault_->sources().clock->now_utc(), all)) {
      due.push_back(tenant_id);
    }
  }
  for (const auto& tenant_id : due) {
    // A tenant that is not free stays due and has its turn at the next round.
    const auto session = begin(tenant_id, all ? LockWait::usual : LockWait::none);
    if (!session) {
      keep_first(result, VaultResult<void>::failure(session.error()));
      continue;
    }
    auto& store = *session.value().store;
    // Asked again: another process may have written one in the meantime.
    if (!store.checkpoint_due(session.value().now, all)) {
      continue;
    }
    if (auto written = store.write_checkpoint(session.value().now); !written) {
      if (written.error().code != VaultErrorCode::anchor_failed) {
        stop_tenant(tenant_id, written.error());
      }
      keep_first(result, std::move(written));
    }
  }
  keep_first(result, note_unattributed_end(all));
  return result;
}

VaultResult<void> Ingestor::close_releases() {
  auto result = VaultResult<void>::success();
  std::vector<std::string> tenants;
  tenants.reserve(stores_.size() + unopened_.size());
  for (const auto& [tenant_id, store] : stores_) {
    tenants.push_back(tenant_id);
  }
  // A tenant whose lock was held while this process started is tried again here, without a wait.
  // This is the first step of a round that takes a tenant's lock, so the steps after it find the
  // tenant open.
  tenants.insert(tenants.end(), unopened_.begin(), unopened_.end());
  // Another process releases evidence, so each custody ledger is read anew. A tenant whose lock
  // another program holds is looked at in the next round: this runs once a second, and a wait here
  // would keep every tenant waiting.
  for (const auto& tenant_id : tenants) {
    const auto session = begin(tenant_id, LockWait::none);
    if (!session) {
      keep_first(result, VaultResult<void>::failure(session.error()));
      continue;
    }
    if (const auto closed = close_abandoned_releases(*session.value().store, session.value().now);
        !closed) {
      stop_tenant(tenant_id, closed.error());
      keep_first(result, VaultResult<void>::failure(closed.error()));
    }
  }
  return result;
}

// The log of refusals without a tenant has no evidence ledger beside it, so the signed registry
// names its end.
VaultResult<void> Ingestor::note_unattributed_end(bool all) {
  const auto now = vault_->sources().clock->now_utc();
  const auto recorded = [this] {
    const auto& head = vault_->registry().state().unattributed_head();
    return head.has_value() ? head->position : 0;
  };
  const bool due =
      all || now < unattributed_noted_at_ ||
      now.seconds - unattributed_noted_at_.seconds >= vault_->config().checkpoint_seconds;
  if (!due || unattributed_->log().head().position <= recorded()) {
    return VaultResult<void>::success();
  }
  // Between two calls neither this log's lock nor the registry's is waited for: this program would
  // keep the first while it waits for the second. The next round tries again.
  std::optional<RegistryTriedOnce> tried_once;
  if (waits_briefly_ && !all) {
    tried_once.emplace(vault_->registry());
  }
  const auto lock = begin_unattributed(all);
  if (!lock) {
    return VaultResult<void>::failure(lock.error());
  }
  if (auto synced = unattributed_->sync(); !synced) {
    return synced;
  }
  if (auto current = vault_->registry().refresh(); !current) {
    return current;
  }
  const auto& head = unattributed_->log().synced_head();
  if (head.position > recorded()) {
    const auto stored = vault_->registry().append(
        [&head](const RegistryState&) {
          return VaultResult<RegistryEvent>::success(unattributed_head_event(head));
        },
        vault_actor(vault_->config().vault_id), Justification{}, now);
    if (!stored) {
      return VaultResult<void>::failure(stored.error());
    }
  }
  unattributed_noted_at_ = now;
  return VaultResult<void>::success();
}

void Ingestor::expect_held_streams(const std::string& tenant_id, const LedgerState& state) {
  const auto now = vault_->sources().clock->now_utc();
  auto& watches = watches_[tenant_id];
  const auto& streams = state.streams();
  for (auto stream = streams.begin(); stream != streams.end(); ++stream) {
    const auto next = std::next(stream);
    const bool newest_epoch =
        next == streams.end() || next->first.source_id != stream->first.source_id;
    if (!newest_epoch || stream->second.batches.empty()) {
      continue;
    }
    UtcTime last_heard;
    for (const auto& [first, index] : stream->second.batches) {
      last_heard = std::max(last_heard, state.batches()[index].accepted_at_utc);
    }
    watches.emplace(
        stream->first,
        Watch{.last_heard = last_heard, .counted_from = now, .interval_ms = kLongestIntervalMs});
  }
}

VaultResult<void> Ingestor::heard(const Submitter& submitter, const StreamKey& stream,
                                  std::uint32_t interval_ms) {
  const auto enrolled = check_submitter(vault_->registry().state(), submitter);
  const auto* record = std::get_if<EnrollmentRecord>(&enrolled);
  if (record == nullptr || interval_ms == 0 ||
      !std::ranges::binary_search(record->source_ids, stream.source_id)) {
    return VaultResult<void>::success();  // Whatever it is, the vault does not wait for it.
  }
  const auto tenant_id = record->tenant_id;
  const auto now = vault_->sources().clock->now_utc();
  auto& watches = watches_[tenant_id];
  // One epoch per source: a source that started again is not missed under its earlier ones.
  const auto later = watches.upper_bound(stream);
  if (later != watches.end() && later->first.source_id == stream.source_id) {
    return VaultResult<void>::success();
  }
  std::erase_if(watches, [&stream](const auto& watch) {
    return watch.first.source_id == stream.source_id &&
           watch.first.stream_epoch < stream.stream_epoch;
  });
  watches[stream] = {.last_heard = now, .counted_from = now, .interval_ms = interval_ms};

  const auto is_missing = [&stream](TenantStore* store) {
    const auto* held = store == nullptr ? nullptr : store->ledger().state().stream(stream);
    return held == nullptr ? std::nullopt : held->heartbeat_missing;
  };
  if (!is_missing(store(tenant_id)).has_value()) {
    return VaultResult<void>::success();
  }
  const auto session = begin(tenant_id);
  if (!session) {
    return VaultResult<void>::failure(session.error());
  }
  const auto missing = is_missing(session.value().store);
  if (!missing.has_value()) {
    return VaultResult<void>::success();
  }
  const auto stored = session.value().store->ledger().append(
      {{.type = "heartbeat_resumed",
        .members = JsonValue::object({{"source_id", stream.source_id},
                                      {"stream_epoch", evidence::to_decimal(stream.stream_epoch)},
                                      {"missing_position", evidence::to_decimal(*missing)}})}},
      session.value().now);
  return stored ? VaultResult<void>::success() : stop<void>(tenant_id, stored.error());
}

VaultResult<void> Ingestor::check_heartbeats() {
  auto result = VaultResult<void>::success();
  const auto now = vault_->sources().clock->now_utc();
  for (auto& [tenant_id, watches] : watches_) {
    std::vector<LedgerDraft> drafts;
    auto* open = store(tenant_id);
    if (open == nullptr) {
      continue;  // Blocked: nothing is written there.
    }
    const auto& state = open->ledger().state();
    for (auto& [stream, watch] : watches) {
      if (now < watch.counted_from) {
        watch.counted_from = now;  // The clock went back.
      }
      const auto* held = state.stream(stream);
      const bool recorded = held != nullptr && held->heartbeat_missing.has_value();
      if (recorded || milliseconds_between(watch.counted_from, now) <=
                          kSilentIntervals * std::int64_t{watch.interval_ms}) {
        continue;
      }
      drafts.push_back({.type = "heartbeat_missing",
                        .members = JsonValue::object(
                            {{"source_id", stream.source_id},
                             {"stream_epoch", evidence::to_decimal(stream.stream_epoch)},
                             {"last_heartbeat_utc", evidence::format_utc(watch.last_heard)},
                             {"interval_ms", std::int64_t{watch.interval_ms}}})});
    }
    if (drafts.empty()) {
      continue;
    }
    const auto session = begin(tenant_id, LockWait::none);
    if (!session) {
      keep_first(result, VaultResult<void>::failure(session.error()));
      continue;
    }
    if (const auto stored = session.value().store->ledger().append(drafts, now); !stored) {
      keep_first(result, stop<void>(tenant_id, stored.error()));
    }
  }
  return result;
}

}  // namespace agentforge::forensics
