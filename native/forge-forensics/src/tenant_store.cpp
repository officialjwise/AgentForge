#include "agentforge/forensics/tenant_store.hpp"

#include <algorithm>
#include <memory>
#include <set>
#include <string>
#include <utility>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"

namespace agentforge::forensics {
namespace {

using evidence::Sha256Digest;

constexpr std::uint64_t kPercent = 100;
constexpr std::size_t kTemporaryNameBytes = 16;

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

// used / quota >= percent / 100, without overflow for any size a disk can have.
[[nodiscard]] bool reaches(std::uint64_t used, std::uint64_t quota, std::uint64_t percent) {
  return used / percent > quota / kPercent ||
         (used / percent == quota / kPercent && used * kPercent >= quota * percent);
}

/// Does the log hold this entry at this position? A checkpoint names it.
[[nodiscard]] VaultResult<void> holds(const SegmentedLog& log, const LogHead& named) {
  if (named.position == 0) {
    return VaultResult<void>::success();
  }
  const auto entry = "entry " + std::to_string(named.position);
  if (named.position > log.head().position) {
    return vault_fail<void>(VaultErrorCode::log_truncated, log.options().log_id +
                                                               ": ends at entry " +
                                                               std::to_string(log.head().position) +
                                                               ", and " + entry + " was there");
  }
  const auto stored = log.read_at(named.position);
  if (!stored) {
    return pass_on<void>(stored.error());
  }
  return stored.value().entry_hash == named.entry_hash
             ? VaultResult<void>::success()
             : vault_fail<void>(
                   VaultErrorCode::log_corrupt,
                   log.options().log_id + ": " + entry + " is not the one a checkpoint names");
}

}  // namespace

std::uint32_t TenantPolicies::warning_percent() const {
  return tenant.warning_percent.value_or(vault.warning_percent.value_or(0));
}

std::uint32_t TenantPolicies::critical_percent() const {
  return tenant.critical_percent.value_or(vault.critical_percent.value_or(0));
}

std::string_view capacity_level(std::uint64_t used, std::uint64_t quota,
                                const TenantPolicies& policies) {
  if (used >= quota) {
    return "full";
  }
  if (reaches(used, quota, policies.critical_percent())) {
    return "critical";
  }
  return reaches(used, quota, policies.warning_percent()) ? "warning" : "normal";
}

VaultResult<std::unique_ptr<TenantStore>> TenantStore::open(Vault& vault,
                                                            const std::string& tenant_id,
                                                            RejectionLimits limits) {
  const auto lock = vault.lock_tenant(tenant_id);
  if (!lock) {
    return pass_on<std::unique_ptr<TenantStore>>(lock.error());
  }
  return open_locked(vault, tenant_id, limits);
}

VaultResult<std::unique_ptr<TenantStore>> TenantStore::open_locked(Vault& vault,
                                                                   const std::string& tenant_id,
                                                                   RejectionLimits limits) {
  using Opened = std::unique_ptr<TenantStore>;
  auto opened = open_unfinished(vault, tenant_id, limits);
  if (!opened) {
    return opened;
  }
  auto& store = *opened.value();
  if (store.rejections_->log().tail_damage().has_value()) {
    return pass_on<Opened>({.code = VaultErrorCode::log_tail_damaged,
                            .detail = store.rejections_->log().options().log_id});
  }
  if (auto complete = store.check_complete(); !complete) {
    return pass_on<Opened>(complete.error());
  }
  if (auto checked = store.check_objects(); !checked) {
    return pass_on<Opened>(checked.error());
  }
  if (store.disposed_and_present_ > 0) {
    return vault_fail<Opened>(VaultErrorCode::recovery_needed,
                              "an original that was disposed of is still stored");
  }
  return opened;
}

VaultResult<std::unique_ptr<TenantStore>> TenantStore::open_unfinished(Vault& vault,
                                                                       const std::string& tenant_id,
                                                                       RejectionLimits limits) {
  using Opened = std::unique_ptr<TenantStore>;
  const auto layout = vault.layout().tenant(tenant_id);
  if (!layout) {
    return pass_on<Opened>(layout.error());
  }
  Opened store(new TenantStore(vault, tenant_id, layout.value()));
  if (auto current = vault.registry().refresh(); !current) {
    return pass_on<Opened>(current.error());
  }
  if (auto read = store->read_policies(); !read) {
    return pass_on<Opened>(read.error());
  }
  if (auto read = store->read_logs(layout.value(), limits); !read) {
    return pass_on<Opened>(read.error());
  }
  return VaultResult<Opened>::success(std::move(store));
}

// The anchor says what the evidence ledger must contain, and the ledger's last checkpoint what the
// other two must.
VaultResult<void> TenantStore::read_logs(const TenantLayout& layout, RejectionLimits limits) {
  auto& files = vault_->files();
  auto ledger_options = vault_->log_options(LogKind::evidence, tenant_id_, layout.ledger);
  if (!ledger_options) {
    return pass_on<void>(ledger_options.error());
  }
  auto anchor = LedgerAnchor::open(files, {.directory = vault_->config().anchor_directory,
                                           .tenant_id = tenant_id_,
                                           .ledger_id = ledger_options.value().log_id,
                                           .key = &vault_->keys().checkpoint,
                                           .clock = vault_->sources().clock});
  if (!anchor) {
    return pass_on<void>(anchor.error());
  }
  anchor_ = std::move(anchor).value();
  auto newest = anchor_->newest();
  if (!newest) {
    return pass_on<void>(newest.error());
  }
  anchored_ = std::move(newest).value();
  if (anchored_.has_value()) {
    ledger_options.value().known_heads.push_back(anchored_->head());
  }
  auto ledger = EvidenceLedger::open(files, std::move(ledger_options).value(), vault_->sources());
  if (!ledger) {
    return pass_on<void>(ledger.error());
  }
  ledger_ = std::move(ledger).value();

  std::vector<LogHead> custody_heads;
  std::vector<LogHead> rejection_heads;
  if (const auto& mark = ledger_->state().checkpoint(); mark.has_value()) {
    custody_heads.push_back(mark->custody_head);
    rejection_heads.push_back(mark->rejections_head);
  }
  auto custody = vault_->open_custody(tenant_id_, std::move(custody_heads));
  if (!custody) {
    return pass_on<void>(custody.error());
  }
  custody_ = std::move(custody).value();
  auto rejection_options = vault_->log_options(LogKind::rejections, tenant_id_, layout.rejections);
  if (!rejection_options) {
    return pass_on<void>(rejection_options.error());
  }
  rejection_options.value().known_heads = std::move(rejection_heads);
  limits.quota_bytes = policies_.tenant.rejection_log_bytes.value_or(kDefaultRejectionLogBytes);
  auto rejections = RejectionLog::open(files, std::move(rejection_options).value(), limits);
  if (!rejections) {
    return pass_on<void>(rejections.error());
  }
  rejections_ = std::move(rejections).value();
  return check_references();
}

// Only complete, valid entries count here. So a damaged last line that another log names is an
// entry that is missing, and recovery never takes it for the remains of an interrupted write.
VaultResult<void> TenantStore::check_references() const {
  const auto missing = [](const SegmentedLog& log, std::uint64_t position) {
    return vault_fail<void>(VaultErrorCode::log_truncated,
                            log.options().log_id + ": ends at entry " +
                                std::to_string(log.head().position) + ", and another log names " +
                                std::to_string(position));
  };
  const auto& commits = custody_->state().acquired_commits();
  if (!commits.empty() && *commits.rbegin() > ledger_->log().head().position) {
    return missing(ledger_->log(), *commits.rbegin());
  }
  if (!std::ranges::includes(ledger_->state().acquisitions(), commits, {},
                             &Acquisition::commit_position)) {
    return vault_fail<void>(
        VaultErrorCode::log_corrupt,
        custody_->log().options().log_id + ": an acquisition record names an entry that is none");
  }
  const auto& registered = custody_->state().registry_positions();
  const auto& registry = vault_->registry().log();
  if (!registered.empty() && *registered.rbegin() > registry.head().position) {
    return missing(registry, *registered.rbegin());
  }
  const auto refused = ledger_->state().last_rejection_position();
  return refused > rejections_->log().head().position ? missing(rejections_->log(), refused)
                                                      : check_dispositions();
}

// The custody record of a disposition is durable before its tombstone is written, and names the
// tombstone's position. At most the last one can lack its tombstone, as the next entry.
VaultResult<void> TenantStore::check_dispositions() const {
  const auto& log = ledger_->log();
  const auto head = log.head().position;
  const auto& dispositions = custody_->state().dispositions();
  std::size_t tombstones = 0;
  for (const auto& batch : ledger_->state().batches()) {
    if (!batch.disposed()) {
      continue;
    }
    ++tombstones;
    const auto found = dispositions.find(batch.batch_id);
    if (found == dispositions.end() ||
        found->second.tombstone_position != batch.tombstone_position) {
      return vault_fail<void>(VaultErrorCode::log_corrupt,
                              log.options().log_id + ": a tombstone without its custody record");
    }
  }
  for (const auto& [batch_id, disposition] : dispositions) {
    const auto* batch = ledger_->state().batch(batch_id);
    if (disposition.tombstone_position > head + 1) {
      return vault_fail<void>(VaultErrorCode::log_truncated,
                              log.options().log_id + ": ends at entry " + std::to_string(head) +
                                  ", and a disposition names " +
                                  std::to_string(disposition.tombstone_position));
    }
    if (batch == nullptr || (disposition.tombstone_position <= head && !batch->disposed())) {
      return vault_fail<void>(VaultErrorCode::log_corrupt,
                              log.options().log_id + ": a disposition names an entry that is none");
    }
  }
  return dispositions.size() <= tombstones + 1
             ? VaultResult<void>::success()
             : vault_fail<void>(VaultErrorCode::log_corrupt,
                                log.options().log_id + ": two dispositions without a tombstone");
}

std::optional<std::pair<std::string, Disposition>> TenantStore::pending_disposition() const {
  const auto& dispositions = custody_->state().dispositions();
  const auto head = ledger_->log().head().position;
  const auto found = std::ranges::find_if(dispositions, [head](const auto& disposition) {
    return disposition.second.tombstone_position > head;
  });
  return found == dispositions.end() ? std::nullopt
                                     : std::optional(std::pair(found->first, found->second));
}

bool TenantStore::has_unrecorded_checkpoint() const {
  const auto& mark = ledger_->state().checkpoint();
  return anchored_.has_value() &&
         anchored_->head().position > (mark.has_value() ? mark->position : 0);
}

VaultResult<void> TenantStore::check_complete() {
  for (const auto* log : {&ledger_->log(), &custody_->log()}) {
    if (log->tail_damage().has_value()) {
      return vault_fail<void>(VaultErrorCode::log_tail_damaged, log->options().log_id);
    }
  }
  if (ledger_->state().unfinished().has_value()) {
    return vault_fail<void>(VaultErrorCode::recovery_needed, "a batch without its commit");
  }
  if (has_unrecorded_checkpoint()) {
    return vault_fail<void>(VaultErrorCode::recovery_needed, "a checkpoint without its entry");
  }
  if (pending_disposition().has_value()) {
    return vault_fail<void>(VaultErrorCode::recovery_needed, "a disposition without its tombstone");
  }
  return unrecorded_acquisitions().empty() ? VaultResult<void>::success()
                                           : vault_fail<void>(VaultErrorCode::recovery_needed,
                                                              "a batch without its custody record");
}

std::vector<Acquisition> TenantStore::unrecorded_acquisitions() {
  const auto& all = ledger_->state().acquisitions();
  const auto& recorded = custody_->state().acquired_commits();
  while (acquisitions_checked_ < all.size() &&
         recorded.contains(all[acquisitions_checked_].commit_position)) {
    ++acquisitions_checked_;
  }
  std::vector<Acquisition> missing;
  for (auto index = acquisitions_checked_; index < all.size(); ++index) {
    if (!recorded.contains(all[index].commit_position)) {
      missing.push_back(all[index]);
    }
  }
  return missing;
}

VaultResult<void> TenantStore::record_acquisitions(std::string_view basis) {
  std::vector<CustodyEntry> entries;
  for (auto& acquisition : unrecorded_acquisitions()) {
    acquisition.basis = basis;
    CustodyEntry entry;
    entry.action = "acquisition";
    entry.actor = vault_actor(vault_->config().vault_id);
    entry.outcome_code = "ok";
    entry.evidence_count = acquisition.evidence_count;
    entry.object_hashes = {acquisition.object};
    entry.details = acquisition_details(acquisition);
    entries.push_back(std::move(entry));
  }
  if (entries.empty()) {
    return VaultResult<void>::success();
  }
  const auto stored = custody_->append(entries);
  return stored ? VaultResult<void>::success() : pass_on<void>(stored.error());
}

VaultResult<void> TenantStore::read_policies() {
  const auto& registry = vault_->registry().state();
  const auto now = vault_->sources().clock->now_utc();
  const auto read = [&](std::string_view scope, RetentionPolicy& policy,
                        PolicyVersion& version) -> VaultResult<void> {
    const auto* in_force = registry.policy_at(scope, now);
    if (in_force == nullptr) {
      return vault_fail<void>(VaultErrorCode::not_registered, "no retention policy in force");
    }
    if (*in_force == version) {
      return VaultResult<void>::success();
    }
    auto document = vault_->read_policy(*in_force);
    if (!document) {
      return pass_on<void>(document.error());
    }
    policy = std::move(document).value();
    version = *in_force;
    return VaultResult<void>::success();
  };
  if (auto vault = read(kVaultScope, policies_.vault, policies_.vault_version); !vault) {
    return vault;
  }
  return read(tenant_id_, policies_.tenant, policies_.tenant_version);
}

VaultResult<void> TenantStore::check_objects() {
  const auto& named = ledger_->state().named_objects();
  std::set<Sha256Digest> present;
  std::set<Sha256Digest> disposed;
  for (const auto& batch : ledger_->state().batches()) {
    if (batch.disposed()) {
      disposed.insert(batch.acquired.hash);
    }
  }
  disposed_and_present_ = 0;
  orphan_bytes_ = 0;
  for (const auto* objects : {&acquired_, &derived_}) {
    const auto listing = objects->list();
    if (!listing) {
      return pass_on<void>(listing.error());
    }
    for (const auto& object : listing.value().objects) {
      const auto found = named.find(object.hash);
      if (found == named.end() || found->second == 0) {
        orphan_bytes_ += object.bytes;
        if (objects == &acquired_ && disposed.contains(object.hash)) {
          ++disposed_and_present_;
        }
      } else if (found->second == object.bytes) {
        present.insert(object.hash);
      }
    }
  }
  for (const auto& [hash, bytes] : named) {
    if (bytes > 0 && !present.contains(hash)) {
      return vault_fail<void>(
          VaultErrorCode::log_corrupt,
          "a stored object is missing or has another size: " + hash.to_string());
    }
  }
  const auto refused = quarantine_.list();
  if (!refused) {
    return pass_on<void>(refused.error());
  }
  quarantine_bytes_ = 0;
  for (const auto& object : refused.value().objects) {
    quarantine_bytes_ += object.bytes;
  }
  return VaultResult<void>::success();
}

VaultResult<void> TenantStore::check_again() {
  const auto newest = anchor_->newest();
  if (!newest) {
    return pass_on<void>(newest.error());
  }
  const auto& held = newest.value();
  const auto& mark = ledger_->state().checkpoint();
  if (held.has_value() && held->head().position > (mark.has_value() ? mark->position : 0)) {
    return vault_fail<void>(VaultErrorCode::recovery_needed, "a checkpoint without its entry");
  }
  if (mark.has_value() && (!held.has_value() || held->hash != mark->hash)) {
    return vault_fail<void>(VaultErrorCode::anchor_invalid,
                            "the anchor does not hold the checkpoint that the ledger names");
  }
  if (held.has_value()) {
    if (auto same = holds(ledger_->log(), held->head()); !same) {
      return same;
    }
  }
  if (mark.has_value()) {
    if (auto same = holds(custody_->log(), mark->custody_head); !same) {
      return same;
    }
    if (auto same = holds(rejections_->log(), mark->rejections_head); !same) {
      return same;
    }
  }
  // refresh() goes on without the rejection log. A full check does not.
  if (rejections_problem_.has_value()) {
    return pass_on<void>(*rejections_problem_);
  }
  if (auto checked = check_references(); !checked) {
    return checked;
  }
  if (auto checked = check_objects(); !checked) {
    return checked;
  }
  return disposed_and_present_ == 0
             ? VaultResult<void>::success()
             : vault_fail<void>(VaultErrorCode::recovery_needed,
                                "an original that was disposed of is still stored");
}

VaultResult<std::unique_ptr<FileLock>> TenantStore::lock_current() {
  auto taken = lock();
  if (!taken) {
    return taken;
  }
  auto current = refresh();
  return current ? std::move(taken) : pass_on<std::unique_ptr<FileLock>>(current.error());
}

VaultResult<void> TenantStore::refresh() {
  if (auto current = vault_->registry().refresh(); !current) {
    return current;
  }
  if (auto read = read_policies(); !read) {
    return read;
  }
  rejections_->set_quota(policies_.tenant.rejection_log_bytes.value_or(kDefaultRejectionLogBytes));
  if (auto read = ledger_->refresh(); !read) {
    return read;
  }
  if (auto read = custody_->refresh(); !read) {
    return read;
  }
  // Its trouble never stops ingestion: what cannot be written there is counted and reported.
  if (auto read = rejections_->refresh(); !read) {
    note_rejections_problem(read.error());
  } else if (rejections_->log().tail_damage().has_value()) {
    note_rejections_problem(
        {.code = VaultErrorCode::log_tail_damaged, .detail = rejections_->log().options().log_id});
  }
  return check_complete();
}

std::uint64_t TenantStore::evidence_bytes() const {
  return ledger_->state().object_bytes() + orphan_bytes_ + ledger_->log().stored_bytes() +
         custody_->log().stored_bytes();
}

VaultResult<bool> TenantStore::keep_refused(ByteView bytes) {
  const auto hash = object_hash(bytes);
  if (!hash) {
    return pass_on<bool>(hash.error());
  }
  const auto held = quarantine_.contains(hash.value());
  if (!held) {
    return pass_on<bool>(held.error());
  }
  const std::uint64_t added = held.value() ? 0 : bytes.size();
  const auto quota = policies_.tenant.quarantine_bytes.value_or(kDefaultQuarantineBytes);
  if (quarantine_bytes_ + added > quota) {
    return VaultResult<bool>::success(false);
  }
  const auto name = temporary_name();
  if (!name) {
    return pass_on<bool>(name.error());
  }
  if (const auto stored = quarantine_.put(bytes, name.value()); !stored) {
    return pass_on<bool>(stored.error());
  }
  quarantine_bytes_ += added;
  return VaultResult<bool>::success(true);
}

VaultResult<std::string> TenantStore::temporary_name() const {
  return random_hex(*vault_->sources().random, kTemporaryNameBytes);
}

}  // namespace agentforge::forensics
