#include "agentforge/forensics/evidence_ledger.hpp"

#include <cstddef>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace agentforge::forensics {
namespace {

constexpr std::size_t kSaltBytes = 16;

[[nodiscard]] VaultResult<evidence::JsonValue> ledger_body(const LedgerDraft& draft,
                                                           const std::string& recorded_at,
                                                           evidence::RandomSource& random) {
  using Built = VaultResult<evidence::JsonValue>;
  const auto* members = draft.members.if_object();
  if (members == nullptr) {
    return vault_fail<evidence::JsonValue>(VaultErrorCode::internal_error, "ledger entry");
  }
  auto salt = random_hex(random, kSaltBytes);
  if (!salt) {
    return Built::failure(salt.error());
  }
  evidence::JsonObject body;
  body.reserve(members->size() + 3);
  body.push_back({.name = "entry_type", .value = draft.type});
  body.push_back({.name = "recorded_at_utc", .value = recorded_at});
  body.push_back({.name = "salt", .value = std::move(salt).value()});
  body.insert(body.end(), members->begin(), members->end());
  return Built::success(evidence::JsonValue(std::move(body)));
}

}  // namespace

VaultResult<std::unique_ptr<EvidenceLedger>> EvidenceLedger::open(VaultFileSystem& files,
                                                                  LogOptions options,
                                                                  Sources sources) {
  using Opened = VaultResult<std::unique_ptr<EvidenceLedger>>;
  std::unique_ptr<EvidenceLedger> ledger(new EvidenceLedger(sources, options.log_id));
  auto log = SegmentedLog::open(files, std::move(options), [&ledger](const StoredEntry& stored) {
    return ledger->state_.apply(stored);
  });
  if (!log) {
    return Opened::failure(std::move(log).error());
  }
  ledger->log_ = std::move(log).value();
  return Opened::success(std::move(ledger));
}

VaultResult<void> EvidenceLedger::refresh() {
  return log_->refresh([this](const StoredEntry& stored) { return state_.apply(stored); });
}

VaultResult<std::vector<StoredEntry>> EvidenceLedger::append(const std::vector<LedgerDraft>& drafts,
                                                             const evidence::UtcTime& now) {
  using Appended = VaultResult<std::vector<StoredEntry>>;
  const std::string recorded_at = evidence::format_utc(now);
  std::vector<evidence::JsonValue> bodies;
  bodies.reserve(drafts.size());
  for (const auto& draft : drafts) {
    auto body = ledger_body(draft, recorded_at, *sources_.random);
    if (!body) {
      return Appended::failure(body.error());
    }
    bodies.push_back(std::move(body).value());
  }
  if (auto fits = state_.preview(log_->head(), bodies); !fits) {
    return Appended::failure(fits.error());
  }
  auto stored = log_->append(std::move(bodies));
  if (!stored) {
    return stored;
  }
  if (auto synced = log_->sync(); !synced) {
    return Appended::failure(synced.error());
  }
  for (const auto& entry : stored.value()) {
    if (auto applied = state_.apply(entry); !applied) {
      return Appended::failure(applied.error());
    }
  }
  return stored;
}

}  // namespace agentforge::forensics
