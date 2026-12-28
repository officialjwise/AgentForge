#pragma once

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/time.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/event_validator.hpp"
#include "agentforge/forensics/placement.hpp"
#include "agentforge/forensics/recovery.hpp"
#include "agentforge/forensics/rejection_log.hpp"
#include "agentforge/forensics/submission.hpp"
#include "agentforge/forensics/tenant_store.hpp"
#include "agentforge/forensics/vault.hpp"

/// The one way into the vault (FR-FOR-001, ADR-0040 section 5): a submission becomes durable
/// evidence or a recorded refusal before anyone hears of the outcome.
namespace agentforge::forensics {

enum class IngestStatus : std::uint8_t {
  accepted,
  /// The vault holds this batch already. Nothing new was stored.
  duplicate,
  /// The vault holds the whole range already, in other batches and without a contradiction.
  restated,
  refused,
};
[[nodiscard]] std::string_view to_string(IngestStatus status) noexcept;

/// What the submitter may be told. Except for `refused`, everything it names is durable.
struct IngestOutcome {
  IngestStatus status = IngestStatus::refused;
  /// refused: a reason of rejection-reasons.json, and a detail without content of the submission.
  std::string reason;
  std::string detail;
  /// refused: a part of the range is held already.
  bool partly_held = false;

  std::string tenant_id;
  std::string batch_id;
  /// Where the evidence ledger says it: the batch_commit, the batch_without_records or the
  /// range_restated entry; for a duplicate the entry of the batch held. 0 when refused.
  std::uint64_t ledger_position = 0;
  /// Of a newly accepted batch. Empty when it added no evidence.
  std::string first_evidence_id;
  std::string last_evidence_id;
  /// LedgerState::coverage of the submission's run, after this submission.
  std::optional<std::uint64_t> coverage;
};

/// Takes submissions for every tenant of a vault. Not thread-safe: the ingestion service calls it
/// from one writer thread. Other processes may write to the vault between two calls.
class Ingestor {
 public:
  /// Recovers and opens the store of every registered tenant. A tenant that recovery cannot repair
  /// is blocked and does not stop the others: see blocked(). `vault` comes from recover_vault().
  [[nodiscard]] static VaultResult<std::unique_ptr<Ingestor>> open(Vault& vault,
                                                                   RejectionLimits limits = {});

  /// For the ingestion service: its one thread stores for every tenant, so from now on it never
  /// waits long for the lock of one of them. See LockWait. A program that stores for itself, as
  /// `forge-evidence ingest` does, leaves this alone and waits as long as the vault always does.
  void store_for_many_tenants() noexcept { waits_briefly_ = true; }

  /// Checks a submission and commits it. An error means that nothing may be acknowledged: the
  /// submitter keeps its copy and sends it again. A refusal is a result, not an error, and stands
  /// even when it could not be written to the rejection log. One without a tenant waits in memory
  /// while another program holds the lock of its log: see refusals_waiting(). While another program
  /// holds the tenant's lock the error is lock_timeout: after the vault's usual wait, or after a
  /// quarter of a second at most when one thread stores for many tenants
  /// (store_for_many_tenants()).
  [[nodiscard]] VaultResult<IngestOutcome> ingest(const Submitter& submitter,
                                                  Submission submission);

  /// Records the refusal of something that never became a Submission: a frame that is too large, a
  /// payload that is no batch. `received` is empty when the bytes were not read to the end.
  [[nodiscard]] VaultResult<IngestOutcome> refuse(const Submitter& submitter, Refused refused,
                                                  std::optional<std::string_view> received);

  /// A collector connects. `received` is the frame that asked, for the record of a refusal: of a
  /// peer without an active enrollment, or of a source it may not use.
  struct Admission {
    /// Set: nothing of this peer is taken.
    std::optional<IngestOutcome> refused;
    /// See coverage().
    std::optional<std::uint64_t> held;
  };
  [[nodiscard]] VaultResult<Admission> admit(const Submitter& submitter,
                                             const evidence::StreamKey& stream,
                                             const std::string& nonce, std::string_view received);

  /// How far a run is held, for a collector that connects. It may delete its copies up to this
  /// number, so everything the answer rests on is made durable first.
  [[nodiscard]] VaultResult<std::optional<std::uint64_t>> coverage(
      const Submitter& submitter, const evidence::StreamKey& stream, const std::string& nonce);

  /// Writes refusals without a tenant that waited for their log, and the summaries of refusals
  /// whose interval is over, or all of both before closing.
  [[nodiscard]] VaultResult<void> summarize(bool all);
  /// Writes the checkpoints that are due, or one for every ledger with an entry that no checkpoint
  /// covers yet, before closing. It also records the end of the log of refusals without a tenant.
  /// The first error is returned after every tenant had its turn. anchor_failed stops nothing.
  [[nodiscard]] VaultResult<void> checkpoint(bool all);

  /// Records of each release that nobody finished in time that its outcome is not known.
  [[nodiscard]] VaultResult<void> close_releases();

  /// Something arrived from a connected collector that belongs to this stream: its first frame, a
  /// batch or a transport heartbeat. `interval_ms` is what the two sides agreed on.
  [[nodiscard]] VaultResult<void> heard(const Submitter& submitter,
                                        const evidence::StreamKey& stream,
                                        std::uint32_t interval_ms);
  /// Records each stream that was silent for more than three intervals. After a start, the newest
  /// epoch of every source is waited for, counted from the start.
  [[nodiscard]] VaultResult<void> check_heartbeats();

  /// What recovery did, for each tenant where the last writer had not finished.
  [[nodiscard]] const std::map<std::string, TenantRecovery, std::less<>>& recovered()
      const noexcept {
    return recovered_;
  }
  /// Tenants that take nothing until this program is started again, with the reason. After
  /// flush_failed the machine is restarted first: see recovery.hpp.
  [[nodiscard]] const std::map<std::string, VaultError, std::less<>>& blocked() const noexcept {
    return blocked_;
  }
  /// Tenants whose lock another program held while this one started. Nothing of theirs was read,
  /// so they are not blocked: the next batch or the next round of upkeep opens them.
  [[nodiscard]] const std::set<std::string, std::less<>>& not_yet_opened() const noexcept {
    return unopened_;
  }
  [[nodiscard]] TenantStore* store(std::string_view tenant_id);
  /// Refusals no tenant could be assigned to.
  [[nodiscard]] RejectionLog& unattributed() noexcept { return *unattributed_; }
  /// Why a refusal could last not be recorded there. That one only had to wait is no reason.
  [[nodiscard]] const std::optional<VaultError>& unattributed_problem() const noexcept {
    return unattributed_problem_;
  }
  /// Refusals without a tenant that are in no log yet, because another program held its lock. They
  /// were answered already, and a program that is killed now loses them. At most 256.
  [[nodiscard]] std::size_t refusals_waiting() const noexcept { return unwritten_.size(); }
  /// Refusals without a tenant that will be in no log: too many waited, or the program ended first.
  [[nodiscard]] std::uint64_t refusals_left_out() const noexcept { return left_out_; }
  /// The tenants whose last batch was refused for want of room, each with the quota that was used
  /// up. A tenant leaves the list when one of its batches is taken. It is for the log of the
  /// service: a collector is told only `storage_unavailable`, as for a passing outage.
  [[nodiscard]] const std::map<std::string, std::string, std::less<>>& without_room()
      const noexcept {
    return without_room_;
  }
  /// Bytes that count against the vault's quota: of every open tenant, and of one that was blocked
  /// while it was open. Of a tenant blocked from the start nothing is known.
  [[nodiscard]] std::uint64_t vault_bytes() const;
  [[nodiscard]] Vault& vault() const noexcept { return *vault_; }

 private:
  Ingestor(Vault& vault, EventValidator validator, RejectionLimits limits)
      : vault_(&vault), validator_(std::move(validator)), limits_(limits) {}

  /// A stream the vault expects to hear from. Kept in memory only.
  struct Watch {
    evidence::UtcTime last_heard;
    /// The silence is counted from here: last_heard, or the start of this process.
    evidence::UtcTime counted_from;
    std::uint32_t interval_ms = 0;
  };
  using Watches = std::map<evidence::StreamKey, Watch>;
  void expect_held_streams(const std::string& tenant_id, const LedgerState& state);
  [[nodiscard]] VaultResult<void> note_unattributed_end(bool all);

  /// Recovery, then the store itself.
  [[nodiscard]] VaultResult<void> open_tenant(const std::string& tenant_id);
  /// The tenant's store under its lock and up to date. Everything a call does happens inside.
  struct Session {
    std::string tenant_id;
    TenantStore* store = nullptr;
    std::unique_ptr<FileLock> lock;
    evidence::UtcTime now;
  };
  /// How long the lock of a tenant is waited for after store_for_many_tenants(); without that every
  /// wait is the usual one. The service has one thread that stores for every tenant. Another
  /// program holds a tenant's lock for as long as its export or its query lasts, and that must not
  /// keep the collectors of the other tenants waiting.
  enum class LockWait : std::uint8_t {
    /// Upkeep between two calls: the lock is tried once. A tenant that is not free has its turn
    /// at the next round.
    none,
    /// A batch or a HELLO: a quarter of a second. After a wait in vain the answer is lock_timeout
    /// (nothing was touched, the collector keeps its batch), and for the next three quarters of a
    /// second every call for this tenant gets that answer without a wait of its own.
    brief,
    /// The last upkeep before the program ends: the vault's usual wait.
    usual,
  };
  [[nodiscard]] VaultResult<Session> begin(const std::string& tenant_id,
                                           LockWait wait = LockWait::brief);
  /// lock_timeout for a tenant whose lock was not free. After a brief wait the tenant is left
  /// alone for a while.
  [[nodiscard]] VaultResult<Session> not_now(const std::string& tenant_id, LockWait wait);
  [[nodiscard]] VaultResult<IngestOutcome> commit(Session& session, const Submitter& submitter,
                                                  Submission& submission);
  /// A batch that passed every check. May move from `batch`, except from its bytes as received.
  [[nodiscard]] VaultResult<IngestOutcome> add(Session& session, const Submitter& submitter,
                                               CheckedBatch& batch);
  /// This program refused its own data before any of it reached the ledger. The batch may be good,
  /// so the refusal says whose mistake it is. Every other error is passed on.
  [[nodiscard]] VaultResult<IngestOutcome> refuse_for_own_mistake(Session& session,
                                                                  const Submitter& submitter,
                                                                  std::string_view received,
                                                                  const VaultError& error);
  [[nodiscard]] VaultResult<IngestOutcome> add_batch(Session& session, CheckedBatch& batch,
                                                     const Placement& placement);
  [[nodiscard]] VaultResult<IngestOutcome> add_without_records(Session& session,
                                                               const CheckedBatch& batch,
                                                               const Placement& placement);
  [[nodiscard]] VaultResult<IngestOutcome> add_restated(Session& session, const CheckedBatch& batch,
                                                        const Placement& placement);
  [[nodiscard]] VaultResult<IngestOutcome> note_duplicate(Session& session,
                                                          const CheckedBatch& batch,
                                                          const Placement& placement);
  [[nodiscard]] static VaultResult<StoredObject> put(ObjectStore& objects, const TenantStore& store,
                                                     std::string_view bytes);
  /// Appends the entries, then the custody record. Both are durable when it returns an outcome.
  [[nodiscard]] VaultResult<IngestOutcome> finish(Session& session, const CheckedBatch& batch,
                                                  const std::vector<LedgerDraft>& drafts,
                                                  IngestOutcome outcome);
  /// A refusal when this many more bytes go past the tenant's quota or the vault's.
  [[nodiscard]] std::optional<Refused> refuse_without_room(const TenantStore& store,
                                                           std::uint64_t bytes) const;
  /// One ledger entry for each quota whose level changed.
  void note_capacity(Session& session);
  [[nodiscard]] static Refusal describe(const Submitter& submitter, const Refused& refused,
                                        std::optional<std::string_view> received);
  [[nodiscard]] VaultResult<IngestOutcome> record_refusal(Session& session,
                                                          const Submitter& submitter,
                                                          const Refused& refused,
                                                          std::optional<std::string_view> received,
                                                          const CheckedBatch* batch,
                                                          const std::optional<Conflict>& conflict);
  [[nodiscard]] VaultResult<IngestOutcome> refuse_unattributed(
      const Submitter& submitter, const Refused& refused, std::optional<std::string_view> received);
  /// The log of refusals without a tenant under its lock and up to date. After
  /// store_for_many_tenants() the lock is tried once, except in the last upkeep.
  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> begin_unattributed(bool last);
  /// Writes refusals that waited, the oldest first. The caller holds the lock of their log.
  [[nodiscard]] VaultResult<void> write_unwritten(bool last);
  void say_left_out(VaultErrorCode code);

  /// After an error of a write or a read, the state in memory is no longer known to be what is on
  /// disk. The tenant is closed until recovery has looked at it.
  void stop_tenant(const std::string& tenant_id, const VaultError& error);
  void block(const std::string& tenant_id, const VaultError& error);
  /// Opens a tenant after the start and does for it what the start does for the others.
  [[nodiscard]] VaultResult<void> open_later(const std::string& tenant_id);
  template <typename T>
  [[nodiscard]] VaultResult<T> stop(const std::string& tenant_id, VaultError error) {
    stop_tenant(tenant_id, error);
    return VaultResult<T>::failure(std::move(error));
  }

  Vault* vault_;
  EventValidator validator_;
  RejectionLimits limits_;
  std::map<std::string, std::unique_ptr<TenantStore>, std::less<>> stores_;
  std::map<std::string, VaultError, std::less<>> blocked_;
  std::set<std::string, std::less<>> unopened_;
  bool waits_briefly_ = false;
  /// Tenants whose lock was waited for in vain, and until when no call waits for it again.
  std::map<std::string, std::chrono::steady_clock::time_point, std::less<>> left_alone_until_;
  std::map<std::string, TenantRecovery, std::less<>> recovered_;
  std::uint64_t blocked_bytes_ = 0;
  std::unique_ptr<RejectionLog> unattributed_;
  std::optional<VaultError> unattributed_problem_;
  struct Unwritten {
    Refusal refusal;
    evidence::UtcTime refused_at;
  };
  std::deque<Unwritten> unwritten_;
  std::uint64_t left_out_ = 0;
  std::uint64_t told_left_out_ = 0;
  std::map<std::string, std::string, std::less<>> without_room_;
  evidence::UtcTime unattributed_noted_at_;
  std::map<std::string, Watches, std::less<>> watches_;
};

}  // namespace agentforge::forensics
