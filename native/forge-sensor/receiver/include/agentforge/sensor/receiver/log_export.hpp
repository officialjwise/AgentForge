#pragma once

// Export of the development receiver's batch log (Phase 1D lab runs): the records one collector
// delivered, as JSON lines in log order, so that the lab checker can verify what reached the
// receiver; and a report of what the log holds.
//
// The export opens the store the way the receiver does (BatchStore::open), so it applies the same
// validation, fails closed on the same damage and repairs what the receiver's next start would
// repair (a torn final entry is truncated, an empty segment removed). Run it only while no
// receiver uses the state directory. A batch stored twice (a duplicate entry) is reported and
// exported once. Nothing here verifies evidence: the receiver is a loopback test tool.

#include <cstddef>
#include <cstdint>
#include <map>
#include <ostream>
#include <string>
#include <vector>

#include "agentforge/sensor/receiver/batch_store.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/spool/file_system.hpp"

namespace agentforge::sensor::receiver {

/// The schema of lifecycle records (contract lifecycle-event v1); every other record is written
/// to the events output.
inline constexpr std::string_view kLifecycleSchema = "agentforge.sensor.lifecycle_event";
inline constexpr std::string_view kExportReportFormat = "agentforge.sensor.receiver_export";
/// Version 2 names each stream's and loss marker's stream_nonce (DC-SEN-034).
inline constexpr int kExportReportVersion = 2;

struct ExportOptions {
  std::string state_directory;
  std::string collector_id;
  /// Loss markers listed one by one in the report; any beyond are counted only.
  std::size_t max_listed_loss_markers{4096};
};

struct ExportedLossMarker {
  std::string boot_id;
  std::uint64_t stream_epoch{0};
  std::string stream_nonce;
  std::uint64_t from_sequence{0};
  std::uint64_t to_sequence{0};
  std::string stage;
  std::string reason;

  friend bool operator==(const ExportedLossMarker&, const ExportedLossMarker&) = default;
};

/// One stream of the collector, in the order the log first holds it.
struct ExportedStream {
  std::string boot_id;
  std::uint64_t stream_epoch{0};
  std::string stream_nonce;
  /// Batches new to the store (duplicates excluded).
  std::uint64_t batches{0};
  std::uint64_t events{0};
  std::uint64_t lifecycle_records{0};
  /// Sequence numbers covered by loss markers.
  std::uint64_t loss_marked_sequences{0};
  /// first_sequence of the stream's first new batch, and the highest last_sequence.
  std::uint64_t first_sequence{0};
  std::uint64_t last_sequence{0};
  /// New batches that did not start right after the previous new batch of the stream (the
  /// first batch counts when it does not start at 1).
  std::uint64_t out_of_order_batches{0};

  friend bool operator==(const ExportedStream&, const ExportedStream&) = default;
};

struct ExportReport {
  std::string collector_id;
  StoreRecovery store;
  /// The collector's entries by the tracker's decision at replay.
  std::uint64_t new_batches{0};
  std::uint64_t duplicate_batches{0};
  std::uint64_t rejected_batches{0};
  /// Entries of other collectors in the same state directory (not exported).
  std::uint64_t other_collector_batches{0};
  std::uint64_t events{0};
  std::uint64_t lifecycle_records{0};
  std::map<std::string, std::uint64_t, std::less<>> records_by_schema;
  std::uint64_t loss_markers{0};
  std::uint64_t loss_marked_sequences{0};
  std::vector<ExportedLossMarker> listed_loss_markers;
  bool loss_markers_truncated{false};
  std::vector<ExportedStream> streams;
  /// The store's stream tracker state after recovery (StreamTracker::to_json), all collectors.
  std::string stream_state_json;

  /// One JSON object, format kExportReportFormat, version kExportReportVersion. Sequence numbers
  /// and epochs are decimal strings, counts are numbers.
  [[nodiscard]] std::string to_json() const;
};

/// Writes every record of the collector's new batches, one JSON line each in log order: lifecycle
/// records (schema kLifecycleSchema) to `lifecycle`, all others to `events`. Fails with
/// invalid_argument for a missing state directory or an invalid collector ID, with the store's
/// error when the log cannot be opened (damage fails closed), and with io_error when an output
/// cannot be written.
[[nodiscard]] Result<ExportReport> export_log(const ExportOptions& options,
                                              spool::SpoolFileSystem& file_system,
                                              std::ostream& events, std::ostream& lifecycle);

}  // namespace agentforge::sensor::receiver
