#include "agentforge/sensor/delivery/delivery_health.hpp"

#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace agentforge::sensor::delivery {
namespace {

constexpr std::uint64_t kNanosecondsPerMillisecond = 1'000'000;

}  // namespace

DeliveryHealth::DeliveryHealth(const spool::Spool& spool, const SpoolSink& sink, const Clock& clock,
                               const TransportStateSource* transport) noexcept
    : spool_(spool), sink_(sink), clock_(clock), transport_(transport) {}

std::optional<SpoolUsage> DeliveryHealth::spool_usage() const {
  const spool::SpoolUsage usage = spool_.usage();
  SpoolUsage reported;
  reported.bytes_used = usage.used_bytes;
  reported.bytes_limit = usage.budget_bytes;
  reported.records = usage.pending_records;
  reported.previous_run_unclean = usage.previous_run_unclean;
  if (usage.oldest_pending_created_monotonic_ns.has_value()) {
    const std::uint64_t created = *usage.oldest_pending_created_monotonic_ns;
    const std::uint64_t now = clock_.monotonic_ns();
    if (created <= now) {
      reported.oldest_record_age_ms = (now - created) / kNanosecondsPerMillisecond;
    }
  }
  return reported;
}

std::optional<DeliveryMetrics> DeliveryHealth::delivery_metrics() const {
  if (transport_ == nullptr) {
    return std::nullopt;
  }
  return transport_->transport_state().metrics;
}

std::optional<std::uint64_t> DeliveryHealth::spool_loss() const {
  const spool::SpoolUsage usage = spool_.usage();
  const SpoolSinkCounters counters = sink_.counters();
  return usage.dropped_events + counters.events_failed + counters.events_too_large;
}

std::optional<std::uint64_t> DeliveryHealth::transport_loss() const {
  if (transport_ == nullptr) {
    return std::nullopt;
  }
  return transport_->transport_state().events_lost;
}

std::vector<std::string> DeliveryHealth::degraded_reasons() const {
  const spool::SpoolUsage usage = spool_.usage();
  const SpoolSinkCounters counters = sink_.counters();
  std::vector<std::string> reasons;
  const auto add = [&reasons](bool condition, std::string_view name) {
    if (condition) {
      reasons.emplace_back(name);
    }
  };
  add(counters.last_append_dropped, kSpoolFullReason);
  add(counters.last_append_failed, kSpoolWriteFailedDegraded);
  add(usage.dropped_events + usage.dropped_batches + counters.batches_failed +
              counters.events_failed + counters.events_too_large >
          0,
      kSpoolLossReason);
  // A marker that could not be written is still recorded while its range is in the loss ledger.
  add(usage.loss_ledger_overflow + usage.loss_ledger_write_failures + counters.losses_unrecorded >
              0 ||
          usage.loss_ledger_reset,
      kSpoolLossUnrecordedReason);
  add(usage.loss_ledger_entries > 0, kSpoolLossLedgerReason);
  add(usage.unauthenticated_records > 0, kSpoolUnauthenticatedReason);
  add(usage.quarantined_segments > 0, kSpoolQuarantinedReason);
  add(usage.torn_records > 0, kSpoolTornReason);
  add(usage.record_index_gaps > 0, kSpoolIndexGapReason);
  add(usage.commit_state_reset, kSpoolCommitResetReason);
  add(usage.previous_run_unclean, kSpoolPreviousRunUncleanReason);
  if (transport_ != nullptr) {
    TransportState state = transport_->transport_state();
    for (std::string& reason : state.degraded_reasons) {
      reasons.push_back(std::move(reason));
    }
  }
  return reasons;
}

}  // namespace agentforge::sensor::delivery
