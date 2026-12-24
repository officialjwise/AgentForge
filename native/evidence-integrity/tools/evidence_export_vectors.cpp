// Golden-vector generator for export bundles (Phase 2B, ADR-0040 section 10A).
//
//   evidence_export_vectors --write <contracts-dir> <corpus-dir>
//   evidence_export_vectors --check <contracts-dir> <corpus-dir>
//
// Takes the golden logs of <contracts-dir>/fixtures/evidence-log/generated/logs/, cuts excerpts
// from them and builds signed export manifests, and writes
// <contracts-dir>/fixtures/evidence-export/ or compares it byte for byte with what is checked in.
// Every expected finding is stated here by hand and compared with the library's own answer before a
// file is produced. <corpus-dir> receives the manifests and excerpt lines: the seeds of
// fuzz_export_bundle.
//
// These are contracts, not bundles: the files that a manifest here names do not exist, except that
// the hashes of the two ledger excerpts are those of the generated lines. All data is synthetic,
// and the signing key is a public test key.
//
// Exit codes: 0 written or identical, 1 drift or a self-check failed, 2 usage or I/O error.

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <functional>
#include <iostream>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/exports/excerpt.hpp"
#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/testing.hpp"
#include "refusal_reasons.hpp"
#include "vector_files.hpp"

namespace {

namespace fs = std::filesystem;
using namespace agentforge::evidence;           // NOLINT(google-build-using-namespace)
using namespace agentforge::evidence::exports;  // NOLINT(google-build-using-namespace)
using ledger::LogKind;
using vectors::add;
using vectors::die;
using vectors::Files;
using vectors::must;
using vectors::RefusalReason;
using vectors::refused_as_expected;

using Lines = std::vector<std::string>;

constexpr std::string_view kKeyLabel = "vault-export-a";
constexpr std::string_view kVault = "vault-dev-golden";
constexpr std::string_view kTenant = "tnt_01j0000000e008000000000001";
constexpr std::string_view kOtherTenant = "tnt_01j0000000e008000000000002";

// ---- Excerpts -----------------------------------------------------------------------------------

struct GoldenLog {
  LogKind kind = LogKind::evidence;
  std::string id;
  std::vector<ledger::LogEntry> entries;
};

GoldenLog read_log(const fs::path& contracts, LogKind kind) {
  const std::string name = std::string(ledger::to_string(kind)) + ".json";
  const auto text = vectors::read_file(contracts / "fixtures/evidence-log/generated/logs" / name);
  if (!text.has_value()) {
    die("cannot read logs/" + name + ": run evidence_log_vectors first");
  }
  const JsonValue document = must(parse_json(*text), name);
  const auto* id = document.find("ledger_id");
  const auto* lines = document.find("lines");
  if (id == nullptr || id->if_string() == nullptr || lines == nullptr ||
      lines->if_array() == nullptr) {
    die("not a generated log: " + name);
  }
  GoldenLog log{kind, *id->if_string(), {}};
  for (const auto& line : *lines->if_array()) {
    log.entries.push_back(must(ledger::decode_entry(kind, *line.if_string()), name));
  }
  return log;
}

struct GoldenExcerpt {
  Excerpt statement;
  Lines lines;
};

/// The entries from position `first` to `last`; those not in `kept` are elided.
GoldenExcerpt cut(const GoldenLog& log, std::size_t first, std::size_t last,
                  const std::set<std::uint64_t>& kept) {
  GoldenExcerpt cut;
  cut.statement.log_id = log.id;
  cut.statement.after =
      first == 1 ? must(ledger::empty_log(log.id), "genesis") : log.entries.at(first - 2).head();
  cut.statement.last = log.entries.at(last - 1).head();
  for (std::size_t position = first; position <= last; ++position) {
    const auto& entry = log.entries.at(position - 1);
    if (kept.contains(position)) {
      cut.lines.push_back(must(ledger::encode_entry(log.kind, entry), "line"));
    } else {
      cut.lines.push_back(
          must(ledger::encode_elided_entry(must(ledger::elide_entry(log.kind, entry), "elide")),
               "line"));
      ++cut.statement.elided_count;
    }
  }
  return cut;
}

JsonValue to_json(const Lines& lines) {
  JsonArray items;
  for (const auto& line : lines) {
    items.emplace_back(line);
  }
  return items;
}

void add_excerpt(Files& files, const std::string& name, const std::string& description,
                 LogKind kind, const GoldenExcerpt& excerpt, const ExcerptFinding& expected) {
  const auto found = must(check_excerpt(kind, excerpt.statement, excerpt.lines), "check");
  if (found != expected) {
    die("excerpts/" + name + ": expected " + std::string(to_string(expected.check)) + " at " +
        std::to_string(expected.index) + ", the library found " +
        std::string(to_string(found.check)) + " at " + std::to_string(found.index));
  }
  add(files, "excerpts/" + name + ".json",
      JsonValue::object({
          {"description", description},
          {"log", ledger::to_string(kind)},
          {"excerpt", excerpt_to_json(excerpt.statement)},
          {"expected_finding", to_string(expected.check)},
          {"expected_index", static_cast<std::int64_t>(expected.index)},
          {"lines", to_json(excerpt.lines)},
      }));
}

/// The line with one member replaced, in canonical form; other hashes stay as they were.
std::string with_member(const std::string& line, std::string_view name, JsonValue value) {
  JsonValue document = must(parse_json(line), "line");
  document.set(std::string(name), std::move(value));
  return must(canonicalize(document), "line");
}

std::string hash_text(char digit) { return "sha256:" + std::string(64, digit); }

void altered_excerpts(Files& files, const GoldenExcerpt& golden) {
  // Lines 0 to 4 are positions 3 to 7; 3 and 4 are elided, 5 and 6 are whole, 7 is elided.
  constexpr auto kKind = LogKind::evidence;
  const std::size_t count = golden.lines.size();
  const auto altered = [&](const std::string& name, const std::string& description,
                           const std::function<void(GoldenExcerpt&)>& change,
                           const ExcerptFinding& expected) {
    GoldenExcerpt changed = golden;
    change(changed);
    add_excerpt(files, name, description, kKind, changed, expected);
  };
  altered("altered-body", "A whole entry's body was changed.",
          [](GoldenExcerpt& e) {
            JsonValue line = must(parse_json(e.lines[2]), "line");
            JsonValue body = *line.find("body");
            body.set("recorded_at_utc", "2026-03-01T12:59:59Z");
            e.lines[2] = with_member(e.lines[2], "body", body);
          },
          {ExcerptCheck::body_hash_mismatch, 2});
  altered(
      "altered-entry-hash", "A whole entry's own hash was changed.",
      [](GoldenExcerpt& e) { e.lines[2] = with_member(e.lines[2], "entry_hash", hash_text('0')); },
      {ExcerptCheck::entry_hash_mismatch, 2});
  altered(
      "altered-elided-body-hash",
      "An elided entry's body hash was changed: the next entry no longer links.",
      [](GoldenExcerpt& e) { e.lines[1] = with_member(e.lines[1], "body_hash", hash_text('0')); },
      {ExcerptCheck::chain_break, 2});
  altered("altered-last-elided-body-hash",
          "The last elided entry's body hash was changed: only the stated end shows it.",
          [](GoldenExcerpt& e) {
            e.lines.back() = with_member(e.lines.back(), "body_hash", hash_text('0'));
          },
          {ExcerptCheck::wrong_end, count});
  altered("removed-elided-entry", "An elided entry is missing.",
          [](GoldenExcerpt& e) { e.lines.erase(e.lines.begin() + 1); },
          {ExcerptCheck::wrong_position, 1});
  altered("removed-end", "The last entry is missing.", [](GoldenExcerpt& e) { e.lines.pop_back(); },
          {ExcerptCheck::wrong_end, count - 1});
  altered("no-lines", "There are no lines.", [](GoldenExcerpt& e) { e.lines.clear(); },
          {ExcerptCheck::wrong_end, 0});
  altered("wrong-start", "The manifest states another hash before the first line.",
          [](GoldenExcerpt& e) { e.statement.after.entry_hash = e.statement.last.entry_hash; },
          {ExcerptCheck::chain_break, 0});
  altered("wrong-elided-count", "The manifest states one elided entry fewer than there are.",
          [](GoldenExcerpt& e) { --e.statement.elided_count; },
          {ExcerptCheck::wrong_elided_count, count});
  altered("elided-entry-of-another-log", "An elided entry names another tenant's ledger.",
          [](GoldenExcerpt& e) {
            e.lines[0] = with_member(e.lines[0], "ledger_id",
                                     "evidence:vault-dev-golden:" + std::string(kOtherTenant));
          },
          {ExcerptCheck::wrong_log, 0});
  altered("elided-entry-with-a-body", "A line that calls itself elided and still has a body.",
          [](GoldenExcerpt& e) { e.lines[2] = with_member(e.lines[2], "elided", true); },
          {ExcerptCheck::not_an_entry, 2});
  altered("elided-false", "A line without a body that says it is not elided.",
          [](GoldenExcerpt& e) { e.lines[1] = with_member(e.lines[1], "elided", false); },
          {ExcerptCheck::not_an_entry, 1});
  altered("not-canonical", "A line with a space in it.",
          [](GoldenExcerpt& e) { e.lines[1].insert(1, " "); }, {ExcerptCheck::not_an_entry, 1});
}

// ---- Manifests ----------------------------------------------------------------------------------

/// The bytes of a JSON Lines file with these lines.
std::string file_of(const Lines& lines) {
  std::string bytes;
  for (const auto& line : lines) {
    bytes += line + "\n";
  }
  return bytes;
}

ExportFile export_file(std::string path, std::string role, std::string_view bytes) {
  return ExportFile{std::move(path), std::move(role), bytes.size(),
                    must(tagged_hash(HashTag::raw_object, bytes), "file hash")};
}

ExportFile acquired(std::string_view bytes) {
  auto file = export_file("", "acquired_object", bytes);
  file.path = "acquired/" + file.file_hash.to_string().substr(7);
  return file;
}

void sort_files(ExportManifest& manifest) {
  std::ranges::sort(manifest.files, {}, &ExportFile::path);
}

std::string key_id_of(std::string_view label) {
  return must(derive_key_id(kAlgEd25519, must(testing::test_key(label).public_key(), "public key")),
              "key id");
}

ExportManifest base_manifest(const GoldenExcerpt& evidence, const GoldenExcerpt& custody) {
  ExportManifest m;
  m.export_id = "exp_01j0000000e008000000000001";
  m.vault_id = kVault;
  m.tenant_id = kTenant;
  m.case_id = "case_01j0000000e008000000000001";
  m.scope_version = 1;
  m.scope_digest = must(parse_hash_string(hash_text('9')), "digest");
  m.purpose = "incident_investigation";
  m.reason = "Synthetic export";
  m.actor = ExportActor{"user", "usr_01j0000000e008000000000009", "dev_local_unauthenticated"};
  m.created_at_utc = testing::utc("2026-03-01T12:17:00Z");
  m.tool_name = "forge-evidence";
  m.tool_version = "0.0.0-golden";
  m.evidence_excerpt = evidence.statement;
  m.custody_excerpt = custody.statement;
  for (const std::string_view path :
       {"case-scope.json", "checkpoints.jsonl", "anchor-receipts.jsonl", "key-records.jsonl",
        "batch-manifests.jsonl", "inclusion-proofs.jsonl"}) {
    std::string role(path.substr(0, path.find('.')));
    std::ranges::replace(role, '-', '_');
    m.files.push_back(
        export_file(std::string(path), role, "synthetic bytes of " + std::string(path)));
  }
  m.files.push_back(
      export_file("evidence-ledger.jsonl", "evidence_ledger", file_of(evidence.lines)));
  m.files.push_back(export_file("custody-ledger.jsonl", "custody_ledger", file_of(custody.lines)));
  m.key_id = key_id_of(kKeyLabel);
  m.alg = kAlgEd25519;
  return m;
}

ExportManifest full_manifest(ExportManifest m) {
  m.mode = ExportMode::full;
  m.selection = ExportSelection::whole_case;
  m.approval_id = "apr_01j0000000e008000000000003";
  m.evidence_count = 7;
  m.batch_count = 5;
  m.withheld = {
      {"original_disposed", 1, {"bat_01j0000000e008000000000005"}},
      {"partly_outside_export",
       2,
       {"bat_01j0000000e008000000000003", "bat_01j0000000e008000000000004"}},
  };
  m.files.push_back(export_file("envelopes.jsonl", "envelopes", "synthetic envelopes"));
  m.files.push_back(export_file("source-records.jsonl", "source_records", "synthetic records"));
  m.files.push_back(acquired("synthetic batch one"));
  m.files.push_back(acquired("synthetic batch two"));
  sort_files(m);
  return m;
}

ExportManifest redacted_manifest(ExportManifest m) {
  m.mode = ExportMode::redacted;
  m.redaction_policy =
      RedactionPolicyRef{"export-default", 1, must(parse_hash_string(hash_text('5')), "policy")};
  m.evidence_count = 2;
  m.batch_count = 1;
  m.files.push_back(export_file("redacted-envelopes.jsonl", "redacted_envelopes",
                                "synthetic redacted envelopes"));
  sort_files(m);
  return m;
}

SignedExportManifest signed_with(ExportManifest manifest, std::string_view label) {
  return must(sign_export_manifest(std::move(manifest), testing::test_key(label)), "signature");
}

void add_manifest(Files& files, const std::string& name, const std::string& description,
                  const ExportManifest& manifest) {
  add(files, "manifests/" + name + ".json",
      JsonValue::object({
          {"description", description},
          {"manifest_hash", must(export_manifest_hash(manifest), "hash").to_string()},
          {"document", signed_export_manifest_to_json(signed_with(manifest, kKeyLabel))},
      }));
}

void add_manifests(Files& files, const ExportManifest& full, const ExportManifest& redacted,
                   const ExportManifest& base) {
  add_manifest(files, "full",
               "A full export of five batches: two included, two withheld because they also hold "
               "records outside the case, one because its original was disposed of.",
               full);
  add_manifest(files, "redacted", "A redacted export of selected records: no source material.",
               redacted);
  auto counted = full;
  for (auto& item : counted.withheld) {
    item.batch_ids.clear();
  }
  add_manifest(files, "full-with-counts-only",
               "The same export as schema 1.0 has it: withheld batches are counted, not named.",
               counted);
  // Schema 1.2. The vectors above are as schema 1.1 has them and keep their bytes.
  const auto parts = agentforge::evidence::exports::parts_not_redacted();
  auto marked = redacted;
  marked.not_redacted.assign(parts.begin(), parts.end());
  marked.schema_minor = kExportManifestMinor;
  add_manifest(files, "redacted-naming-what-is-not-redacted",
               "The same redacted export as schema 1.2 has it: the manifest names the parts that "
               "no redaction touched.",
               marked);
  marked = full;
  marked.not_redacted.assign(parts.begin(), parts.end());
  marked.schema_minor = kExportManifestMinor;
  add_manifest(files, "full-naming-what-is-not-redacted",
               "The same full export as schema 1.2 has it. The parts are as they were written in "
               "either mode.",
               marked);
  auto empty = base;
  empty.mode = ExportMode::full;
  empty.selection = ExportSelection::whole_case;
  std::erase_if(empty.files, [](const ExportFile& file) {
    return file.role == "batch_manifests" || file.role == "inclusion_proofs";
  });
  sort_files(empty);
  add_manifest(files, "full-without-records",
               "The case holds no record. The ledger excerpt still shows that the log was read.",
               empty);
  auto unknown = redacted;
  unknown.files.push_back(export_file("notes/reader-notes.txt", "reader_notes", "synthetic"));
  sort_files(unknown);
  add_manifest(files, "redacted-with-an-unknown-role",
               "A role this version does not know, at a path of its own: accepted, and a reader "
               "reports it.",
               unknown);
}

/// Changes a manifest as JSON: a schema or a rule must refuse each of these.
struct Refusal {
  std::string_view name;
  std::string_view description;
  bool schema_refuses;
  const ExportManifest* base;
  std::function<void(JsonValue&)> change;
};

JsonValue member(const JsonValue& value, std::string_view name) {
  const auto* found = value.find(name);
  if (found == nullptr) {
    die("no member " + std::string(name));
  }
  return *found;
}

void set_in(JsonValue& manifest, std::string_view outer, std::string_view inner, JsonValue value) {
  JsonValue object = member(manifest, outer);
  object.set(std::string(inner), std::move(value));
  manifest.set(std::string(outer), std::move(object));
}

void set_excerpt(JsonValue& manifest, std::string_view log, std::string_view name,
                 JsonValue value) {
  JsonValue excerpts = member(manifest, "excerpts");
  set_in(excerpts, log, name, std::move(value));
  manifest.set("excerpts", std::move(excerpts));
}

void change_files(JsonValue& manifest, const std::function<void(JsonArray&)>& change) {
  JsonArray files = *member(manifest, "files").if_array();
  change(files);
  manifest.set("files", std::move(files));
}

/// Sorted again, so that the refusal is not about the order.
void sort_json_files(JsonArray& files) {
  std::ranges::sort(files, {},
                    [](const JsonValue& file) { return *member(file, "path").if_string(); });
}

void set_file(JsonValue& manifest, std::string_view role, std::string_view name, JsonValue value) {
  change_files(manifest, [&](JsonArray& files) {
    const auto found = std::ranges::find_if(
        files, [&](const JsonValue& file) { return *member(file, "role").if_string() == role; });
    if (found == files.end()) {
      die("no file with the role " + std::string(role));
    }
    found->set(std::string(name), std::move(value));
    sort_json_files(files);
  });
}

void add_file(JsonValue& manifest, std::string_view path, std::string_view role) {
  change_files(manifest, [&](JsonArray& files) {
    files.push_back(JsonValue::object(
        {{"path", path}, {"role", role}, {"bytes", "1"}, {"file_hash", hash_text('4')}}));
    sort_json_files(files);
  });
}

void remove_file(JsonValue& manifest, std::string_view role) {
  change_files(manifest, [&](JsonArray& files) {
    std::erase_if(files,
                  [&](const JsonValue& file) { return *member(file, "role").if_string() == role; });
  });
}

JsonValue withheld(std::initializer_list<std::pair<std::string_view, std::int64_t>> items) {
  JsonArray list;
  for (const auto& [reason, count] : items) {
    list.push_back(JsonValue::object({{"reason", reason}, {"batch_count", count}}));
  }
  return list;
}

void name_withheld(JsonValue& manifest, std::initializer_list<std::string_view> disposed,
                   std::initializer_list<std::string_view> outside) {
  JsonArray items = *member(manifest, "withheld").if_array();
  items.at(0).set("batch_ids", JsonArray(disposed.begin(), disposed.end()));
  items.at(1).set("batch_ids", JsonArray(outside.begin(), outside.end()));
  manifest.set("withheld", std::move(items));
}

std::vector<Refusal> file_refusals(const ExportManifest& full, const ExportManifest& redacted) {
  return {
      {"files-not-sorted", "The first two files are swapped.", false, &full,
       [](JsonValue& m) {
         change_files(m, [](JsonArray& files) { std::swap(files.at(0), files.at(1)); });
       }},
      {"file-listed-twice", "One file is listed twice.", false, &full,
       [](JsonValue& m) {
         change_files(m, [](JsonArray& files) { files.insert(files.begin(), files.front()); });
       }},
      {"role-at-another-path", "The envelopes are not at the path of their role.", false, &full,
       [](JsonValue& m) { set_file(m, "envelopes", "path", "envelopes-2.jsonl"); }},
      {"acquired-object-at-another-hash", "An acquired object at the path of another hash.", false,
       &full, [](JsonValue& m) { set_file(m, "acquired_object", "file_hash", hash_text('4')); }},
      {"unknown-role-at-a-known-path", "The checkpoints under a role nobody knows.", false, &full,
       [](JsonValue& m) { set_file(m, "checkpoints", "role", "reader_notes"); }},
      {"unknown-role-among-acquired-objects", "An unknown role below acquired/.", false, &full,
       [](JsonValue& m) { add_file(m, "acquired/notes.txt", "reader_notes"); }},
      {"manifest-lists-itself", "export-manifest.json is among the files.", false, &full,
       [](JsonValue& m) { add_file(m, "export-manifest.json", "reader_notes"); }},
      {"required-role-missing", "There is no custody ledger.", false, &full,
       [](JsonValue& m) { remove_file(m, "custody_ledger"); }},
      {"source-material-in-a-redacted-export", "A redacted export with source records.", false,
       &redacted, [](JsonValue& m) { add_file(m, "source-records.jsonl", "source_records"); }},
      {"original-envelopes-in-a-redacted-export", "A redacted export with the original envelopes.",
       false, &redacted, [](JsonValue& m) { add_file(m, "envelopes.jsonl", "envelopes"); }},
      {"path-leaves-the-bundle", "A path with a parent directory in it.", true, &full,
       [](JsonValue& m) { add_file(m, "notes/../../outside", "reader_notes"); }},
      {"absolute-path", "A path from the root of the file system.", true, &full,
       [](JsonValue& m) { add_file(m, "/etc/hosts", "reader_notes"); }},
      {"uppercase-path", "A path that some file systems take for another one.", true, &full,
       [](JsonValue& m) { add_file(m, "Notes.txt", "reader_notes"); }},
      {"hidden-file", "A path that starts with a dot.", true, &full,
       [](JsonValue& m) { add_file(m, "notes/.hidden", "reader_notes"); }},
      {"path-too-deep", "Five parts.", true, &full,
       [](JsonValue& m) { add_file(m, "a/b/c/d/e", "reader_notes"); }},
  };
}

std::vector<Refusal> statement_refusals(const ExportManifest& full,
                                        const ExportManifest& redacted) {
  const std::string other_vault = "evidence:vault-other:" + std::string(kTenant);
  const std::string other_tenant = "custody:vault-dev-golden:" + std::string(kOtherTenant);
  return {
      {"redacted-without-a-policy", "A redacted export that names no policy.", false, &redacted,
       [](JsonValue& m) { m.set("redaction_policy", nullptr); }},
      {"full-with-a-policy", "A full export that names a redaction policy.", false, &full,
       [&redacted](JsonValue& m) {
         m.set("redaction_policy", member(export_manifest_to_json(redacted), "redaction_policy"));
       }},
      {"redacted-with-withheld-batches", "Originals are never part of a redacted export.", false,
       &redacted,
       [](JsonValue& m) { m.set("withheld", withheld({{"partly_outside_export", 1}})); }},
      {"batch-not-accounted-for", "One batch is neither included nor withheld.", false, &full,
       [](JsonValue& m) { m.set("batch_count", 6); }},
      {"more-batches-than-stated", "More batches are withheld than there are.", false, &full,
       [](JsonValue& m) { m.set("batch_count", 4); }},
      {"fewer-records-than-batches", "Five batches and four records.", false, &full,
       [](JsonValue& m) { m.set("evidence_count", 4); }},
      {"withheld-not-sorted", "The reasons are in the wrong order.", false, &full,
       [](JsonValue& m) {
         m.set("withheld", withheld({{"partly_outside_export", 2}, {"original_disposed", 1}}));
       }},
      {"withheld-without-a-count", "A reason that concerns no batch.", true, &full,
       [](JsonValue& m) {
         m.set("withheld", withheld({{"original_disposed", 0}, {"partly_outside_export", 3}}));
       }},
      {"withheld-batch-not-named", "Two batches are withheld and one is named.", false, &full,
       [](JsonValue& m) {
         name_withheld(m, {"bat_01j0000000e008000000000005"}, {"bat_01j0000000e008000000000003"});
       }},
      {"withheld-batch-under-two-reasons", "One batch is named for both reasons.", false, &full,
       [](JsonValue& m) {
         name_withheld(m, {"bat_01j0000000e008000000000004"},
                       {"bat_01j0000000e008000000000003", "bat_01j0000000e008000000000004"});
       }},
      {"withheld-batches-not-sorted", "The batches are in the wrong order.", false, &full,
       [](JsonValue& m) {
         name_withheld(m, {"bat_01j0000000e008000000000005"},
                       {"bat_01j0000000e008000000000004", "bat_01j0000000e008000000000003"});
       }},
      {"withheld-by-another-kind-of-id", "A record is named instead of a batch.", true, &full,
       [](JsonValue& m) {
         name_withheld(m, {"evd_01j0000000e008000000000005"},
                       {"bat_01j0000000e008000000000003", "bat_01j0000000e008000000000004"});
       }},
      {"withheld-with-an-empty-list", "A list that names no batch.", true, &full,
       [](JsonValue& m) {
         name_withheld(m, {}, {"bat_01j0000000e008000000000003", "bat_01j0000000e008000000000004"});
       }},
      {"not-redacted-part-unknown", "A part that the contract does not name.", true, &redacted,
       [](JsonValue& m) { m.set("not_redacted", JsonArray{"custody_records", "envelopes"}); }},
      {"not-redacted-parts-not-sorted", "The parts are in the wrong order.", false, &redacted,
       [](JsonValue& m) { m.set("not_redacted", JsonArray{"manifest_names", "custody_records"}); }},
      {"not-redacted-part-twice", "One part is named twice.", true, &redacted,
       [](JsonValue& m) {
         m.set("not_redacted", JsonArray{"custody_records", "custody_records"});
       }},
      {"not-redacted-with-an-empty-list", "A list that names no part.", true, &redacted,
       [](JsonValue& m) { m.set("not_redacted", JsonArray{}); }},
      {"not-redacted-not-a-list", "A text where the list belongs.", true, &redacted,
       [](JsonValue& m) { m.set("not_redacted", "custody_records"); }},
      {"schema-minor-later-than-known", "A minor version that this reader does not know yet.",
       false, &redacted, [](JsonValue& m) { m.set("schema_minor", std::int64_t{3}); }},
      {"schema-minor-before-the-member", "A minor version from before the member existed.", true,
       &redacted, [](JsonValue& m) { m.set("schema_minor", std::int64_t{1}); }},
      {"excerpt-of-another-vault", "The evidence ledger is another vault's.", false, &full,
       [id = other_vault](JsonValue& m) { set_excerpt(m, "evidence", "ledger_id", id); }},
      {"excerpt-of-another-tenant", "The custody ledger is another tenant's.", false, &full,
       [id = other_tenant](JsonValue& m) {
         set_excerpt(m, "custody", "ledger_id", id);
         set_excerpt(m, "custody", "after_entry_hash",
                     must(ledger::genesis_hash(id), "genesis").to_string());
       }},
      {"excerpt-without-an-entry", "The excerpt ends where it starts.", false, &full,
       [](JsonValue& m) {
         set_excerpt(m, "evidence", "last_position", "2");
         set_excerpt(m, "evidence", "elided_count", "0");
       }},
      {"more-elided-entries-than-entries", "Six of five entries are elided.", false, &full,
       [](JsonValue& m) { set_excerpt(m, "evidence", "elided_count", "6"); }},
      {"wrong-genesis-hash", "An excerpt from the start of a log with another first hash.", false,
       &full, [](JsonValue& m) { set_excerpt(m, "custody", "after_entry_hash", hash_text('0')); }},
      {"scope-version-too-large", "2 to the power of 64.", false, &full,
       [](JsonValue& m) { m.set("scope_version", "18446744073709551616"); }},
      {"reason-missing", "An export without a reason.", true, &full,
       [](JsonValue& m) { m.set("reason", nullptr); }},
      {"unknown-mode", "A mode this version does not know.", true, &full,
       [](JsonValue& m) { m.set("mode", "partial"); }},
      {"unknown-selection", "A selection this version does not know.", true, &full,
       [](JsonValue& m) { m.set("selection", "some_records"); }},
      {"unknown-member", "A member the contract does not have.", true, &full,
       [](JsonValue& m) { m.set("complete", true); }},
  };
}

constexpr auto kReasons = std::to_array<RefusalReason>({
    {"absolute-path", "invalid path or role"},
    {"acquired-object-at-another-hash", "not the path of its role"},
    {"batch-not-accounted-for", "neither included nor withheld"},
    {"excerpt-of-another-tenant", "a log of another vault or tenant"},
    {"excerpt-of-another-vault", "a log of another vault or tenant"},
    {"excerpt-without-an-entry", ".last_position"},
    {"fewer-records-than-batches", "contradict each other"},
    {"file-listed-twice", "not sorted by path"},
    {"files-not-sorted", "not sorted by path"},
    {"full-with-a-policy", "set exactly for a redacted export"},
    {"hidden-file", "invalid path or role"},
    {"manifest-lists-itself", "an unknown role at a reserved path"},
    {"more-batches-than-stated", "an invalid reason or count"},
    {"more-elided-entries-than-entries", ".elided_count"},
    {"not-redacted-not-a-list", ".not_redacted"},
    {"not-redacted-part-twice", "not sorted names of the contract"},
    {"not-redacted-part-unknown", "not sorted names of the contract"},
    {"not-redacted-parts-not-sorted", "not sorted names of the contract"},
    {"not-redacted-with-an-empty-list", ".not_redacted"},
    {"original-envelopes-in-a-redacted-export", "a role that this mode does not allow"},
    {"path-leaves-the-bundle", "invalid path or role"},
    {"path-too-deep", "invalid path or role"},
    {"reason-missing", ".reason"},
    {"redacted-with-withheld-batches", "only for a full export"},
    {"redacted-without-a-policy", "set exactly for a redacted export"},
    {"required-role-missing", "a required role is missing"},
    {"role-at-another-path", "not the path of its role"},
    {"schema-minor-before-the-member", "not a minor version that this reader knows"},
    {"schema-minor-later-than-known", "not a minor version that this reader knows"},
    {"scope-version-too-large", ".scope_version"},
    {"source-material-in-a-redacted-export", "a role that this mode does not allow"},
    {"unknown-member", "export_manifest: unknown member"},
    {"unknown-mode", ".mode"},
    {"unknown-role-among-acquired-objects", "an unknown role at a reserved path"},
    {"unknown-role-at-a-known-path", "an unknown role at a reserved path"},
    {"unknown-selection", ".selection"},
    {"uppercase-path", "invalid path or role"},
    {"withheld-batch-not-named", "batch_ids are not batch_count sorted batch IDs"},
    {"withheld-batch-under-two-reasons", "a batch has two reasons"},
    {"withheld-batches-not-sorted", "batch_ids are not batch_count sorted batch IDs"},
    {"withheld-by-another-kind-of-id", "batch_ids are not batch_count sorted batch IDs"},
    {"withheld-not-sorted", "too many, not sorted or not unique"},
    {"withheld-with-an-empty-list", ".batch_ids"},
    {"withheld-without-a-count", ".batch_count"},
    {"wrong-genesis-hash", ".after_entry_hash"},
});

void add_refusals(Files& files, const std::vector<Refusal>& refusals) {
  bool explained = true;
  for (const auto& refusal : refusals) {
    JsonValue manifest = export_manifest_to_json(*refusal.base);
    refusal.change(manifest);
    const std::string name(refusal.name);
    const auto decoded = decode_export_manifest(manifest);
    if (decoded.has_value()) {
      die("refused/" + name + ": the library accepts it");
    }
    explained = refused_as_expected(kReasons, name, decoded.error().detail) && explained;
    add(files, "refused/" + name + ".json",
        JsonValue::object({{"description", refusal.description},
                           {"schema_refuses", refusal.schema_refuses},
                           {"manifest", manifest}}));
  }
  if (!explained) {
    die("refused: see above");
  }
}

void signature_vectors(Files& files, const ExportManifest& full) {
  const auto key = must(testing::test_key(kKeyLabel).public_key(), "public key");
  JsonArray cases;
  const auto add_case = [&](std::string_view name, const SignedExportManifest& document,
                            bool expected) {
    const auto canonical = must(canonical_export_manifest(document.manifest), "canonical");
    const auto raw = must(from_base64url(document.signature.value), "signature bytes");
    const bool valid = must(verify_in_domain(key, SignatureTag::export_manifest, canonical,
                                             ByteView{raw.data(), raw.size()}),
                            "verify");
    if (valid != expected) {
      die("signatures: unexpected result for " + std::string(name));
    }
    cases.push_back(JsonValue::object({{"name", name},
                                       {"expected_valid", expected},
                                       {"document", signed_export_manifest_to_json(document)}}));
  };
  const auto intact = signed_with(full, kKeyLabel);
  add_case("intact", intact, true);
  auto altered = intact;
  altered.manifest.evidence_count += 1;
  add_case("altered-manifest", altered, false);
  auto other = full;
  other.key_id = key_id_of("other");
  auto other_key = signed_with(other, "other");
  other_key.manifest.key_id = full.key_id;
  other_key.signature.key_id = full.key_id;
  add_case("another-key-under-the-trusted-key-id", other_key, false);
  auto wrong_domain = intact;
  const auto raw = must(sign_in_domain(testing::test_key(kKeyLabel), SignatureTag::checkpoint,
                                       must(canonical_export_manifest(full), "canonical")),
                        "signature");
  wrong_domain.signature.value = to_base64url(ByteView{raw.data(), raw.size()});
  add_case("signature-of-another-domain", wrong_domain, false);
  add(files, "signatures.json",
      JsonValue::object({
          {"description", "Export manifests and whether the trusted key's signature is valid."},
          {"key_id", full.key_id},
          {"public_key", to_base64url(ByteView{key.raw().data(), key.raw().size()})},
          {"cases", std::move(cases)},
      }));
}

/// Seeds: every signed manifest and refused manifest, and the distinct excerpt lines.
Files corpus_of(const Files& files) {
  Files corpus;
  std::set<std::string> seen;
  const auto seed = [&](const std::string& name, const std::string& bytes) {
    if (seen.insert(bytes).second) {
      corpus.emplace(name, bytes);
    }
  };
  for (const auto& [path, bytes] : files) {
    const auto file = must(parse_json(bytes), "generated file");
    const std::string stem = fs::path(path).stem().string();
    for (const std::string_view name : {"document", "manifest"}) {
      if (const auto* found = file.find(name); found != nullptr) {
        seed(stem, must(canonicalize(*found), "seed"));
      }
    }
    const auto* lines = file.find("lines");
    for (std::size_t index = 0; lines != nullptr && index < lines->if_array()->size(); ++index) {
      seed(stem + "-" + std::to_string(index + 1), *(*lines->if_array())[index].if_string());
    }
  }
  return corpus;
}

int run(int argc, char** argv) {
  const std::vector<std::string> args(
      argv + 1, argv + argc);  // NOLINT(cppcoreguidelines-pro-bounds-pointer-arithmetic)
  if (args.size() != 3 || (args[0] != "--write" && args[0] != "--check")) {
    std::cerr << "usage: evidence_export_vectors --write|--check <contracts-dir> <corpus-dir>\n";
    return 2;
  }
  const fs::path contracts = args[1];
  const auto evidence_log = read_log(contracts, LogKind::evidence);
  const auto custody_log = read_log(contracts, LogKind::custody);
  const auto evidence = cut(evidence_log, 3, 7, {5, 6});
  const auto custody = cut(custody_log, 1, custody_log.entries.size(), {1, 2, 3, 4});

  Files files;
  add_excerpt(files, "evidence-with-elided-entries",
              "Positions 3 to 7 of the golden evidence ledger; 5 and 6 are whole.",
              LogKind::evidence, evidence, {ExcerptCheck::ok, evidence.lines.size()});
  add_excerpt(files, "evidence-all-elided", "Nothing in the range belongs to the case.",
              LogKind::evidence, cut(evidence_log, 3, 7, {}), {ExcerptCheck::ok, 5});
  add_excerpt(files, "custody-from-the-start",
              "The golden custody ledger from its first entry; the first four are whole.",
              LogKind::custody, custody, {ExcerptCheck::ok, custody.lines.size()});
  altered_excerpts(files, evidence);

  const auto base = base_manifest(evidence, custody);
  const auto full = full_manifest(base);
  const auto redacted = redacted_manifest(base);
  add_manifests(files, full, redacted, base);
  add_refusals(files, file_refusals(full, redacted));
  add_refusals(files, statement_refusals(full, redacted));
  signature_vectors(files, full);

  const bool write = args[0] == "--write";
  const Files corpus = corpus_of(files);
  const int status =
      std::max(vectors::write_or_check(write, contracts / "fixtures/evidence-export", files),
               vectors::write_or_check(write, args[2], corpus));
  if (status == 0) {
    std::cout << "evidence_export_vectors: " << files.size() << " files and " << corpus.size()
              << " corpus files " << (write ? "written" : "match") << '\n';
  } else if (status == 1) {
    std::cerr << "evidence_export_vectors: run --write and review the difference\n";
  }
  return status;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(argc, argv);
  } catch (const std::exception& error) {
    std::cerr << "evidence_export_vectors: " << error.what() << '\n';
  } catch (...) {
    std::cerr << "evidence_export_vectors: unknown exception\n";
  }
  return 2;
}
