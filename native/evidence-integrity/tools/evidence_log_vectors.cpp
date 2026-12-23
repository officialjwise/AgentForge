// Golden-vector generator for the vault's chained logs (Phase 2B, ADR-0040 section 3).
//
//   evidence_log_vectors --write <contracts-dir> <corpus-dir>
//   evidence_log_vectors --check <contracts-dir> <corpus-dir>
//
// Reads the hand-written entry bodies in <contracts-dir>/fixtures/evidence-log/bodies/, chains and
// signs them with the library, and writes <contracts-dir>/fixtures/evidence-log/generated/ or
// compares it byte for byte with what is checked in (--check also fails on extra files). Every
// expected finding is stated here by hand and compared with the library's own answer before a file
// is produced, so a vector cannot record a library mistake as the expectation. <corpus-dir>
// receives the log lines, one file each: the seeds of fuzz_log_entry.
//
// The signing key is a public test key (seed = SHA-256("agentforge/evidence/test-key/v1/" +
// label)); no seed or private key is written to any file. All data is synthetic.
//
// Exit codes: 0 written or identical, 1 drift or a self-check failed, 2 usage or I/O error.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <iostream>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/testing.hpp"
#include "vector_files.hpp"

namespace {

namespace fs = std::filesystem;
using namespace agentforge::evidence;          // NOLINT(google-build-using-namespace)
using namespace agentforge::evidence::ledger;  // NOLINT(google-build-using-namespace)
using vectors::add;
using vectors::die;
using vectors::Files;
using vectors::must;
using vectors::read_file;
using vectors::write_or_check;

constexpr std::string_view kKeyLabel = "vault-custody-a";

// ---- Logs ---------------------------------------------------------------------------------------

struct Log {
  LogKind kind = LogKind::evidence;
  std::string id;
  std::vector<LogEntry> entries;
};

JsonValue bodies_document(const fs::path& contracts, LogKind kind) {
  const std::string name = std::string(to_string(kind)) + ".json";
  const auto text = read_file(contracts / "fixtures/evidence-log/bodies" / name);
  if (!text.has_value()) {
    die("cannot read bodies/" + name);
  }
  return must(parse_json(*text), "bodies/" + name);
}

std::vector<LogEntry> chained(LogKind kind, const std::string& id, const JsonArray& bodies) {
  const auto key = testing::test_key(kKeyLabel);
  auto head = must(empty_log(id), "genesis");
  std::vector<LogEntry> entries;
  for (const auto& body : bodies) {
    auto entry = must(next_entry(kind, id, head, body), "entry");
    if (is_signed(kind)) {
      entry = must(sign_entry(kind, std::move(entry), key), "signature");
    }
    head = entry.head();
    entries.push_back(std::move(entry));
  }
  return entries;
}

Log golden_log(const fs::path& contracts, LogKind kind) {
  const JsonValue document = bodies_document(contracts, kind);
  const auto* id = document.find("ledger_id");
  const auto* bodies = document.find("bodies");
  if (id == nullptr || id->if_string() == nullptr || bodies == nullptr ||
      bodies->if_array() == nullptr || bodies->if_array()->size() < 4) {
    die("bodies need a ledger_id and at least four entries: " + std::string(to_string(kind)));
  }
  return Log{kind, *id->if_string(), chained(kind, *id->if_string(), *bodies->if_array())};
}

JsonValue lines_of(LogKind kind, const std::vector<LogEntry>& entries) {
  JsonArray lines;
  for (const auto& entry : entries) {
    lines.emplace_back(must(encode_entry(kind, entry), "line"));
  }
  return lines;
}

struct Finding {
  LinkCheck check = LinkCheck::ok;
  std::size_t index = 0;  // Zero-based index of the entry, or the number of entries for ok.

  friend bool operator==(const Finding&, const Finding&) = default;
};

Finding walk(LogKind kind, std::string_view id, const std::vector<LogEntry>& entries) {
  auto head = must(empty_log(id), "genesis");
  for (std::size_t index = 0; index < entries.size(); ++index) {
    const auto check = must(check_entry(kind, id, head, entries[index]), "check");
    if (check != LinkCheck::ok) {
      return Finding{check, index};
    }
    head = entries[index].head();
  }
  return Finding{LinkCheck::ok, entries.size()};
}

void add_log(Files& files, const Log& log) {
  const auto head = log.entries.back().head();
  add(files, "logs/" + std::string(to_string(log.kind)) + ".json",
      JsonValue::object({
          {"description", "The bodies of the file of the same name, chained; one line each."},
          {"log", to_string(log.kind)},
          {"ledger_id", log.id},
          {"genesis_hash", must(genesis_hash(log.id), "genesis").to_string()},
          {"head_position", to_decimal(head.position)},
          {"head_hash", head.entry_hash.to_string()},
          {"lines", lines_of(log.kind, log.entries)},
      }));
}

void add_walk(Files& files, const std::string& name, const std::string& description, const Log& log,
              const std::vector<LogEntry>& entries, const Finding& expected) {
  const auto found = walk(log.kind, log.id, entries);
  if (found != expected) {
    die("walks/" + name + ": expected " + std::string(to_string(expected.check)) + " at " +
        std::to_string(expected.index) + ", the library found " +
        std::string(to_string(found.check)) + " at " + std::to_string(found.index));
  }
  add(files, "walks/" + name + ".json",
      JsonValue::object({
          {"description", description},
          {"log", to_string(log.kind)},
          {"ledger_id", log.id},
          {"expected_finding", to_string(expected.check)},
          {"expected_index", static_cast<std::int64_t>(expected.index)},
          {"lines", lines_of(log.kind, entries)},
      }));
}

void altered_entry_walks(Files& files, const Log& log) {
  auto entries = log.entries;
  entries.resize(4);  // Enough to show each finding.
  entries[1].body.set("recorded_at_utc", "2026-03-01T12:59:59Z");
  add_walk(files, "altered-body", "The second entry's body was changed.", log, entries,
           {LinkCheck::body_hash_mismatch, 1});
  entries[1].body_hash = must(body_hash(log.kind, entries[1].body), "body hash");
  add_walk(files, "altered-body-and-body-hash", "As altered-body, with its body hash recomputed.",
           log, entries, {LinkCheck::entry_hash_mismatch, 1});
  entries[1].entry_hash =
      must(entry_hash(log.kind, entries[1].prev_entry_hash, entries[1].body_hash), "entry hash");
  add_walk(files, "altered-body-and-both-hashes",
           "As altered-body, with both hashes recomputed: the next entry no longer links.", log,
           entries, {LinkCheck::chain_break, 2});
  entries.resize(2);
  add_walk(files, "rewritten-end",
           "As altered-body-and-both-hashes, with the later entries removed. The chain alone finds "
           "nothing: only a signed checkpoint kept elsewhere shows the change.",
           log, entries, {LinkCheck::ok, 2});
}

void order_walks(Files& files, const Log& log) {
  const auto& e = log.entries;
  add_walk(files, "removed-entry", "The second entry is missing.", log, {e[0], e[2]},
           {LinkCheck::wrong_position, 1});
  auto renumbered = e[2];
  renumbered.position = 2;
  add_walk(files, "removed-entry-renumbered", "The second entry is missing, the third renumbered.",
           log, {e[0], renumbered}, {LinkCheck::chain_break, 1});
  add_walk(files, "repeated-entry", "The first entry is there twice.", log, {e[0], e[0]},
           {LinkCheck::wrong_position, 1});
  add_walk(files, "swapped-entries", "The second and third entries are swapped.", log,
           {e[0], e[2], e[1]}, {LinkCheck::wrong_position, 1});
  add_walk(files, "removed-end",
           "The newest entries are missing. The chain alone finds nothing: only a checkpoint shows "
           "it.",
           log, {e[0], e[1]}, {LinkCheck::ok, 2});
}

void other_log_walks(Files& files, const Log& evidence, const Log& rejections) {
  auto foreign = rejections.entries.front();
  add_walk(files, "entry-of-another-log", "The first entry belongs to the rejection log.", evidence,
           {foreign}, {LinkCheck::wrong_log, 0});
  foreign.log_id = evidence.id;
  add_walk(files, "relabelled-entry",
           "The rejection log's first entry under the evidence ledger's identity: it still names "
           "the other log's start.",
           evidence, {foreign}, {LinkCheck::chain_break, 0});
  foreign.prev_entry_hash = must(genesis_hash(evidence.id), "genesis");
  add_walk(files, "relabelled-and-relinked-entry",
           "As relabelled-entry, linked to the right start: its hashes were made under the other "
           "log's tags.",
           evidence, {foreign}, {LinkCheck::body_hash_mismatch, 0});
}

void signature_vectors(Files& files, const Log& custody) {
  const auto key = must(testing::test_key(kKeyLabel).public_key(), "public key");
  const auto key_id = must(derive_key_id(kAlgEd25519, key), "key id");
  JsonArray cases;
  const auto add_case = [&](std::string_view name, const LogEntry& entry, bool expected) {
    if (must(verify_entry_signature(custody.kind, entry, key_id, key), "verify") != expected) {
      die("signatures: unexpected result for " + std::string(name));
    }
    cases.push_back(JsonValue::object({{"name", name},
                                       {"expected_valid", expected},
                                       {"line", must(encode_entry(custody.kind, entry), "line")}}));
  };
  add_case("intact", custody.entries[0], true);
  auto moved = custody.entries[1];
  moved.signature = custody.entries[0].signature;
  add_case("signature-of-another-entry", moved, false);
  auto other = must(sign_entry(custody.kind, custody.entries[0], testing::test_key("other")),
                    "other signature");
  add_case("signature-of-another-key", other, false);
  if (!other.signature.has_value()) {
    die("signatures: a signed entry has no signature");
  }
  other.signature->key_id = key_id;
  add_case("another-key-under-the-trusted-key-id", other, false);
  // The same bytes signed as a registry event: another signature domain.
  auto wrong_domain =
      must(sign_entry(LogKind::registry, custody.entries[0], testing::test_key(kKeyLabel)),
           "registry signature");
  add_case("signature-of-another-domain", wrong_domain, false);
  add(files, "signatures.json",
      JsonValue::object({
          {"description", "Custody entries and whether the trusted key's signature is valid."},
          {"key_id", key_id},
          {"public_key", to_base64url(ByteView{key.raw().data(), key.raw().size()})},
          {"cases", std::move(cases)},
      }));
}

/// The distinct lines of the golden logs and of the altered ones, by file and line number.
Files line_corpus(const Files& files) {
  Files corpus;
  std::set<std::string> seen;
  for (const auto& [path, bytes] : files) {
    const auto file = must(parse_json(bytes), "generated file");
    const auto* member = file.find("lines");
    const auto* lines = member == nullptr ? nullptr : member->if_array();
    for (std::size_t index = 0; lines != nullptr && index < lines->size(); ++index) {
      const auto* line = (*lines)[index].if_string();
      if (line == nullptr) {
        die("a line is not a string: " + path);
      }
      if (seen.insert(*line).second) {
        corpus.emplace(fs::path(path).stem().string() + "-" + std::to_string(index + 1), *line);
      }
    }
  }
  return corpus;
}

int run(int argc, char** argv) {
  const std::vector<std::string> args(
      argv + 1, argv + argc);  // NOLINT(cppcoreguidelines-pro-bounds-pointer-arithmetic)
  if (args.size() != 3 || (args[0] != "--write" && args[0] != "--check")) {
    std::cerr << "usage: evidence_log_vectors --write|--check <contracts-dir> <corpus-dir>\n";
    return 2;
  }
  const fs::path contracts = args[1];
  const Log evidence = golden_log(contracts, LogKind::evidence);
  const Log custody = golden_log(contracts, LogKind::custody);
  const Log rejections = golden_log(contracts, LogKind::rejections);
  const Log registry = golden_log(contracts, LogKind::registry);
  Files files;
  for (const auto* log : {&evidence, &custody, &rejections, &registry}) {
    if (walk(log->kind, log->id, log->entries) != Finding{LinkCheck::ok, log->entries.size()}) {
      die("the golden log does not verify: " + log->id);
    }
    add_log(files, *log);
  }
  altered_entry_walks(files, evidence);
  order_walks(files, evidence);
  other_log_walks(files, evidence, rejections);
  signature_vectors(files, custody);

  const bool write = args[0] == "--write";
  const Files corpus = line_corpus(files);
  const int status =
      std::max(write_or_check(write, contracts / "fixtures/evidence-log/generated", files),
               write_or_check(write, args[2], corpus));
  if (status == 0) {
    std::cout << "evidence_log_vectors: " << files.size() << " files and " << corpus.size()
              << " corpus files " << (write ? "written" : "match") << '\n';
  } else if (status == 1) {
    std::cerr << "evidence_log_vectors: run --write and review the difference\n";
  }
  return status;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(argc, argv);
  } catch (const std::exception& error) {
    std::cerr << "evidence_log_vectors: " << error.what() << '\n';
  } catch (...) {
    std::cerr << "evidence_log_vectors: unknown exception\n";
  }
  return 2;
}
