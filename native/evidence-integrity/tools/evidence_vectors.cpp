// Golden-vector generator for the evidence integrity contracts (Phase 2A).
//
//   evidence_vectors --write <contracts-dir> <corpus-dir>
//   evidence_vectors --check <contracts-dir> <corpus-dir>
//
// Builds every file under <contracts-dir>/fixtures/evidence/ and the fuzz seed corpus under
// <corpus-dir> in memory from the library and from the sensor fixtures in
// <contracts-dir>/fixtures/sensor/, then writes them (--write) or compares them byte for byte with
// what is checked in (--check, also failing on extra files). The vectors are never hand-edited:
// a change in any byte is either a generator change, reviewed as such, or a library regression.
//
// All keys are public test keys (seed = SHA-256("agentforge/evidence/test-key/v1/" + label));
// no seed or private key is written to any file. All data is synthetic.
//
// Exit codes: 0 written or identical, 1 drift or a self-check failed, 2 usage or I/O error.

#include <algorithm>
#include <array>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/chain.hpp"
#include "agentforge/evidence/checkpoint.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/envelope.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/ids.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/testing.hpp"
#include "agentforge/evidence/verification.hpp"

namespace {

namespace fs = std::filesystem;
using namespace agentforge::evidence;  // NOLINT(google-build-using-namespace)
using testing::utc;

// ---- Failure handling -----------------------------------------------------------------------

[[noreturn]] void die(const std::string& what) {
  std::cerr << "evidence_vectors: " << what << '\n';
  std::exit(1);  // NOLINT(concurrency-mt-unsafe): single-threaded tool
}

template <typename T>
T must(Result<T> result, const std::string& what) {
  if (!result) {
    die(what + ": " + std::string(to_string(result.error().code)) + " " + result.error().detail);
  }
  return std::move(result).value();
}

void must(Result<void> result, const std::string& what) {
  if (!result) {
    die(what + ": " + std::string(to_string(result.error().code)) + " " + result.error().detail);
  }
}

// ---- Output ---------------------------------------------------------------------------------

std::string escape_string(std::string_view text) {
  return must(canonicalize(JsonValue(std::string(text))), "escape string");
}

// Pretty JSON with two-space indentation, members in the value's own order.
void pretty(const JsonValue& value, std::string& out, std::size_t indent) {
  const std::string pad(indent, ' ');
  const std::string inner(indent + 2, ' ');
  if (const auto* object = value.if_object(); object != nullptr) {
    if (object->empty()) {
      out += "{}";
      return;
    }
    out += "{\n";
    for (std::size_t index = 0; index < object->size(); ++index) {
      out += inner + escape_string((*object)[index].name) + ": ";
      pretty((*object)[index].value, out, indent + 2);
      out += index + 1 < object->size() ? ",\n" : "\n";
    }
    out += pad + "}";
    return;
  }
  if (const auto* array = value.if_array(); array != nullptr) {
    if (array->empty()) {
      out += "[]";
      return;
    }
    out += "[\n";
    for (std::size_t index = 0; index < array->size(); ++index) {
      out += inner;
      pretty((*array)[index], out, indent + 2);
      out += index + 1 < array->size() ? ",\n" : "\n";
    }
    out += pad + "]";
    return;
  }
  out += must(canonicalize(value), "scalar");
}

// Members sorted as in the canonical form, then pretty-printed, with a final newline.
std::string sorted_pretty(const JsonValue& value) {
  const JsonValue sorted = must(parse_json(must(canonicalize(value), "canonicalize")), "reparse");
  std::string out;
  pretty(sorted, out, 0);
  out += '\n';
  return out;
}

std::string insertion_pretty(const JsonValue& value) {
  std::string out;
  pretty(value, out, 0);
  return out;
}

class Files {
 public:
  void add(const std::string& path, std::string bytes) {
    if (!files_.emplace(path, std::move(bytes)).second) {
      die("generated twice: " + path);
    }
  }
  [[nodiscard]] const std::map<std::string, std::string>& all() const { return files_; }

 private:
  std::map<std::string, std::string> files_;
};

std::string read_file(const fs::path& path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) {
    std::cerr << "evidence_vectors: cannot read " << path << '\n';
    std::exit(2);  // NOLINT(concurrency-mt-unsafe)
  }
  return {std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
}

// ---- Inputs from the sensor fixtures --------------------------------------------------------

JsonValue sensor_line(const fs::path& file, std::size_t line_number) {
  std::istringstream lines(read_file(file));
  std::string line;
  for (std::size_t index = 1; std::getline(lines, line); ++index) {
    if (index == line_number) {
      return must(parse_json(line), "sensor fixture line " + file.string());
    }
  }
  die("missing line in " + file.string());
}

std::string string_of(const JsonValue& value, std::string_view name) {
  const auto* member = value.find(name);
  if (member == nullptr || member->if_string() == nullptr) {
    die("sensor event lacks " + std::string(name));
  }
  return *member->if_string();
}

// A source record whose ordering is the sensor event's own (collector_id, stream_epoch, sequence,
// boot_id): ingestion (2B) checks that the event and the record agree.
SourceRecord record_from_sensor(const JsonValue& event, std::string event_type,
                                std::optional<Sha256Digest> predecessor, const std::string& seed) {
  testing::DeterministicRandom random(seed);
  SourceRecord record;
  record.ordering.source_id = string_of(event, "collector_id");
  record.ordering.stream_epoch = must(parse_decimal_u64(string_of(event, "stream_epoch")), "epoch");
  record.ordering.source_sequence =
      must(parse_decimal_u64(string_of(event, "sequence")), "sequence");
  record.ordering.boot_id = string_of(event, "boot_id");
  record.salt = must(generate_salt(random), "salt");
  record.predecessor_hash = predecessor;
  record.event_type = std::move(event_type);
  record.event = event;
  must(source_record_hash(record), "golden record");
  return record;
}

struct SensorRecords {
  SourceRecord process;
  SourceRecord file;
  SourceRecord network;
  SourceRecord lifecycle;
};

SensorRecords sensor_records(const fs::path& contracts) {
  const fs::path sensor = contracts / "fixtures" / "sensor";
  // A fixed predecessor for records that are not the first of their epoch in these vectors.
  const Sha256Digest earlier =
      must(tagged_hash(HashTag::source_record, "golden: an earlier record"), "hash");
  return SensorRecords{
      record_from_sensor(sensor_line(sensor / "normalized" / "mock-stream.v1.jsonl", 1),
                         "sensor.process", std::nullopt, "golden/process"),
      record_from_sensor(sensor_line(sensor / "file-net" / "file-events.synthetic.v1.jsonl", 1),
                         "sensor.file", std::nullopt, "golden/file"),
      record_from_sensor(sensor_line(sensor / "file-net" / "network-events.synthetic.v1.jsonl", 1),
                         "sensor.network", earlier, "golden/network"),
      record_from_sensor(
          sensor_line(sensor / "lifecycle" / "lifecycle-events.synthetic.v1.jsonl", 4),
          "sensor.lifecycle", earlier, "golden/lifecycle"),
  };
}

// ---- Canonical vectors ------------------------------------------------------------------------

void canonical_case(Files& files, const std::string& name, const std::string& input, HashTag tag) {
  const std::string canonical = must(canonicalize_json_text(input), "canonical case " + name);
  if (must(canonicalize_json_text(canonical), "idempotence " + name) != canonical) {
    die("canonical form is not idempotent: " + name);
  }
  files.add("canonical/" + name + ".input.json", input);
  files.add("canonical/" + name + ".canonical", canonical);
  files.add("canonical/" + name + ".hashes.json",
            sorted_pretty(JsonValue::object({
                {"profile", kCanonicalProfileId},
                {"hashes", JsonValue::array({JsonValue::object({
                               {"tag", tag_string(tag)},
                               {"hash", must(tagged_hash(tag, canonical), "hash").to_string()},
                           })})},
            })));
}

void canonical_vectors(Files& files, const SensorRecords& records) {
  canonical_case(
      files, "rfc8785-sorting",
      "{\n  \"\\u20ac\": \"Euro Sign\",\n  \"\\r\": \"Carriage Return\",\n  \"\\ufb33\": \"Hebrew "
      "Letter Dalet With Dagesh\",\n  \"1\": \"One\",\n  \"\\ud83d\\ude00\": \"Emoji: Grinning "
      "Face\",\n  \"\\u0080\": \"Control\",\n  \"\\u00f6\": \"Latin Small Letter O With "
      "Diaeresis\"\n}\n",
      HashTag::raw_object);
  // By code point U+FFFF precedes U+1F600; by UTF-16 code units the emoji (D83D DE00) precedes
  // FFFF. The canonical order is the UTF-16 one.
  canonical_case(files, "utf16-order-astral",
                 R"({"\uffff":"bmp-last","\ud83d\ude00":"astral","z":"ascii"})",
                 HashTag::raw_object);
  canonical_case(
      files, "escapes",
      R"(["\"\\\/\b\f\n\r\t", "\u0000\u0001\u0007\u000b\u000e\u001b\u001F", "\u007f", "\u00e9\u20ac\ud83d\ude00", "a\/b"])",
      HashTag::raw_object);
  std::string controls = "[";
  for (int code = 0; code < 0x20; ++code) {
    static constexpr std::string_view kHex = "0123456789abcdef";
    controls += std::string(code == 0 ? "" : ",") + "\"\\u00" +
                kHex[static_cast<std::size_t>(code >> 4)] +
                kHex[static_cast<std::size_t>(code & 0xF)] + "\"";
  }
  controls += "]";
  canonical_case(files, "control-characters", controls, HashTag::raw_object);
  canonical_case(files, "nested",
                 R"({"b":[{"y":[1,[2,[3,{"k":{"j":null}}]]],"x":true}],"a":{"c":{"e":[],"d":{}}}})",
                 HashTag::raw_object);
  canonical_case(files, "negative-zero", "[-0, 0, -1, 1]", HashTag::raw_object);
  canonical_case(files, "safe-integer-limits", "[9007199254740991, -9007199254740991]",
                 HashTag::raw_object);
  canonical_case(files, "empty-object", "{}", HashTag::raw_object);
  canonical_case(files, "empty-array", "[]", HashTag::raw_object);
  canonical_case(files, "empty-containers", R"({ "array" : [ ], "object" : { }, "string" : "" })",
                 HashTag::raw_object);
  canonical_case(files, "whitespace",
                 " \t\r\n{ \"b\" :\n\t1 ,\r\n \"a\" : [ true , false , null ] } \n",
                 HashTag::raw_object);
  const auto record_case = [&](const std::string& name, const SourceRecord& record) {
    canonical_case(files, name, insertion_pretty(source_record_to_json(record)) + "\n",
                   HashTag::source_record);
  };
  record_case("source-record-process", records.process);
  record_case("source-record-file", records.file);
  record_case("source-record-network", records.network);
  record_case("source-record-lifecycle", records.lifecycle);
}

// ---- Negative vectors -------------------------------------------------------------------------

struct Repeat {
  std::string prefix;
  std::string unit;
  std::size_t count;
  std::string suffix;
  [[nodiscard]] std::string expand() const {
    std::string out = prefix;
    for (std::size_t index = 0; index < count; ++index) {
      out += unit;
    }
    return out + suffix;
  }
};

void negative_case(Files& files, std::vector<std::string>& corpus, const std::string& name,
                   const std::string& description, ErrorCode expected, const std::string& input,
                   std::optional<Repeat> repeat = std::nullopt) {
  const std::string bytes = repeat.has_value() ? repeat->expand() : input;
  auto parsed = parse_json(bytes);
  if (parsed) {
    die("negative vector accepted: " + name);
  }
  if (parsed.error().code != expected) {
    die("negative vector " + name + ": got " + std::string(to_string(parsed.error().code)));
  }
  JsonObject members{{"description", description},
                     {"expected_error", std::string(to_string(expected))}};
  if (repeat.has_value()) {
    members.push_back(
        {"input_repeat", JsonValue::object({{"prefix", repeat->prefix},
                                            {"unit", repeat->unit},
                                            {"count", static_cast<std::int64_t>(repeat->count)},
                                            {"suffix", repeat->suffix}})});
  } else {
    members.push_back({"input_base64url", to_base64url(as_bytes(bytes))});
    corpus.push_back(bytes);
  }
  members.push_back({"vector_version", "1"});
  files.add("negative/" + name + ".json", sorted_pretty(JsonValue(std::move(members))));
}

void negative_vectors(Files& files, std::vector<std::string>& corpus) {
  negative_case(files, corpus, "duplicate-key", "duplicate member name",
                ErrorCode::json_duplicate_key, R"({"a":1,"a":2})");
  negative_case(files, corpus, "duplicate-key-after-unescaping", "\\u0061 is a",
                ErrorCode::json_duplicate_key, R"({"a":1,"\u0061":2})");
  negative_case(files, corpus, "lone-high-surrogate", "escaped high surrogate without a pair",
                ErrorCode::json_lone_surrogate, R"(["\ud800"])");
  negative_case(files, corpus, "lone-low-surrogate", "escaped low surrogate",
                ErrorCode::json_lone_surrogate, R"(["\udc00"])");
  negative_case(files, corpus, "invalid-utf8", "a lone continuation byte",
                ErrorCode::json_invalid_utf8, "[\"\x80\"]");
  negative_case(files, corpus, "overlong-utf8", "overlong encoding of '/'",
                ErrorCode::json_invalid_utf8, "[\"\xc0\xaf\"]");
  negative_case(files, corpus, "encoded-surrogate", "UTF-8 encoding of U+D800",
                ErrorCode::json_invalid_utf8, "[\"\xed\xa0\x80\"]");
  negative_case(files, corpus, "fraction", "a number with a fraction",
                ErrorCode::json_number_fraction, "[1.5]");
  negative_case(files, corpus, "fraction-zero", "1.0 is not an integer in this profile",
                ErrorCode::json_number_fraction, "[1.0]");
  negative_case(files, corpus, "exponent", "a number with an exponent",
                ErrorCode::json_number_exponent, "[1e2]");
  negative_case(files, corpus, "integer-above-range", "2^53", ErrorCode::json_number_out_of_range,
                "[9007199254740992]");
  negative_case(files, corpus, "integer-below-range", "-(2^53)",
                ErrorCode::json_number_out_of_range, "[-9007199254740992]");
  negative_case(files, corpus, "leading-zero", "01", ErrorCode::json_invalid_number, "[01]");
  negative_case(files, corpus, "control-character", "a raw tab inside a string",
                ErrorCode::json_control_character, "[\"a\tb\"]");
  negative_case(files, corpus, "invalid-escape", "\\x is not an escape",
                ErrorCode::json_invalid_escape, R"(["\x41"])");
  negative_case(files, corpus, "depth-33", "33 nested arrays (the limit is 32)",
                ErrorCode::json_depth_exceeded, std::string(33, '[') + std::string(33, ']'));
  negative_case(files, corpus, "trailing-data", "a second value after the document",
                ErrorCode::json_trailing_data, "{} []");
  negative_case(files, corpus, "byte-order-mark", "a UTF-8 byte order mark",
                ErrorCode::json_byte_order_mark, "\xef\xbb\xbf{}");
  negative_case(files, corpus, "trailing-comma", "a comma before ]", ErrorCode::json_invalid_syntax,
                "[1,]");
  negative_case(files, corpus, "unterminated", "the document ends inside an array",
                ErrorCode::json_unexpected_end, "[1,2");
  negative_case(files, corpus, "string-too-long", "a string of 65,537 bytes (the limit is 65,536)",
                ErrorCode::json_string_too_long, "", Repeat{"\"", "a", 65'537, "\""});
  negative_case(files, corpus, "document-too-large",
                "a document of 1,048,578 bytes (the limit is 1 MiB)",
                ErrorCode::json_document_too_large, "", Repeat{"[", "0,", 524'288, "0]"});
}

// ---- Merkle vectors ---------------------------------------------------------------------------

constexpr std::string_view kLeafRule =
    "leaves[i] = H(agentforge/evidence/v1/raw-object, decimal text of i); they stand for content "
    "hashes";

void merkle_vectors(Files& files, std::vector<std::string>& corpus) {
  for (const std::uint64_t size : std::vector<std::uint64_t>{1, 2, 3, 4, 5, 7, 8, 1000}) {
    std::vector<Sha256Digest> leaves;
    JsonArray leaf_json;
    for (std::uint64_t index = 0; index < size; ++index) {
      leaves.push_back(must(tagged_hash(HashTag::raw_object, to_decimal(index)), "leaf"));
      leaf_json.emplace_back(leaves.back().to_string());
    }
    const auto root = must(merkle_root(leaves), "root");
    std::vector<std::uint64_t> indices;
    if (size <= 8) {
      for (std::uint64_t index = 0; index < size; ++index) {
        indices.push_back(index);
      }
    } else {
      indices = {0, 1, 2, 499, 500, 511, 512, 998, 999};
    }
    JsonArray proofs;
    for (const auto index : indices) {
      const auto proof = must(inclusion_proof(leaves, index), "proof");
      if (!must(verify_inclusion(leaves[index], proof, root), "verify")) {
        die("merkle self-check");
      }
      proofs.push_back(inclusion_proof_to_json(proof));
      if (size == 7 || size == 1000) {
        corpus.push_back(must(canonicalize(proofs.back()), "proof corpus"));
      }
    }
    files.add("merkle/" + to_decimal(size) + "-leaves.json",
              sorted_pretty(JsonValue::object({{"vector_version", "1"},
                                               {"leaf_rule", kLeafRule},
                                               {"tree_size", to_decimal(size)},
                                               {"leaves", JsonValue(std::move(leaf_json))},
                                               {"root", root.to_string()},
                                               {"proofs", JsonValue(std::move(proofs))}})));
  }
}

// ---- Keys, manifests and checkpoints ----------------------------------------------------------

constexpr std::string_view kSeedRule =
    "seed = SHA-256(\"agentforge/evidence/test-key/v1/\" + label)";
constexpr std::string_view kCollectorKey = "golden-collector";
constexpr std::string_view kVaultKey = "golden-vault";
constexpr std::string_view kValidFrom = "2026-01-01T00:00:00Z";

KeyRecord golden_key_record(std::string_view label, KeyPurpose purpose, KeyOwnerType owner,
                            std::optional<UtcTime> valid_until = std::nullopt) {
  const auto key = testing::test_key(label);
  return must(make_key_record(must(key.public_key(), "public key"), purpose, owner,
                              std::string(label), utc(kValidFrom), valid_until, true),
              "key record");
}

std::string key_id_of(std::string_view label) {
  return must(derive_key_id(kAlgEd25519, must(testing::test_key(label).public_key(), "public key")),
              "kid");
}

std::string batch_id(std::uint64_t number) {
  Uuid uuid{0x01, 0x94, 0x00, 0x00, 0x00, 0x00, 0x70, 0x00, 0x80, 0x00};
  for (std::size_t index = 0; index < 6; ++index) {
    uuid[10 + index] = static_cast<std::uint8_t>((number >> (8U * (5U - index))) & 0xFFU);
  }
  return format_id(kBatchIdPrefix, uuid);
}

SignedManifest golden_manifest(std::span<const SourceRecord> records, std::uint64_t number,
                               std::optional<Sha256Digest> previous,
                               std::optional<PreviousEpoch> previous_epoch = std::nullopt,
                               std::string_view reason = kFirstEpochOfSource,
                               std::string_view label = kCollectorKey,
                               std::int64_t loss_markers = 0) {
  ManifestParameters parameters;
  parameters.batch_id = batch_id(number);
  parameters.source_type = "synthetic_fixture";
  parameters.collector_id = records.front().ordering.source_id;
  parameters.prev_manifest_hash = previous;
  if (!previous.has_value()) {
    if (previous_epoch.has_value()) {
      parameters.previous_epoch = previous_epoch;
    } else {
      parameters.previous_epoch_reason = std::string(reason);
    }
  }
  parameters.loss_marker_count = loss_markers;
  parameters.created_monotonic_ns = 1'000'000'000ULL + number;
  parameters.created_utc_claimed = "2026-01-01T00:00:02Z";
  parameters.collector_version = "0.0.0-synthetic";
  parameters.config_version = "test-config-1";
  parameters.key_id = key_id_of(label);
  auto manifest = must(build_manifest(records, std::move(parameters)), "manifest");
  return must(sign_manifest(std::move(manifest), testing::test_key(label)), "sign manifest");
}

SignedCheckpoint golden_checkpoint(std::uint64_t position, std::optional<Sha256Digest> previous,
                                   std::string_view head) {
  Checkpoint checkpoint;
  checkpoint.ledger_id = "ledger-golden";
  checkpoint.position = position;
  checkpoint.head_hash = must(tagged_hash(HashTag::ledger_entry, head), "head");
  checkpoint.prev_checkpoint_hash = previous;
  checkpoint.created_utc_claimed = "2026-01-01T00:10:00Z";
  checkpoint.key_id = key_id_of(kVaultKey);
  checkpoint.alg = std::string(kAlgEd25519);
  return must(sign_checkpoint(std::move(checkpoint), testing::test_key(kVaultKey)),
              "sign checkpoint");
}

struct Rfc8032 {
  std::string_view name, secret, public_key, message, signature;
};

void signing_vectors(Files& files, const SensorRecords& records) {
  // RFC 8032 section 7.1, TEST 1, TEST 2, TEST 3 and TEST SHA(abc). The secret keys are the RFC's
  // published test values; they are checked here and not written to the fixture.
  const std::vector<Rfc8032> vectors{
      {"TEST 1", "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
       "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "",
       "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
       "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"},
      {"TEST 2", "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
       "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "72",
       "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
       "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00"},
      {"TEST 3", "c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7",
       "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025", "af82",
       "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac"
       "18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a"},
      {"TEST SHA(abc)", "833fe62409237b9d62ec77587520911e9a759cec1d19755b7da901b96dca3d42",
       "ec172b93ad5e563bf4932c70e1245034c35467ef2efd4d64ebf819683467e2bf",
       "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a"
       "2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
       "dc2a4459e7369633a52b1bf277839a00201009a3efbf3ecb69bea2186c26b589"
       "09351fc9ac90b3ecfdfbc7c66431e0303dca179c138ac17ad9bef1177331a704"},
  };
  JsonArray rfc;
  for (const auto& vector : vectors) {
    const auto key =
        must(Ed25519PrivateKey::from_seed(must(from_hex(vector.secret), "hex")), "seed");
    const auto message = must(from_hex(vector.message), "hex");
    if (to_hex(must(key.public_key(), "pk").raw()) != vector.public_key ||
        to_hex(must(key.sign(message), "sign")) != vector.signature) {
      die(std::string("RFC 8032 self-check ") + std::string(vector.name));
    }
    rfc.push_back(JsonValue::object({{"name", vector.name},
                                     {"public_key_hex", vector.public_key},
                                     {"message_hex", vector.message},
                                     {"signature_hex", vector.signature}}));
  }
  files.add("signing/rfc8032-section-7.1.json",
            sorted_pretty(JsonValue::object({{"vector_version", "1"},
                                             {"source", "RFC 8032 section 7.1 (Ed25519)"},
                                             {"vectors", JsonValue(std::move(rfc))}})));

  const std::vector<SourceRecord> batch{records.process};
  const auto manifest = golden_manifest(batch, 1, std::nullopt);
  const auto canonical = must(canonical_manifest(manifest.manifest), "canonical manifest");
  files.add(
      "signing/batch-manifest.json",
      sorted_pretty(JsonValue::object({
          {"vector_version", "1"},
          {"key_label", kCollectorKey},
          {"seed_rule", kSeedRule},
          {"key_record", key_record_to_json(golden_key_record(
                             kCollectorKey, KeyPurpose::batch_signing, KeyOwnerType::collector))},
          {"signed_manifest", signed_manifest_to_json(manifest)},
          {"canonical_manifest", canonical},
          {"manifest_hash", must(manifest_hash(manifest.manifest), "hash").to_string()},
          {"signature_tag", tag_string(SignatureTag::batch_manifest)},
          {"records", JsonValue::array({source_record_to_json(records.process)})},
      })));

  const auto checkpoint = golden_checkpoint(1, std::nullopt, "golden head 1");
  files.add(
      "signing/checkpoint.json",
      sorted_pretty(JsonValue::object({
          {"vector_version", "1"},
          {"key_label", kVaultKey},
          {"seed_rule", kSeedRule},
          {"key_record", key_record_to_json(golden_key_record(
                             kVaultKey, KeyPurpose::checkpoint_signing, KeyOwnerType::vault))},
          {"signed_checkpoint", signed_checkpoint_to_json(checkpoint)},
          {"canonical_checkpoint", must(canonical_checkpoint(checkpoint.checkpoint), "canonical")},
          {"checkpoint_hash", must(checkpoint_hash(checkpoint.checkpoint), "hash").to_string()},
          {"signature_tag", tag_string(SignatureTag::checkpoint)},
      })));
}

// ---- Chain and policy scenarios ------------------------------------------------------------

JsonValue report_json(const std::vector<VerificationItem>& items, const VerificationPolicy& policy,
                      const SignatureContext& context) {
  return report_to_json(make_report(report_context(policy, context), items));
}

VerificationPolicy fixture_policy() {
  VerificationPolicy policy;
  policy.allow_test_keys = true;  // every fixture key is a test key
  return policy;
}

JsonValue policy_json(const VerificationPolicy& policy) {
  return JsonValue::object(
      {{"policy_version", kVerificationPolicyVersion},
       {"allow_test_keys", policy.allow_test_keys},
       {"unknown_key_outcome",
        policy.unknown_key == UnknownKeyOutcome::failed ? "failed" : "unverifiable"},
       {"allow_non_independent_anchors", policy.allow_non_independent_anchors},
       {"allow_warnings", policy.allow_warnings}});
}

JsonValue context_json(const SignatureContext& context) {
  return JsonValue::object(
      {{"mode", context.mode == VerificationMode::submission ? "submission" : "historical"},
       {"verification_time_utc", context.verification_time_utc.has_value()
                                     ? JsonValue(format_utc(*context.verification_time_utc))
                                     : JsonValue()},
       {"existence",
        context.existence.has_value()
            ? JsonValue::object({{"anchored_utc", format_utc(context.existence->anchored_utc)},
                                 {"independent", context.existence->independent}})
            : JsonValue()}});
}

std::vector<SourceRecord> golden_chain(std::string source, std::uint64_t epoch, std::uint64_t count,
                                       const std::string& seed) {
  testing::DeterministicRandom random(seed);
  RecordChainBuilder builder(std::move(source), epoch,
                             std::string("00000000-0000-4000-8000-000000000001"));
  std::vector<SourceRecord> records;
  for (std::uint64_t sequence = 1; sequence <= count; ++sequence) {
    records.push_back(must(
        builder.append(sequence, "synthetic.counter",
                       JsonValue::object({{"n", static_cast<std::int64_t>(sequence)}}), random),
        "chain"));
  }
  return records;
}

void chain_scenario(Files& files, const std::string& name, const std::string& description,
                    const std::vector<SourceRecord>& records,
                    const std::vector<SignedManifest>& manifests, Verdict expected) {
  const auto declared = sensor_loss_ranges(records);
  auto items = must(verify_record_chains(records, declared), "record chains");
  auto manifest_items = must(verify_manifest_chains(manifests, declared), "manifest chains");
  items.insert(items.end(), manifest_items.begin(), manifest_items.end());
  SignatureContext context;  // historical, no trusted time: chain checks use no key
  const auto report = make_report(report_context(fixture_policy(), context), items);
  if (report.verdict != expected) {
    die("chain scenario " + name + ": verdict " + std::string(to_string(report.verdict)));
  }
  JsonArray record_json;
  for (const auto& record : records) {
    record_json.push_back(source_record_to_json(record));
  }
  JsonArray manifest_json;
  for (const auto& manifest : manifests) {
    manifest_json.push_back(signed_manifest_to_json(manifest));
  }
  files.add("chains/" + name + ".json",
            sorted_pretty(JsonValue::object({{"vector_version", "1"},
                                             {"description", description},
                                             {"records", JsonValue(std::move(record_json))},
                                             {"manifests", JsonValue(std::move(manifest_json))},
                                             {"expected_report", report_to_json(report)}})));
}

void chain_vectors(Files& files) {
  const auto records = golden_chain("golden-source", 1, 6, "chains/base");
  const std::vector<SourceRecord> first(records.begin(), records.begin() + 3);
  const std::vector<SourceRecord> second(records.begin() + 3, records.end());
  const auto m1 = golden_manifest(first, 101, std::nullopt);
  const auto m2 = golden_manifest(second, 102, must(manifest_hash(m1.manifest), "hash"));

  chain_scenario(files, "intact", "six chained records in two linked manifests", records, {m1, m2},
                 Verdict::pass);

  auto altered = records;
  altered[2].event.set("n", 99);
  chain_scenario(files, "chain-break", "record 3 altered after record 4 linked to it", altered, {},
                 Verdict::fail);

  auto deleted = records;
  deleted.erase(deleted.begin() + 3);
  chain_scenario(files, "gap-undeclared", "record 4 missing and no loss declared", deleted, {},
                 Verdict::incomplete);

  auto duplicated = records;
  duplicated.push_back(records[1]);
  chain_scenario(files, "duplicate", "record 2 supplied twice", duplicated, {},
                 Verdict::incomplete);

  auto equivocal = records;
  auto other = records[2];
  other.salt = std::string(32, 'e');
  equivocal.push_back(other);
  chain_scenario(files, "equivocation", "two different records claim sequence 3", equivocal, {},
                 Verdict::fail);

  auto reordered = records;
  std::reverse(reordered.begin(), reordered.end());
  chain_scenario(files, "reordered-supply", "records supplied in reverse order; sequences decide",
                 reordered, {}, Verdict::pass);

  // A loss marker at 3 declares 4 to 5 lost; 6 chains to 3.
  testing::DeterministicRandom random("chains/declared");
  RecordChainBuilder builder("golden-source", 1,
                             std::string("00000000-0000-4000-8000-000000000001"));
  std::vector<SourceRecord> lossy;
  for (std::uint64_t sequence = 1; sequence <= 2; ++sequence) {
    lossy.push_back(must(
        builder.append(sequence, "synthetic.counter",
                       JsonValue::object({{"n", static_cast<std::int64_t>(sequence)}}), random),
        "lossy"));
  }
  lossy.push_back(must(
      builder.append(
          3, "sensor.lifecycle",
          JsonValue::object({{"lifecycle_type", "loss_marker"},
                             {"loss_marker", JsonValue::object({{"stage", "pipeline"},
                                                                {"from_sequence", "4"},
                                                                {"to_sequence", "5"},
                                                                {"count", "2"},
                                                                {"reason", "pipeline_loss"}})}}),
          random),
      "loss marker"));
  lossy.push_back(
      must(builder.append(6, "synthetic.counter", JsonValue::object({{"n", 6}}), random), "lossy"));
  chain_scenario(files, "gap-declared", "sequences 4 and 5 declared lost by a loss marker", lossy,
                 {}, Verdict::incomplete);

  // Epochs: epoch 2 links to the end of epoch 1; epoch 3 says its state was lost.
  const auto epoch2 = golden_chain("golden-source", 2, 2, "chains/epoch2");
  const auto m3 =
      golden_manifest(epoch2, 103, std::nullopt,
                      PreviousEpoch{1, m2.manifest.last_sequence, m2.manifest.last_record_hash});
  auto epoch_records = records;
  epoch_records.insert(epoch_records.end(), epoch2.begin(), epoch2.end());
  chain_scenario(files, "epoch-link", "epoch 2 names the last record of epoch 1", epoch_records,
                 {m1, m2, m3}, Verdict::pass);

  const auto epoch3 = golden_chain("golden-source", 3, 1, "chains/epoch3");
  const auto m4 = golden_manifest(epoch3, 104, std::nullopt, std::nullopt, kSourceStateLost);
  chain_scenario(files, "epoch-link-missing", "epoch 3 declares that the source lost its state",
                 epoch3, {m4}, Verdict::incomplete);

  auto forged = golden_manifest(second, 105, must(manifest_hash(m1.manifest), "hash"));
  forged.manifest.first_sequence = 3;  // now overlaps m1's range 1 to 3
  forged = must(sign_manifest(forged.manifest, testing::test_key(kCollectorKey)), "sign");
  chain_scenario(files, "manifest-equivocation", "a second manifest overlaps the first one's range",
                 {}, {m1, forged}, Verdict::fail);

  const std::vector<SourceRecord> last(records.begin() + 5, records.end());
  const auto m_last = golden_manifest(
      last, 106, must(tagged_hash(HashTag::batch_manifest, "absent manifest"), "hash"));
  chain_scenario(files, "manifest-gap", "the manifest between the first and the last is missing",
                 {}, {m1, m_last}, Verdict::incomplete);
}

// ---- Stream ends and scoped verdicts (ADR-0026 section 5; owner decision 1 of 2026-12-21) ----

std::string_view state_name(StreamEndState state) {
  switch (state) {
    case StreamEndState::clean:
      return "clean";
    case StreamEndState::unclean:
      return "unclean";
    case StreamEndState::unknown:
      return "unknown";
    case StreamEndState::not_reported:
      break;
  }
  return "not_reported";
}

// The statements as the vector file carries them. This is the format of the test vectors, not a
// wire contract: no released schema carries a stream end yet.
JsonValue stream_ends_json(const DeclaredStreamEnds& ends) {
  JsonArray out;
  for (const auto& [stream, end] : ends) {
    out.push_back(JsonValue::object(
        {{"source_id", stream.source_id},
         {"stream_epoch", to_decimal(stream.stream_epoch)},
         {"state", state_name(end.state)},
         {"final_record",
          end.final_record.has_value()
              ? JsonValue::object({{"sequence", to_decimal(end.final_record->sequence)},
                                   {"record_hash", end.final_record->record_hash.to_string()}})
              : JsonValue()}}));
  }
  JsonValue statements(std::move(out));
  return statements;
}

FinalRecord final_record_at(const std::vector<SourceRecord>& records, std::size_t index) {
  return {records.at(index).ordering.source_sequence,
          must(source_record_hash(records.at(index)), "final record hash")};
}

struct StreamScenario {
  std::string name;
  std::string description;
  std::vector<SourceRecord> records;
  std::vector<SignedManifest> manifests;
  DeclaredStreamEnds ends;
  bool allow_warnings = true;
  Verdict expected = Verdict::incomplete;
  /// Scope verdicts the scenario exists to show, checked before the file is written.
  std::vector<std::pair<std::string, Verdict>> expected_scopes;
};

void stream_scenario(Files& files, const StreamScenario& scenario) {
  const auto declared = sensor_loss_ranges(scenario.records);
  auto result = must(verify_streams(scenario.records, scenario.manifests, declared, scenario.ends,
                                    scenario.allow_warnings),
                     "streams");
  for (const auto& [scope, verdict] : scenario.expected_scopes) {
    const auto found =
        std::find_if(result.scopes.begin(), result.scopes.end(),
                     [&](const ScopeVerdict& entry) { return entry.scope == scope; });
    if (found == result.scopes.end() || found->verdict != verdict) {
      die("stream scenario " + scenario.name + ": scope " + scope);
    }
  }
  VerificationPolicy policy = fixture_policy();
  policy.allow_warnings = scenario.allow_warnings;
  SignatureContext context;  // historical, no trusted time: these checks use no key
  const auto report = make_report(report_context(policy, context), std::move(result.items),
                                  std::move(result.scopes));
  if (report.verdict != scenario.expected) {
    die("stream scenario " + scenario.name + ": verdict " + std::string(to_string(report.verdict)));
  }
  JsonArray record_json;
  for (const auto& record : scenario.records) {
    record_json.push_back(source_record_to_json(record));
  }
  JsonArray manifest_json;
  for (const auto& manifest : scenario.manifests) {
    manifest_json.push_back(signed_manifest_to_json(manifest));
  }
  files.add("streams/" + scenario.name + ".json",
            sorted_pretty(JsonValue::object({{"vector_version", "1"},
                                             {"description", scenario.description},
                                             {"records", JsonValue(std::move(record_json))},
                                             {"manifests", JsonValue(std::move(manifest_json))},
                                             {"stream_ends", stream_ends_json(scenario.ends)},
                                             {"allow_warnings", scenario.allow_warnings},
                                             {"expected_report", report_to_json(report)}})));
}

std::vector<SourceRecord> joined(const std::vector<SourceRecord>& left,
                                 const std::vector<SourceRecord>& right) {
  std::vector<SourceRecord> all = left;
  all.insert(all.end(), right.begin(), right.end());
  return all;
}

void stream_vectors(Files& files) {
  const std::string source = "golden-source";
  const StreamKey epoch1{source, 1};
  const StreamKey epoch2{source, 2};
  const std::string s1 = "stream:golden-source/1";
  const std::string s2 = "stream:golden-source/2";
  const std::string c2 = "continuity:golden-source/2";

  const auto first = golden_chain(source, 1, 6, "streams/epoch1");
  const std::vector<SourceRecord> first_a(first.begin(), first.begin() + 3);
  const std::vector<SourceRecord> first_b(first.begin() + 3, first.end());
  const auto m1 = golden_manifest(first_a, 401, std::nullopt);
  const auto m2 = golden_manifest(first_b, 402, must(manifest_hash(m1.manifest), "hash"));
  const auto second = golden_chain(source, 2, 3, "streams/epoch2");
  const auto m3 =
      golden_manifest(second, 403, std::nullopt,
                      PreviousEpoch{1, m2.manifest.last_sequence, m2.manifest.last_record_hash});
  const auto m3_lost = golden_manifest(second, 404, std::nullopt, std::nullopt, kSourceStateLost);

  const StreamEnd clean1{StreamEndState::clean, final_record_at(first, 5)};
  const StreamEnd clean2{StreamEndState::clean, final_record_at(second, 2)};
  const StreamEnd unclean{StreamEndState::unclean, std::nullopt};

  stream_scenario(files, {"clean-end",
                          "one epoch whose source named its final record, which is held",
                          first,
                          {m1, m2},
                          {{epoch1, clean1}},
                          false,
                          Verdict::pass,
                          {{s1, Verdict::pass}}});

  stream_scenario(files, {"unclean-end",
                          "every sequence held, but the source reports the run as unclean: the "
                          "tail is unknown, with no range and no count",
                          first,
                          {m1, m2},
                          {{epoch1, unclean}},
                          true,
                          Verdict::incomplete,
                          {{s1, Verdict::incomplete}}});

  stream_scenario(files, {"unclean-then-healthy",
                          "epoch 1 ended unclean; epoch 2 links to it and closed in order: epoch 2 "
                          "passes in its own scope and the set stays incomplete",
                          joined(first, second),
                          {m1, m2, m3},
                          {{epoch1, unclean}, {epoch2, clean2}},
                          true,
                          Verdict::incomplete,
                          {{s1, Verdict::incomplete}, {s2, Verdict::pass}, {c2, Verdict::pass}}});

  stream_scenario(files,
                  {"state-lost-then-healthy",
                   "epoch 2 declares that the source lost its state: the link is "
                   "unverifiable, and epoch 2 is still assessed on its own evidence",
                   joined(first, second),
                   {m1, m2, m3_lost},
                   {{epoch1, StreamEnd{StreamEndState::unknown, std::nullopt}}, {epoch2, clean2}},
                   true,
                   Verdict::incomplete,
                   {{s1, Verdict::incomplete}, {s2, Verdict::pass}, {c2, Verdict::incomplete}}});

  stream_scenario(files, {"drain-incomplete",
                          "the source named record 6 as final; records 4 to 6 and their manifest "
                          "have not arrived: a missing range below a signed upper bound",
                          first_a,
                          {m1},
                          {{epoch1, clean1}},
                          true,
                          Verdict::incomplete,
                          {{s1, Verdict::incomplete}}});

  stream_scenario(files, {"record-after-end",
                          "the source named record 3 as final, and records up to 6 are held",
                          first,
                          {m1, m2},
                          {{epoch1, StreamEnd{StreamEndState::clean, final_record_at(first, 2)}}},
                          true,
                          Verdict::fail,
                          {{s1, Verdict::fail}}});

  stream_scenario(
      files, {"end-mismatch",
              "the record held at the final sequence is not the one the source named",
              first,
              {m1, m2},
              {{epoch1, StreamEnd{StreamEndState::clean,
                                  FinalRecord{6, must(source_record_hash(first[0]), "hash")}}}},
              true,
              Verdict::fail,
              {{s1, Verdict::fail}}});

  stream_scenario(files, {"legacy-allowed",
                          "no statement says how the stream ended (1.0 contracts); a policy that "
                          "allows warnings accepts the caveat",
                          first,
                          {m1, m2},
                          {},
                          true,
                          Verdict::pass,
                          {{s1, Verdict::pass}}});

  stream_scenario(files, {"legacy-strict",
                          "the same stream under a policy that allows no warning",
                          first,
                          {m1, m2},
                          {},
                          false,
                          Verdict::incomplete,
                          {{s1, Verdict::incomplete}}});

  stream_scenario(files,
                  {"link-tail-absent",
                   "the last manifest of epoch 1 has not arrived and epoch 2 names record "
                   "6: a gap in epoch 1, never a mismatch",
                   joined(first_a, second),
                   {m1, m3},
                   {{epoch2, clean2}},
                   true,
                   Verdict::incomplete,
                   {{s1, Verdict::incomplete}, {s2, Verdict::pass}, {c2, Verdict::incomplete}}});

  auto broken = joined(first, second);
  broken[7].event.set("n", 99);  // epoch 2, sequence 2, altered after sequence 3 linked to it
  stream_scenario(files, {"failure-not-downgraded",
                          "an unclean epoch 1 next to a broken chain in epoch 2: the failure "
                          "stands in its scope and in the whole report",
                          broken,
                          {m1, m2},
                          {{epoch1, unclean}, {epoch2, clean2}},
                          true,
                          Verdict::fail,
                          {{s1, Verdict::incomplete}, {s2, Verdict::fail}}});
}

void policy_scenario(Files& files, const std::string& name, const std::string& description,
                     const VerificationPolicy& policy, const SignatureContext& context,
                     const std::vector<KeyRecord>& trust, const SignedManifest& manifest,
                     VerificationStatus expected_status, ReasonCode expected_reason) {
  KeyRegistry registry;
  JsonArray trust_json;
  for (const auto& record : trust) {
    must(registry.add(record), "trust");
    trust_json.push_back(key_record_to_json(record));
  }
  const auto canonical = must(canonical_manifest(manifest.manifest), "canonical");
  const auto subject = "manifest:" + must(manifest_hash(manifest.manifest), "hash").to_string();
  const auto item =
      must(verify_signature(policy, registry, manifest.signature, KeyPurpose::batch_signing,
                            SignatureTag::batch_manifest, canonical, context, subject),
           "verify");
  if (item.status != expected_status || item.reason != expected_reason) {
    die("policy scenario " + name + ": " + std::string(to_string(item.reason)));
  }
  files.add("policy/" + name + ".json",
            sorted_pretty(
                JsonValue::object({{"vector_version", "1"},
                                   {"description", description},
                                   {"policy", policy_json(policy)},
                                   {"context", context_json(context)},
                                   {"trust", JsonValue(std::move(trust_json))},
                                   {"signed_manifest", signed_manifest_to_json(manifest)},
                                   {"expected_report", report_json({item}, policy, context)}})));
}

void policy_vectors(Files& files) {
  using Status = VerificationStatus;
  const auto records = golden_chain("golden-source", 1, 2, "policy/base");
  const auto manifest = golden_manifest(records, 201, std::nullopt);
  const auto other_manifest = golden_manifest(records, 202, std::nullopt, std::nullopt,
                                              kFirstEpochOfSource, "golden-unknown");
  const auto policy = fixture_policy();
  const auto at = [](std::string_view time) {
    SignatureContext context;
    context.mode = VerificationMode::submission;
    context.verification_time_utc = utc(time);
    return context;
  };
  const auto historical = [](std::optional<ExistenceProof> proof) {
    SignatureContext context;
    context.existence = proof;
    return context;
  };
  const auto active =
      golden_key_record(kCollectorKey, KeyPurpose::batch_signing, KeyOwnerType::collector);
  const auto retired =
      must(retire_key(active, utc("2026-06-01T00:00:00Z"), kDevelopmentRetirementGraceSeconds),
           "retire");
  const auto revoked = must(revoke_key(active, utc("2026-06-01T00:00:00Z"),
                                       utc("2026-05-01T00:00:00Z"), "key_compromise"),
                            "revoke");
  const ExistenceProof march{utc("2026-03-01T00:00:00Z"), true};
  const ExistenceProof july{utc("2026-07-01T00:00:00Z"), true};

  policy_scenario(files, "active-verified", "active key, valid signature", policy,
                  at("2026-03-01T00:00:00Z"), {active}, manifest, Status::verified,
                  ReasonCode::signature_valid);
  policy_scenario(files, "retired-within-grace", "submission inside accept_until_utc", policy,
                  at("2026-06-01T12:00:00Z"), {retired}, manifest, Status::verified,
                  ReasonCode::key_retired_within_grace);
  policy_scenario(files, "retired-after-grace", "submission after accept_until_utc", policy,
                  at("2026-06-03T00:00:00Z"), {retired}, manifest, Status::failed,
                  ReasonCode::key_retired);
  policy_scenario(files, "retired-historical-proven",
                  "rotated-out key; existence anchored before retirement", policy,
                  historical(march), {retired}, manifest, Status::verified,
                  ReasonCode::key_retired_proven_before);
  policy_scenario(files, "retired-historical-unproven",
                  "rotated-out key; anchored after accept_until_utc", policy, historical(july),
                  {retired}, manifest, Status::unverifiable, ReasonCode::key_validity_unproven);
  policy_scenario(files, "revoked-submission", "revoked keys accept no new submissions", policy,
                  at("2026-04-01T00:00:00Z"), {revoked}, manifest, Status::failed,
                  ReasonCode::key_revoked);
  policy_scenario(files, "revoked-before-effective", "anchored before effective_from_utc", policy,
                  historical(march), {revoked}, manifest, Status::warning,
                  ReasonCode::key_revoked_later);
  policy_scenario(files, "revoked-after-effective", "anchored after effective_from_utc", policy,
                  historical(july), {revoked}, manifest, Status::failed, ReasonCode::key_revoked);
  policy_scenario(files, "unknown-key-failed", "signer not in the trust set (default outcome)",
                  policy, at("2026-03-01T00:00:00Z"), {active}, other_manifest, Status::failed,
                  ReasonCode::key_untrusted);
  auto lenient = policy;
  lenient.unknown_key = UnknownKeyOutcome::unverifiable;
  policy_scenario(files, "unknown-key-unverifiable",
                  "signer not in the trust set, outcome downgraded explicitly", lenient,
                  at("2026-03-01T00:00:00Z"), {active}, other_manifest, Status::unverifiable,
                  ReasonCode::key_untrusted);
  policy_scenario(files, "test-key-rejected", "default policy v1 rejects test_only keys",
                  VerificationPolicy{}, at("2026-03-01T00:00:00Z"), {active}, manifest,
                  Status::failed, ReasonCode::test_key_rejected);
  const auto checkpoint_key =
      golden_key_record(kCollectorKey, KeyPurpose::checkpoint_signing, KeyOwnerType::collector);
  policy_scenario(files, "purpose-mismatch", "a checkpoint key cannot sign batches", policy,
                  at("2026-03-01T00:00:00Z"), {checkpoint_key}, manifest, Status::failed,
                  ReasonCode::key_purpose_mismatch);
  auto substituted = manifest;
  substituted.signature.alg = "ecdsa-p256-sha256";
  policy_scenario(files, "algorithm-not-allowed", "policy v1 allows ed25519 only", policy,
                  at("2026-03-01T00:00:00Z"), {active}, substituted, Status::failed,
                  ReasonCode::algorithm_not_allowed);
}

// ---- Envelopes --------------------------------------------------------------------------------

constexpr std::string_view kTenant = "tnt_01h455vb4pex5vsknk084sn02q";

// ---- Report order ---------------------------------------------------------------------------

// The order a report sorts its items by: subject, check, then status and reason in the order of
// their enumerations, then detail. The enumeration order is written out here so that a second
// implementation can reproduce the item order of a report, and so that the hand-maintained
// registry (schemas/evidence/reason-codes.json) is compared with the library's own list.
void report_order_vector(Files& files) {
  JsonArray statuses;
  for (const auto name : kVerificationStatusNames) {
    statuses.emplace_back(name);
  }
  JsonArray reasons;
  for (const auto name : kReasonCodeNames) {
    reasons.emplace_back(name);
  }
  files.add("report/order.json",
            sorted_pretty(JsonValue::object(
                {{"vector_version", "1"},
                 {"sort_key", JsonValue::array({"subject", "check", "status", "reason", "detail"})},
                 {"statuses", JsonValue(std::move(statuses))},
                 {"reasons", JsonValue(std::move(reasons))}})));
}

// ---- Checkpoint consistency scenarios -------------------------------------------------------

struct CheckpointScenario {
  std::string name;
  std::string description;
  std::vector<SignedCheckpoint> checkpoints;
  KeyPurpose trusted_purpose = KeyPurpose::checkpoint_signing;
  Verdict expected = Verdict::incomplete;
};

void checkpoint_scenario(Files& files, const CheckpointScenario& scenario) {
  const KeyRecord key = golden_key_record(kVaultKey, scenario.trusted_purpose, KeyOwnerType::vault);
  KeyRegistry registry;
  must(registry.add(key), "trust");
  const VerificationPolicy policy = fixture_policy();
  SignatureContext context;
  context.mode = VerificationMode::submission;
  context.verification_time_utc = utc("2026-03-01T00:00:00Z");
  const auto items =
      must(verify_checkpoints(scenario.checkpoints, policy, registry, context), "checkpoints");
  const auto report = make_report(report_context(policy, context), items);
  if (report.verdict != scenario.expected) {
    die("checkpoint scenario " + scenario.name + ": verdict " +
        std::string(to_string(report.verdict)));
  }
  JsonArray checkpoint_json;
  for (const auto& checkpoint : scenario.checkpoints) {
    checkpoint_json.push_back(signed_checkpoint_to_json(checkpoint));
  }
  files.add("checkpoints/" + scenario.name + ".json",
            sorted_pretty(JsonValue::object({{"vector_version", "1"},
                                             {"description", scenario.description},
                                             {"policy", policy_json(policy)},
                                             {"context", context_json(context)},
                                             {"trust", JsonValue::array({key_record_to_json(key)})},
                                             {"checkpoints", JsonValue(std::move(checkpoint_json))},
                                             {"expected_report", report_to_json(report)}})));
}

void checkpoint_vectors(Files& files) {
  const auto hash_of = [](const SignedCheckpoint& checkpoint) {
    return must(checkpoint_hash(checkpoint.checkpoint), "checkpoint hash");
  };
  const auto c1 = golden_checkpoint(10, std::nullopt, "consistency head 10");
  const auto c2 = golden_checkpoint(20, hash_of(c1), "consistency head 20");
  const auto c3 = golden_checkpoint(30, hash_of(c2), "consistency head 30");

  checkpoint_scenario(files, {"intact",
                              "three linked checkpoints of one ledger, supplied out of order",
                              {c3, c1, c2},
                              KeyPurpose::checkpoint_signing,
                              Verdict::pass});

  checkpoint_scenario(files, {"omitted",
                              "the checkpoint at position 20 is left out: the one at 30 names a "
                              "predecessor that is not supplied",
                              {c1, c3},
                              KeyPurpose::checkpoint_signing,
                              Verdict::incomplete});

  checkpoint_scenario(files, {"first-missing",
                              "the first checkpoint supplied names a predecessor",
                              {c2, c3},
                              KeyPurpose::checkpoint_signing,
                              Verdict::incomplete});

  const auto other2 = golden_checkpoint(20, hash_of(c1), "another head at 20");
  checkpoint_scenario(files, {"fork-same-position",
                              "two different checkpoints at position 20",
                              {c1, c2, other2},
                              KeyPurpose::checkpoint_signing,
                              Verdict::fail});

  const auto branch3 = golden_checkpoint(30, hash_of(c1), "a branch from 10");
  checkpoint_scenario(files, {"fork-by-link",
                              "the checkpoint at 30 names the one at 10, not the one at 20",
                              {c1, c2, branch3},
                              KeyPurpose::checkpoint_signing,
                              Verdict::fail});

  checkpoint_scenario(files, {"duplicate",
                              "the checkpoint at 20 supplied twice",
                              {c1, c2, c2},
                              KeyPurpose::checkpoint_signing,
                              Verdict::incomplete});

  const auto unlinked2 = golden_checkpoint(20, std::nullopt, "consistency head 20");
  checkpoint_scenario(files, {"later-without-link",
                              "a checkpoint after the first names no predecessor",
                              {c1, unlinked2},
                              KeyPurpose::checkpoint_signing,
                              Verdict::fail});

  auto altered2 = c2;
  altered2.checkpoint.head_hash =
      must(tagged_hash(HashTag::ledger_entry, "a head changed after signing"), "head");
  checkpoint_scenario(files, {"altered",
                              "the head of the checkpoint at 20 changed after it was signed: its "
                              "signature fails and the checkpoint at 30 no longer names it",
                              {c1, altered2, c3},
                              KeyPurpose::checkpoint_signing,
                              Verdict::fail});

  checkpoint_scenario(files, {"wrong-key-purpose",
                              "the signing key is trusted for batch signing only",
                              {c1},
                              KeyPurpose::batch_signing,
                              Verdict::fail});
}

// The observed time and its bound exactly as the signed event states them (owner decision 2 of
// 2026-12-21): a null time stays null, a missing or zero bound stays null with a reason, and a
// bound in nanoseconds becomes milliseconds rounded up.
struct ObservedTime {
  JsonValue time;
  JsonValue bound_ms;
  JsonValue bound_reason;
};

ObservedTime observed_time_of(const JsonValue& event) {
  const auto* observed = event.find("observed_time_utc");
  if (observed == nullptr || observed->is_null()) {
    return {JsonValue(), JsonValue(), "observed_time_unknown"};
  }
  JsonValue time = format_utc(must(parse_utc(string_of(event, "observed_time_utc")), "observed"));
  const auto* bound = event.find("time_uncertainty_ns");
  if (bound != nullptr && bound->if_string() != nullptr) {
    const auto nanoseconds = must(parse_decimal_u64(*bound->if_string()), "time_uncertainty_ns");
    if (const auto milliseconds = uncertainty_ms_from_ns(nanoseconds); milliseconds.has_value()) {
      return {std::move(time), static_cast<std::int64_t>(*milliseconds), JsonValue()};
    }
  }
  return {std::move(time), JsonValue(), "source_states_no_uncertainty"};
}

JsonValue envelope_for(const SourceRecord& record, const std::string& evidence_id,
                       const SignedManifest& batch) {
  const auto& event = record.event;
  const ObservedTime observed = observed_time_of(event);
  return JsonValue::object({
      {"schema_version", "1.0"},
      {"evidence_id", evidence_id},
      {"tenant_id", kTenant},
      {"source_id", record.ordering.source_id},
      {"source_type", "synthetic_fixture"},
      {"collector_id", record.ordering.source_id},
      {"collector_version", "0.0.0-synthetic"},
      {"collector_binary_digest", nullptr},
      {"event_type", record.event_type},
      {"source_sequence", to_decimal(record.ordering.source_sequence)},
      {"boot_id",
       record.ordering.boot_id.has_value() ? JsonValue(*record.ordering.boot_id) : JsonValue()},
      {"stream_epoch", to_decimal(record.ordering.stream_epoch)},
      {"predecessor_hash", record.predecessor_hash.has_value()
                               ? JsonValue(record.predecessor_hash->to_string())
                               : JsonValue()},
      {"checkpoint_ref", nullptr},
      {"event_time_utc", nullptr},
      {"observed_time_utc", observed.time},
      {"ingest_time_utc", "2026-01-01T00:00:05Z"},
      {"monotonic_time_ns", string_of(event, "monotonic_ns")},
      {"clock_source", "synthetic_fixture"},
      {"clock_sync_state", "unknown"},
      {"time_uncertainty_ms", nullptr},
      {"time_uncertainty_reason", "event_time_unknown"},
      {"observed_time_uncertainty_ms", observed.bound_ms},
      {"observed_time_uncertainty_reason", observed.bound_reason},
      {"actor", nullptr},
      {"workload", nullptr},
      {"identity_resolution_method", "unknown"},
      {"session_id", nullptr},
      {"task_id", nullptr},
      {"run_id", nullptr},
      {"step_id", nullptr},
      {"attempt_id", nullptr},
      {"tool_call_id", nullptr},
      {"trace_id", nullptr},
      {"span_id", nullptr},
      {"policy_decision_id", nullptr},
      {"approval_id", nullptr},
      {"resource_refs", nullptr},
      {"payload_classification", "c1"},
      {"metadata", event},
      {"redaction_policy_version", "synthetic-policy-1"},
      {"raw_object_ref", nullptr},
      {"derived_from", nullptr},
      {"transformation", nullptr},
      {"content_hash", must(source_record_hash(record), "hash").to_string()},
      {"signature", nullptr},
      {"signed_batch_ref", batch.manifest.batch_id},
      {"signed_batch_leaf_index", "0"},
      {"ingest_authentication", "none"},
      {"source_authenticity", "batch_signature_verified"},
      {"provenance_confidence", "observed"},
      {"coverage", nullptr},
      {"errors", nullptr},
  });
}

// The process record with other statements about time: the same event otherwise.
SourceRecord with_times(const SourceRecord& process, const JsonValue& observed,
                        const JsonValue& bound_ns, const std::string& seed) {
  JsonValue event = process.event;
  event.set("observed_time_utc", observed);
  event.set("time_uncertainty_ns", bound_ns);
  return record_from_sensor(event, process.event_type, std::nullopt, seed);
}

void envelope_vectors(Files& files, const SensorRecords& records) {
  testing::SequentialIdGenerator ids;
  // The source could not establish UTC: only the monotonic clock is stated.
  const SourceRecord unknown_time =
      with_times(records.process, nullptr, nullptr, "golden/process-unknown-time");
  // The source bounds its observed time: 1 500 001 ns becomes 2 ms, never 1.
  const SourceRecord bounded_time =
      with_times(records.process, *records.process.event.find("observed_time_utc"), "1500001",
                 "golden/process-bounded-time");
  const std::vector<std::pair<std::string, const SourceRecord*>> cases{
      {"process", &records.process},           {"file", &records.file},
      {"network", &records.network},           {"lifecycle", &records.lifecycle},
      {"process-unknown-time", &unknown_time}, {"process-bounded-time", &bounded_time}};
  std::uint64_t number = 301;
  JsonValue process_envelope;
  for (const auto& [name, record] : cases) {
    const std::vector<SourceRecord> batch_records{*record};
    const auto batch = golden_manifest(batch_records, number++, std::nullopt);
    const auto evidence_id = must(new_evidence_id(ids), "evidence id");
    const auto envelope = envelope_for(*record, evidence_id, batch);
    auto items = must(check_envelope_against_record(envelope, *record), "envelope check");
    const auto time_items = must(check_envelope_times(envelope, *record), "envelope times");
    items.insert(items.end(), time_items.begin(), time_items.end());
    if (time_items.empty() || decide_verdict(items, false) != Verdict::pass) {
      die("envelope self-check " + name);
    }
    files.add("envelope/valid/" + name + ".envelope.json", sorted_pretty(envelope));
    files.add("envelope/valid/" + name + ".record.json",
              sorted_pretty(source_record_to_json(*record)));
    files.add("envelope/valid/" + name + ".manifest.json",
              sorted_pretty(signed_manifest_to_json(batch)));
    if (name == "process") {
      process_envelope = envelope;
    }
  }

  // Invalid variants of the process envelope, one violation each, for the schema tests.
  const auto variant = [&](const std::string& name, const std::string& reason, auto mutate) {
    JsonValue envelope = process_envelope;
    mutate(envelope);
    files.add("envelope/invalid/" + name + ".json",
              sorted_pretty(JsonValue::object(
                  {{"vector_version", "1"}, {"violation", reason}, {"envelope", envelope}})));
  };
  variant("tenant-in-metadata", "a tenant_id member inside metadata (FR-EVD-002)",
          [](JsonValue& e) {
            JsonValue metadata = *e.find("metadata");
            JsonValue process = *metadata.find("process");
            process.set("tenant_id", std::string(kTenant));
            metadata.set("process", process);
            e.set("metadata", metadata);
          });
  variant("integer-stream-epoch", "64-bit values are decimal strings",
          [](JsonValue& e) { e.set("stream_epoch", 1); });
  variant("unknown-property", "unknown top-level property",
          [](JsonValue& e) { e.set("note", "extra"); });
  variant("zero-sequence", "source sequences start at 1",
          [](JsonValue& e) { e.set("source_sequence", "0"); });
  variant("empty-source-id", "an empty string standing in for unknown",
          [](JsonValue& e) { e.set("source_id", ""); });
  variant("uppercase-hash", "hash strings are lowercase", [](JsonValue& e) {
    std::string hash = *e.find("content_hash")->if_string();
    std::transform(hash.begin() + 7, hash.end(), hash.begin() + 7,
                   [](char c) { return c >= 'a' && c <= 'f' ? static_cast<char>(c - 32) : c; });
    e.set("content_hash", hash);
  });
  variant("leaf-index-without-batch", "signed_batch_leaf_index needs signed_batch_ref",
          [](JsonValue& e) {
            e.set("signed_batch_ref", nullptr);
            e.set("signature", JsonValue::object({{"alg", "ed25519"},
                                                  {"key_id", "kid_" + std::string(64, 'a')},
                                                  {"value", std::string(86, 'A')}}));
          });
  variant("signature-and-batch", "exactly one of signature and signed_batch_ref", [](JsonValue& e) {
    e.set("signature", JsonValue::object({{"alg", "ed25519"},
                                          {"key_id", "kid_" + std::string(64, 'a')},
                                          {"value", std::string(86, 'A')}}));
  });
  variant("zero-uncertainty", "time_uncertainty_ms is never zero", [](JsonValue& e) {
    e.set("time_uncertainty_ms", 0);
    e.set("time_uncertainty_reason", nullptr);
  });
  variant("uncertainty-null-without-reason", "a null uncertainty needs time_uncertainty_reason",
          [](JsonValue& e) { e.set("time_uncertainty_reason", nullptr); });
  variant("event-null-wrong-reason",
          "a null event_time_utc is explained by event_time_unknown and nothing else",
          [](JsonValue& e) { e.set("time_uncertainty_reason", "source_clock_unsynchronized"); });
  variant("observed-null-with-bound", "a null observed_time_utc has no error bound",
          [](JsonValue& e) {
            e.set("observed_time_utc", nullptr);
            e.set("observed_time_uncertainty_ms", 5);
            e.set("observed_time_uncertainty_reason", nullptr);
          });
  variant("observed-null-wrong-reason",
          "a null observed_time_utc is explained by observed_time_unknown and nothing else",
          [](JsonValue& e) { e.set("observed_time_utc", nullptr); });
  variant("observed-known-marked-unknown", "a known observed_time_utc is not described as unknown",
          [](JsonValue& e) { e.set("observed_time_uncertainty_reason", "observed_time_unknown"); });
  variant("observed-zero-uncertainty", "observed_time_uncertainty_ms is never zero",
          [](JsonValue& e) {
            e.set("observed_time_uncertainty_ms", 0);
            e.set("observed_time_uncertainty_reason", nullptr);
          });
  variant("observed-bound-with-reason", "a stated bound carries no reason for its absence",
          [](JsonValue& e) { e.set("observed_time_uncertainty_ms", 5); });
  variant("observed-uncertainty-null-without-reason",
          "a null observed_time_uncertainty_ms needs observed_time_uncertainty_reason",
          [](JsonValue& e) { e.set("observed_time_uncertainty_reason", nullptr); });
  variant("monotonic-without-boot", "monotonic_time_ns needs boot_id",
          [](JsonValue& e) { e.set("boot_id", nullptr); });
  variant("non-canonical-time", "times written by AgentForge use the shortest fraction",
          [](JsonValue& e) { e.set("ingest_time_utc", "2026-01-01T00:00:05.000Z"); });
  variant("uppercase-evidence-id", "evidence IDs are lowercase",
          [](JsonValue& e) { e.set("evidence_id", "evd_01H455VB4PEX5VSKNK084SN02Q"); });
  variant("metadata-not-object", "metadata is an object",
          [](JsonValue& e) { e.set("metadata", "text"); });
}

// ---- Correlation fields and the values a receiver refuses (ADR-0026 section 1A) ---------------

// Everything a source can state about who acted, for which task and on what (FR-EVD-005). The
// event type is synthetic: which real sources state these fields is decided with their contracts.
JsonValue correlated_event() {
  const auto digest = [](std::string_view text) {
    return must(tagged_hash(HashTag::source_record, text), "digest").to_string();
  };
  return JsonValue::object({
      {"schema", "agentforge.synthetic.correlated_step"},
      {"schema_version", "1.0"},
      {"source_kind", "synthetic_fixture"},
      {"collector_id", "synthetic-harness-0001"},
      {"stream_epoch", "1"},
      {"sequence", "1"},
      {"boot_id", "00000000-0000-4000-8000-000000000001"},
      {"monotonic_ns", "2000000000"},
      {"observed_time_utc", "2026-01-01T00:00:02Z"},
      {"actor", JsonValue::object({{"type", "agent"},
                                   {"id", "synthetic-agent-0001"},
                                   {"display_ref", "synthetic-display-0001"}})},
      {"workload", JsonValue::object({{"type", "container"},
                                      {"id", "wl-synthetic-0002"},
                                      {"cgroup_id", "4243"},
                                      {"container_id", "synthetic-container-0001"},
                                      {"pid", 4200},
                                      {"process_start_time", "1900000000"},
                                      {"uid", 0}})},
      {"identity_resolution_method", "authenticated_token"},
      {"session_id", "synthetic-session-0001"},
      {"task_id", "synthetic-task-0001"},
      {"run_id", "synthetic-run-0001"},
      {"step_id", "0"},
      {"attempt_id", "synthetic-attempt-0001"},
      {"tool_call_id", "synthetic-tool-call-0001"},
      {"trace_id", "4bf92f3577b34da6a3ce929d0e0e4736"},
      {"span_id", "00f067aa0ba902b7"},
      {"policy_decision_id", "synthetic-decision-0001"},
      {"approval_id", "synthetic-approval-0001"},
      {"resource_refs",
       JsonValue::object({{"repository", "synthetic/example"},
                          {"commit_sha", "00112233445566778899aabbccddeeff00112233"},
                          {"build_id", "synthetic-build-0001"},
                          {"artifact_digest", digest("golden: an artifact")},
                          {"image_digest", digest("golden: an image")},
                          {"deployment_id", "synthetic-deployment-0001"},
                          {"cloud_account_id", "000000000000"},
                          {"cloud_region", "synthetic-region-1"},
                          {"cloud_request_id", "synthetic-request-0001"}})},
      {"coverage", JsonValue::object({{"hooks", JsonValue::array({"tool_call"})},
                                      {"scope", "synthetic-scope-0001"},
                                      {"degraded", false},
                                      {"unsupported", JsonValue::array({})},
                                      {"drop_count_since_last", "0"}})},
  });
}

constexpr std::array<std::string_view, 15> kCorrelationFields{
    "actor",       "workload",      "identity_resolution_method",
    "session_id",  "task_id",       "run_id",
    "step_id",     "attempt_id",    "tool_call_id",
    "trace_id",    "span_id",       "policy_decision_id",
    "approval_id", "resource_refs", "coverage"};

// The workload a sensor event states, in the envelope's members; what it does not state is null.
JsonValue workload_of(const JsonValue& event) {
  const auto member = [](const JsonValue& object, std::string_view name) {
    const auto* found = object.find(name);
    return found == nullptr ? JsonValue() : *found;
  };
  const auto& process = *event.find("process");
  const auto& workload = *event.find("workload");
  return JsonValue::object({{"type", member(workload, "workload_class")},
                            {"id", member(workload, "id")},
                            {"cgroup_id", member(event, "cgroup_id")},
                            {"container_id", member(workload, "container_id")},
                            {"pid", member(process, "pid")},
                            {"process_start_time", member(process, "start_time_ns")},
                            {"uid", member(process, "uid")}});
}

struct ValueCase {
  std::string name;
  std::string reason;
  std::vector<std::string> path;
  JsonValue value;
  bool raw_capture_authorized;
  bool placeholders_pass;
  bool raw_reference_passes;
};

// The envelope with one member replaced, at the top or inside one nested object.
JsonValue with_member(const JsonValue& envelope, const std::vector<std::string>& path,
                      const JsonValue& value) {
  JsonValue changed = envelope;
  if (path.size() == 1) {
    changed.set(path[0], value);
  } else {
    JsonValue nested = *envelope.find(path[0]);
    nested.set(path[1], value);
    changed.set(path[0], nested);
  }
  return changed;
}

std::vector<ValueCase> value_cases() {
  const std::string zeros(64, '0');
  const std::string empty_suffix(26, '0');
  constexpr std::int64_t kReservedId = 4'294'967'295;
  std::vector<ValueCase> cases;
  const auto refused = [&cases](std::string name, std::string reason, std::vector<std::string> path,
                                JsonValue value) {
    cases.push_back({std::move(name), std::move(reason), std::move(path), std::move(value), false,
                     false, true});
  };
  const auto accepted = [&cases](std::string name, std::string reason,
                                 std::vector<std::string> path, JsonValue value) {
    cases.push_back(
        {std::move(name), std::move(reason), std::move(path), std::move(value), false, true, true});
  };
  refused("ingest-time-unix-zero", "the zero of the Unix clock", {"ingest_time_utc"},
          "1970-01-01T00:00:00Z");
  refused("observed-time-unix-zero", "the zero of the Unix clock", {"observed_time_utc"},
          "1970-01-01T00:00:00Z");
  refused("event-time-unix-zero", "the zero of the Unix clock", {"event_time_utc"},
          "1970-01-01T00:00:00Z");
  refused("observed-time-ntp-zero", "the zero of the NTP clock", {"observed_time_utc"},
          "1900-01-01T00:00:00Z");
  refused("observed-time-filetime-zero", "the zero of the Windows file time", {"observed_time_utc"},
          "1601-01-01T00:00:00Z");
  refused("observed-time-year-one", "the zero value of several date types", {"observed_time_utc"},
          "0001-01-01T00:00:00Z");
  refused("observed-time-maximum", "the last second a date type can hold", {"observed_time_utc"},
          "9999-12-31T23:59:59.9999999Z");
  refused("ingest-time-no-such-date", "the pattern allows a date that does not exist",
          {"ingest_time_utc"}, "2026-02-30T00:00:00Z");
  refused("boot-id-all-zero", "a UUID of zeros", {"boot_id"},
          "00000000-0000-0000-0000-000000000000");
  refused("boot-id-all-f", "a UUID of f", {"boot_id"}, "ffffffff-ffff-ffff-ffff-ffffffffffff");
  refused("evidence-id-empty-suffix", "a TypeID of zeros", {"evidence_id"}, "evd_" + empty_suffix);
  refused("tenant-id-empty-suffix", "a TypeID of zeros", {"tenant_id"}, "tnt_" + empty_suffix);
  refused("batch-ref-empty-suffix", "a TypeID of zeros", {"signed_batch_ref"},
          "bat_" + empty_suffix);
  refused("derived-from-empty-suffix", "a TypeID of zeros", {"derived_from"},
          JsonValue::array({"evd_" + empty_suffix}));
  refused("source-id-unknown", "a word for unknown", {"source_id"}, "unknown");
  refused("source-type-unknown", "a word for unknown", {"source_type"}, "unknown");
  refused("collector-id-none", "a word for unknown", {"collector_id"}, "none");
  refused("collector-version-unknown", "a word for unknown", {"collector_version"}, "unknown");
  refused("collector-digest-zero", "a digest of zeros", {"collector_binary_digest"},
          "sha256:" + zeros);
  refused("session-id-null-word", "a word for unknown", {"session_id"}, "null");
  refused("task-id-nil", "a word for unknown", {"task_id"}, "nil");
  refused("run-id-unknown", "a word for unknown", {"run_id"}, "unknown");
  refused("run-id-unknown-upper-case", "a word for unknown in another case", {"run_id"}, "UNKNOWN");
  refused("run-id-empty-uuid", "a UUID of zeros", {"run_id"},
          "00000000-0000-0000-0000-000000000000");
  refused("step-id-dash", "a dash for unknown", {"step_id"}, "-");
  refused("attempt-id-undefined", "a word for unknown", {"attempt_id"}, "undefined");
  refused("tool-call-id-zeros", "16 zeros and nothing else", {"tool_call_id"},
          std::string(16, '0'));
  refused("decision-id-none", "a word for unknown", {"policy_decision_id"}, "None");
  refused("approval-id-none", "a word for unknown", {"approval_id"}, "none");
  refused("actor-id-unknown", "a word for unknown", {"actor", "id"}, "unknown");
  refused("actor-display-unknown", "a word for unknown", {"actor", "display_ref"}, "unknown");
  refused("workload-type-unknown", "a word for unknown", {"workload", "type"}, "unknown");
  refused("workload-id-unknown", "a word for unknown", {"workload", "id"}, "unknown");
  refused("container-id-none", "a word for unknown", {"workload", "container_id"}, "none");
  refused("pid-reserved", "the process ID that stands for none", {"workload", "pid"}, kReservedId);
  refused("uid-reserved", "the user ID that stands for none", {"workload", "uid"}, kReservedId);
  refused("repository-not-applicable", "a word for unknown", {"resource_refs", "repository"},
          "N/A");
  refused("commit-all-zero", "the commit ID Git uses for no commit",
          {"resource_refs", "commit_sha"}, std::string(40, '0'));
  refused("build-id-unknown", "a word for unknown", {"resource_refs", "build_id"}, "unknown");
  refused("artifact-digest-zero", "a digest of zeros", {"resource_refs", "artifact_digest"},
          "sha256:" + zeros);
  refused("image-digest-zero", "a digest of zeros", {"resource_refs", "image_digest"},
          "sha256:" + zeros);
  refused("deployment-id-unknown", "a word for unknown", {"resource_refs", "deployment_id"},
          "unknown");
  refused("cloud-account-unknown", "a word for unknown", {"resource_refs", "cloud_account_id"},
          "unknown");
  refused("cloud-region-unknown", "a word for unknown", {"resource_refs", "cloud_region"},
          "unknown");
  refused("cloud-request-unknown", "a word for unknown", {"resource_refs", "cloud_request_id"},
          "unknown");
  refused("redaction-policy-unknown", "a word for unknown", {"redaction_policy_version"},
          "unknown");
  refused("transformation-version-unknown", "a word for unknown", {"transformation"},
          JsonValue::object({{"name", "synthetic_transformation"}, {"version", "unknown"}}));
  refused("coverage-scope-unknown", "a word for unknown", {"coverage", "scope"}, "unknown");

  accepted("unchanged", "every field populated with real values", {"run_id"}, "synthetic-run-0001");
  accepted("clock-not-yet-set", "a wrong but running clock is what the source observed",
           {"observed_time_utc"}, "1970-01-01T00:00:07Z");
  accepted("clock-one-nanosecond-after-zero", "only the exact zero is a placeholder",
           {"observed_time_utc"}, "1970-01-01T00:00:00.000000001Z");
  accepted("run-id-contains-the-word", "a word inside a longer identifier", {"run_id"},
           "unknown-worker-7");
  accepted("run-id-zero", "0 can be a number that a source counts from", {"run_id"}, "0");
  accepted("run-id-null", "null is how unknown is stated", {"run_id"}, nullptr);
  accepted("redaction-policy-none", "no redaction policy is a statement of its own",
           {"redaction_policy_version"}, "none");
  accepted("identity-method-unknown", "the contract lists this value",
           {"identity_resolution_method"}, "unknown");
  accepted("actor-type-unknown", "the contract lists this value", {"actor", "type"}, "unknown");
  accepted("clock-source-unknown", "the contract lists this value", {"clock_source"}, "unknown");

  cases.push_back({"raw-reference-without-authorization",
                   "a raw reference needs authorized raw capture (FR-EVD-006)",
                   {"raw_object_ref"},
                   "synthetic-raw-object-0001",
                   false,
                   true,
                   false});
  cases.push_back({"raw-reference-with-authorization",
                   "raw capture is authorized",
                   {"raw_object_ref"},
                   "synthetic-raw-object-0001",
                   true,
                   true,
                   true});
  cases.push_back({"no-raw-reference-although-authorized",
                   "authorization does not require a raw reference",
                   {"raw_object_ref"},
                   nullptr,
                   true,
                   true,
                   true});
  cases.push_back({"raw-reference-placeholder",
                   "authorization does not make a placeholder a reference",
                   {"raw_object_ref"},
                   "unknown",
                   true,
                   false,
                   true});
  return cases;
}

void correlation_vectors(Files& files, const SensorRecords& records) {
  testing::SequentialIdGenerator ids;
  const auto add = [&](const std::string& name, const SourceRecord& record, std::uint64_t number,
                       auto fill) {
    const std::vector<SourceRecord> batch_records{record};
    const auto batch = golden_manifest(batch_records, number, std::nullopt);
    JsonValue envelope = envelope_for(record, must(new_evidence_id(ids), "evidence id"), batch);
    fill(envelope);
    auto items = must(check_envelope_against_record(envelope, record), "correlation check");
    for (const auto& item : must(check_envelope_times(envelope, record), "correlation times")) {
      items.push_back(item);
    }
    for (const auto& item : must(check_envelope_values(envelope), "correlation values")) {
      items.push_back(item);
    }
    if (decide_verdict(items, false) != Verdict::pass) {
      die("correlation self-check " + name);
    }
    files.add("envelope/correlation/" + name + ".envelope.json", sorted_pretty(envelope));
    files.add("envelope/correlation/" + name + ".record.json",
              sorted_pretty(source_record_to_json(record)));
    files.add("envelope/correlation/" + name + ".manifest.json",
              sorted_pretty(signed_manifest_to_json(batch)));
    return envelope;
  };

  const SourceRecord correlated = record_from_sensor(
      correlated_event(), "synthetic.correlated_step", std::nullopt, "golden/correlated");
  const JsonValue base = add("all-fields", correlated, 311, [&](JsonValue& envelope) {
    for (const auto field : kCorrelationFields) {
      envelope.set(std::string(field), *correlated.event.find(field));
    }
  });
  // A sensor event states the workload and how it was resolved, and none of the other fields.
  add("workload-only", records.process, 312, [&](JsonValue& envelope) {
    envelope.set("workload", workload_of(records.process.event));
    envelope.set("identity_resolution_method",
                 *records.process.event.find("workload")->find("resolution_method"));
  });

  std::vector<JsonValue> cases;
  for (const auto& value_case : value_cases()) {
    const auto envelope = with_member(base, value_case.path, value_case.value);
    const auto items = must(
        check_envelope_values(envelope, EnvelopeValuePolicy{value_case.raw_capture_authorized}),
        "value case " + value_case.name);
    const auto passes = [&items](std::string_view check) {
      const auto found = std::ranges::find(items, check, &VerificationItem::check);
      return found != items.end() && found->status == VerificationStatus::verified;
    };
    if (passes("placeholders") != value_case.placeholders_pass ||
        passes("raw_reference") != value_case.raw_reference_passes) {
      die("value case self-check " + value_case.name);
    }
    std::vector<JsonValue> path;
    path.reserve(value_case.path.size());
    for (const auto& part : value_case.path) {
      path.emplace_back(part);
    }
    cases.push_back(JsonValue::object(
        {{"name", value_case.name},
         {"reason", value_case.reason},
         {"path", JsonValue(std::move(path))},
         {"value", value_case.value},
         {"raw_capture_authorized", value_case.raw_capture_authorized},
         {"placeholders", value_case.placeholders_pass ? "verified" : "failed"},
         {"raw_reference", value_case.raw_reference_passes ? "verified" : "failed"}}));
  }
  files.add("envelope/value-cases.json",
            sorted_pretty(JsonValue::object(
                {{"vector_version", "1"},
                 {"base", "envelope/correlation/all-fields.envelope.json"},
                 {"note",
                  "Each case replaces one member of the base envelope. Schema 1.0 accepts most of "
                  "these values; check_envelope_values decides (ADR-0026 section 1A)."},
                 {"cases", JsonValue(std::move(cases))}})));
}

// ---- Fuzz corpus ------------------------------------------------------------------------------

void corpus_files(Files& corpus, const std::vector<std::string>& json_inputs,
                  const std::vector<std::string>& proof_inputs, const Files& fixtures) {
  std::size_t index = 0;
  for (const auto& [path, bytes] : fixtures.all()) {
    if (path.starts_with("canonical/") &&
        (path.ends_with(".input.json") || path.ends_with(".canonical"))) {
      corpus.add("json/fixture-" + std::to_string(index++), bytes);
    }
  }
  for (const auto& input : json_inputs) {
    corpus.add("json/negative-" + std::to_string(index++), input);
  }
  for (std::size_t proof = 0; proof < proof_inputs.size(); ++proof) {
    corpus.add("merkle_proof/proof-" + std::to_string(proof), proof_inputs[proof]);
  }
  corpus.add("merkle_proof/empty-path",
             R"({"leaf_index":"0","path":[],"proof_version":"1","tree_size":"1"})");
  corpus.add("merkle_proof/wrong-version",
             R"({"leaf_index":"0","path":[],"proof_version":"2","tree_size":"1"})");
}

// ---- Write and check --------------------------------------------------------------------------

// Writes every file; 2 when one cannot be written.
int write_files(const fs::path& root, const Files& files) {
  for (const auto& [path, bytes] : files.all()) {
    const fs::path target = root / path;
    fs::create_directories(target.parent_path());
    std::ofstream out(target, std::ios::binary | std::ios::trunc);
    out << bytes;
    if (!out) {
      std::cerr << "evidence_vectors: cannot write " << target << '\n';
      return 2;
    }
  }
  return 0;
}

// 1 when a file is missing or differs.
int check_files(const fs::path& root, const Files& files) {
  int drift = 0;
  for (const auto& [path, bytes] : files.all()) {
    const fs::path target = root / path;
    std::error_code error;
    if (!fs::is_regular_file(target, error)) {
      std::cerr << "missing: " << path << '\n';
      drift = 1;
    } else if (read_file(target) != bytes) {
      std::cerr << "differs: " << path << '\n';
      drift = 1;
    }
  }
  return drift;
}

// Files under root that the generator does not produce: removed when writing, reported (1) when
// checking. The hand-written attribute files and README are kept.
int sweep_unexpected(bool write, const fs::path& root, const Files& files) {
  std::set<std::string> expected;
  for (const auto& [path, bytes] : files.all()) {
    expected.insert(path);
  }
  int drift = 0;
  std::error_code error;
  if (!fs::is_directory(root, error)) {
    return drift;
  }
  for (const auto& entry : fs::recursive_directory_iterator(root)) {
    if (!entry.is_regular_file()) {
      continue;
    }
    const std::string relative = fs::relative(entry.path(), root).generic_string();
    if (relative == ".gitattributes" || relative == ".editorconfig" || relative == "README.md" ||
        expected.contains(relative)) {
      continue;
    }
    if (write) {
      fs::remove(entry.path());
    } else {
      std::cerr << "unexpected: " << relative << '\n';
      drift = 1;
    }
  }
  return drift;
}

int write_or_check(bool write, const fs::path& root, const Files& files) {
  const int status = write ? write_files(root, files) : check_files(root, files);
  if (status == 2) {
    return status;
  }
  const int unexpected = sweep_unexpected(write, root, files);
  return status != 0 ? status : unexpected;
}

}  // namespace

int run(int argc, char** argv) {
  const std::vector<std::string> args(
      argv + 1, argv + argc);  // NOLINT(cppcoreguidelines-pro-bounds-pointer-arithmetic)
  if (args.size() != 3 || (args[0] != "--write" && args[0] != "--check")) {
    std::cerr << "usage: evidence_vectors --write|--check <contracts-dir> <corpus-dir>\n";
    return 2;
  }
  const bool write = args[0] == "--write";
  const fs::path contracts(args[1]);
  const fs::path corpus_root(args[2]);

  Files fixtures;
  std::vector<std::string> json_corpus;
  std::vector<std::string> proof_corpus;
  const SensorRecords records = sensor_records(contracts);
  canonical_vectors(fixtures, records);
  negative_vectors(fixtures, json_corpus);
  merkle_vectors(fixtures, proof_corpus);
  signing_vectors(fixtures, records);
  chain_vectors(fixtures);
  stream_vectors(fixtures);
  checkpoint_vectors(fixtures);
  report_order_vector(fixtures);
  policy_vectors(fixtures);
  envelope_vectors(fixtures, records);
  correlation_vectors(fixtures, records);
  Files corpus;
  corpus_files(corpus, json_corpus, proof_corpus, fixtures);

  const int fixture_status = write_or_check(write, contracts / "fixtures" / "evidence", fixtures);
  const int corpus_status = write_or_check(write, corpus_root, corpus);
  if (fixture_status == 2 || corpus_status == 2) {
    return 2;
  }
  if (fixture_status != 0 || corpus_status != 0) {
    std::cerr << "evidence_vectors: generated files differ from the checked-in ones; run --write "
                 "and review\n";
    return 1;
  }
  std::cout << "evidence_vectors: " << fixtures.all().size() << " fixture files and "
            << corpus.all().size() << " corpus files " << (write ? "written" : "match") << '\n';
  return 0;
}

int main(int argc, char** argv) {
  try {
    return run(argc, argv);
  } catch (const std::exception& error) {
    std::cerr << "evidence_vectors: " << error.what() << '\n';
  } catch (...) {
    std::cerr << "evidence_vectors: unknown exception\n";
  }
  return 2;
}
