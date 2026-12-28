#include "agentforge/forensics/ingestor.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <memory>
#include <optional>
#include <ranges>
#include <string>
#include <string_view>
#include <utility>
#include <variant>

#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/forensics/envelope_builder.hpp"
#include "agentforge/forensics/unattributed.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::Sha256Digest;

// More than any entry of these logs needs, so the estimate is never too low.
constexpr std::uint64_t kLedgerEntryBytes = 1'536;
constexpr std::uint64_t kCustodyEntryBytes = 2'048;
// batch_accepted, batch_commit, epoch_reused, and the capacity entries that can follow.
constexpr std::uint64_t kEntriesPerBatch = 7;

// How long a batch or a HELLO waits for its tenant's lock, and how long the tenant is left alone
// after a wait in vain. So of every second at most a quarter goes to a tenant whose lock another
// program holds, and the rest to the others.
constexpr std::chrono::milliseconds kBriefLockWait{250};
constexpr std::chrono::milliseconds kLeftAlone{750};

/// How many refusals without a tenant may wait in memory for their log. Each is a few hundred
/// bytes.
constexpr std::size_t kMayWait = 256;
/// How many of them are written before the thread turns to the next submission or tenant. Each one
/// that is listed is flushed on its own.
constexpr std::size_t kWrittenAtOnce = 32;
/// The record names the time of the refusal. This says that it was written after that time.
constexpr std::string_view kWrittenLater = "written later than this time";

template <typename T>
[[nodiscard]] VaultResult<T> pass_on(const VaultError& error) {
  return VaultResult<T>::failure(error);
}

/// While it lives, the vault waits for a tenant's lock, or for that of the refusals without a
/// tenant, until `until` at most. Afterwards the wait is what it was: what a call does under the
/// lock it holds is not cut short.
class LockWaitUntil {
 public:
  LockWaitUntil(Vault& vault, std::chrono::steady_clock::time_point until) noexcept
      : vault_(&vault), before_(vault.locks_waited_for_until()) {
    vault.wait_for_locks_until(before_.has_value() ? std::min(*before_, until) : until);
  }
  LockWaitUntil(const LockWaitUntil&) = delete;
  LockWaitUntil& operator=(const LockWaitUntil&) = delete;
  LockWaitUntil(LockWaitUntil&&) = delete;
  LockWaitUntil& operator=(LockWaitUntil&&) = delete;
  ~LockWaitUntil() { vault_->wait_for_locks_until(before_); }

 private:
  Vault* vault_;
  std::optional<std::chrono::steady_clock::time_point> before_;
};

[[nodiscard]] JsonValue digest_or_null(const std::optional<Sha256Digest>& digest) {
  return digest.has_value() ? JsonValue(digest->to_string()) : JsonValue();
}

[[nodiscard]] JsonValue number_or_null(const std::optional<std::uint64_t>& number) {
  return number.has_value() ? JsonValue(evidence::to_decimal(*number)) : JsonValue();
}

// ---- Entries of the evidence ledger ---------------------------------------------------------

[[nodiscard]] LedgerDraft accepted_draft(const CheckedBatch& batch, const SequenceRange& range,
                                         const StoredObject& acquired, const TenantStore& store,
                                         const evidence::UtcTime& now) {
  const auto& submission = batch.submission;
  const auto& manifest = submission.manifest;
  return {
      .type = "batch_accepted",
      .members = JsonValue::object({
          {"batch_id", submission.batch_id},
          {"manifest_hash", digest_or_null(batch.manifest_hash)},
          {"collector_id", submission.collector_id},
          {"source_id", submission.stream.source_id},
          {"stream_epoch", evidence::to_decimal(submission.stream.stream_epoch)},
          {"stream_nonce", submission.stream_nonce},
          {"session_id", batch.submitter.session_id},
          {"first_sequence", evidence::to_decimal(range.first)},
          {"last_sequence", evidence::to_decimal(range.last)},
          {"covered_first_sequence", evidence::to_decimal(submission.covered.first)},
          {"covered_last_sequence", evidence::to_decimal(submission.covered.last)},
          {"record_count", static_cast<std::int64_t>(submission.records.size())},
          {"acquired_object_hash", acquired.hash.to_string()},
          {"acquired_object_bytes", evidence::to_decimal(acquired.bytes)},
          {"signing_key_id",
           manifest.has_value() ? JsonValue(manifest->signature.key_id) : JsonValue()},
          {"source_authenticity", batch.is_signed() ? "batch_signature_verified" : "unverified"},
          {"verification_policy_version", evidence::kVerificationPolicyVersion},
          {"retention_policy_version",
           evidence::to_decimal(store.policies().tenant_version.version)},
          {"retention_basis_utc", evidence::format_utc(now)},
          {"sync_mode", to_string(store.vault().config().sync_mode)},
      })};
}

[[nodiscard]] LedgerDraft epoch_reused_draft(const CheckedBatch& batch,
                                             const std::string& held_nonce) {
  const auto& submission = batch.submission;
  return {.type = "epoch_reused",
          .members = JsonValue::object({
              {"source_id", submission.stream.source_id},
              {"stream_epoch", evidence::to_decimal(submission.stream.stream_epoch)},
              {"collector_id", submission.collector_id},
              {"held_stream_nonce", held_nonce},
              {"offered_stream_nonce", submission.stream_nonce},
              {"session_id", batch.submitter.session_id},
          })};
}

[[nodiscard]] LedgerDraft gap_draft(const evidence::StreamKey& stream, const NewGap& gap) {
  return {.type = "gap_detected",
          .members = JsonValue::object({
              {"source_id", stream.source_id},
              {"stream_epoch", evidence::to_decimal(stream.stream_epoch)},
              {"first_sequence", evidence::to_decimal(gap.range.first)},
              {"last_sequence", evidence::to_decimal(gap.range.last)},
              {"declared", gap.declared},
          })};
}

[[nodiscard]] LedgerDraft fill_draft(const Submission& submission, const GapFill& fill) {
  return {.type = "gap_filled",
          .members = JsonValue::object({
              {"gap_position", evidence::to_decimal(fill.gap_position)},
              {"source_id", submission.stream.source_id},
              {"stream_epoch", evidence::to_decimal(submission.stream.stream_epoch)},
              {"first_sequence", evidence::to_decimal(fill.range.first)},
              {"last_sequence", evidence::to_decimal(fill.range.last)},
              {"batch_id", submission.batch_id},
              {"links_verified", fill.links_verified},
          })};
}

[[nodiscard]] LedgerDraft link_draft(const LinkChange& change) {
  const auto& stated = change.link.stated;
  auto members = JsonValue::object({
      {"source_id", change.stream.source_id},
      {"stream_epoch", evidence::to_decimal(change.stream.stream_epoch)},
  });
  if (change.link.linked && stated.has_value()) {
    members.set("previous_epoch", evidence::to_decimal(stated->stream_epoch));
    members.set("previous_last_sequence", evidence::to_decimal(stated->last_sequence));
    members.set("previous_last_record_hash", stated->last_record_hash.to_string());
    return {.type = "epoch_linked", .members = std::move(members)};
  }
  members.set("reason", change.link.reason);
  members.set("stated_previous_epoch", stated.has_value()
                                           ? JsonValue(evidence::to_decimal(stated->stream_epoch))
                                           : JsonValue());
  members.set("stated_last_sequence", stated.has_value()
                                          ? JsonValue(evidence::to_decimal(stated->last_sequence))
                                          : JsonValue());
  members.set("stated_last_record_hash",
              stated.has_value() ? JsonValue(stated->last_record_hash.to_string()) : JsonValue());
  const auto& held = change.held;
  members.set("held_last_sequence",
              held.has_value() ? JsonValue(evidence::to_decimal(held->sequence)) : JsonValue());
  members.set("held_last_record_hash",
              held.has_value() ? JsonValue(held->record_hash.to_string()) : JsonValue());
  return {.type = "epoch_link_missing", .members = std::move(members)};
}

[[nodiscard]] LedgerDraft loss_draft(const CheckedBatch& batch, const LossStatement& loss,
                                     const std::string& marker_evidence_id) {
  const auto& stream = batch.submission.stream;
  const auto from = loss.range.has_value() ? std::optional(loss.range->first) : std::nullopt;
  const auto to = loss.range.has_value() ? std::optional(loss.range->last) : std::nullopt;
  return {
      .type = "loss_declared",
      .members = JsonValue::object({
          {"source_id", stream.source_id},
          {"stream_epoch", evidence::to_decimal(stream.stream_epoch)},
          {"marker_evidence_id", marker_evidence_id},
          {"stage", loss.stage},
          {"reason", loss.reason},
          {"from_sequence", number_or_null(from)},
          {"to_sequence", number_or_null(to)},
          {"count", number_or_null(loss.count)},
          {"source_authenticity", batch.is_signed() ? "batch_signature_verified" : "unverified"},
      })};
}

[[nodiscard]] IngestOutcome outcome_of(const TenantStore& store, const CheckedBatch& batch,
                                       IngestStatus status) {
  IngestOutcome outcome;
  outcome.status = status;
  outcome.tenant_id = store.tenant_id();
  outcome.batch_id = batch.submission.batch_id;
  return outcome;
}

}  // namespace

std::string_view to_string(IngestStatus status) noexcept {
  switch (status) {
    case IngestStatus::accepted:
      return "accepted";
    case IngestStatus::duplicate:
      return "duplicate";
    case IngestStatus::restated:
      return "restated";
    case IngestStatus::refused:
      return "refused";
  }
  return "unknown";
}

VaultResult<std::unique_ptr<Ingestor>> Ingestor::open(Vault& vault, RejectionLimits limits) {
  using Opened = std::unique_ptr<Ingestor>;
  auto validator = EventValidator::create();
  if (!validator) {
    return pass_on<Opened>(validator.error());
  }
  Opened ingestor(new Ingestor(vault, std::move(validator).value(), limits));
  {
    // Held only while this log is read. The service writes to it for every tenant, and opening the
    // tenants takes longer the more they hold.
    const auto lock = vault.lock_unattributed();
    if (!lock) {
      return pass_on<Opened>(lock.error());
    }
    auto unattributed = open_unattributed(vault, limits);
    if (!unattributed) {
      return pass_on<Opened>(unattributed.error());
    }
    ingestor->unattributed_ = std::move(unattributed).value();
  }
  ingestor->unattributed_noted_at_ = vault.sources().clock->now_utc();
  for (const auto& tenant_id : vault.registry().state().tenants()) {
    if (auto opened = ingestor->open_tenant(tenant_id); !opened) {
      if (opened.error().code == VaultErrorCode::lock_timeout) {
        // Another program holds the lock: nothing was read wrongly and nothing is known to be
        // wrong. The tenant is opened by its next batch or by the next round of upkeep.
        ingestor->unopened_.insert(tenant_id);
      } else {
        ingestor->blocked_.emplace(tenant_id, opened.error());
      }
      continue;
    }
    ingestor->expect_held_streams(tenant_id, ingestor->store(tenant_id)->ledger().state());
  }
  return VaultResult<Opened>::success(std::move(ingestor));
}

VaultResult<void> Ingestor::open_later(const std::string& tenant_id) {
  if (auto opened = open_tenant(tenant_id); !opened) {
    return opened;
  }
  unopened_.erase(tenant_id);
  // As at the start: a stream that is held and stays silent is noticed.
  expect_held_streams(tenant_id, store(tenant_id)->ledger().state());
  return VaultResult<void>::success();
}

VaultResult<void> Ingestor::open_tenant(const std::string& tenant_id) {
  auto recovery = recover_tenant(*vault_, tenant_id);
  if (!recovery) {
    return pass_on<void>(recovery.error());
  }
  if (recovery.value().changed_something()) {
    recovered_.insert_or_assign(tenant_id, std::move(recovery).value());
  }
  auto store = TenantStore::open(*vault_, tenant_id, limits_);
  if (!store) {
    return pass_on<void>(store.error());
  }
  stores_.insert_or_assign(tenant_id, std::move(store).value());
  return VaultResult<void>::success();
}

TenantStore* Ingestor::store(std::string_view tenant_id) {
  const auto found = stores_.find(tenant_id);
  return found == stores_.end() ? nullptr : found->second.get();
}

std::uint64_t Ingestor::vault_bytes() const {
  std::uint64_t total = blocked_bytes_;
  for (const auto& [tenant_id, store] : stores_) {
    total += store->evidence_bytes();
  }
  return total;
}

void Ingestor::stop_tenant(const std::string& tenant_id, const VaultError& error) {
  // These say that nothing was written or read wrongly: another process held the lock, or this
  // program refused its own data before it reached the disk.
  const bool harmless = error.code == VaultErrorCode::lock_timeout ||
                        error.code == VaultErrorCode::invalid_argument ||
                        error.code == VaultErrorCode::internal_error;
  if (!harmless) {
    block(tenant_id, error);
  }
}

void Ingestor::block(const std::string& tenant_id, const VaultError& error) {
  blocked_.emplace(tenant_id, error);
  unopened_.erase(tenant_id);
  if (const auto found = stores_.find(tenant_id); found != stores_.end()) {
    blocked_bytes_ += found->second->evidence_bytes();
    stores_.erase(found);
  }
}

VaultResult<Ingestor::Session> Ingestor::not_now(const std::string& tenant_id, LockWait wait) {
  if (wait == LockWait::brief) {
    left_alone_until_.insert_or_assign(tenant_id, std::chrono::steady_clock::now() + kLeftAlone);
  }
  // One text for every way here, so that whoever reports it does not report it anew each time.
  return vault_fail<Session>(VaultErrorCode::lock_timeout,
                             "another program holds the lock of tenant " + tenant_id);
}

VaultResult<Ingestor::Session> Ingestor::begin(const std::string& tenant_id, LockWait wait) {
  if (const auto found = blocked_.find(tenant_id); found != blocked_.end()) {
    return pass_on<Session>(found->second);
  }
  if (!waits_briefly_) {
    wait = LockWait::usual;
  }
  // One thread stores for every tenant, so it never waits long for the lock of one of them.
  const auto started = std::chrono::steady_clock::now();
  std::optional<LockWaitUntil> limited;
  if (wait != LockWait::usual) {
    if (const auto left = left_alone_until_.find(tenant_id); left != left_alone_until_.end()) {
      if (started < left->second) {
        return not_now(tenant_id, LockWait::none);
      }
      left_alone_until_.erase(left);
    }
    limited.emplace(*vault_, wait == LockWait::brief ? started + kBriefLockWait : started);
  }
  if (!stores_.contains(tenant_id)) {
    // Enrolled after this process started, or its lock was held while this process started.
    if (auto opened = open_later(tenant_id); !opened) {
      return waits_briefly_ && opened.error().code == VaultErrorCode::lock_timeout
                 ? not_now(tenant_id, wait)
                 : stop<Session>(tenant_id, opened.error());
    }
  }
  Session session;
  session.tenant_id = tenant_id;
  session.store = store(tenant_id);
  auto lock = session.store->lock();
  if (!lock) {
    return waits_briefly_ && lock.error().code == VaultErrorCode::lock_timeout
               ? not_now(tenant_id, wait)
               : stop<Session>(tenant_id, lock.error());
  }
  session.lock = std::move(lock).value();
  // The lock is held: what follows may wait as long as it always did.
  limited.reset();
  if (auto current = session.store->refresh(); !current) {
    return stop<Session>(tenant_id, current.error());
  }
  session.now = vault_->sources().clock->now_utc();
  return VaultResult<Session>::success(std::move(session));
}

VaultResult<IngestOutcome> Ingestor::ingest(const Submitter& submitter, Submission submission) {
  if (auto current = vault_->registry().refresh(); !current) {
    return pass_on<IngestOutcome>(current.error());
  }
  const auto enrolled = check_submitter(vault_->registry().state(), submitter);
  const auto* refused = std::get_if<Refused>(&enrolled);
  if (refused != nullptr && refused->tenant_id.empty()) {
    return refuse_unattributed(submitter, *refused, submission.received);
  }
  const std::string tenant_id =
      refused != nullptr ? refused->tenant_id : std::get<EnrollmentRecord>(enrolled).tenant_id;
  auto session = begin(tenant_id);
  return session ? commit(session.value(), submitter, submission)
                 : pass_on<IngestOutcome>(session.error());
}

VaultResult<IngestOutcome> Ingestor::commit(Session& session, const Submitter& submitter,
                                            Submission& submission) {
  const CheckRules rules{.accept_unsigned = vault_->config().accept_unsigned,
                         .allow_test_keys = vault_->config().allow_test_keys};
  auto checked = check_submission(vault_->registry().state(), validator_, rules, submitter,
                                  submission, session.now);
  if (!checked) {
    return refuse_for_own_mistake(session, submitter, submission.received, checked.error());
  }
  if (const auto* refused = std::get_if<Refused>(&checked.value()); refused != nullptr) {
    return record_refusal(session, submitter, *refused, submission.received, nullptr, std::nullopt);
  }
  auto& batch = std::get<CheckedBatch>(checked.value());
  auto outcome = add(session, submitter, batch);
  return outcome ? std::move(outcome)
                 : refuse_for_own_mistake(session, submitter, batch.submission.received,
                                          outcome.error());
}

VaultResult<IngestOutcome> Ingestor::refuse_for_own_mistake(Session& session,
                                                            const Submitter& submitter,
                                                            std::string_view received,
                                                            const VaultError& error) {
  // Everything else is a failure of the disk or of another process, and the logs are not touched
  // again. A blocked tenant has no store any more.
  if (error.code != VaultErrorCode::internal_error || blocked_.contains(session.tenant_id)) {
    return pass_on<IngestOutcome>(error);
  }
  return record_refusal(
      session, submitter,
      {.reason = "internal_error", .detail = error.detail, .tenant_id = session.tenant_id},
      received, nullptr, std::nullopt);
}

VaultResult<IngestOutcome> Ingestor::add(Session& session, const Submitter& submitter,
                                         CheckedBatch& batch) {
  auto& store = *session.store;
  const auto received = object_hash(evidence::as_bytes(batch.submission.received));
  if (!received) {
    return pass_on<IngestOutcome>(received.error());
  }
  const auto placed = place(batch, received.value(), store.ledger().state(), store.derived());
  if (!placed) {
    return stop<IngestOutcome>(store.tenant_id(), placed.error());
  }
  const auto& placement = placed.value();
  switch (placement.kind) {
    case Placement::Kind::new_batch:
      return add_batch(session, batch, placement);
    case Placement::Kind::without_records:
      return add_without_records(session, batch, placement);
    case Placement::Kind::duplicate:
      return note_duplicate(session, batch, placement);
    case Placement::Kind::restated:
      return add_restated(session, batch, placement);
    case Placement::Kind::refused:
      break;
  }
  return record_refusal(session, submitter, placement.refused, batch.submission.received, &batch,
                        placement.conflict);
}

std::optional<Refused> Ingestor::refuse_without_room(const TenantStore& store,
                                                     std::uint64_t bytes) const {
  const auto& policies = store.policies();
  const auto fits = [bytes](std::uint64_t used, std::uint64_t quota) {
    return used <= quota && bytes <= quota - used;
  };
  const auto refuse = [&store](std::string_view quota) {
    return Refused{
        .reason = "vault_full", .detail = std::string(quota), .tenant_id = store.tenant_id()};
  };
  if (policies.tenant.tenant_bytes.has_value() &&
      !fits(store.evidence_bytes(), *policies.tenant.tenant_bytes)) {
    return refuse("the tenant's quota is used up");
  }
  if (!fits(vault_bytes(), policies.vault.vault_bytes.value_or(kDefaultVaultBytes))) {
    return refuse("the vault's quota is used up");
  }
  return std::nullopt;
}

VaultResult<IngestOutcome> Ingestor::add_batch(Session& session, CheckedBatch& batch,
                                               const Placement& placement) {
  auto& store = *session.store;
  const auto& submission = batch.submission;
  const auto range = batch.range();
  if (!range.has_value() || batch.envelopes.size() != submission.records.size()) {
    return vault_fail<IngestOutcome>(VaultErrorCode::internal_error, "a batch without records");
  }
  const auto ids =
      consecutive_ids(*vault_->sources().ids, evidence::kEvidenceIdPrefix,
                      store.ledger().state().last_evidence_id(), submission.records.size());
  if (!ids) {
    return pass_on<IngestOutcome>(ids.error());
  }

  DerivedBatch derived{
      .batch_id = submission.batch_id, .manifest = submission.manifest, .records = {}};
  derived.records.reserve(submission.records.size());
  std::vector<LedgerDraft> references;
  references.reserve(submission.records.size());
  for (std::size_t index = 0; index < submission.records.size(); ++index) {
    auto envelope = std::move(batch.envelopes[index]);
    const auto& evidence_id = ids.value()[index];
    envelope.set("evidence_id", evidence_id);
    envelope.set("ingest_time_utc", evidence::format_utc(session.now));
    const auto hash = evidence::envelope_hash(envelope);
    if (!hash) {
      return pass_on<IngestOutcome>(
          vault_error(VaultErrorCode::internal_error, "envelope", hash.error()));
    }
    const auto& record = submission.records[index];
    references.push_back(
        {.type = "envelope_ref",
         .members = JsonValue::object({
             {"batch_id", submission.batch_id},
             {"leaf_index", static_cast<std::int64_t>(index)},
             {"evidence_id", evidence_id},
             {"source_sequence", evidence::to_decimal(record.ordering.source_sequence)},
             {"content_hash", batch.record_hashes[index].to_string()},
             {"envelope_hash", hash.value().to_string()},
         })});
    derived.records.push_back({.envelope = std::move(envelope), .record_salt = record.salt});
  }
  const auto encoded = encode_derived_batch(derived);
  if (!encoded) {
    return pass_on<IngestOutcome>(encoded.error());
  }

  const std::uint64_t entries = kEntriesPerBatch + references.size() + placement.gaps.size() +
                                placement.fills.size() + placement.links.size() +
                                batch.losses.size();
  const std::uint64_t needed = submission.received.size() + encoded.value().size() +
                               entries * kLedgerEntryBytes + kCustodyEntryBytes;
  if (const auto refused = refuse_without_room(store, needed); refused.has_value()) {
    without_room_.insert_or_assign(session.tenant_id, refused->detail);
    return record_refusal(session, batch.submitter, *refused, submission.received, nullptr,
                          std::nullopt);
  }

  // From here on the order is the guarantee: the objects, then the ledger, then the custody record,
  // each durable before the next (ADR-0040 section 5).
  const auto acquired = put(store.acquired(), store, submission.received);
  if (!acquired) {
    return stop<IngestOutcome>(store.tenant_id(), acquired.error());
  }
  const auto envelopes = put(store.derived(), store, encoded.value());
  if (!envelopes) {
    return stop<IngestOutcome>(store.tenant_id(), envelopes.error());
  }
  std::vector<LedgerDraft> drafts;
  drafts.reserve(entries);
  drafts.push_back(accepted_draft(batch, *range, acquired.value(), store, session.now));
  std::ranges::move(references, std::back_inserter(drafts));
  if (placement.reused_nonce.has_value()) {
    drafts.push_back(epoch_reused_draft(batch, *placement.reused_nonce));
  }
  for (const auto& gap : placement.gaps) {
    drafts.push_back(gap_draft(submission.stream, gap));
  }
  for (const auto& fill : placement.fills) {
    drafts.push_back(fill_draft(submission, fill));
  }
  for (const auto& link : placement.links) {
    drafts.push_back(link_draft(link));
  }
  for (const auto& loss : batch.losses) {
    drafts.push_back(loss_draft(batch, loss, ids.value()[loss.leaf_index]));
  }
  const auto accepted_position = store.ledger().log().head().position + 1;
  drafts.push_back({.type = "batch_commit",
                    .members = JsonValue::object({
                        {"batch_id", submission.batch_id},
                        {"accepted_position", evidence::to_decimal(accepted_position)},
                        {"first_evidence_id", ids.value().front()},
                        {"last_evidence_id", ids.value().back()},
                        {"envelope_count", static_cast<std::int64_t>(submission.records.size())},
                        {"derived_object_hash", envelopes.value().hash.to_string()},
                        {"derived_object_bytes", evidence::to_decimal(envelopes.value().bytes)},
                        {"envelope_builder_version", evidence::to_decimal(kEnvelopeBuilderVersion)},
                    })});
  auto outcome = outcome_of(store, batch, IngestStatus::accepted);
  outcome.first_evidence_id = ids.value().front();
  outcome.last_evidence_id = ids.value().back();
  return finish(session, batch, drafts, std::move(outcome));
}

VaultResult<IngestOutcome> Ingestor::add_without_records(Session& session,
                                                         const CheckedBatch& batch,
                                                         const Placement& placement) {
  auto& store = *session.store;
  const auto& submission = batch.submission;
  if (const auto refused =
          refuse_without_room(store, submission.received.size() +
                                         kEntriesPerBatch * kLedgerEntryBytes + kCustodyEntryBytes);
      refused.has_value()) {
    return record_refusal(session, batch.submitter, *refused, submission.received, nullptr,
                          std::nullopt);
  }
  const auto acquired = put(store.acquired(), store, submission.received);
  if (!acquired) {
    return stop<IngestOutcome>(store.tenant_id(), acquired.error());
  }
  std::vector<LedgerDraft> drafts;
  if (placement.reused_nonce.has_value()) {
    drafts.push_back(epoch_reused_draft(batch, *placement.reused_nonce));
  }
  drafts.push_back({.type = "batch_without_records",
                    .members = JsonValue::object({
                        {"batch_id", submission.batch_id},
                        {"collector_id", submission.collector_id},
                        {"source_id", submission.stream.source_id},
                        {"stream_epoch", evidence::to_decimal(submission.stream.stream_epoch)},
                        {"stream_nonce", submission.stream_nonce},
                        {"session_id", batch.submitter.session_id},
                        {"covered_first_sequence", evidence::to_decimal(submission.covered.first)},
                        {"covered_last_sequence", evidence::to_decimal(submission.covered.last)},
                        {"acquired_object_hash", acquired.value().hash.to_string()},
                        {"acquired_object_bytes", evidence::to_decimal(acquired.value().bytes)},
                        {"sync_mode", to_string(vault_->config().sync_mode)},
                    })});
  return finish(session, batch, drafts, outcome_of(store, batch, IngestStatus::accepted));
}

VaultResult<IngestOutcome> Ingestor::add_restated(Session& session, const CheckedBatch& batch,
                                                  const Placement& placement) {
  auto& store = *session.store;
  const auto& submission = batch.submission;
  const auto range = batch.range();
  if (!range.has_value()) {
    return vault_fail<IngestOutcome>(VaultErrorCode::internal_error, "a batch without records");
  }
  if (const auto refused =
          refuse_without_room(store, submission.received.size() +
                                         kEntriesPerBatch * kLedgerEntryBytes + kCustodyEntryBytes);
      refused.has_value()) {
    return record_refusal(session, batch.submitter, *refused, submission.received, nullptr,
                          std::nullopt);
  }
  const auto acquired = put(store.acquired(), store, submission.received);
  if (!acquired) {
    return stop<IngestOutcome>(store.tenant_id(), acquired.error());
  }
  evidence::JsonArray held;
  held.reserve(placement.held_positions.size());
  for (const auto position : placement.held_positions) {
    held.emplace_back(evidence::to_decimal(position));
  }
  std::vector<LedgerDraft> drafts;
  drafts.push_back({.type = "range_restated",
                    .members = JsonValue::object({
                        {"batch_id", submission.batch_id},
                        {"collector_id", submission.collector_id},
                        {"source_id", submission.stream.source_id},
                        {"stream_epoch", evidence::to_decimal(submission.stream.stream_epoch)},
                        {"first_sequence", evidence::to_decimal(range->first)},
                        {"last_sequence", evidence::to_decimal(range->last)},
                        {"session_id", batch.submitter.session_id},
                        {"acquired_object_hash", acquired.value().hash.to_string()},
                        {"acquired_object_bytes", evidence::to_decimal(acquired.value().bytes)},
                        {"held_commit_positions", JsonValue(std::move(held))},
                    })});
  return finish(session, batch, drafts, outcome_of(store, batch, IngestStatus::restated));
}

VaultResult<StoredObject> Ingestor::put(ObjectStore& objects, const TenantStore& store,
                                        std::string_view bytes) {
  const auto name = store.temporary_name();
  return name ? objects.put(evidence::as_bytes(bytes), name.value())
              : pass_on<StoredObject>(name.error());
}

VaultResult<IngestOutcome> Ingestor::finish(Session& session, const CheckedBatch& batch,
                                            const std::vector<LedgerDraft>& drafts,
                                            IngestOutcome outcome) {
  auto& store = *session.store;
  const auto stored = store.ledger().append(drafts, session.now);
  if (!stored) {
    return stop<IngestOutcome>(store.tenant_id(), stored.error());
  }
  outcome.ledger_position = stored.value().back().entry.position;
  if (auto recorded = store.record_acquisitions(kBasisIngestion); !recorded) {
    // Whatever the reason: a batch is in the ledger without its custody record, and recovery has to
    // write it before anything else happens.
    block(session.tenant_id, recorded.error());
    return pass_on<IngestOutcome>(recorded.error());
  }
  const auto& submission = batch.submission;
  outcome.coverage = store.ledger().state().coverage(submission.stream, submission.collector_id,
                                                     submission.stream_nonce);
  // Everything the outcome names is durable. A warning that cannot be written does not change it.
  note_capacity(session);
  without_room_.erase(session.tenant_id);
  return VaultResult<IngestOutcome>::success(std::move(outcome));
}

VaultResult<IngestOutcome> Ingestor::note_duplicate(Session& session, const CheckedBatch& batch,
                                                    const Placement& placement) {
  auto& store = *session.store;
  if (placement.held_positions.empty()) {
    return vault_fail<IngestOutcome>(VaultErrorCode::internal_error, "a duplicate of nothing");
  }
  auto outcome = outcome_of(store, batch, IngestStatus::duplicate);
  outcome.ledger_position = placement.held_positions.front();
  // The answer rests on entries that another process may have written and never flushed.
  if (auto synced = store.ledger().sync(); !synced) {
    return stop<IngestOutcome>(store.tenant_id(), synced.error());
  }
  if (auto synced = store.custody().sync(); !synced) {
    return stop<IngestOutcome>(store.tenant_id(), synced.error());
  }
  const auto& submission = batch.submission;
  outcome.coverage = store.ledger().state().coverage(submission.stream, submission.collector_id,
                                                     submission.stream_nonce);
  if (!refuse_without_room(store, kLedgerEntryBytes).has_value()) {
    const auto noted = store.ledger().append(
        {{.type = "duplicate_received",
          .members = JsonValue::object({
              {"batch_id", submission.batch_id},
              {"commit_position", evidence::to_decimal(outcome.ledger_position)},
              {"session_id", batch.submitter.session_id},
          })}},
        session.now);
    if (!noted) {
      return stop<IngestOutcome>(store.tenant_id(), noted.error());
    }
  }
  return VaultResult<IngestOutcome>::success(std::move(outcome));
}

void Ingestor::note_capacity(Session& session) {
  auto& store = *session.store;
  const auto& policies = store.policies();
  struct Usage {
    std::string_view quota_name;
    std::uint64_t used;
    std::optional<std::uint64_t> quota;
  };
  const std::array<Usage, 4> usages{{
      {.quota_name = "vault",
       .used = vault_bytes(),
       .quota = policies.vault.vault_bytes.value_or(kDefaultVaultBytes)},
      {.quota_name = "tenant",
       .used = store.evidence_bytes(),
       .quota = policies.tenant.tenant_bytes},
      {.quota_name = "quarantine",
       .used = store.quarantine_bytes(),
       .quota = policies.tenant.quarantine_bytes.value_or(kDefaultQuarantineBytes)},
      {.quota_name = "rejection_log",
       .used = store.rejections().log().stored_bytes(),
       .quota = policies.tenant.rejection_log_bytes.value_or(kDefaultRejectionLogBytes)},
  }};
  std::vector<LedgerDraft> drafts;
  for (const auto& usage : usages) {
    if (!usage.quota.has_value() || *usage.quota == 0) {
      continue;
    }
    const auto level = capacity_level(usage.used, *usage.quota, policies);
    const auto recorded = store.ledger().state().capacity_level(usage.quota_name);
    if (level == (recorded.empty() ? std::string_view("normal") : recorded)) {
      continue;
    }
    drafts.push_back({.type = "capacity_crossed",
                      .members = JsonValue::object({
                          {"quota", usage.quota_name},
                          {"level", level},
                          {"used_bytes", evidence::to_decimal(usage.used)},
                          {"quota_bytes", evidence::to_decimal(*usage.quota)},
                      })});
  }
  if (drafts.empty()) {
    return;
  }
  if (const auto noted = store.ledger().append(drafts, session.now); !noted) {
    static_cast<void>(stop<void>(store.tenant_id(), noted.error()));
  }
}

VaultResult<IngestOutcome> Ingestor::record_refusal(Session& session, const Submitter& submitter,
                                                    const Refused& refused,
                                                    std::optional<std::string_view> received,
                                                    const CheckedBatch* batch,
                                                    const std::optional<Conflict>& conflict) {
  auto& store = *session.store;
  IngestOutcome outcome;
  outcome.reason = refused.reason;
  outcome.detail = refused.detail;
  outcome.partly_held = refused.partly_held;
  outcome.tenant_id = store.tenant_id();
  outcome.batch_id = batch == nullptr ? "" : batch->submission.batch_id;

  auto refusal = describe(submitter, refused, received);
  const auto* reason = find_rejection_reason(refused.reason);
  if (reason != nullptr && reason->quarantine && received.has_value() &&
      store.rejections().lists(refusal, session.now)) {
    const auto kept = store.keep_refused(evidence::as_bytes(*received));
    refusal.quarantined = kept && kept.value();
    if (!kept) {
      store.note_rejections_problem(kept.error());
    }
  }
  const auto recorded = store.rejections().record(refusal, session.now);
  if (!recorded) {
    store.note_rejections_problem(recorded.error());
  }
  const auto position = recorded ? recorded.value() : std::nullopt;
  // The ledger points at the record of the refusal, so a conflict that was only counted for a
  // summary has no entry of its own. The first ones of every interval have.
  if (position.has_value() && conflict.has_value() && batch != nullptr) {
    const auto& stream = batch->submission.stream;
    const auto noted = store.ledger().append(
        {{.type = "conflict_detected",
          .members = JsonValue::object({
              {"kind", conflict->sequence.has_value() ? "equivocation" : "batch_conflict"},
              {"source_id", stream.source_id},
              {"stream_epoch", evidence::to_decimal(stream.stream_epoch)},
              {"batch_id", batch->submission.batch_id},
              {"sequence", number_or_null(conflict->sequence)},
              {"held_hash", conflict->held_hash.to_string()},
              {"offered_hash", conflict->offered_hash.to_string()},
              {"rejection_position", evidence::to_decimal(*position)},
          })}},
        session.now);
    if (!noted) {
      static_cast<void>(stop<void>(outcome.tenant_id, noted.error()));
      return VaultResult<IngestOutcome>::success(std::move(outcome));
    }
  }
  note_capacity(session);
  return VaultResult<IngestOutcome>::success(std::move(outcome));
}

Refusal Ingestor::describe(const Submitter& submitter, const Refused& refused,
                           std::optional<std::string_view> received) {
  Refusal refusal;
  refusal.reason = refused.reason;
  refusal.detail = refused.detail;
  refusal.session_id = submitter.session_id;
  // An identity that nothing has proved is never recorded as one.
  if (submitter.authentication == kAuthenticatedByMtls) {
    refusal.submitter_id = submitter.collector_id;
  }
  if (received.has_value()) {
    refusal.received_bytes = received->size();
    const auto hash = object_hash(evidence::as_bytes(*received));
    refusal.received_hash = hash ? std::optional(hash.value()) : std::nullopt;
  }
  return refusal;
}

VaultResult<std::unique_ptr<FileLock>> Ingestor::begin_unattributed(bool last) {
  std::optional<LockWaitUntil> limited;
  if (waits_briefly_ && !last) {
    limited.emplace(*vault_, std::chrono::steady_clock::now());
  }
  auto lock = vault_->lock_unattributed();
  if (!lock) {
    return lock;
  }
  if (auto current = unattributed_->refresh(); !current) {
    unattributed_problem_ = current.error();
    return pass_on<std::unique_ptr<FileLock>>(current.error());
  }
  return lock;
}

VaultResult<void> Ingestor::write_unwritten(bool last) {
  auto result = VaultResult<void>::success();
  const auto count = last ? unwritten_.size() : std::min(unwritten_.size(), kWrittenAtOnce);
  for (std::size_t done = 0; done < count; ++done) {
    const auto next = std::move(unwritten_.front());
    unwritten_.pop_front();
    const auto recorded = unattributed_->record(next.refusal, next.refused_at);
    if (recorded) {
      continue;
    }
    // The log counts this one itself: see RejectionLog::record().
    unattributed_problem_ = recorded.error();
    result = pass_on<void>(recorded.error());
    if (!last) {
      return result;
    }
  }
  if (result && unwritten_.empty() && left_out_ > told_left_out_) {
    say_left_out(VaultErrorCode::lock_timeout);
  }
  return result;
}

void Ingestor::say_left_out(VaultErrorCode code) {
  told_left_out_ = left_out_;
  unattributed_problem_ = VaultError{
      .code = code,
      .detail = evidence::to_decimal(left_out_) + " refusals without a tenant are not recorded"};
}

VaultResult<IngestOutcome> Ingestor::refuse_unattributed(const Submitter& submitter,
                                                         const Refused& refused,
                                                         std::optional<std::string_view> received) {
  IngestOutcome outcome;
  outcome.reason = refused.reason;
  outcome.detail = refused.detail;
  auto refusal = describe(submitter, refused, received);
  refusal.submitter_id.clear();
  // Behind those that wait already, so that the log keeps the order of the refusals.
  unwritten_.push_back(
      {.refusal = std::move(refusal), .refused_at = vault_->sources().clock->now_utc()});
  const auto lock = begin_unattributed(false);
  const auto written = lock ? write_unwritten(false) : pass_on<void>(lock.error());
  if (unwritten_.empty()) {
    return VaultResult<IngestOutcome>::success(std::move(outcome));
  }
  // The newest is the last one, so it waits as well.
  if (unwritten_.size() <= kMayWait) {
    auto& detail = unwritten_.back().refusal.detail;
    detail = std::string(kWrittenLater) + (detail.empty() ? "" : "; ") + detail;
    return VaultResult<IngestOutcome>::success(std::move(outcome));
  }
  unwritten_.pop_back();
  ++left_out_;
  unattributed_problem_ =
      VaultError{.code = written ? VaultErrorCode::lock_timeout : written.error().code,
                 .detail = "too many refusals without a tenant wait for their log"};
  return VaultResult<IngestOutcome>::success(std::move(outcome));
}

VaultResult<IngestOutcome> Ingestor::refuse(const Submitter& submitter, Refused refused,
                                            std::optional<std::string_view> received) {
  if (auto current = vault_->registry().refresh(); !current) {
    return pass_on<IngestOutcome>(current.error());
  }
  // The tenant of a suspended or revoked collector is known. That of a peer whose certificate is
  // not the enrolled one is not.
  const auto enrolled = check_submitter(vault_->registry().state(), submitter);
  const auto* record = std::get_if<EnrollmentRecord>(&enrolled);
  refused.tenant_id = record != nullptr ? record->tenant_id : std::get<Refused>(enrolled).tenant_id;
  if (refused.tenant_id.empty()) {
    return refuse_unattributed(submitter, refused, received);
  }
  auto session = begin(refused.tenant_id);
  return session
             ? record_refusal(session.value(), submitter, refused, received, nullptr, std::nullopt)
             : pass_on<IngestOutcome>(session.error());
}

VaultResult<Ingestor::Admission> Ingestor::admit(const Submitter& submitter,
                                                 const evidence::StreamKey& stream,
                                                 const std::string& nonce,
                                                 std::string_view received) {
  if (auto current = vault_->registry().refresh(); !current) {
    return pass_on<Admission>(current.error());
  }
  auto enrolled = check_submitter(vault_->registry().state(), submitter);
  auto* refused = std::get_if<Refused>(&enrolled);
  Refused not_owned{.reason = "source_not_owned", .detail = "", .tenant_id = ""};
  if (refused == nullptr &&
      !std::ranges::binary_search(std::get<EnrollmentRecord>(enrolled).source_ids,
                                  stream.source_id)) {
    refused = &not_owned;
  }
  Admission admission;
  if (refused != nullptr) {
    auto recorded = refuse(submitter, *refused, received);
    if (!recorded) {
      return pass_on<Admission>(recorded.error());
    }
    admission.refused = std::move(recorded).value();
    return VaultResult<Admission>::success(std::move(admission));
  }
  auto held = coverage(submitter, stream, nonce);
  if (!held) {
    return pass_on<Admission>(held.error());
  }
  admission.held = held.value();
  return VaultResult<Admission>::success(std::move(admission));
}

VaultResult<std::optional<std::uint64_t>> Ingestor::coverage(const Submitter& submitter,
                                                             const evidence::StreamKey& stream,
                                                             const std::string& nonce) {
  using Coverage = std::optional<std::uint64_t>;
  if (auto current = vault_->registry().refresh(); !current) {
    return pass_on<Coverage>(current.error());
  }
  const auto enrolled = check_submitter(vault_->registry().state(), submitter);
  const auto* record = std::get_if<EnrollmentRecord>(&enrolled);
  if (record == nullptr || !std::ranges::binary_search(record->source_ids, stream.source_id)) {
    return VaultResult<Coverage>::success(std::nullopt);
  }
  const auto tenant_id = record->tenant_id;
  const auto session = begin(tenant_id);
  if (!session) {
    return pass_on<Coverage>(session.error());
  }
  auto& store = *session.value().store;
  // Both flushes stay, although the tests of recovery pass without them. The one of the ledger is
  // the second line behind the flush of recovery (TenantRepair::flush in recovery.cpp): with both
  // gone, a commit that a killed writer never flushed is named here and lost with the power. The
  // one of custody is the only flush by a living process when another program died at its own
  // custody flush while this one kept running. AnswerAfterAStopTest and
  // IngestorTest.WhatAHelloCallsHeldWasFlushedAlthoughItsWriterNeverFlushedIt hold them.
  if (auto synced = store.ledger().sync(); !synced) {
    return stop<Coverage>(tenant_id, synced.error());
  }
  if (auto synced = store.custody().sync(); !synced) {
    return stop<Coverage>(tenant_id, synced.error());
  }
  return VaultResult<Coverage>::success(
      store.ledger().state().coverage(stream, submitter.collector_id, nonce));
}

VaultResult<void> Ingestor::summarize(bool all) {
  auto result = VaultResult<void>::success();
  const auto keep_first = [&result](VaultResult<void> next) {
    if (result && !next) {
      result = std::move(next);
    }
  };
  std::vector<std::string> waiting;
  for (const auto& [tenant_id, store] : stores_) {
    if (store->rejections().waiting() > 0) {
      waiting.push_back(tenant_id);
    }
  }
  for (const auto& tenant_id : waiting) {
    // Between two calls a tenant that is not free is left for the next round.
    const auto session = begin(tenant_id, all ? LockWait::usual : LockWait::none);
    keep_first(session ? session.value().store->rejections().summarize(session.value().now, all)
                       : pass_on<void>(session.error()));
  }
  if (!unwritten_.empty() || unattributed_->waiting() > 0) {
    const auto lock = begin_unattributed(all);
    keep_first(lock ? write_unwritten(all) : pass_on<void>(lock.error()));
    if (lock && unattributed_->waiting() > 0) {
      keep_first(unattributed_->summarize(vault_->sources().clock->now_utc(), all));
    }
    if (!lock && all && !unwritten_.empty()) {
      // The program ends, and they end with it.
      left_out_ += unwritten_.size();
      unwritten_.clear();
      say_left_out(lock.error().code);
    }
  }
  return result;
}

}  // namespace agentforge::forensics
