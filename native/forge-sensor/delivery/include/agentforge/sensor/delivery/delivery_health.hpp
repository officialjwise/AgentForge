#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/sensor/clock.hpp"
#include "agentforge/sensor/delivery/spool_sink.hpp"
#include "agentforge/sensor/delivery/transport_state.hpp"
#include "agentforge/sensor/delivery_metrics.hpp"
#include "agentforge/sensor/spool/spool.hpp"

namespace agentforge::sensor::delivery {

/// Extended degraded reasons the delivery output reports (health 1.3, an open set). Current
/// conditions clear when they end; the others stay for the life of the delivery output, like the
/// pipeline's own reasons stay for a run.
///   spool_full                    current: the latest batch was dropped for the spool budget
///   spool_write_failed            current: the latest batch could not be written
///   spool_loss                    events were lost at the spool (dropped, failed, too large)
///   spool_loss_unrecorded         a loss has no durable record: the spool's loss ledger was full,
///                                 invalid at open or could not be written, or a range was left
///                                 without a batch or marker
///   spool_loss_ledger             current: loss no marker could record yet is held in the spool's
///                                 loss ledger, and is written as a marker once space returns (P-1)
///   spool_records_unauthenticated records failed authentication at recovery
///   spool_segments_quarantined    whole segments had unreadable headers at recovery
///   spool_records_torn            records were cut short by a crash
///   spool_record_index_gap        a record index skipped ahead at recovery
///   spool_commit_state_reset      the commit state was missing or invalid at open: every record
///                                 is sent again (the receiver deduplicates)
///   spool_previous_run_unclean    health 1.4 (C2, DEC-1D-123): at open, the spool could not
///                                 establish that the previous run closed it (a crash, a kill, a
///                                 close with loss held in memory alone, or a missing, invalid or
///                                 unreadable run marker). Events of that run may be lost without a
///                                 record, extent unknown: never an exact or lower-bound count
/// The transport's own reasons follow (TransportState::degraded_reasons).
inline constexpr std::string_view kSpoolFullReason = "spool_full";
inline constexpr std::string_view kSpoolWriteFailedDegraded = "spool_write_failed";
inline constexpr std::string_view kSpoolLossReason = "spool_loss";
inline constexpr std::string_view kSpoolLossUnrecordedReason = "spool_loss_unrecorded";
inline constexpr std::string_view kSpoolLossLedgerReason = "spool_loss_ledger";
inline constexpr std::string_view kSpoolUnauthenticatedReason = "spool_records_unauthenticated";
inline constexpr std::string_view kSpoolQuarantinedReason = "spool_segments_quarantined";
inline constexpr std::string_view kSpoolTornReason = "spool_records_torn";
inline constexpr std::string_view kSpoolIndexGapReason = "spool_record_index_gap";
inline constexpr std::string_view kSpoolCommitResetReason = "spool_commit_state_reset";
inline constexpr std::string_view kSpoolPreviousRunUncleanReason = "spool_previous_run_unclean";

/// The DeliveryMetricsProvider of the delivery output: what health 1.3 and the heartbeats report
/// about the spool and the transport.
///
///   spool_usage       the spool's bytes and budget, unacknowledged records, and the age of the
///                     oldest one on `clock` (nullopt when it is in the future: written before a
///                     reboot, in another monotonic domain)
///   delivery_metrics  the transport's counters, or nullopt without a transport
///   spool_loss        events lost at the spool: dropped for the budget (the spool's count),
///                     failed writes and events too large for a batch (the sink's)
///   transport_loss    the transport's events_lost, or nullopt without a transport
///
/// Counts are cumulative from the creation of the spool and sink (the spool's counts since it was
/// opened); the pipeline reports the increase over a run. Thread-safe: it only reads thread-safe
/// sources. The spool, sink, clock and transport must outlive it.
class DeliveryHealth final : public DeliveryMetricsProvider {
 public:
  /// `transport` may be null: no transport (delivery_metrics and transport_loss are nullopt).
  DeliveryHealth(const spool::Spool& spool, const SpoolSink& sink, const Clock& clock,
                 const TransportStateSource* transport) noexcept;

  [[nodiscard]] std::optional<SpoolUsage> spool_usage() const override;
  [[nodiscard]] std::optional<DeliveryMetrics> delivery_metrics() const override;
  [[nodiscard]] std::optional<std::uint64_t> spool_loss() const override;
  [[nodiscard]] std::optional<std::uint64_t> transport_loss() const override;
  [[nodiscard]] std::vector<std::string> degraded_reasons() const override;

 private:
  const spool::Spool& spool_;
  const SpoolSink& sink_;
  const Clock& clock_;
  const TransportStateSource* transport_;
};

}  // namespace agentforge::sensor::delivery
