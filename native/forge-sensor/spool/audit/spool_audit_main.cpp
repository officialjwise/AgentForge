// forge-sensor-spool-audit: independent, read-only audit of a ForgeSensor spool state directory.
//
// TEST-ONLY tool (Phase 1D pre-merge validation, scenario C1). It never links the spool library;
// see spool_audit.hpp and audit/README.md.
//
// Usage: forge-sensor-spool-audit --state-dir DIR [--key-file FILE] [--payloads]
//
// Prints one JSON document to stdout: {"format":"agentforge.sensor.spool_audit","version":1,...}.
// 64-bit values (sequences, epochs, created times) are decimal strings; counts are numbers.
//
// Exit status:
//   0  the audit completed and every frame authenticated: no unauthenticated, torn or invalid
//      finding, no bad segment, no record-index gap, no invalid commit state
//   1  the audit completed with integrity findings (the report is still printed)
//   2  usage error, or the directory or the key cannot be read (message on stderr, no report)

#include <cstdint>
#include <exception>
#include <filesystem>
#include <iostream>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include <nlohmann/json.hpp>

#include "spool_audit.hpp"

namespace {

namespace audit = agentforge::sensor::spool_audit;
using nlohmann::json;

constexpr int kExitOk = 0;
constexpr int kExitFindings = 1;
constexpr int kExitUsage = 2;

constexpr std::string_view kUsage =
    "Usage: forge-sensor-spool-audit --state-dir DIR [--key-file FILE] [--payloads]\n"
    "\n"
    "Read-only audit of a ForgeSensor spool state directory, written from\n"
    "native/forge-sensor/spool/FORMAT.md (test-only; it does not use the spool library).\n"
    "Prints one JSON document to stdout.\n"
    "\n"
    "  --state-dir DIR   the spool state directory (required)\n"
    "  --key-file FILE   the spool key, 32 raw bytes (default: DIR/spool.key)\n"
    "  --payloads        also print each record's decrypted payload (payload_hex)\n"
    "  --help            print this text\n"
    "\n"
    "64-bit values (sequences, epochs, created times) are decimal strings.\n"
    "\n"
    "Exit status:\n"
    "  0  the audit completed and every frame authenticated\n"
    "  1  the audit completed with integrity findings (the report is still printed)\n"
    "  2  usage error, or the directory or the key cannot be read\n";

std::string decimal(std::uint64_t value) { return std::to_string(value); }

std::string hex_of(const std::vector<std::uint8_t>& bytes) {
  constexpr std::string_view kDigits = "0123456789abcdef";
  std::string out;
  out.reserve(bytes.size() * 2);
  for (const std::uint8_t byte : bytes) {
    out.push_back(kDigits[byte >> 4U]);
    out.push_back(kDigits[byte & 0x0FU]);
  }
  return out;
}

std::string_view settled_name(audit::SettledState state) {
  switch (state) {
    case audit::SettledState::unsettled:
      return "unsettled";
    case audit::SettledState::acknowledged:
      return "acknowledged";
    case audit::SettledState::quarantined:
      return "quarantined";
  }
  return "unsettled";
}

json to_json(const audit::AuditRecord& record) {
  return {{"segment_id", record.segment_id},
          {"record_index", record.record_index},
          {"kind", record.kind == audit::RecordKind::batch ? "batch" : "loss_marker"},
          {"loss_reason", record.loss_reason},
          {"record_id", record.record_id_hex},
          {"boot_id", record.boot_id},
          {"stream_epoch", decimal(record.stream_epoch)},
          {"stream_nonce", record.stream_nonce_hex},
          {"first_sequence", decimal(record.first_sequence)},
          {"last_sequence", decimal(record.last_sequence)},
          {"event_count", record.event_count},
          {"dropped_batches", record.dropped_batches},
          {"created_monotonic_ns", decimal(record.created_monotonic_ns)},
          {"payload_length", record.payload_length},
          {"payload_sha256", record.payload_sha256_hex},
          {"settled", settled_name(record.settled)},
          {"duplicate_record_id", record.duplicate_record_id}};
}

// The record with its payload, for --payloads.
json to_json_with_payload(const audit::AuditRecord& record) {
  json out = to_json(record);
  out["payload_hex"] = hex_of(record.payload);
  return out;
}

json commit_json(const audit::CommitReport& commit) {
  json out = {{"present", commit.present}, {"valid", commit.valid}};
  if (!commit.problem.empty()) {
    out["problem"] = commit.problem;
  }
  if (!commit.key_id_hex.empty()) {
    out["key_id"] = commit.key_id_hex;
  }
  if (commit.valid) {
    out["settled_through"] = commit.settled_through
                                 ? json{{"segment_id", commit.settled_through->segment_id},
                                        {"record_index", commit.settled_through->record_index}}
                                 : json(nullptr);
    json out_of_order = json::array();
    for (const audit::SettledEntry& entry : commit.out_of_order) {
      out_of_order.push_back({{"segment_id", entry.segment_id},
                              {"record_index", entry.record_index},
                              {"state", settled_name(entry.state)}});
    }
    out["out_of_order"] = std::move(out_of_order);
  }
  return out;
}

json segments_json(const audit::AuditReport& report) {
  json segments = json::array();
  for (const audit::SegmentReport& segment : report.segments) {
    segments.push_back({{"segment_id", segment.segment_id},
                        {"file", segment.file_name},
                        {"size_bytes", segment.size_bytes},
                        {"encrypted", segment.encrypted},
                        {"collector_id", segment.collector_id},
                        {"stream_epoch", decimal(segment.stream_epoch)},
                        {"key_id", segment.key_id_hex},
                        {"key_id_matches", segment.key_id_matches},
                        {"authenticated_records", segment.authenticated_records},
                        {"unauthenticated_frames", segment.unauthenticated_frames},
                        {"torn_frames", segment.torn_frames}});
  }
  return segments;
}

void add_findings(const audit::AuditReport& report, json& document) {
  json unauthenticated = json::array();
  for (const audit::UnauthenticatedFrame& frame : report.unauthenticated) {
    unauthenticated.push_back(
        {{"segment_id", frame.segment_id}, {"offset", frame.offset}, {"reason", frame.reason}});
  }
  document["unauthenticated"] = std::move(unauthenticated);

  json torn = json::array();
  for (const audit::TornFrame& frame : report.torn) {
    torn.push_back(
        {{"segment_id", frame.segment_id}, {"offset", frame.offset}, {"detail", frame.detail}});
  }
  document["torn"] = std::move(torn);

  json bad_segments = json::array();
  for (const audit::BadSegment& segment : report.bad_segments) {
    bad_segments.push_back(
        {{"file", segment.file_name},
         {"segment_id", segment.segment_id ? json(*segment.segment_id) : json(nullptr)},
         {"reason", segment.reason}});
  }
  document["bad_segments"] = std::move(bad_segments);

  json gaps = json::array();
  for (const audit::IndexGap& gap : report.index_gaps) {
    gaps.push_back(
        {{"segment_id", gap.segment_id}, {"expected", gap.expected}, {"found", gap.found}});
  }
  document["index_gaps"] = std::move(gaps);
}

json to_json(const audit::AuditReport& report, bool payloads) {
  json document;
  document["format"] = "agentforge.sensor.spool_audit";
  document["version"] = 1;
  document["encrypted"] = report.encrypted ? json(*report.encrypted) : json(nullptr);
  document["key_id"] = report.key_id_hex.empty() ? json(nullptr) : json(report.key_id_hex);
  const audit::AuditSummary& summary = report.summary;
  document["summary"] = {{"segments", summary.segments},
                         {"records", summary.records},
                         {"batches", summary.batches},
                         {"loss_markers", summary.loss_markers},
                         {"unsettled", summary.unsettled},
                         {"acknowledged", summary.acknowledged},
                         {"quarantined", summary.quarantined},
                         {"unauthenticated", summary.unauthenticated},
                         {"torn", summary.torn},
                         {"bad_segments", summary.bad_segments},
                         {"index_gaps", summary.index_gaps},
                         {"duplicate_record_ids", summary.duplicate_record_ids}};
  document["integrity_findings"] = report.integrity_findings();
  document["status"] = report.integrity_findings() == 0 ? "ok" : "findings";
  document["commit"] = commit_json(report.commit);
  document["segments"] = segments_json(report);
  json records = json::array();
  for (const audit::AuditRecord& record : report.records) {
    records.push_back(payloads ? to_json_with_payload(record) : to_json(record));
  }
  document["records"] = std::move(records);
  add_findings(report, document);
  document["ignored_entries"] = report.ignored_entries;
  return document;
}

int run(std::span<char* const> arguments) {
  std::optional<std::filesystem::path> state_dir;
  std::optional<std::filesystem::path> key_file;
  bool payloads = false;
  for (std::size_t index = 1; index < arguments.size(); ++index) {
    const std::string_view argument(arguments[index]);
    if (argument == "--help" || argument == "-h") {
      std::cout << kUsage;
      return kExitOk;
    }
    if (argument == "--payloads") {
      payloads = true;
      continue;
    }
    if ((argument == "--state-dir" || argument == "--key-file") && index + 1 < arguments.size()) {
      (argument == "--state-dir" ? state_dir : key_file) =
          std::filesystem::path(arguments[++index]);
      continue;
    }
    std::cerr << "forge-sensor-spool-audit: unknown or incomplete argument: " << argument << "\n"
              << kUsage;
    return kExitUsage;
  }
  if (!state_dir) {
    std::cerr << "forge-sensor-spool-audit: --state-dir is required\n" << kUsage;
    return kExitUsage;
  }
  const audit::AuditReport report = audit::audit_state_directory(*state_dir, key_file, payloads);
  if (report.fatal_error) {
    std::cerr << "forge-sensor-spool-audit: " << *report.fatal_error << "\n";
    return kExitUsage;
  }
  json document = to_json(report, payloads);
  document["state_dir"] = state_dir->string();
  std::cout << document.dump(2) << "\n";
  return report.integrity_findings() == 0 ? kExitOk : kExitFindings;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(std::span<char* const>(argv, static_cast<std::size_t>(argc)));
  } catch (const std::exception& error) {
    std::cerr << "forge-sensor-spool-audit: " << error.what() << "\n";
    return kExitUsage;
  }
}
