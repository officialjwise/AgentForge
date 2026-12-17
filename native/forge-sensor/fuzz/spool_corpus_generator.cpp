// Generates the seed corpus of fuzz_spool_segment (fuzz/corpus-spool/segment/). Every seed is
// built with the spool's own encoder (encode_segment_header, seal_record), never hand-edited
// bytes, like the other seeds (DEC-1A-14). Kept apart from forge_sensor_corpus_generator and its
// corpus/ directory so the spool library stays an optional dependency of the fuzz targets.
//
//   forge_sensor_spool_corpus_generator --write <corpus-dir>   (re)write every seed file
//   forge_sensor_spool_corpus_generator --check <corpus-dir>   exit 1 if any file differs or is
//   extra

#include <array>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <set>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include "agentforge/sensor/spool/format.hpp"
#include "spool_seed.hpp"

namespace {

namespace spool = agentforge::sensor::spool;
using Corpus = std::map<std::string, spool::Bytes>;  // relative path -> bytes

spool::SegmentHeader header(bool encrypted, std::uint32_t segment_id = 1) {
  static const spool::SpoolKey key(spool::fuzzing::fixed_key_bytes());
  spool::SegmentHeader header;
  header.encrypted = encrypted;
  header.segment_id = segment_id;
  header.stream_epoch = 1;
  header.key_id = encrypted ? key.key_id() : std::array<std::uint8_t, spool::kKeyIdBytes>{};
  if (encrypted) {
    // Fixed, so the seeds are reproducible; the spool itself draws a random salt per segment.
    for (std::size_t index = 0; index < header.salt.size(); ++index) {
      header.salt[index] = static_cast<std::uint8_t>(0x5AU ^ index);
    }
  }
  header.collector_id = spool::fuzzing::kCollectorId;
  return header;
}

spool::RecordMeta batch(std::uint8_t number) {
  spool::RecordMeta meta;
  meta.kind = spool::RecordKind::batch;
  meta.id.bytes.fill(number);
  meta.stream_epoch = 1;
  meta.first_sequence = std::uint64_t{number} * 10;
  meta.last_sequence = meta.first_sequence + 9;
  meta.event_count = 10;
  meta.created_monotonic_ns = 1'000'000'000 + number;
  return meta;
}

spool::RecordMeta marker(std::uint8_t number) {
  spool::RecordMeta meta = batch(number);
  meta.kind = spool::RecordKind::loss_marker;
  meta.reason = spool::LossReason::spool_budget;
  meta.dropped_batches = 2;
  meta.event_count = 20;
  meta.last_sequence = meta.first_sequence + 19;
  return meta;
}

struct Record {
  std::uint64_t index;
  spool::RecordMeta meta;
  spool::Bytes payload;
};

spool::Bytes segment(const spool::SegmentHeader& head, const std::vector<Record>& records) {
  static const spool::SpoolKey key(spool::fuzzing::fixed_key_bytes());
  spool::Bytes bytes = spool::encode_segment_header(head);
  const spool::Bytes header_bytes = bytes;
  for (const auto& record : records) {
    auto sealed =
        spool::seal_record(header_bytes, head, &key, record.index, record.meta, record.payload);
    if (!sealed) {
      throw std::runtime_error("seal failed: " + sealed.error().message);
    }
    bytes.insert(bytes.end(), sealed.value().begin(), sealed.value().end());
  }
  return bytes;
}

std::vector<Record> three_records() {
  return {{0, batch(1), spool::Bytes{'p', 'a', 'y', 'l', 'o', 'a', 'd', '-', '1'}},
          {1, batch(2), spool::Bytes(40, 0x5A)},
          {2, marker(3), {}}};
}

Corpus generate() {
  Corpus corpus;
  const auto put = [&corpus](const std::string& name, spool::Bytes bytes) {
    corpus.emplace("segment/" + name, std::move(bytes));
  };
  const spool::Bytes plain = segment(header(false), three_records());
  put("valid-plain.bin", plain);
  put("valid-encrypted.bin", segment(header(true), three_records()));
  put("header-only.bin", segment(header(false), {}));
  put("empty.bin", {});

  spool::Bytes torn = plain;
  torn.resize(torn.size() - 5);
  put("torn-final-record.bin", torn);

  spool::Bytes corrupt = plain;
  const std::size_t second = spool::encode_segment_header(header(false)).size() +
                             spool::record_frame_bytes(three_records()[0].payload.size(), false);
  for (std::size_t offset = 0; offset < 4; ++offset) {
    corrupt[second + offset] = 0xFF;
  }
  put("corrupt-length.bin", corrupt);

  spool::Bytes flipped = plain;
  flipped.back() ^= 0x01U;
  put("flipped-checksum.bin", flipped);

  auto gap = three_records();
  gap[1].index = 5;
  gap[2].index = 6;
  put("index-gap.bin", segment(header(false), gap));

  auto duplicate = three_records();
  duplicate[1].meta.id = duplicate[0].meta.id;
  put("duplicate-id.bin", segment(header(false), duplicate));

  auto backwards = three_records();
  backwards[2].index = 1;
  put("index-repeated.bin", segment(header(false), backwards));

  spool::Bytes magic = plain;
  magic[0] ^= 0x01U;
  put("bad-magic.bin", magic);

  auto newer_header = header(false);
  newer_header.major = spool::kSegmentMajor + 1;
  put("newer-major.bin", segment(newer_header, {}));

  // Segment format 1.0, which has no stream nonce (DC-SEN-034): refused, never read.
  auto older_header = header(false);
  older_header.major = spool::kSegmentMajor - 1;
  put("older-major.bin", segment(older_header, three_records()));

  auto other = header(false);
  other.collector_id = "other-collector";
  put("other-collector.bin", segment(other, three_records()));

  put("wrong-segment-id.bin", segment(header(false, 2), three_records()));
  return corpus;
}

spool::Bytes read_file(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  const std::string text{std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
  return {text.begin(), text.end()};
}

int write_corpus(const std::filesystem::path& root, const Corpus& corpus) {
  for (const auto& [relative, bytes] : corpus) {
    const auto path = root / relative;
    std::filesystem::create_directories(path.parent_path());
    std::ofstream output(path, std::ios::binary | std::ios::trunc);
    const std::string text(bytes.begin(), bytes.end());
    output.write(text.data(), static_cast<std::streamsize>(text.size()));
    if (!output) {
      std::cerr << "cannot write " << path << '\n';
      return 1;
    }
  }
  std::cout << "wrote " << corpus.size() << " spool corpus files\n";
  return 0;
}

int check_corpus(const std::filesystem::path& root, const Corpus& corpus) {
  int status = 0;
  std::set<std::string> present;
  std::error_code error;
  for (const auto& entry : std::filesystem::recursive_directory_iterator(root, error)) {
    if (entry.is_regular_file()) {
      present.insert(std::filesystem::relative(entry.path(), root).generic_string());
    }
  }
  for (const auto& [relative, bytes] : corpus) {
    if (!present.contains(relative)) {
      std::cerr << "missing: " << relative << '\n';
      status = 1;
    } else if (read_file(root / relative) != bytes) {
      std::cerr << "differs from the generator: " << relative << '\n';
      status = 1;
    }
    present.erase(relative);
  }
  for (const auto& extra : present) {
    std::cerr << "not produced by the generator: " << extra << '\n';
    status = 1;
  }
  if (status == 0) {
    std::cout << "spool corpus matches the generator (" << corpus.size() << " files)\n";
  } else {
    std::cerr << "regenerate with: forge_sensor_spool_corpus_generator --write " << root << '\n';
  }
  return status;
}

int run(std::span<char*> arguments) {
  if (arguments.size() != 3) {
    std::cerr << "usage: forge_sensor_spool_corpus_generator (--write|--check) <corpus-dir>\n";
    return 2;
  }
  const std::string_view mode = arguments[1];
  const std::filesystem::path root = arguments[2];
  const Corpus corpus = generate();
  if (mode == "--write") {
    return write_corpus(root, corpus);
  }
  if (mode == "--check") {
    return check_corpus(root, corpus);
  }
  std::cerr << "unknown mode\n";
  return 2;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    return run(std::span<char*>(argv, static_cast<std::size_t>(argc)));
  } catch (const std::exception& error) {
    std::cerr << "spool corpus generator failed: " << error.what() << '\n';
    return 1;
  } catch (...) {
    return 1;
  }
}
