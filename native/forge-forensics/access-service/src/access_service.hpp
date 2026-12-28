#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <ostream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/access/access_request.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/access.hpp"
#include "agentforge/forensics/deadline_file_system.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/layout.hpp"
#include "agentforge/forensics/log_watch.hpp"
#include "agentforge/forensics/tenant_store.hpp"
#include "agentforge/forensics/vault.hpp"
#include "agentforge/forensics/verification.hpp"
#include "evidence_tool.hpp"

/// forge-accessd: a vault process that stays open and answers signed access requests over a local
/// socket (ADR-0040 section 12.5, evidence-access-v1 section 7 "the target"). It exists because a
/// program that opens the vault for one request reads every log of the tenant first, and that time
/// grows with the vault.
///
/// What it is and is not:
/// - It serves the operations of evidence-access-v1: the four that read, and registering a scope
///   and stating a custody fact (the owner's decision of 2026-12-24; serve_statements turns the
///   last three off). For a case with a hold in force it takes any valid scope version, as the
///   command does, and the hold keeps protecting everything it did. It never deletes, disposes of,
///   exports or ingests anything and changes no hold, retention rule or key: everything an
///   operator does stays with the command.
/// - It never ingests. A read still appends its custody records itself: the attempt before the
///   document leaves and the outcome after. For those it takes the tenant's lock like every other
///   program, so there is one writer at a time, as before.
/// - It verifies every tenant in full before it serves anything, and says so while it does.
/// - It makes sure that the files are still the ones it verified (LogWatch): before a call reads,
///   after it has read and before its attempt is recorded, and once more when the document is
///   ready and before a byte of it leaves. When it cannot show that, nothing is released and the
///   tenant is refused until the service is started again, which verifies it in full. The same
///   follows when a stored object that a call reads is not the one the ledger names. When it could
///   not be read at all, the tenant is refused until a full verification has passed. What another
///   program appended under the lock is read and verified like every entry, and is no change in
///   this sense.
///
/// Everything here runs on one thread, the one that owns the vault. Only StatusBoard and
/// ServiceEvents are shared with the thread that talks to callers.
namespace agentforge::forensics {

inline constexpr std::string_view kAccessdName = "forge-accessd";

enum class ServiceState : std::uint8_t {
  /// The first full verification is running. Nothing is served.
  verifying,
  /// Every tenant was looked at. Those that verified are served.
  ready,
  /// The vault as a whole cannot be shown to be intact. Nothing is served until a restart.
  refusing,
};
[[nodiscard]] std::string_view to_string(ServiceState state) noexcept;

/// What the service says about itself, for the thread that answers callers. Thread-safe.
///
/// It repeats what the vault's thread said last. When that thread hangs, the state stays what it
/// was, and `last_finished_at_utc` stands still. While the state is ready it moves about once a
/// second, or with every call; it also stands still while a tenant is verified in one piece.
class StatusBoard {
 public:
  void set(ServiceState state, std::string document);
  [[nodiscard]] ServiceState state() const;
  /// One JSON object and a line feed. Names and counts, never evidence.
  [[nodiscard]] std::string document() const;

 private:
  mutable std::mutex mutex_;
  ServiceState state_ = ServiceState::verifying;
  std::string document_ = "{\"state\":\"verifying\"}\n";
};

/// One JSON object per line for whoever runs the service: the time, the event and its details. No
/// line holds evidence or a key. Thread-safe.
class ServiceEvents {
 public:
  /// Both outlive this.
  ServiceEvents(std::ostream& out, evidence::Clock& clock) : out_(&out), clock_(&clock) {}
  void write(std::string_view event, evidence::JsonValue details);
  /// A caller that was turned away. `user`: unset when the system did not name one. `recorded`: its
  /// note is in the log of refusals without a tenant.
  void turned_away(std::optional<std::uint32_t> user, bool recorded);

 private:
  std::mutex mutex_;
  std::ostream* out_;
  evidence::Clock* clock_;
};

struct AccessServiceOptions {
  /// How long a call may take from the receipt of its request until its data has left: 1 to 30.
  std::int64_t time_limit_seconds = 6;
  /// A tenant is verified in full again when its last verification is this old. Zero: only at the
  /// start.
  std::chrono::seconds verify_every{86'400};
  /// That second verification runs in slices between calls, one slice in each upkeep(). A slice
  /// ends with the first step after this time. A step reads one megabyte of a log, compares the
  /// logs with each other and with the names of the objects, or reads the objects of one batch.
  std::chrono::milliseconds verify_slice{100};
  /// A tenant that could not be verified yet, because a file could not be read for a moment, is
  /// verified again after this long, and so is one of which a call could not read something. One
  /// whose files are not what was verified is never tried again by itself: a person looks at it and
  /// starts the service again.
  std::chrono::seconds retry_refused{60};
  /// The same for a tenant that could not be verified because a lock was held. Sooner, because the
  /// service waits for a lock only briefly and nothing was found wrong.
  std::chrono::seconds retry_busy{5};
  /// Also serve the operations that do not read: registering a scope and stating a custody fact
  /// (kind scope and record in operations.json). The same code serves them as in the command,
  /// under the tenant's lock, with the same checks and the same time limit as a read. Off: they
  /// are refused with operation_unsupported, on record.
  bool serve_statements = true;
  /// How many requests are remembered until they expire, so that none is taken twice. When all of
  /// them are still valid, one more is refused with limit_exceeded and never taken unremembered.
  std::size_t remembered_requests = 4'096;
  /// Write one event for every call with the time each of its steps took. Names and durations.
  bool call_times = false;
};

/// When the last byte of a request was read from its caller.
struct Receipt {
  evidence::UtcTime at_utc;
  std::chrono::steady_clock::time_point at;
};

class AccessService {
 public:
  /// `vault` was opened through recovery. `limits`: the file system the vault was opened on, when
  /// it is one that can bound the wait for a lock; null in a test that needs none. All outlive
  /// the service.
  AccessService(Vault& vault, DeadlineFileSystem* limits, AccessServiceOptions options,
                StatusBoard& board, ServiceEvents& events);

  /// Verifies the registry's files and then every tenant in full: recovery, every entry of the
  /// logs, every stored object. Afterwards the board says ready, or refusing with the reason. While
  /// another program holds the registry's lock it still says verifying, and upkeep() starts again.
  void start();

  /// Serves one request document and writes one response document to `out`, flushed. Returns the
  /// status that follows it (evidence-access-v1 section 7). The outcome of a release is recorded
  /// after `out` took the document: `out` fails when the caller did not get it.
  [[nodiscard]] ToolStatus serve(std::string_view document, const Receipt& receipt,
                                 std::ostream& out);

  /// Whether what serve() writes to `out` now is the document of a release. That may leave until
  /// the call's time limit and no longer. A refusal releases nothing, so it may leave later.
  [[nodiscard]] bool releasing() const noexcept { return releasing_; }

  /// A caller that the channel turned away because of who it is. Recorded where a request that
  /// nobody signed is, unless the lock of that log is not free soon: the event says which. `user`
  /// is unset when the operating system did not say who it is.
  void note_turned_away(std::optional<std::uint32_t> user);

  /// What is done while nobody asks: it reads what other processes appended to every tenant, holds
  /// the files against the record, records the outcome of releases that were abandoned, and takes a
  /// scheduled verification one slice further. A tenant that is new or that could not be verified
  /// yet is verified in one piece, one in each call. No lock is waited for longer than for a call.
  void upkeep();

  [[nodiscard]] ServiceState state() const noexcept { return state_; }

 private:
  /// upkeep(), without saying that it ended.
  void look_after_tenants();
  /// The thread that owns the vault has finished something, now. Published in the state, so that
  /// whoever asks sees whether it still works: another thread answers that question.
  void note_finished();
  /// A scheduled verification of a tenant that is served meanwhile. The store verified every entry
  /// when it read it. This reads all of it again: the files of the logs and of the registry against
  /// their record, the comparisons of TenantStore::check_again, and every object.
  struct RunningCheck {
    RunningCheck(TenantStore& store, evidence::UtcTime now)
        : began_at_utc(now),
          entries(store.ledger().log().head().position),
          objects(store, VerificationScope::logs_and_objects) {}

    evidence::UtcTime began_at_utc;
    std::uint64_t entries;
    LogWatch::Place registry;
    LogWatch::Place ledger;
    LogWatch::Place custody;
    LogWatch::Place rejections;
    /// Until then an error is about the registry, which is every tenant's.
    bool registry_read = false;
    bool compared = false;
    SteppedVerification objects;
  };
  enum class TenantState : std::uint8_t { verifying, ready, refusing };
  struct Tenant {
    explicit Tenant(std::string tenant_id) : id(std::move(tenant_id)) {}

    std::string id;
    TenantState state = TenantState::verifying;
    std::unique_ptr<TenantStore> store;
    /// Uses the store.
    std::unique_ptr<RunningCheck> check;
    LogWatch ledger;
    LogWatch custody;
    LogWatch rejections;
    /// Why it is refused. For the operator.
    std::string problem;
    /// The files were not what was verified, or do not verify. Only a new start asks again.
    bool until_restart = false;
    /// It is refused only because a lock was not free.
    bool busy = false;
    /// Everything the logs held then was read since. For a verification in slices, its beginning.
    std::optional<evidence::UtcTime> verified_at_utc;
    std::string verification_custody_id;
    std::uint64_t entries_at_verification = 0;
    std::chrono::steady_clock::time_point looked_at;
  };

  class Steps;
  [[nodiscard]] ToolStatus serve_one(std::string_view document, const Receipt& receipt,
                                     std::ostream& out, Steps& steps);
  /// The refusal that every caller gets now, if there is one. Reads what was appended to the
  /// registry and holds its files against the record.
  [[nodiscard]] std::optional<evidence::access::AccessRefusal> refuses_everyone();
  /// Why a tenant that this does not know is not served: it is new, or the vault has none.
  [[nodiscard]] evidence::access::AccessRefusal not_served_here(const std::string& tenant_id,
                                                                const AccessContext& context);
  /// Why the tenant cannot be served now, if so.
  [[nodiscard]] std::optional<evidence::access::AccessRefusal> check_before_call(Tenant& tenant);
  /// Takes the tenant's lock for a moment, reads what was appended and checks the files.
  [[nodiscard]] VaultResult<void> look_now(Tenant& tenant);
  [[nodiscard]] ToolStatus answer(Tenant& tenant, const AccessCall& call, std::ostream& out,
                                  Steps& steps);
  /// What a call found out about the tenant, and what follows. `broken`: the files were not shown
  /// to be the ones that were verified. `doubtful`: what_a_read_found().
  void conclude(Tenant& tenant, std::optional<VaultError> broken,
                const std::optional<VaultError>& doubtful);
  [[nodiscard]] Tenant* find(std::string_view tenant_id);
  /// Recovery, a new store, the record of its files and the full verification.
  [[nodiscard]] VaultResult<void> verify(Tenant& tenant);
  /// One try of it. false, only when it `may_ask_again`: another try is needed.
  [[nodiscard]] VaultResult<bool> verify_once(Tenant& tenant, const TenantLayout& layout,
                                              bool may_ask_again);
  void verify_and_note(Tenant& tenant);
  static void close(Tenant& tenant);
  /// Verifies a tenant that is new, or refused and due again. false: there is none.
  [[nodiscard]] bool verify_one_that_waits();
  /// upkeep() for one tenant that is served. `has_its_turn`: also a slice of its verification.
  /// false: the registry is not what was verified, and nobody is served any more.
  [[nodiscard]] bool look_after(Tenant& tenant, bool has_its_turn);
  /// The tenant whose scheduled verification is under way or, when there is none, due.
  [[nodiscard]] Tenant* next_to_verify();
  /// One slice of it. The caller holds the tenant's lock and has just checked its files. An error
  /// means that the tenant is not shown to be intact.
  [[nodiscard]] VaultResult<void> verify_a_slice(Tenant& tenant);
  /// false: the last step was done before.
  [[nodiscard]] VaultResult<bool> verify_a_step(Tenant& tenant);
  [[nodiscard]] VaultResult<void> end_check(Tenant& tenant);
  void say_verified(const Tenant& tenant);
  [[nodiscard]] VaultResult<void> check_files(Tenant& tenant);
  /// A release that nobody ended within its time has an unknown outcome, and that is recorded. The
  /// caller holds the tenant's lock and has just checked its files. No release of this process can
  /// be under way then: one thread serves the calls and does this.
  [[nodiscard]] VaultResult<void> close_releases(Tenant& tenant);
  /// The registry as it is now, and its files against their record.
  [[nodiscard]] VaultResult<void> registry_current();
  /// A refusal belongs in the log of refusals without a tenant and is not there. Nothing in the
  /// vault says so, so the service's own output does.
  void say_not_recorded(evidence::access::AccessErrorCode code);
  void refuse_tenant(Tenant& tenant, const VaultError& error);
  void refuse_everything(const VaultError& error);
  [[nodiscard]] ToolStatus refuse(const evidence::access::AccessRefusal& refusal,
                                  std::ostream& out);
  void publish();
  [[nodiscard]] evidence::JsonValue describe() const;

  Vault* vault_;
  DeadlineFileSystem* limits_;
  AccessServiceOptions options_;
  StatusBoard* board_;
  ServiceEvents* events_;
  ServiceState state_ = ServiceState::verifying;
  std::string problem_;
  evidence::UtcTime started_at_utc_;
  std::optional<evidence::UtcTime> ready_at_utc_;
  LogWatch registry_watch_;
  /// Every authentic request since the start, until it expires. After a restart the attempt number
  /// on the custody ledger is what refuses a second use.
  evidence::access::NonceWindow used_requests_;
  std::vector<Tenant> tenants_;
  bool releasing_ = false;
  std::uint64_t served_ = 0;
  std::uint64_t refused_ = 0;
  std::uint64_t turned_away_ = 0;
  std::optional<evidence::UtcTime> last_finished_at_utc_;
};

}  // namespace agentforge::forensics
