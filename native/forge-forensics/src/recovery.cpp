#include "agentforge/forensics/recovery.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/forensics/disposition.hpp"
#include "agentforge/forensics/release.hpp"
#include "recovery_area.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::Sha256Digest;

constexpr std::size_t kMaxOrphansPerEntry = 1'024;
constexpr std::string_view kReason = "start-up recovery";

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

[[nodiscard]] std::string text_of(const JsonValue& object, std::string_view name) {
  const auto* member = object.find(name);
  const auto* text = member == nullptr ? nullptr : member->if_string();
  return text == nullptr ? std::string() : *text;
}

// ---- Ends that were moved -------------------------------------------------------------------

using RecordedEnds = std::map<MovedEndKey, std::uint64_t>;

// The files of the recovery area that no log entry mentions yet: those moved just now, and those of
// a recovery that was stopped before it could say so. A file that was removed by command is still
// mentioned, so `custody`, which counts the removals, says how many mentions have no file. A
// removal that was recorded and then interrupted leaves its file, which is then mentioned again.
[[nodiscard]] VaultResult<std::vector<MovedEnd>> unrecorded_ends(
    const RecoveryArea& area, const Vault& vault, std::optional<std::string_view> tenant_id,
    RecordedEnds recorded, const CustodyState* custody) {
  using Ends = std::vector<MovedEnd>;
  const auto listing = area.list();
  if (!listing) {
    return pass_on<Ends>(listing.error());
  }
  std::map<Sha256Digest, std::uint64_t> still_there;
  for (const auto& [end, count] : recorded) {
    still_there[end.second] += count;
  }
  for (auto& [hash, count] : still_there) {
    count -= custody == nullptr ? 0 : std::min(count, custody->removed_ends(hash));
  }
  Ends ends;
  for (const auto& kept : listing.value().ends) {
    auto log_id = evidence::ledger::log_id(kept.log, vault.config().vault_id, tenant_id);
    if (!log_id) {
      return VaultResult<Ends>::failure(
          vault_error(VaultErrorCode::internal_error, "recovery area", log_id.error()));
    }
    auto& known = recorded[{log_id.value(), kept.hash}];
    auto& present = still_there[kept.hash];
    if (known > 0 && present > 0) {
      --known;
      --present;
      continue;
    }
    ends.push_back({.log_id = std::move(log_id).value(),
                    .kind = std::string(to_string(kept.damage)) + "_moved",
                    .hash = kept.hash,
                    .bytes = kept.bytes});
  }
  return VaultResult<Ends>::success(std::move(ends));
}

// ---- The logs of the vault ------------------------------------------------------------------

// A registry event that a tenant's custody ledger names was durable, so a damaged line in its place
// is not what an interrupted write left.
[[nodiscard]] VaultResult<void> check_custody_of_all(const Vault& vault, const SegmentedLog& log) {
  const auto tenants = vault.files().list(vault.layout().tenants());
  if (!tenants) {
    return pass_on<void>(tenants.error());
  }
  for (const auto& tenant_id : tenants.value()) {
    const auto layout = vault.layout().tenant(tenant_id);
    const auto directory =
        layout ? vault.files().status(layout.value().custody) : pass_on<FileStatus>(layout.error());
    if (!directory) {
      return pass_on<void>(directory.error());
    }
    if (!directory.value().exists) {
      continue;  // Its enrollment was interrupted before the first event.
    }
    const auto custody = vault.open_custody(tenant_id);
    if (!custody) {
      return pass_on<void>(custody.error());
    }
    const auto& named = custody.value()->state().registry_positions();
    if (!named.empty() && *named.rbegin() > log.head().position) {
      return vault_fail<void>(
          VaultErrorCode::log_truncated,
          log.options().log_id + ": ends at entry " + std::to_string(log.head().position) +
              ", and a custody ledger names " + std::to_string(*named.rbegin()));
    }
  }
  return VaultResult<void>::success();
}

// Called when the registry could not be opened because its log ends with a damaged line.
[[nodiscard]] VaultResult<void> repair_registry(const Vault& vault,
                                                const Registry::Options& options,
                                                RecoveryArea& area) {
  const auto lock = vault.files().lock(options.lock_file, options.lock_timeout, "registry");
  if (!lock) {
    return pass_on<void>(lock.error());
  }
  auto log_options = Registry::log_options(options);
  if (!log_options) {
    return pass_on<void>(log_options.error());
  }
  const auto log = SegmentedLog::open(vault.files(), std::move(log_options).value(), {});
  if (!log) {
    return pass_on<void>(log.error());
  }
  if (!log.value()->tail_damage().has_value()) {
    return VaultResult<void>::success();
  }
  if (auto checked = check_custody_of_all(vault, *log.value()); !checked) {
    return checked;
  }
  return area.move_end(*log.value());
}

[[nodiscard]] VaultResult<void> repair_unattributed(const Vault& vault, RecoveryArea& area) {
  const auto lock = vault.lock_unattributed();
  if (!lock) {
    return pass_on<void>(lock.error());
  }
  auto options = vault.log_options(LogKind::rejections, std::nullopt,
                                   vault.layout().unattributed_rejections());
  if (!options) {
    return pass_on<void>(options.error());
  }
  if (const auto& head = vault.registry().state().unattributed_head(); head.has_value()) {
    options.value().known_heads.push_back(*head);
  }
  const auto log = SegmentedLog::open(vault.files(), std::move(options).value(), {});
  return log ? area.move_end(*log.value()) : pass_on<void>(log.error());
}

// ---- One tenant -----------------------------------------------------------------------------

class TenantRepair {
 public:
  TenantRepair(Vault& vault, std::string tenant_id, TenantLayout layout)
      : vault_(&vault),
        tenant_id_(std::move(tenant_id)),
        layout_(std::move(layout)),
        area_(vault.files(), layout_.recovery) {}

  [[nodiscard]] VaultResult<TenantRecovery> run() {
    using Step = VaultResult<void> (TenantRepair::*)();
    // The order matters. Every step rests on what the steps before it made durable, and after a
    // stop between two of them the next run finds what is left to do.
    constexpr std::array<Step, 12> kSteps{&TenantRepair::open,
                                          &TenantRepair::move_damaged_ends,
                                          &TenantRepair::flush,
                                          &TenantRepair::finish_disposition,
                                          &TenantRepair::record_ends_and_abort,
                                          &TenantRepair::check_objects,
                                          &TenantRepair::remove_disposed,
                                          &TenantRepair::list_orphans,
                                          &TenantRepair::record_custody,
                                          &TenantRepair::close_releases,
                                          &TenantRepair::record_checkpoint,
                                          &TenantRepair::count_temporary_files};
    for (const auto step : kSteps) {
      if (auto done = (this->*step)(); !done) {
        return pass_on<TenantRecovery>(done.error());
      }
    }
    return VaultResult<TenantRecovery>::success(std::move(report_));
  }

 private:
  [[nodiscard]] VaultResult<void> open() {
    auto store = TenantStore::open_unfinished(*vault_, tenant_id_);
    if (!store) {
      return pass_on<void>(store.error());
    }
    store_ = std::move(store).value();
    return VaultResult<void>::success();
  }

  // Opening the store has checked every log against what the anchor and the other logs name of it.
  // What is damaged now, nothing durable rests on.
  [[nodiscard]] VaultResult<void> move_damaged_ends() {
    const std::array<const SegmentedLog*, 3> logs{&store_->ledger().log(), &store_->custody().log(),
                                                  &store_->rejections().log()};
    const auto damaged = [](const SegmentedLog* log) { return log->tail_damage().has_value(); };
    if (std::ranges::none_of(logs, damaged)) {
      return VaultResult<void>::success();
    }
    if (damaged(logs[0]) && damaged(logs[1])) {
      // Whoever writes the one has finished writing the other.
      return vault_fail<void>(VaultErrorCode::log_corrupt,
                              "both ledgers of " + tenant_id_ + " end in a damaged line");
    }
    for (const auto* log : logs) {
      if (auto moved = area_.move_end(*log); !moved) {
        return moved;
      }
    }
    return open();
  }

  // The last writer may have died between a write and its flush. The flush of the ledger here and
  // the one before a HELLO answer (Ingestor::coverage) are each other's only cover: neither is
  // removed because the tests still pass without it. AnswerAfterAStopTest fails without either.
  [[nodiscard]] VaultResult<void> flush() {
    if (auto synced = store_->ledger().sync(); !synced) {
      return synced;
    }
    if (auto synced = store_->custody().sync(); !synced) {
      return synced;
    }
    return store_->rejections().sync();
  }

  // Before any other entry: the custody record names the position of the tombstone.
  [[nodiscard]] VaultResult<void> finish_disposition() {
    const auto completed = complete_disposition(*store_);
    if (!completed) {
      return pass_on<void>(completed.error());
    }
    report_.dispositions_completed = completed.value();
    return VaultResult<void>::success();
  }
  // Someone decided it and both ledgers say so. Only the file is left.
  [[nodiscard]] VaultResult<void> remove_disposed() {
    const auto removed = remove_disposed_originals(*store_);
    if (!removed) {
      return pass_on<void>(removed.error());
    }
    report_.disposed_originals_removed = removed.value();
    return VaultResult<void>::success();
  }
  // Another program may still be at one that is younger. Its deadline passes, or it finishes.
  [[nodiscard]] VaultResult<void> close_releases() {
    const auto closed = close_abandoned_releases(*store_, vault_->sources().clock->now_utc());
    if (!closed) {
      return pass_on<void>(closed.error());
    }
    report_.releases_closed = closed.value();
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> append(const std::vector<LedgerDraft>& drafts) {
    if (drafts.empty()) {
      return VaultResult<void>::success();
    }
    const auto stored = store_->ledger().append(drafts, vault_->sources().clock->now_utc());
    return stored ? VaultResult<void>::success() : pass_on<void>(stored.error());
  }

  [[nodiscard]] VaultResult<void> record_ends_and_abort() {
    const auto& state = store_->ledger().state();
    auto ends =
        unrecorded_ends(area_, *vault_, tenant_id_, state.moved_ends(), &store_->custody().state());
    if (!ends) {
      return pass_on<void>(ends.error());
    }
    std::vector<LedgerDraft> drafts;
    for (const auto& end : ends.value()) {
      drafts.push_back(
          {.type = "recovery",
           .members = JsonValue::object({{"kind", end.kind},
                                         {"log_id", end.log_id},
                                         {"moved_bytes_hash", end.hash.to_string()},
                                         {"moved_bytes", evidence::to_decimal(end.bytes)},
                                         {"orphan_object_hashes", evidence::JsonArray()}})});
    }
    report_.moved = std::move(ends).value();
    if (const auto unfinished = state.unfinished(); unfinished.has_value()) {
      report_.aborted_batch = unfinished->batch_id;
      drafts.push_back(
          {.type = "batch_aborted",
           .members = JsonValue::object(
               {{"batch_id", unfinished->batch_id},
                {"accepted_position", evidence::to_decimal(unfinished->accepted_position)},
                {"reason", "commit_missing_at_recovery"}})});
    }
    return append(drafts);
  }

  // A batch that was committed and never answered is about to be confirmed. Its files were flushed
  // before its commit was written, and here is the last moment to make sure of them.
  [[nodiscard]] VaultResult<void> check_objects() {
    if (auto present = store_->check_objects(); !present) {
      return present;
    }
    for (const auto& acquisition : store_->unrecorded_acquisitions()) {
      if (auto whole = read_whole(store_->acquired(), acquisition.object); !whole) {
        return whole;
      }
      const auto* batch = store_->ledger().state().batch(acquisition.batch_id);
      if (batch != nullptr && batch->commit_position == acquisition.commit_position) {
        if (auto whole = read_whole(store_->derived(), batch->envelopes.hash); !whole) {
          return whole;
        }
      }
    }
    return VaultResult<void>::success();
  }
  [[nodiscard]] VaultResult<void> read_whole(const ObjectStore& objects,
                                             const Sha256Digest& hash) const {
    const auto& named = store_->ledger().state().named_objects();
    const auto found = named.find(hash);
    if (found == named.end()) {
      return vault_fail<void>(VaultErrorCode::internal_error, "an object without its entry");
    }
    const auto bytes = objects.get(hash, static_cast<std::size_t>(found->second));
    return bytes ? VaultResult<void>::success() : pass_on<void>(bytes.error());
  }

  [[nodiscard]] VaultResult<void> list_orphans() {
    const auto& state = store_->ledger().state();
    std::vector<LedgerDraft> drafts;
    evidence::JsonArray hashes;
    const auto close_entry = [&drafts, &hashes] {
      drafts.push_back(
          {.type = "recovery",
           .members = JsonValue::object({{"kind", "orphan_objects_listed"},
                                         {"log_id", nullptr},
                                         {"moved_bytes_hash", nullptr},
                                         {"moved_bytes", nullptr},
                                         {"orphan_object_hashes", std::move(hashes)}})});
      hashes = evidence::JsonArray();
    };
    for (const auto* objects : {&store_->acquired(), &store_->derived()}) {
      const auto listing = objects->list();
      if (!listing) {
        return pass_on<void>(listing.error());
      }
      for (const auto& object : listing.value().objects) {
        if (state.names_object(object.hash)) {
          continue;
        }
        ++report_.orphans_listed;
        hashes.emplace_back(object.hash.to_string());
        if (hashes.size() == kMaxOrphansPerEntry) {
          close_entry();
        }
      }
    }
    if (!hashes.empty()) {
      close_entry();
    }
    return append(drafts);
  }

  [[nodiscard]] VaultResult<void> record_custody() {
    report_.acquisitions_recorded = store_->unrecorded_acquisitions().size();
    if (auto recorded = store_->record_acquisitions(kBasisRecovery); !recorded) {
      return recorded;
    }
    std::vector<CustodyEntry> entries;
    const auto& registry = vault_->registry();
    for (const auto& event : registry.collector_events()) {
      const auto* owner = registry.state().enrollment(SubmitterType::collector, event.collector_id);
      if (owner == nullptr || owner->tenant_id != tenant_id_ ||
          store_->custody().state().registry_positions().contains(event.position)) {
        continue;
      }
      const auto stored = registry.log().read(event.location);
      if (!stored) {
        return pass_on<void>(stored.error());
      }
      auto entry = custody_of_event(stored.value());
      if (!entry) {
        return pass_on<void>(entry.error());
      }
      entries.push_back(std::move(entry).value());
    }
    report_.changes_recorded = entries.size();
    if (entries.empty()) {
      return VaultResult<void>::success();
    }
    const auto stored = store_->custody().append(entries);
    return stored ? VaultResult<void>::success() : pass_on<void>(stored.error());
  }

  // The record that belongs to a registry event about a collector.
  [[nodiscard]] static VaultResult<CustodyEntry> custody_of_event(const LogEntry& event) {
    const auto* details = event.body.find("details");
    const auto* actor_member = event.body.find("actor");
    const auto actor = actor_member == nullptr ? std::nullopt : actor_from_json(*actor_member);
    if (details == nullptr || !actor.has_value()) {
      return vault_fail<CustodyEntry>(VaultErrorCode::registry_invalid, "an event without actor");
    }
    auto reason = text_of(event.body, "reason");
    if (reason.empty()) {
      reason = kReason;
    }
    const auto* key = details->find("key_record");
    return VaultResult<CustodyEntry>::success(
        key == nullptr
            ? enrollment_change_entry(*actor, std::move(reason), event.position)
            : key_change_entry(*actor, std::move(reason), event.position, text_of(*key, "key_id")));
  }

  // Last, because the entry records the end of the custody ledger.
  [[nodiscard]] VaultResult<void> record_checkpoint() {
    const auto before = store_->ledger().log().head().position;
    auto recorded = store_->adopt_checkpoint(vault_->sources().clock->now_utc());
    report_.checkpoint_recorded = store_->ledger().log().head().position > before;
    return recorded;
  }

  [[nodiscard]] VaultResult<void> count_temporary_files() {
    std::vector<std::string> paths;
    const std::array<std::pair<const ObjectStore*, const std::string*>, 3> stores{
        {{&store_->acquired(), &layout_.acquired},
         {&store_->derived(), &layout_.derived},
         {&store_->quarantine(), &layout_.quarantine}}};
    for (const auto& [objects, directory] : stores) {
      const auto listing = objects->list();
      if (!listing) {
        return pass_on<void>(listing.error());
      }
      for (const auto& stray : listing.value().strays) {
        paths.push_back(*directory + "/" + stray);
      }
    }
    const auto kept = area_.list();
    if (!kept) {
      return pass_on<void>(kept.error());
    }
    for (const auto& stray : kept.value().strays) {
      paths.push_back(layout_.recovery + "/" + stray);
    }
    for (const auto& path : paths) {
      const auto status = vault_->files().status(path);
      if (!status) {
        return pass_on<void>(status.error());
      }
      ++report_.temporary_files;
      report_.temporary_bytes += status.value().size;
    }
    return VaultResult<void>::success();
  }

  Vault* vault_;
  std::string tenant_id_;
  TenantLayout layout_;
  RecoveryArea area_;
  std::unique_ptr<TenantStore> store_;
  TenantRecovery report_;
};

}  // namespace

VaultResult<RecoveredVault> recover_vault(VaultFileSystem& files, const std::string& root,
                                          Sources sources, Tool tool) {
  auto opened = Vault::open_without_registry(files, root, sources, std::move(tool));
  if (!opened) {
    return pass_on<RecoveredVault>(opened.error());
  }
  RecoveredVault outcome{.vault = std::move(opened).value(), .moved = {}};
  auto& vault = *outcome.vault;
  RecoveryArea area(files, vault.layout().recovery());
  auto registry = vault.open_registry();
  if (!registry && registry.error().code == VaultErrorCode::log_tail_damaged) {
    if (auto repaired = repair_registry(vault, vault.registry_options(), area); !repaired) {
      return pass_on<RecoveredVault>(repaired.error());
    }
    registry = vault.open_registry();
  }
  if (!registry) {
    return pass_on<RecoveredVault>(registry.error());
  }
  if (auto repaired = repair_unattributed(vault, area); !repaired) {
    return pass_on<RecoveredVault>(repaired.error());
  }
  auto ends =
      unrecorded_ends(area, vault, std::nullopt, vault.registry().state().moved_ends(), nullptr);
  if (!ends) {
    return pass_on<RecoveredVault>(ends.error());
  }
  for (const auto& end : ends.value()) {
    const auto stored = vault.registry().append(
        [&end](const RegistryState&) {
          return VaultResult<RegistryEvent>::success(
              recovery_event(end.kind, end.log_id, end.hash, end.bytes));
        },
        vault_actor(vault.config().vault_id),
        Justification{.reason = std::string(kReason), .change_ref = ""},
        vault.sources().clock->now_utc());
    if (!stored) {
      return pass_on<RecoveredVault>(stored.error());
    }
  }
  outcome.moved = std::move(ends).value();
  return VaultResult<RecoveredVault>::success(std::move(outcome));
}

VaultResult<TenantRecovery> recover_tenant(Vault& vault, const std::string& tenant_id) {
  auto layout = vault.layout().tenant(tenant_id);
  if (!layout) {
    return pass_on<TenantRecovery>(layout.error());
  }
  const auto lock = vault.lock_tenant(tenant_id);
  if (!lock) {
    return pass_on<TenantRecovery>(lock.error());
  }
  return TenantRepair(vault, tenant_id, std::move(layout).value()).run();
}

}  // namespace agentforge::forensics
