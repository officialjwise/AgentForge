#include "access_service.hpp"

#include <algorithm>
#include <array>
#include <sstream>
#include <utility>
#include <variant>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/access/errors.hpp"
#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/verification.hpp"
#include "agentforge/forensics/access.hpp"
#include "agentforge/forensics/access_door.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/recovery.hpp"
#include "agentforge/forensics/release.hpp"
#include "agentforge/forensics/verification.hpp"
#include "release_to.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::access::AccessErrorCode;
using evidence::access::AccessRefusal;

/// No lock that another program holds is waited for longer, whatever the vault's thread does once
/// it serves: that one thread serves all tenants, and every call behind it waits as well. The
/// ingestion service waits as long for a batch. Whoever gets lock_timeout asks again.
constexpr std::chrono::milliseconds kLockWait{250};
/// In the regular round over the tenants all locks of one tenant together get less.
constexpr std::chrono::milliseconds kUpkeepLockWait{100};

/// While it lives, no lock is waited for longer than kLockWait, and none past `until`.
class ShortWaits {
 public:
  explicit ShortWaits(DeadlineFileSystem* files,
                      std::optional<DeadlineFileSystem::Time> until = std::nullopt)
      : files_(files) {
    if (files_ != nullptr) {
      files_->wait_for_locks_until(until);
      files_->wait_for_a_lock_at_most(kLockWait);
    }
  }
  ShortWaits(const ShortWaits&) = delete;
  ShortWaits& operator=(const ShortWaits&) = delete;
  ShortWaits(ShortWaits&&) = delete;
  ShortWaits& operator=(ShortWaits&&) = delete;
  ~ShortWaits() {
    if (files_ != nullptr) {
      files_->wait_for_locks_until(std::nullopt);
      files_->wait_for_a_lock_at_most(std::nullopt);
    }
  }

 private:
  DeadlineFileSystem* files_;
};

/// An error after which the files can no longer be taken as verified. Anything else passes: a
/// lock that was not free, a call that came too late.
[[nodiscard]] bool breaks_trust(const VaultError& error) {
  if (error.code == VaultErrorCode::writer_stopped) {
    return true;  // A log of the open store no longer reads. Only a new store does.
  }
  return refusal_of(error).code == AccessErrorCode::vault_unverified;
}

/// Does the operation read evidence or custody records from the disk to answer?
[[nodiscard]] bool reads_the_vault(const evidence::access::AccessQuery& query) noexcept {
  return std::holds_alternative<evidence::access::EvidenceListQuery>(query) ||
         std::holds_alternative<evidence::access::EvidenceGetQuery>(query) ||
         std::holds_alternative<evidence::access::CustodyHistoryQuery>(query);
}

/// What it says about the tenant when the vault refused such a call with this code. Unset: nothing.
///
/// vault_unverified: something the ledger names was read, and it is not what the ledger names. The
/// rest of the tenant is in doubt, as it is when a log changed. internal_error: something could not
/// be read at all, a stored object that is missing among them. That may pass, so a full
/// verification decides.
[[nodiscard]] std::optional<VaultError> what_a_read_found(AccessErrorCode code) {
  if (code == AccessErrorCode::vault_unverified) {
    return VaultError{.code = VaultErrorCode::log_corrupt,
                      .detail = "a call read something that is not what the ledger names"};
  }
  if (code == AccessErrorCode::internal_error) {
    return VaultError{.code = VaultErrorCode::io_error,
                      .detail = "a call could not read something that the ledger names"};
  }
  return std::nullopt;
}

/// A full verification that ended with another verdict than pass.
[[nodiscard]] VaultResult<void> passed(const TenantVerification& verified) {
  if (verified.verdict == evidence::Verdict::pass) {
    return VaultResult<void>::success();
  }
  std::string detail = "the full verification ended with ";
  detail += evidence::to_string(verified.verdict);
  detail += "; custody record ";
  detail += verified.custody_id;
  return vault_fail<void>(VaultErrorCode::log_corrupt, std::move(detail));
}

[[nodiscard]] std::string say(const VaultError& error) {
  return std::string(to_string(error.code)) + ": " + error.detail;
}

/// The files of one directory as the file system describes them.
using Listing = std::vector<std::pair<std::string, FileStatus>>;

/// A directory that is not there yet lists as empty: a tenant that never stored anything.
[[nodiscard]] VaultResult<Listing> look_at(VaultFileSystem& files, const std::string& directory) {
  const auto there = files.status(directory);
  if (!there) {
    return VaultResult<Listing>::failure(there.error());
  }
  if (!there.value().exists) {
    return VaultResult<Listing>::success({});
  }
  const auto names = files.list(directory);
  if (!names) {
    return VaultResult<Listing>::failure(names.error());
  }
  Listing found;
  const auto prefix = directory + "/";
  for (const auto& name : names.value()) {
    const auto status = files.status(prefix + name);
    if (!status) {
      return VaultResult<Listing>::failure(status.error());
    }
    found.emplace_back(name, status.value());
  }
  return VaultResult<Listing>::success(std::move(found));
}

/// The files of the tenant's three logs.
[[nodiscard]] VaultResult<std::vector<Listing>> look_at_logs(VaultFileSystem& files,
                                                             const TenantLayout& layout) {
  std::vector<Listing> found;
  for (const auto* directory : {&layout.ledger, &layout.custody, &layout.rejections}) {
    auto listing = look_at(files, *directory);
    if (!listing) {
      return VaultResult<std::vector<Listing>>::failure(listing.error());
    }
    found.push_back(std::move(listing).value());
  }
  return VaultResult<std::vector<Listing>>::success(std::move(found));
}

[[nodiscard]] bool same(const Listing& one, const Listing& other) {
  return std::ranges::equal(one, other, [](const auto& left, const auto& right) {
    return left.first == right.first && same_file_state(left.second, right.second);
  });
}

[[nodiscard]] std::string_view state_word(bool ready, bool refusing) noexcept {
  if (ready) {
    return "ready";
  }
  return refusing ? "refusing" : "verifying";
}

[[nodiscard]] JsonValue text_or_null(const std::string& text) {
  return text.empty() ? JsonValue(nullptr) : JsonValue(text);
}

[[nodiscard]] JsonValue time_or_null(const std::optional<evidence::UtcTime>& time) {
  return time.has_value() ? JsonValue(evidence::format_utc(*time)) : JsonValue(nullptr);
}

}  // namespace

std::string_view to_string(ServiceState state) noexcept {
  switch (state) {
    case ServiceState::verifying:
      return "verifying";
    case ServiceState::ready:
      return "ready";
    case ServiceState::refusing:
      return "refusing";
  }
  return "refusing";
}

void StatusBoard::set(ServiceState state, std::string document) {
  const std::scoped_lock guard(mutex_);
  state_ = state;
  document_ = std::move(document);
}

ServiceState StatusBoard::state() const {
  const std::scoped_lock guard(mutex_);
  return state_;
}

std::string StatusBoard::document() const {
  const std::scoped_lock guard(mutex_);
  return document_;
}

void ServiceEvents::turned_away(std::optional<std::uint32_t> user, bool recorded) {
  write("turned_away",
        JsonValue::object(
            {{"user", user.has_value() ? JsonValue(evidence::to_decimal(std::uint64_t{*user}))
                                       : JsonValue(nullptr)},
             {"recorded", recorded}}));
}

void ServiceEvents::write(std::string_view event, JsonValue details) {
  const std::scoped_lock guard(mutex_);
  auto line = JsonValue::object({{"time_utc", evidence::format_utc(clock_->now_utc())},
                                 {"event", std::string(event)},
                                 {"details", std::move(details)}});
  if (const auto text = evidence::canonicalize(line); text) {
    *out_ << text.value() << '\n';
    out_->flush();
  }
}

/// The steps of one call and how long each took, for whoever measures it. Names and durations,
/// nothing of the call but the name of its operation.
class AccessService::Steps {
 public:
  explicit Steps(std::chrono::steady_clock::time_point received)
      : received_(received), last_(received) {}

  /// `step` ended now. It began when the one before it ended, the first one at the receipt.
  void done(std::string_view step) {
    const auto now = std::chrono::steady_clock::now();
    steps_.push_back(JsonValue::object(
        {{"step", std::string(step)}, {"microseconds", microseconds(now - last_)}}));
    last_ = now;
  }
  void is_for(std::string_view operation) { operation_ = operation; }

  [[nodiscard]] JsonValue describe(ToolStatus status) {
    return JsonValue::object({{"operation", text_or_null(operation_)},
                              {"status", static_cast<int>(status)},
                              {"total_microseconds", microseconds(last_ - received_)},
                              {"steps", std::move(steps_)}});
  }

 private:
  [[nodiscard]] static std::int64_t microseconds(std::chrono::steady_clock::duration time) {
    return std::chrono::duration_cast<std::chrono::microseconds>(time).count();
  }

  std::chrono::steady_clock::time_point received_;
  std::chrono::steady_clock::time_point last_;
  std::string operation_;
  evidence::JsonArray steps_;
};

AccessService::AccessService(Vault& vault, DeadlineFileSystem* limits, AccessServiceOptions options,
                             StatusBoard& board, ServiceEvents& events)
    : vault_(&vault),
      limits_(limits),
      options_(options),
      board_(&board),
      events_(&events),
      started_at_utc_(vault.sources().clock->now_utc()),
      used_requests_(options.remembered_requests,
                     evidence::access::AccessRequestPolicy{}.clock_skew_allowance) {
  vault.remember_verified_lines();
  publish();
}

AccessService::Tenant* AccessService::find(std::string_view tenant_id) {
  const auto found = std::ranges::find(tenants_, tenant_id, &Tenant::id);
  return found == tenants_.end() ? nullptr : &*found;
}

void AccessService::start() {
  if (const auto current = registry_current(); !current) {
    if (current.error().code != VaultErrorCode::lock_timeout) {
      refuse_everything(current.error());
      return;
    }
    // Another program holds the registry's lock, and nothing is known to be wrong. The state stays
    // as it is, nothing is served, and the next upkeep() begins once more.
    problem_ = say(current.error());
    publish();
    events_->write("start_put_off", JsonValue::object({{"problem", problem_}}));
    return;
  }
  problem_.clear();
  for (const auto& tenant_id : vault_->registry().state().tenants()) {
    tenants_.emplace_back(tenant_id);
  }
  publish();
  for (auto& tenant : tenants_) {
    verify_and_note(tenant);
  }
  state_ = ServiceState::ready;
  ready_at_utc_ = vault_->sources().clock->now_utc();
  note_finished();
  events_->write("ready", describe());
}

void AccessService::note_finished() {
  last_finished_at_utc_ = vault_->sources().clock->now_utc();
  publish();
}

VaultResult<void> AccessService::registry_current() {
  if (auto read = vault_->registry().refresh(); !read) {
    return read;
  }
  return registry_watch_.check(vault_->files(), vault_->registry().log());
}

VaultResult<void> AccessService::check_files(Tenant& tenant) {
  auto& files = vault_->files();
  if (auto same_files = tenant.ledger.check(files, tenant.store->ledger().log()); !same_files) {
    return same_files;
  }
  if (auto same_files = tenant.custody.check(files, tenant.store->custody().log()); !same_files) {
    return same_files;
  }
  return tenant.rejections.check(files, tenant.store->rejections().log());
}

VaultResult<void> AccessService::close_releases(Tenant& tenant) {
  const auto closed = close_abandoned_releases(*tenant.store, vault_->sources().clock->now_utc());
  if (!closed) {
    return VaultResult<void>::failure(closed.error());
  }
  if (closed.value() == 0) {
    return VaultResult<void>::success();
  }
  events_->write("releases_closed",
                 JsonValue::object({{"tenant_id", tenant.id},
                                    {"releases", evidence::to_decimal(closed.value())}}));
  return check_files(tenant);  // The records are this process's own appends.
}

void AccessService::close(Tenant& tenant) {
  tenant.check.reset();
  tenant.store.reset();
}

VaultResult<void> AccessService::verify(Tenant& tenant) {
  close(tenant);
  tenant.state = TenantState::verifying;
  tenant.looked_at = std::chrono::steady_clock::now();
  publish();
  const auto layout = vault_->layout().tenant(tenant.id);
  if (!layout) {
    return VaultResult<void>::failure(layout.error());
  }
  // Recovery takes the tenant's lock itself. Another writer may stop half-way between it and the
  // lock that is taken after it, and then recovery runs once more.
  auto verified = verify_once(tenant, layout.value(), true);
  if (verified && !verified.value()) {
    verified = verify_once(tenant, layout.value(), false);
  }
  return verified ? VaultResult<void>::success() : VaultResult<void>::failure(verified.error());
}

VaultResult<bool> AccessService::verify_once(Tenant& tenant, const TenantLayout& layout,
                                             bool may_ask_again) {
  using Verified = VaultResult<bool>;
  auto& files = vault_->files();
  tenant.store.reset();
  const auto recovered = recover_tenant(*vault_, tenant.id);
  if (!recovered) {
    return Verified::failure(recovered.error());
  }
  if (recovered.value().changed_something()) {
    events_->write("recovery", JsonValue::object({{"tenant_id", tenant.id}}));
  }
  const auto lock = vault_->lock_tenant(tenant.id);
  if (!lock) {
    return Verified::failure(lock.error());
  }
  // From here to the end no other writer changes the logs. The files are looked at before the
  // store reads them and after they were recorded: when both looks agree, what was recorded is
  // what was verified.
  const auto before = look_at_logs(files, layout);
  if (!before) {
    return Verified::failure(before.error());
  }
  auto store = TenantStore::open_locked(*vault_, tenant.id);
  if (!store) {
    const bool unfinished = store.error().code == VaultErrorCode::recovery_needed ||
                            store.error().code == VaultErrorCode::log_tail_damaged;
    return unfinished && may_ask_again ? Verified::success(false)
                                       : Verified::failure(store.error());
  }
  tenant.store = std::move(store).value();
  tenant.ledger = {};
  tenant.custody = {};
  tenant.rejections = {};
  if (const auto recorded = check_files(tenant); !recorded) {
    return Verified::failure(recorded.error());
  }
  const auto after = look_at_logs(files, layout);
  if (!after) {
    return Verified::failure(after.error());
  }
  if (!std::ranges::equal(before.value(), after.value(), same)) {
    // Opening a tenant for the first time creates its logs, and opening after a full segment
    // begins the next one. The second time nothing is left to create.
    return may_ask_again
               ? Verified::success(false)
               : vault_fail<bool>(VaultErrorCode::log_changed,
                                  "the logs changed while they were verified, under their lock");
  }
  const auto verified = verify_open_tenant(*tenant.store, VerificationScope::logs_and_objects,
                                           vault_actor(vault_->config().vault_id));
  if (!verified) {
    return Verified::failure(verified.error());
  }
  if (const auto intact = passed(verified.value()); !intact) {
    return Verified::failure(intact.error());
  }
  // The record of the verification is this process's own append.
  if (const auto recorded = check_files(tenant); !recorded) {
    return Verified::failure(recorded.error());
  }
  tenant.verified_at_utc = vault_->sources().clock->now_utc();
  tenant.verification_custody_id = verified.value().custody_id;
  tenant.entries_at_verification = tenant.store->ledger().log().head().position;
  tenant.problem.clear();
  tenant.state = TenantState::ready;
  return Verified::success(true);
}

void AccessService::verify_and_note(Tenant& tenant) {
  events_->write("verifying", JsonValue::object({{"tenant_id", tenant.id}}));
  if (const auto verified = verify(tenant); !verified) {
    refuse_tenant(tenant, verified.error());
    return;
  }
  say_verified(tenant);
}

void AccessService::say_verified(const Tenant& tenant) {
  publish();
  events_->write("verified",
                 JsonValue::object(
                     {{"tenant_id", tenant.id},
                      {"custody_id", tenant.verification_custody_id},
                      {"ledger_entries", evidence::to_decimal(tenant.entries_at_verification)}}));
}

AccessService::Tenant* AccessService::next_to_verify() {
  const auto running =
      std::ranges::find_if(tenants_, [](const Tenant& tenant) { return tenant.check != nullptr; });
  if (running != tenants_.end()) {
    return &*running;
  }
  const auto now = std::chrono::steady_clock::now();
  const auto due = std::ranges::find_if(tenants_, [&](const Tenant& tenant) {
    return tenant.state == TenantState::ready && options_.verify_every.count() > 0 &&
           now - tenant.looked_at >= options_.verify_every;
  });
  return due == tenants_.end() ? nullptr : &*due;
}

VaultResult<void> AccessService::verify_a_slice(Tenant& tenant) {
  const auto until = std::chrono::steady_clock::now() + options_.verify_slice;
  if (tenant.check == nullptr) {
    tenant.check =
        std::make_unique<RunningCheck>(*tenant.store, vault_->sources().clock->now_utc());
    events_->write("verifying_again", JsonValue::object({{"tenant_id", tenant.id}}));
    publish();
  }
  // At least one step, however short the time is.
  for (bool in_time = true; in_time; in_time = std::chrono::steady_clock::now() < until) {
    const auto more = verify_a_step(tenant);
    if (!more) {
      return VaultResult<void>::failure(more.error());
    }
    if (!more.value()) {
      return end_check(tenant);
    }
  }
  return VaultResult<void>::success();
}

VaultResult<bool> AccessService::verify_a_step(Tenant& tenant) {
  struct Files {
    LogWatch* watch;
    const SegmentedLog* log;
    LogWatch::Place* place;
  };
  auto& check = *tenant.check;
  if (!check.registry_read) {
    auto read = registry_watch_.reread(vault_->files(), vault_->registry().log(), check.registry);
    if (!read || read.value()) {
      return read;
    }
    check.registry_read = true;
  }
  const std::array<Files, 3> logs{{
      {.watch = &tenant.ledger, .log = &tenant.store->ledger().log(), .place = &check.ledger},
      {.watch = &tenant.custody, .log = &tenant.store->custody().log(), .place = &check.custody},
      {.watch = &tenant.rejections,
       .log = &tenant.store->rejections().log(),
       .place = &check.rejections},
  }};
  if (!check.compared) {
    for (const auto& files : logs) {
      auto read = files.watch->reread(vault_->files(), *files.log, *files.place);
      if (!read || read.value()) {
        return read;
      }
    }
    if (const auto compared = tenant.store->check_again(); !compared) {
      return VaultResult<bool>::failure(compared.error());
    }
    check.compared = true;
    return VaultResult<bool>::success(true);
  }
  return check.objects.step();
}

VaultResult<void> AccessService::end_check(Tenant& tenant) {
  const auto verified = tenant.check->objects.finish(vault_actor(vault_->config().vault_id));
  if (!verified) {
    return VaultResult<void>::failure(verified.error());
  }
  if (auto intact = passed(verified.value()); !intact) {
    return intact;
  }
  // The record of the verification is this process's own append.
  if (auto recorded = check_files(tenant); !recorded) {
    return recorded;
  }
  tenant.verified_at_utc = tenant.check->began_at_utc;
  tenant.verification_custody_id = verified.value().custody_id;
  tenant.entries_at_verification = tenant.check->entries;
  tenant.looked_at = std::chrono::steady_clock::now();
  tenant.check.reset();
  say_verified(tenant);
  return VaultResult<void>::success();
}

void AccessService::say_not_recorded(AccessErrorCode code) {
  events_->write("refusal_not_recorded",
                 JsonValue::object({{"code", std::string(to_string(code))}}));
}

void AccessService::refuse_tenant(Tenant& tenant, const VaultError& error) {
  close(tenant);
  tenant.state = TenantState::refusing;
  tenant.problem = say(error);
  tenant.until_restart = tenant.until_restart || breaks_trust(error);
  tenant.busy = error.code == VaultErrorCode::lock_timeout;
  tenant.looked_at = std::chrono::steady_clock::now();
  publish();
  events_->write("tenant_refused", JsonValue::object({{"tenant_id", tenant.id},
                                                      {"problem", tenant.problem},
                                                      {"until_restart", tenant.until_restart}}));
}

void AccessService::refuse_everything(const VaultError& error) {
  state_ = ServiceState::refusing;
  problem_ = say(error);
  for (auto& tenant : tenants_) {
    close(tenant);
    tenant.state = TenantState::refusing;
    tenant.problem = problem_;
    tenant.until_restart = true;
  }
  publish();
  events_->write("refusing", JsonValue::object({{"problem", problem_}}));
}

ToolStatus AccessService::refuse(const AccessRefusal& refusal, std::ostream& out) {
  refused_ += 1;
  std::ostringstream said;
  return cli::refuse_to(refusal, out, said);
}

ToolStatus AccessService::serve(std::string_view document, const Receipt& receipt,
                                std::ostream& out) {
  Steps steps(receipt.at);
  releasing_ = false;
  steps.done("waited_for_its_turn");
  const auto status = serve_one(document, receipt, out, steps);
  note_finished();  // And the counts.
  if (options_.call_times) {
    steps.done("ended");
    events_->write("call", steps.describe(status));
  }
  return status;
}

ToolStatus AccessService::serve_one(std::string_view document, const Receipt& receipt,
                                    std::ostream& out, Steps& steps) {
  // Every wait for a lock from here on is short, and ends with the call, the registry's included.
  const ShortWaits waits(limits_, receipt.at + std::chrono::seconds(options_.time_limit_seconds));

  if (const auto refusal = refuses_everyone(); refusal.has_value()) {
    return refuse(*refusal, out);
  }
  steps.done("registry_read_and_checked");
  const auto received = receive_request(*vault_, document, receipt.at_utc, &used_requests_);
  steps.done("request_checked");
  if (received.refusal.has_value() && !received.recorded) {
    say_not_recorded(received.refusal->code);
  }
  if (!received.call.has_value()) {
    return refuse(
        received.refusal.value_or(AccessRefusal{.code = AccessErrorCode::internal_error,
                                                .detail = "a request without a call",
                                                .registered_scope_version = std::nullopt}),
        out);
  }
  const auto& call = *received.call;
  steps.is_for(call.context.operation);
  // Before anything of the tenant is looked at: a request that was received before is not taken a
  // second time, whatever became of it then.
  auto refusal = received.refusal;
  Tenant* tenant = nullptr;
  if (!refusal.has_value()) {
    tenant = find(received.tenant_id);
    refusal = tenant == nullptr ? not_served_here(received.tenant_id, call.context)
                                : check_before_call(*tenant);
  }
  if (refusal.has_value()) {
    refused_ += 1;
    std::ostringstream said;
    return cli::refuse_to(call.context, {.refusal = std::move(refusal)}, out, said);
  }
  steps.done("appended_read_and_files_checked");
  return answer(*tenant, call, out, steps);
}

std::optional<AccessRefusal> AccessService::refuses_everyone() {
  if (state_ == ServiceState::verifying) {
    return AccessRefusal{.code = AccessErrorCode::lock_timeout,
                         .detail = "the service is still verifying the vault",
                         .registered_scope_version = std::nullopt};
  }
  if (state_ == ServiceState::refusing) {
    return AccessRefusal{.code = AccessErrorCode::vault_unverified,
                         .detail = problem_,
                         .registered_scope_version = std::nullopt};
  }
  if (const auto current = registry_current(); !current) {
    if (breaks_trust(current.error())) {
      refuse_everything(current.error());
    }
    return refusal_of(current.error());
  }
  return std::nullopt;
}

AccessRefusal AccessService::not_served_here(const std::string& tenant_id,
                                             const AccessContext& context) {
  const auto known = vault_->registry().state().tenants();
  if (std::ranges::find(known, tenant_id) != known.end()) {
    // Enrolled after the start. upkeep() verifies it; until then it is not served.
    return {.code = AccessErrorCode::lock_timeout,
            .detail = "the tenant is not verified yet",
            .registered_scope_version = std::nullopt};
  }
  auto unknown = refuse_unknown_tenant(*vault_, context);
  if (!unknown.recorded) {
    say_not_recorded(unknown.refusal.code);
  }
  return std::move(unknown.refusal);
}

std::optional<AccessRefusal> AccessService::check_before_call(Tenant& tenant) {
  if (tenant.state == TenantState::verifying) {
    return AccessRefusal{.code = AccessErrorCode::lock_timeout,
                         .detail = "the tenant is being verified",
                         .registered_scope_version = std::nullopt};
  }
  if (tenant.state == TenantState::refusing) {
    return AccessRefusal{.code = AccessErrorCode::vault_unverified,
                         .detail = tenant.problem,
                         .registered_scope_version = std::nullopt};
  }
  // First under a lock of its own, so that this code sees the error when the store or its files
  // are no longer what was verified. serve_to() only shows the refusal that follows.
  if (const auto intact = look_now(tenant); !intact) {
    const auto& error = intact.error();
    if (breaks_trust(error)) {
      refuse_tenant(tenant, error);
    }
    return refusal_of(error);
  }
  return std::nullopt;
}

VaultResult<void> AccessService::look_now(Tenant& tenant) {
  const auto lock = tenant.store->lock_current();
  return lock ? check_files(tenant) : VaultResult<void>::failure(lock.error());
}

ToolStatus AccessService::answer(Tenant& tenant, const AccessCall& call, std::ostream& out,
                                 Steps& steps) {
  // The files are looked at again inside the call, under the lock that the reading and the custody
  // record share: before anything is read, and after the reading before the attempt goes on record.
  std::optional<VaultError> broken;
  std::optional<VaultError> doubtful;
  const auto noted = [&broken](VaultResult<void> intact) {
    if (!intact) {
      broken = intact.error();
    }
    return intact;
  };
  int looks = 0;
  EvidenceAccess access(
      *tenant.store,
      {.deadline_seconds = options_.time_limit_seconds,
       .reads_only = !options_.serve_statements,
       .still_intact = [&](TenantStore& /*store*/) -> VaultResult<void> {
         steps.done(++looks == 1 ? "locked_and_appended_read" : "answer_read");
         auto intact = noted(check_files(tenant));
         steps.done(looks == 1 ? "files_checked_before_reading" : "files_checked_after_reading");
         return intact;
       }});
  // And a last time when the document is ready, just before it leaves. The lock is taken anew:
  // what another program stored in between is read and verified, and is no change. What is no
  // longer as it was verified is one, and then nothing leaves.
  const cli::ReleaseHooks hooks{
      .before_release = [&]() -> VaultResult<void> { return noted(look_now(tenant)); },
      .refused =
          [&](AccessErrorCode code) {
            if (reads_the_vault(call.query)) {
              doubtful = what_a_read_found(code);
            }
          },
      .releasing = [this] { releasing_ = true; },
      .done = [&steps](std::string_view step) { steps.done(step); }};
  std::ostringstream said;
  const auto status = cli::serve_to(access, call, *vault_->sources().clock, out, said, hooks);
  if (status == ToolStatus::ok) {
    served_ += 1;
  } else {
    refused_ += 1;
    if (!said.str().empty()) {
      events_->write("not_served", JsonValue::object({{"said", said.str()}}));
    }
  }
  conclude(tenant, std::move(broken), doubtful);
  return status;
}

void AccessService::conclude(Tenant& tenant, std::optional<VaultError> broken,
                             const std::optional<VaultError>& doubtful) {
  if (!broken.has_value() && (tenant.store->ledger().log().found_changed() ||
                              tenant.store->custody().log().found_changed())) {
    // The call read an entry again and it was not the verified one. The caller has its refusal.
    broken = VaultError{.code = VaultErrorCode::log_changed,
                        .detail = "an entry that was read again is not the one that was verified"};
  }
  if (broken.has_value()) {
    if (breaks_trust(*broken)) {
      refuse_tenant(tenant, *broken);
    }
  } else if (doubtful.has_value()) {
    // Not served again by itself: until a restart when what was read is not what was verified, and
    // otherwise until a full verification has passed (retry_refused).
    refuse_tenant(tenant, *doubtful);
  }
}

void AccessService::note_turned_away(std::optional<std::uint32_t> user) {
  turned_away_ += 1;
  const ShortWaits waits(limits_);
  const bool recorded =
      state_ == ServiceState::ready &&
      record_turned_away(
          *vault_,
          {.code = AccessErrorCode::caller_not_authenticated,
           .detail = user.has_value() ? "the local user at the socket is not the one served"
                                      : "the system did not say which local user is at the socket",
           .registered_scope_version = std::nullopt});
  events_->turned_away(user, recorded);
  note_finished();
}

void AccessService::upkeep() {
  look_after_tenants();
  note_finished();
}

void AccessService::look_after_tenants() {
  if (state_ == ServiceState::verifying) {
    start();  // It was put off. Nobody is served meanwhile, so it may wait for a lock as usual.
    return;
  }
  if (state_ != ServiceState::ready) {
    return;
  }
  const ShortWaits waits(limits_);
  if (const auto current = registry_current(); !current) {
    if (breaks_trust(current.error())) {
      refuse_everything(current.error());
    }
    return;
  }
  if (verify_one_that_waits()) {
    return;
  }
  const auto* const turn = next_to_verify();
  for (auto& tenant : tenants_) {
    if (tenant.state == TenantState::ready && !look_after(tenant, &tenant == turn)) {
      return;
    }
  }
}

bool AccessService::verify_one_that_waits() {
  for (const auto& tenant_id : vault_->registry().state().tenants()) {
    if (find(tenant_id) == nullptr) {
      tenants_.emplace_back(tenant_id);
      verify_and_note(tenants_.back());
      return true;
    }
  }
  const auto now = std::chrono::steady_clock::now();
  for (auto& tenant : tenants_) {
    const auto pause = tenant.busy ? options_.retry_busy : options_.retry_refused;
    if (tenant.state == TenantState::refusing && !tenant.until_restart &&
        now - tenant.looked_at >= pause) {
      verify_and_note(tenant);
      return true;
    }
  }
  return false;
}

bool AccessService::look_after(Tenant& tenant, bool has_its_turn) {
  if (limits_ != nullptr) {
    limits_->wait_for_locks_until(std::chrono::steady_clock::now() + kUpkeepLockWait);
  }
  const auto lock = tenant.store->lock_current();
  auto current = lock ? check_files(tenant) : VaultResult<void>::failure(lock.error());
  if (limits_ != nullptr) {
    limits_->wait_for_locks_until(std::nullopt);
  }
  if (current) {
    current = close_releases(tenant);
  }
  const bool slice = current && has_its_turn;
  if (slice) {
    current = verify_a_slice(tenant);
  }
  if (slice && !current && !tenant.check->registry_read && breaks_trust(current.error())) {
    refuse_everything(current.error());
    return false;
  }
  if (!current && (slice || breaks_trust(current.error()))) {
    refuse_tenant(tenant, current.error());
  }
  return true;
}

JsonValue AccessService::describe() const {
  evidence::JsonArray tenants;
  for (const auto& tenant : tenants_) {
    const bool ready = tenant.state == TenantState::ready;
    const std::uint64_t entries = ready ? tenant.store->ledger().log().head().position : 0;
    tenants.push_back(JsonValue::object({
        {"tenant_id", tenant.id},
        {"state", std::string(state_word(ready, tenant.state == TenantState::refusing))},
        {"verified_at_utc", time_or_null(tenant.verified_at_utc)},
        {"verification_custody_id", text_or_null(tenant.verification_custody_id)},
        {"verifying_again_since_utc",
         tenant.check == nullptr ? JsonValue(nullptr)
                                 : JsonValue(evidence::format_utc(tenant.check->began_at_utc))},
        {"ledger_entries", ready ? JsonValue(evidence::to_decimal(entries)) : JsonValue(nullptr)},
        {"ledger_entries_since_verification",
         ready ? JsonValue(evidence::to_decimal(entries - tenant.entries_at_verification))
               : JsonValue(nullptr)},
        {"problem", text_or_null(tenant.problem)},
    }));
  }
  return JsonValue::object({
      {"service", std::string(kAccessdName)},
      {"vault_id", vault_->config().vault_id},
      {"state", std::string(to_string(state_))},
      {"problem", text_or_null(problem_)},
      {"started_at_utc", evidence::format_utc(started_at_utc_)},
      {"ready_at_utc", time_or_null(ready_at_utc_)},
      {"last_finished_at_utc", time_or_null(last_finished_at_utc_)},
      {"time_limit_seconds", options_.time_limit_seconds},
      {"serves", options_.serve_statements ? "reads_and_statements" : "reads"},
      {"tenants", std::move(tenants)},
      {"served", evidence::to_decimal(served_)},
      {"refused", evidence::to_decimal(refused_)},
      {"turned_away", evidence::to_decimal(turned_away_)},
  });
}

void AccessService::publish() {
  auto text = evidence::canonicalize(describe());
  board_->set(state_, text ? text.value() + "\n" : std::string("{\"state\":\"refusing\"}\n"));
}

}  // namespace agentforge::forensics
