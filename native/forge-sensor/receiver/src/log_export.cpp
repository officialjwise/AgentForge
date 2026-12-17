#include "agentforge/sensor/receiver/log_export.hpp"

#include <cstddef>
#include <cstdint>
#include <exception>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <ostream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "agentforge/sensor/error.hpp"
#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/protocol_v1.hpp"
#include "strict_reader.hpp"

namespace agentforge::sensor::receiver {
namespace {

using Json = nlohmann::ordered_json;

// Collects the records of one collector while the store replays its log.
class Collector {
 public:
  Collector(const ExportOptions& options, std::ostream& events, std::ostream& lifecycle)
      : options_(&options), events_(&events), lifecycle_(&lifecycle) {
    report_.collector_id = options.collector_id;
  }

  void observe(const transport::BatchV1& batch, transport::AckStatus decision) noexcept {
    if (failure_.has_value()) {
      return;
    }
    try {
      handle(batch, decision);
    } catch (const std::exception& error) {
      failure_ = Error{ErrorCode::internal_error, std::string("export failed: ") + error.what()};
    } catch (...) {
      failure_ = Error{ErrorCode::internal_error, "export failed"};
    }
  }

  [[nodiscard]] const std::optional<Error>& failure() const noexcept { return failure_; }
  [[nodiscard]] ExportReport take_report() { return std::move(report_); }

 private:
  void handle(const transport::BatchV1& batch, transport::AckStatus decision) {
    if (batch.stream.collector_id != options_->collector_id) {
      ++report_.other_collector_batches;
      return;
    }
    switch (decision) {
      case transport::AckStatus::duplicate:
        ++report_.duplicate_batches;
        return;
      case transport::AckStatus::rejected:
        ++report_.rejected_batches;
        return;
      case transport::AckStatus::accepted:
        break;
    }
    ++report_.new_batches;
    ExportedStream& stream = stream_of(batch.stream);
    ++stream.batches;
    const std::uint64_t expected = stream.batches == 1 ? 1 : stream.last_sequence + 1;
    if (batch.first_sequence != expected) {
      ++stream.out_of_order_batches;
    }
    if (stream.batches == 1) {
      stream.first_sequence = batch.first_sequence;
    }
    if (batch.last_sequence > stream.last_sequence) {
      stream.last_sequence = batch.last_sequence;
    }
    for (const transport::BatchEvent& event : batch.events) {
      write(stream, event.json);
    }
    for (const transport::LossMarker& marker : batch.loss_markers) {
      const std::uint64_t covered = marker.to_sequence - marker.from_sequence + 1;
      ++report_.loss_markers;
      report_.loss_marked_sequences += covered;
      stream.loss_marked_sequences += covered;
      if (report_.listed_loss_markers.size() < options_->max_listed_loss_markers) {
        report_.listed_loss_markers.push_back(ExportedLossMarker{
            stream.boot_id, stream.stream_epoch, stream.stream_nonce, marker.from_sequence,
            marker.to_sequence, std::string(transport::to_string(marker.stage)), marker.reason});
      } else {
        report_.loss_markers_truncated = true;
      }
    }
  }

  void write(ExportedStream& stream, const std::string& line) {
    // The BATCH decoder has already checked that each record is one JSON object.
    const Json record = Json::parse(line);
    const auto found = record.find("schema");
    const std::string schema =
        found != record.end() && found->is_string() ? found->get<std::string>() : "";
    ++report_.records_by_schema[schema.empty() ? "(none)" : schema];
    const bool is_lifecycle = schema == kLifecycleSchema;
    std::ostream& out = is_lifecycle ? *lifecycle_ : *events_;
    out << line << '\n';
    if (!out) {
      failure_ = Error{ErrorCode::io_error, "an export output could not be written"};
      return;
    }
    if (is_lifecycle) {
      ++report_.lifecycle_records;
      ++stream.lifecycle_records;
    } else {
      ++report_.events;
      ++stream.events;
    }
  }

  ExportedStream& stream_of(const transport::StreamIdentity& identity) {
    const std::string boot = identity.boot_id.to_string();
    const std::string nonce = identity.stream_nonce.to_hex();
    for (ExportedStream& stream : report_.streams) {
      if (stream.boot_id == boot && stream.stream_epoch == identity.stream_epoch &&
          stream.stream_nonce == nonce) {
        return stream;
      }
    }
    report_.streams.push_back(ExportedStream{});
    ExportedStream& added = report_.streams.back();
    added.boot_id = boot;
    added.stream_epoch = identity.stream_epoch;
    added.stream_nonce = nonce;
    return added;
  }

  const ExportOptions* options_;
  std::ostream* events_;
  std::ostream* lifecycle_;
  ExportReport report_;
  std::optional<Error> failure_;
};

Json recovery_json(const StoreRecovery& recovery) {
  Json object = Json::object();
  object["collectors"] = recovery.collectors;
  object["segments"] = recovery.segments;
  object["entries"] = recovery.entries;
  object["bytes"] = recovery.bytes;
  object["torn_entries_truncated"] = recovery.torn_entries_truncated;
  object["empty_segments_removed"] = recovery.empty_segments_removed;
  object["temporary_files_removed"] = recovery.temporary_files_removed;
  object["duplicate_entries"] = recovery.duplicate_entries;
  object["replay_rejected_entries"] = recovery.replay_rejected_entries;
  return object;
}

}  // namespace

std::string ExportReport::to_json() const {
  Json root = Json::object();
  root["format"] = kExportReportFormat;
  root["version"] = kExportReportVersion;
  root["collector_id"] = collector_id;
  root["store"] = recovery_json(store);
  root["batches"] = Json{{"new", new_batches},
                         {"duplicate", duplicate_batches},
                         {"rejected", rejected_batches},
                         {"other_collectors", other_collector_batches}};
  Json by_schema = Json::object();
  for (const auto& [schema, count] : records_by_schema) {
    by_schema[schema] = count;
  }
  root["records"] =
      Json{{"events", events}, {"lifecycle", lifecycle_records}, {"by_schema", by_schema}};
  Json listed = Json::array();
  for (const ExportedLossMarker& marker : listed_loss_markers) {
    listed.push_back(Json{{"boot_id", marker.boot_id},
                          {"stream_epoch", std::to_string(marker.stream_epoch)},
                          {"stream_nonce", marker.stream_nonce},
                          {"from_sequence", std::to_string(marker.from_sequence)},
                          {"to_sequence", std::to_string(marker.to_sequence)},
                          {"stage", marker.stage},
                          {"reason", marker.reason}});
  }
  root["loss_markers"] = Json{{"count", loss_markers},
                              {"sequences", loss_marked_sequences},
                              {"listed", listed},
                              {"truncated", loss_markers_truncated}};
  Json stream_list = Json::array();
  for (const ExportedStream& stream : streams) {
    stream_list.push_back(Json{{"boot_id", stream.boot_id},
                               {"stream_epoch", std::to_string(stream.stream_epoch)},
                               {"stream_nonce", stream.stream_nonce},
                               {"batches", stream.batches},
                               {"events", stream.events},
                               {"lifecycle", stream.lifecycle_records},
                               {"loss_marked_sequences", stream.loss_marked_sequences},
                               {"first_sequence", std::to_string(stream.first_sequence)},
                               {"last_sequence", std::to_string(stream.last_sequence)},
                               {"out_of_order_batches", stream.out_of_order_batches}});
  }
  root["streams"] = stream_list;
  Json state = Json::parse(stream_state_json, nullptr, false);
  root["stream_state"] = state.is_discarded() ? Json(nullptr) : std::move(state);
  return root.dump();
}

Result<ExportReport> export_log(const ExportOptions& options, spool::SpoolFileSystem& file_system,
                                std::ostream& events, std::ostream& lifecycle) {
  using R = Result<ExportReport>;
  if (!transport::detail::valid_identifier(options.collector_id)) {
    return R::failure(Error{ErrorCode::invalid_argument, "the collector ID is not valid"});
  }
  if (options.state_directory.empty()) {
    return R::failure(Error{ErrorCode::invalid_argument, "a state directory is required"});
  }
  // BatchStore::open creates a missing directory; an export must not.
  auto status = file_system.status(options.state_directory);
  if (!status) {
    return R::failure(std::move(status).error());
  }
  if (!status.value().exists || !status.value().is_directory) {
    return R::failure(
        Error{ErrorCode::invalid_argument,
              "the state directory '" + options.state_directory + "' does not exist"});
  }
  Collector collector(options, events, lifecycle);
  StoreOptions store_options;
  store_options.directory = options.state_directory;
  // Recovery never needs a limit: a log written under any limit must be readable.
  store_options.max_collector_bytes = std::numeric_limits<std::uint64_t>::max();
  store_options.on_recovered_batch = [&collector](const transport::BatchV1& batch,
                                                  transport::AckStatus decision) {
    collector.observe(batch, decision);
  };
  auto store = BatchStore::open(std::move(store_options), file_system);
  if (!store) {
    return R::failure(std::move(store).error());
  }
  if (const std::optional<Error>& failed = collector.failure(); failed.has_value()) {
    return R::failure(failed.value());
  }
  events.flush();
  lifecycle.flush();
  if (!events || !lifecycle) {
    return R::failure(Error{ErrorCode::io_error, "an export output could not be written"});
  }
  ExportReport report = collector.take_report();
  report.store = store.value()->recovery();
  report.stream_state_json = store.value()->stream_state_json();
  store.value()->close();
  return R::success(std::move(report));
}

}  // namespace agentforge::sensor::receiver
