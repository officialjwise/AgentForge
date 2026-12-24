#include "agentforge/evidence/exports/export_manifest.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <initializer_list>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "decode.hpp"

namespace agentforge::evidence::exports {
namespace {

constexpr std::string_view kHashPlaceholder = "{hash}";
constexpr std::string_view kHashPrefix = "sha256:";
constexpr std::string_view kAcquiredObject = "acquired_object";
constexpr std::string_view kManifestPath = "export-manifest.json";
constexpr std::size_t kMaxPathBytes = 200;
constexpr std::size_t kMaxPathParts = 4;
constexpr std::size_t kMaxReasonCharacters = 512;
constexpr std::size_t kMaxWithheldReasons = 16;

constexpr std::array kRoles{
    FileRole{"case_scope", "case-scope.json", std::nullopt, true},
    FileRole{"evidence_ledger", "evidence-ledger.jsonl", std::nullopt, true},
    FileRole{"custody_ledger", "custody-ledger.jsonl", std::nullopt, true},
    FileRole{"checkpoints", "checkpoints.jsonl", std::nullopt, false},
    FileRole{"anchor_receipts", "anchor-receipts.jsonl", std::nullopt, false},
    FileRole{"key_records", "key-records.jsonl", std::nullopt, true},
    FileRole{"batch_manifests", "batch-manifests.jsonl", std::nullopt, false},
    FileRole{"inclusion_proofs", "inclusion-proofs.jsonl", std::nullopt, false},
    FileRole{"envelopes", "envelopes.jsonl", ExportMode::full, false},
    FileRole{"redacted_envelopes", "redacted-envelopes.jsonl", ExportMode::redacted, false},
    FileRole{"source_records", "source-records.jsonl", ExportMode::full, false},
    FileRole{kAcquiredObject, "acquired/{hash}", ExportMode::full, false},
};

Result<void> invalid(const char* what) {
  return Result<void>::failure(Error{ErrorCode::invalid_record, what});
}

bool is_id(std::string_view prefix, std::string_view text) {
  return parse_id(prefix, text).has_value();
}

/// 1 to `limit` characters of [A-Za-z0-9._:-], and '+' where `plus` allows it.
bool is_token(std::string_view text, std::size_t limit, bool plus) {
  if (text.empty() || text.size() > limit) {
    return false;
  }
  std::string without_plus(text);
  if (plus) {
    std::ranges::replace(without_plus, '+', '-');
  }
  return detail::is_simple_id(without_plus);
}

bool is_reason(std::string_view text) {
  std::size_t characters = 0;
  for (const char c : text) {
    const auto byte = static_cast<unsigned char>(c);
    if (byte < 0x20 || byte == 0x7f) {
      return false;
    }
    characters += (byte & 0xC0U) == 0x80U ? 0 : 1;  // Count characters, not continuation bytes.
  }
  return characters >= 1 && characters <= kMaxReasonCharacters;
}

bool is_name_character(char c) {
  return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-';
}

/// Lowercase names with inner dots: no empty part, no "..", nothing hidden, no name that differs
/// from another by case only.
bool is_path_part(std::string_view part) {
  if (part.empty() || part.front() == '_' || part.front() == '-' || part.front() == '.' ||
      part.back() == '.' || part.find("..") != std::string_view::npos) {
    return false;
  }
  return std::ranges::all_of(part, [](char c) { return is_name_character(c) || c == '.'; });
}

bool is_path(std::string_view path) {
  if (path.empty() || path.size() > kMaxPathBytes) {
    return false;
  }
  std::size_t parts = 0;
  while (true) {
    const auto slash = path.find('/');
    if (!is_path_part(path.substr(0, slash)) || ++parts > kMaxPathParts) {
      return false;
    }
    if (slash == std::string_view::npos) {
      return true;
    }
    path.remove_prefix(slash + 1);
  }
}

const FileRole* find_role(std::string_view name) {
  const auto* const found = std::ranges::find(kRoles, name, &FileRole::name);
  return found == kRoles.end() ? nullptr : found;
}

std::string path_of(const FileRole& role, const Sha256Digest& hash) {
  std::string path(role.path);
  if (const auto at = path.find(kHashPlaceholder); at != std::string::npos) {
    path.replace(at, kHashPlaceholder.size(), hash.to_string().substr(kHashPrefix.size()));
  }
  return path;
}

/// A path that belongs to a known role or to the manifest cannot carry an unknown role: a reader
/// that knows fewer roles would otherwise see the known file under a name it skips.
bool is_reserved(std::string_view path) {
  return path == kManifestPath || std::ranges::any_of(kRoles, [&](const FileRole& role) {
           const auto at = role.path.find(kHashPlaceholder);
           return at == std::string_view::npos ? path == role.path
                                               : path.starts_with(role.path.substr(0, at));
         });
}

Result<void> check_file(const ExportFile& file, ExportMode mode) {
  if (!is_path(file.path) || !detail::is_snake_name(file.role)) {
    return invalid("export_manifest.files: invalid path or role");
  }
  const auto* role = find_role(file.role);
  if (role == nullptr) {
    return is_reserved(file.path)
               ? invalid("export_manifest.files: an unknown role at a reserved path")
               : Result<void>::success();
  }
  if (file.path != path_of(*role, file.file_hash)) {
    return invalid("export_manifest.files: not the path of its role");
  }
  if (role->only.has_value() && *role->only != mode) {
    return invalid("export_manifest.files: a role that this mode does not allow");
  }
  return Result<void>::success();
}

std::uint64_t count_role(const ExportManifest& m, std::string_view role) {
  return static_cast<std::uint64_t>(std::ranges::count(m.files, role, &ExportFile::role));
}

Result<void> check_files(const ExportManifest& m) {
  if (m.files.empty() || m.files.size() > kMaxExportFiles) {
    return invalid("export_manifest.files: from 1 to 4096");
  }
  if (std::ranges::adjacent_find(m.files, std::greater_equal<>{}, &ExportFile::path) !=
      m.files.end()) {
    return invalid("export_manifest.files: not sorted by path or not unique");
  }
  for (const auto& file : m.files) {
    if (auto ok = check_file(file, m.mode); !ok) {
      return ok;
    }
  }
  const bool complete = std::ranges::all_of(kRoles, [&](const FileRole& role) {
    return !role.required || count_role(m, role.name) == 1;
  });
  return complete ? Result<void>::success()
                  : invalid("export_manifest.files: a required role is missing");
}

/// Which batches: optional, but if they are named, then all of them and none twice.
Result<void> check_withheld_ids(const std::vector<WithheldBatches>& withheld) {
  std::vector<std::string_view> all;
  for (const auto& item : withheld) {
    const auto& ids = item.batch_ids;
    if (ids.empty()) {
      continue;
    }
    if (ids.size() > kMaxWithheldBatchIds || ids.size() != item.batch_count ||
        std::ranges::adjacent_find(ids, std::greater_equal<>{}) != ids.end() ||
        !std::ranges::all_of(
            ids, [](const std::string& id) { return parse_id(kBatchIdPrefix, id).has_value(); })) {
      return invalid("export_manifest.withheld: batch_ids are not batch_count sorted batch IDs");
    }
    all.insert(all.end(), ids.begin(), ids.end());
  }
  std::ranges::sort(all);
  return std::ranges::adjacent_find(all) == all.end()
             ? Result<void>::success()
             : invalid("export_manifest.withheld: a batch has two reasons");
}

Result<void> check_counts(const ExportManifest& m) {
  constexpr auto kMaxCount = static_cast<std::uint64_t>(kMaxSafeInteger);
  if (m.evidence_count > kMaxCount || m.batch_count > m.evidence_count ||
      (m.batch_count == 0) != (m.evidence_count == 0)) {
    return invalid("export_manifest: evidence_count and batch_count contradict each other");
  }
  if (m.withheld.size() > kMaxWithheldReasons ||
      std::ranges::adjacent_find(m.withheld, std::greater_equal<>{}, &WithheldBatches::reason) !=
          m.withheld.end()) {
    return invalid("export_manifest.withheld: too many, not sorted or not unique");
  }
  if (m.mode == ExportMode::redacted) {
    return m.withheld.empty() ? Result<void>::success()
                              : invalid("export_manifest.withheld: only for a full export");
  }
  std::uint64_t accounted = count_role(m, kAcquiredObject);
  for (const auto& item : m.withheld) {
    // Bounded by batch_count at each step, so the sum cannot overflow.
    if (!detail::is_snake_name(item.reason) || item.batch_count == 0 || accounted > m.batch_count ||
        item.batch_count > m.batch_count - accounted) {
      return invalid("export_manifest.withheld: an invalid reason or count");
    }
    accounted += item.batch_count;
  }
  return accounted == m.batch_count
             ? check_withheld_ids(m.withheld)
             : invalid("export_manifest: a batch is neither included nor withheld");
}

Result<void> check_excerpts(const ExportManifest& m) {
  const auto evidence = ledger::log_id(ledger::LogKind::evidence, m.vault_id, m.tenant_id);
  const auto custody = ledger::log_id(ledger::LogKind::custody, m.vault_id, m.tenant_id);
  if (!evidence || !custody) {
    return invalid("export_manifest: invalid vault_id or tenant_id");
  }
  if (m.evidence_excerpt.log_id != evidence.value() ||
      m.custody_excerpt.log_id != custody.value()) {
    return invalid("export_manifest.excerpts: a log of another vault or tenant");
  }
  for (const auto* excerpt : {&m.evidence_excerpt, &m.custody_excerpt}) {
    if (auto ok = decode_excerpt(excerpt_to_json(*excerpt)); !ok) {
      return Result<void>::failure(std::move(ok).error());
    }
  }
  return Result<void>::success();
}

Result<void> check_identity(const ExportManifest& m) {
  if (!is_id("exp", m.export_id) || !is_id("case", m.case_id) ||
      (m.approval_id.has_value() && !is_id("apr", *m.approval_id))) {
    return invalid("export_manifest: an identifier has the wrong form");
  }
  if (m.scope_version == 0) {
    return invalid("export_manifest.scope_version: at least 1");
  }
  if (!detail::is_snake_name(m.purpose) || !is_reason(m.reason)) {
    return invalid("export_manifest: invalid purpose or reason");
  }
  const bool actor_type =
      m.actor.type == "user" || m.actor.type == "service" || m.actor.type == "vault";
  if (!actor_type || !detail::is_simple_id(m.actor.id) ||
      !detail::is_snake_name(m.actor.authentication)) {
    return invalid("export_manifest.actor: invalid type, id or authentication");
  }
  if (!is_token(m.tool_name, 64, false) || !is_token(m.tool_version, 128, true)) {
    return invalid("export_manifest.tool: invalid name or version");
  }
  if (m.alg != kAlgEd25519 || m.key_id.size() != 68 || !m.key_id.starts_with("kid_") ||
      !from_hex(std::string_view(m.key_id).substr(4))) {
    return invalid("export_manifest: invalid key_id or alg");
  }
  return Result<void>::success();
}

constexpr std::array<std::string_view, 2> kNotRedacted{"custody_records", "manifest_names"};

/// What no redaction touched: optional, but if it is said, then by names of the contract, sorted,
/// none twice.
Result<void> check_not_redacted(const ExportManifest& m) {
  const auto known = [](const std::string& part) {
    return std::ranges::any_of(kNotRedacted,
                               [&part](std::string_view name) { return name == part; });
  };
  const auto& parts = m.not_redacted;
  if (!std::ranges::all_of(parts, known) ||
      std::ranges::adjacent_find(parts, std::greater_equal<>{}) != parts.end()) {
    return invalid("export_manifest.not_redacted: not sorted names of the contract");
  }
  // The member came with minor version 2, so no manifest names a lower one.
  if (m.schema_minor.has_value() &&
      (*m.schema_minor < 2 || *m.schema_minor > kExportManifestMinor)) {
    return invalid("export_manifest.schema_minor: not a minor version that this reader knows");
  }
  return Result<void>::success();
}

Result<void> check_redaction(const ExportManifest& m) {
  if (m.redaction_policy.has_value() != (m.mode == ExportMode::redacted)) {
    return invalid("export_manifest.redaction_policy: set exactly for a redacted export");
  }
  if (m.redaction_policy.has_value() && (!detail::is_simple_id(m.redaction_policy->policy_id) ||
                                         m.redaction_policy->policy_version == 0)) {
    return invalid("export_manifest.redaction_policy: invalid policy_id or policy_version");
  }
  return Result<void>::success();
}

// ---- Encoding -----------------------------------------------------------------------------------

JsonValue files_to_json(const std::vector<ExportFile>& files) {
  JsonArray items;
  for (const auto& file : files) {
    items.push_back(JsonValue::object({{"path", file.path},
                                       {"role", file.role},
                                       {"bytes", to_decimal(file.bytes)},
                                       {"file_hash", file.file_hash.to_string()}}));
  }
  return items;
}

JsonValue withheld_to_json(const std::vector<WithheldBatches>& withheld) {
  JsonArray items;
  for (const auto& item : withheld) {
    auto value = JsonValue::object(
        {{"reason", item.reason}, {"batch_count", static_cast<std::int64_t>(item.batch_count)}});
    if (!item.batch_ids.empty()) {
      value.set("batch_ids", JsonArray(item.batch_ids.begin(), item.batch_ids.end()));
    }
    items.push_back(std::move(value));
  }
  return items;
}

JsonValue policy_to_json(const std::optional<RedactionPolicyRef>& policy) {
  if (!policy.has_value()) {
    return nullptr;
  }
  return JsonValue::object({{"policy_id", policy->policy_id},
                            {"policy_version", to_decimal(policy->policy_version)},
                            {"policy_hash", policy->policy_hash.to_string()}});
}

// ---- Decoding: the first failure is kept in `error` ---------------------------------------------

template <typename T>
void read_value(Result<T> value, T& target, std::optional<Error>& error) {
  if (value) {
    target = std::move(value).value();
  } else if (!error.has_value()) {
    error = std::move(value).error();
  }
}

void read_count(const detail::ObjectReader& r, std::string_view name, std::int64_t minimum,
                std::uint64_t& target, std::optional<Error>& error) {
  std::int64_t count = 0;
  read_value(r.integer(name, minimum, kMaxSafeInteger), count, error);
  target = static_cast<std::uint64_t>(count);
}

void read_members(const detail::ObjectReader& r, std::initializer_list<std::string_view> names,
                  std::optional<Error>& error) {
  if (auto ok = r.expect_members(names); !ok && !error.has_value()) {
    error = std::move(ok).error();
  }
}

void read_actor(const JsonValue& value, ExportActor& actor, std::optional<Error>& error) {
  const detail::ObjectReader r(value, "export_manifest.actor");
  read_members(r, {"type", "id", "authentication"}, error);
  read_value(r.string("type"), actor.type, error);
  read_value(r.string("id"), actor.id, error);
  read_value(r.string("authentication"), actor.authentication, error);
}

void read_tool(const JsonValue& value, ExportManifest& m, std::optional<Error>& error) {
  const detail::ObjectReader r(value, "export_manifest.tool");
  read_members(r, {"name", "version"}, error);
  read_value(r.string("name"), m.tool_name, error);
  read_value(r.string("version"), m.tool_version, error);
}

void read_policy(const JsonValue& value, std::optional<RedactionPolicyRef>& policy,
                 std::optional<Error>& error) {
  if (value.is_null()) {
    return;
  }
  const detail::ObjectReader r(value, "export_manifest.redaction_policy");
  RedactionPolicyRef found;
  read_members(r, {"policy_id", "policy_version", "policy_hash"}, error);
  read_value(r.string("policy_id"), found.policy_id, error);
  read_value(r.decimal_u64("policy_version"), found.policy_version, error);
  read_value(r.hash("policy_hash"), found.policy_hash, error);
  policy = std::move(found);
}

/// A member that names one of the choices.
template <typename Choice>
void read_choice(const detail::ObjectReader& r, std::string_view name,
                 std::initializer_list<Choice> choices, Choice& out, std::optional<Error>& error) {
  std::string text;
  read_value(r.string(name), text, error);
  for (const auto choice : choices) {
    if (text == to_string(choice)) {
      out = choice;
      return;
    }
  }
  if (!error.has_value()) {
    error = r.error(name, "a value of the contract");
  }
}

/// The items of a bounded array member, or none after recording an error.
std::span<const JsonValue> items_of(const detail::ObjectReader& r, std::string_view name,
                                    std::size_t limit, std::optional<Error>& error) {
  const auto* items = r.member(name).if_array();
  if (items == nullptr || items->size() > limit) {
    if (!error.has_value()) {
      error = r.error(name, "an array within its limit");
    }
    return {};
  }
  return *items;
}

void read_batch_ids(const detail::ObjectReader& r, std::vector<std::string>& ids,
                    std::optional<Error>& error) {
  for (const auto& item : items_of(r, "batch_ids", kMaxWithheldBatchIds, error)) {
    const auto* id = item.if_string();
    if (id == nullptr) {
      if (!error.has_value()) {
        error = r.error("batch_ids", "batch IDs");
      }
      return;
    }
    ids.push_back(*id);
  }
  if (ids.empty() && !error.has_value()) {
    error = r.error("batch_ids", "at least one, or no such member");
  }
}

/// The manifest without the members that schema 1.2 added and that it may or may not have.
JsonValue without_later_members(const JsonValue& value) {
  const auto* object = value.if_object();
  if (object == nullptr) {
    return value;
  }
  JsonObject kept;
  for (const auto& member : *object) {
    if (member.name != "not_redacted" && member.name != "schema_minor") {
      kept.push_back(member);
    }
  }
  return {std::move(kept)};
}

void read_not_redacted(const detail::ObjectReader& r, std::vector<std::string>& parts,
                       std::optional<Error>& error) {
  for (const auto& item : items_of(r, "not_redacted", kNotRedacted.size(), error)) {
    const auto* part = item.if_string();
    if (part == nullptr) {
      if (!error.has_value()) {
        error = r.error("not_redacted", "names of the contract");
      }
      return;
    }
    parts.push_back(*part);
  }
  if (parts.empty() && !error.has_value()) {
    error = r.error("not_redacted", "at least one, or no such member");
  }
}

void read_withheld(const detail::ObjectReader& r, std::vector<WithheldBatches>& withheld,
                   std::optional<Error>& error) {
  for (const auto& item : items_of(r, "withheld", kMaxWithheldReasons, error)) {
    const detail::ObjectReader reader(item, "export_manifest.withheld[]");
    WithheldBatches found;
    const bool names_them = item.find("batch_ids") != nullptr;
    if (names_them) {
      read_members(reader, {"reason", "batch_count", "batch_ids"}, error);
      read_batch_ids(reader, found.batch_ids, error);
    } else {
      read_members(reader, {"reason", "batch_count"}, error);
    }
    read_value(reader.string("reason"), found.reason, error);
    read_count(reader, "batch_count", 1, found.batch_count, error);
    withheld.push_back(std::move(found));
  }
}

void read_files(const detail::ObjectReader& r, std::vector<ExportFile>& files,
                std::optional<Error>& error) {
  for (const auto& item : items_of(r, "files", kMaxExportFiles, error)) {
    const detail::ObjectReader reader(item, "export_manifest.files[]");
    ExportFile found;
    read_members(reader, {"path", "role", "bytes", "file_hash"}, error);
    read_value(reader.string("path"), found.path, error);
    read_value(reader.string("role"), found.role, error);
    read_value(reader.decimal_u64("bytes"), found.bytes, error);
    read_value(reader.hash("file_hash"), found.file_hash, error);
    files.push_back(std::move(found));
  }
}

void read_excerpts(const JsonValue& value, ExportManifest& m, std::optional<Error>& error) {
  const detail::ObjectReader r(value, "export_manifest.excerpts");
  read_members(r, {"evidence", "custody"}, error);
  read_value(decode_excerpt(r.member("evidence")), m.evidence_excerpt, error);
  read_value(decode_excerpt(r.member("custody")), m.custody_excerpt, error);
}

}  // namespace

std::string_view to_string(ExportMode mode) noexcept {
  return mode == ExportMode::full ? "full" : "redacted";
}

std::string_view to_string(ExportSelection selection) noexcept {
  return selection == ExportSelection::whole_case ? "whole_case" : "selected_records";
}

std::span<const FileRole> file_roles() noexcept { return kRoles; }

std::span<const std::string_view> parts_not_redacted() noexcept { return kNotRedacted; }

Result<void> check_export_manifest(const ExportManifest& manifest) {
  for (const auto check : {check_identity, check_redaction, check_not_redacted, check_excerpts,
                           check_files, check_counts}) {
    if (auto ok = check(manifest); !ok) {
      return ok;
    }
  }
  return Result<void>::success();
}

JsonValue export_manifest_to_json(const ExportManifest& m) {
  auto value = JsonValue::object({
      {"export_version", "1"},
      {"export_id", m.export_id},
      {"vault_id", m.vault_id},
      {"tenant_id", m.tenant_id},
      {"case_id", m.case_id},
      {"scope_version", to_decimal(m.scope_version)},
      {"scope_digest", m.scope_digest.to_string()},
      {"purpose", m.purpose},
      {"reason", m.reason},
      {"approval_id", detail::nullable(m.approval_id)},
      {"actor", JsonValue::object({{"type", m.actor.type},
                                   {"id", m.actor.id},
                                   {"authentication", m.actor.authentication}})},
      {"mode", to_string(m.mode)},
      {"selection", to_string(m.selection)},
      {"redaction_policy", policy_to_json(m.redaction_policy)},
      {"created_at_utc", format_utc(m.created_at_utc)},
      {"tool", JsonValue::object({{"name", m.tool_name}, {"version", m.tool_version}})},
      {"evidence_count", static_cast<std::int64_t>(m.evidence_count)},
      {"batch_count", static_cast<std::int64_t>(m.batch_count)},
      {"withheld", withheld_to_json(m.withheld)},
      {"excerpts", JsonValue::object({{"evidence", excerpt_to_json(m.evidence_excerpt)},
                                      {"custody", excerpt_to_json(m.custody_excerpt)}})},
      {"files", files_to_json(m.files)},
      {"key_id", m.key_id},
      {"alg", m.alg},
  });
  if (!m.not_redacted.empty()) {
    value.set("not_redacted", JsonArray(m.not_redacted.begin(), m.not_redacted.end()));
  }
  if (m.schema_minor.has_value()) {
    value.set("schema_minor", static_cast<std::int64_t>(*m.schema_minor));
  }
  return value;
}

Result<ExportManifest> decode_export_manifest(const JsonValue& value) {
  const detail::ObjectReader r(value, "export_manifest");
  ExportManifest m;
  std::optional<Error> error;
  // The members of schema 1.0 are all required and no other is allowed. Schema 1.2 added two that
  // a manifest may have: what no redaction touched, and the minor version it was written to.
  const auto required = without_later_members(value);
  read_members(
      detail::ObjectReader(required, "export_manifest"),
      {"export_version", "export_id",      "vault_id",    "tenant_id",        "case_id",
       "scope_version",  "scope_digest",   "purpose",     "reason",           "approval_id",
       "actor",          "mode",           "selection",   "redaction_policy", "created_at_utc",
       "tool",           "evidence_count", "batch_count", "withheld",         "excerpts",
       "files",          "key_id",         "alg"},
      error);
  if (value.find("not_redacted") != nullptr) {
    read_not_redacted(r, m.not_redacted, error);
  }
  if (value.find("schema_minor") != nullptr) {
    std::int64_t minor = 0;
    read_value(r.integer("schema_minor", 0, kMaxSafeInteger), minor, error);
    m.schema_minor = static_cast<std::uint64_t>(minor);
  }
  std::string version;
  read_value(r.string("export_version"), version, error);
  if (version != "1" && !error.has_value()) {
    error = r.error("export_version", "\"1\"");
  }
  read_value(r.string("export_id"), m.export_id, error);
  read_value(r.string("vault_id"), m.vault_id, error);
  read_value(r.string("tenant_id"), m.tenant_id, error);
  read_value(r.string("case_id"), m.case_id, error);
  read_value(r.decimal_u64("scope_version"), m.scope_version, error);
  read_value(r.hash("scope_digest"), m.scope_digest, error);
  read_value(r.string("purpose"), m.purpose, error);
  read_value(r.string("reason"), m.reason, error);
  read_value(r.nullable_string("approval_id"), m.approval_id, error);
  read_actor(r.member("actor"), m.actor, error);
  read_choice(r, "mode", {ExportMode::full, ExportMode::redacted}, m.mode, error);
  read_choice(r, "selection", {ExportSelection::whole_case, ExportSelection::selected_records},
              m.selection, error);
  read_policy(r.member("redaction_policy"), m.redaction_policy, error);
  read_value(r.time("created_at_utc"), m.created_at_utc, error);
  read_tool(r.member("tool"), m, error);
  read_count(r, "evidence_count", 0, m.evidence_count, error);
  read_count(r, "batch_count", 0, m.batch_count, error);
  read_withheld(r, m.withheld, error);
  read_excerpts(r.member("excerpts"), m, error);
  read_files(r, m.files, error);
  read_value(r.string("key_id"), m.key_id, error);
  read_value(r.string("alg"), m.alg, error);
  if (error.has_value()) {
    return Result<ExportManifest>::failure(*std::move(error));
  }
  if (auto ok = check_export_manifest(m); !ok) {
    return Result<ExportManifest>::failure(std::move(ok).error());
  }
  return Result<ExportManifest>::success(std::move(m));
}

Result<std::string> canonical_export_manifest(const ExportManifest& manifest) {
  if (auto ok = check_export_manifest(manifest); !ok) {
    return Result<std::string>::failure(std::move(ok).error());
  }
  return canonicalize(export_manifest_to_json(manifest));
}

Result<Sha256Digest> export_manifest_hash(const ExportManifest& manifest) {
  auto canonical = canonical_export_manifest(manifest);
  if (!canonical) {
    return Result<Sha256Digest>::failure(std::move(canonical).error());
  }
  return tagged_hash(HashTag::export_manifest, std::string_view{canonical.value()});
}

Result<SignedExportManifest> sign_export_manifest(ExportManifest manifest,
                                                  const Ed25519PrivateKey& key) {
  auto public_key = key.public_key();
  if (!public_key) {
    return Result<SignedExportManifest>::failure(std::move(public_key).error());
  }
  auto key_id = derive_key_id(kAlgEd25519, public_key.value());
  if (!key_id) {
    return Result<SignedExportManifest>::failure(std::move(key_id).error());
  }
  if (key_id.value() != manifest.key_id) {
    return fail<SignedExportManifest>(ErrorCode::invalid_argument,
                                      "the export manifest names a different key_id");
  }
  auto canonical = canonical_export_manifest(manifest);
  if (!canonical) {
    return Result<SignedExportManifest>::failure(std::move(canonical).error());
  }
  auto signature = sign_in_domain(key, SignatureTag::export_manifest, canonical.value());
  if (!signature) {
    return Result<SignedExportManifest>::failure(std::move(signature).error());
  }
  SignatureValue value{manifest.key_id, manifest.alg,
                       to_base64url(ByteView{signature.value().data(), signature.value().size()})};
  return Result<SignedExportManifest>::success(
      SignedExportManifest{std::move(manifest), std::move(value)});
}

JsonValue signed_export_manifest_to_json(const SignedExportManifest& value) {
  return JsonValue::object({{"manifest", export_manifest_to_json(value.manifest)},
                            {"signature", signature_to_json(value.signature)}});
}

Result<SignedExportManifest> decode_signed_export_manifest(const JsonValue& value) {
  const detail::ObjectReader r(value, "signed_export_manifest");
  if (auto ok = r.expect_members({"manifest", "signature"}); !ok) {
    return Result<SignedExportManifest>::failure(std::move(ok).error());
  }
  auto manifest = decode_export_manifest(r.member("manifest"));
  if (!manifest) {
    return Result<SignedExportManifest>::failure(std::move(manifest).error());
  }
  auto signature = decode_signature(r.member("signature"));
  if (!signature) {
    return Result<SignedExportManifest>::failure(std::move(signature).error());
  }
  if (signature.value().key_id != manifest.value().key_id ||
      signature.value().alg != manifest.value().alg) {
    return r.failure<SignedExportManifest>("signature", "the manifest's key_id and alg");
  }
  return Result<SignedExportManifest>::success(
      SignedExportManifest{std::move(manifest).value(), std::move(signature).value()});
}

Result<VerificationItem> verify_export_signature(const SignedExportManifest& value,
                                                 const VerificationPolicy& policy,
                                                 const KeyRegistry& trust,
                                                 const SignatureContext& context) {
  auto canonical = canonical_export_manifest(value.manifest);
  if (!canonical) {
    return Result<VerificationItem>::failure(std::move(canonical).error());
  }
  return verify_signature(policy, trust, value.signature, KeyPurpose::export_signing,
                          SignatureTag::export_manifest, canonical.value(), context,
                          "export:" + value.manifest.export_id);
}

}  // namespace agentforge::evidence::exports
