// Parser regression tests on records a real kernel wrote (DEC-1C-06, DEC-1C-16, DEC-1C-23).
//
// tests/data/live-kernel/ holds the raw captures of the two Phase 1C file-net lab runs at
// d85dfbe (agentforge-lab, aarch64, 6.8.0-155-generic), copied byte for byte from the lab and
// reviewed before they were committed: synthetic workload only, paths below the run's synthetic
// root only, no marker bytes. The tests pin three things:
//   - every record still parses, with the fields the golden dump records;
//   - the mock encoder that writes every synthetic fixture reproduces the kernel's bytes exactly;
//   - the captures span every record type the file and network programs emit.
// Set AGENTFORGE_UPDATE_GOLDEN=1 to rewrite a golden dump; review the diff like code.

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <set>
#include <sstream>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/kernel_names.hpp"
#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "lab_tools.hpp"
#include "sensor_harness.hpp"

namespace agentforge::sensor::lab {
namespace {

constexpr std::array<std::string_view, 2> kCaptures{
    "20261208T092409Z-file-net",
    "20261208T100202Z-file-net",
};

std::filesystem::path data_dir() {
  return std::filesystem::path(AGENTFORGE_SENSOR_DIR) / "tests" / "data" / "live-kernel";
}

std::string read_file(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

std::vector<std::vector<std::byte>> load(std::string_view run) {
  const std::string text = read_file(data_dir() / (std::string{run} + ".raw-capture.ndjson"));
  auto records = parse_raw_capture(text);
  EXPECT_TRUE(records.has_value()) << run;
  return records.has_value() ? std::move(records.value()) : std::vector<std::vector<std::byte>>{};
}

std::string hex(std::span<const std::uint8_t> bytes) {
  constexpr std::string_view kDigits = "0123456789abcdef";
  std::string text;
  for (const std::uint8_t byte : bytes) {
    text += kDigits[byte >> 4U];
    text += kDigits[byte & 0x0fU];
  }
  return text;
}

void dump_path(std::ostringstream& out, std::string_view key, const wire::ParsedPath& path) {
  out << ' ' << key << "=\"" << path.text.view() << "\"";
  if (path.truncated) {
    out << " " << key << "_truncated";
  }
  if (path.read_failed) {
    out << " " << key << "_read_failed";
  }
}

void dump_file(std::ostringstream& out, const wire::ParsedFile& file) {
  out << " dirfd=" << file.dirfd;
  dump_path(out, "path", file.path);
  if (file.operation == wire::FileOperation::rename) {
    out << " new_dirfd=" << file.new_dirfd;
    dump_path(out, "new_path", file.new_path);
  }
  out << " flags=" << file.flags << " mode=" << file.mode << " result=" << file.result
      << " abi=" << abi_name(file.abi);
  if (file.how_read_failed) {
    out << " how_read_failed";
  }
}

void dump_network(std::ostringstream& out, const wire::ParsedNetwork& network) {
  out << " family=" << static_cast<int>(network.family) << " src=" << hex(network.src_addr) << ':'
      << network.src_port << " dst=" << hex(network.dst_addr) << ':' << network.dst_port
      << " state=" << tcp_state_name(network.old_state) << "->" << tcp_state_name(network.new_state)
      << " attribution=" << attribution_name(network.attribution)
      << " socket_cookie=" << network.socket_cookie;
}

/// The record's kind: process_exec, process_exit, or the file or network operation.
std::string kind(const wire::ParsedEvent& event) {
  if (const auto* file = std::get_if<wire::ParsedFile>(&event.detail)) {
    return "file_" + std::string{wire::to_string(file->operation)};
  }
  if (const auto* network = std::get_if<wire::ParsedNetwork>(&event.detail)) {
    return std::string{wire::to_string(network->operation)};
  }
  return std::string{to_string(event.type)};
}

/// One line per record with every parsed field, in record order.
std::string dump(const std::vector<std::vector<std::byte>>& records) {
  std::ostringstream out;
  for (const auto& bytes : records) {
    const auto parsed = wire::parse_raw_event(bytes);
    if (!parsed.has_value()) {
      out << "rejected size=" << bytes.size() << "\n";
      continue;
    }
    const wire::ParsedEvent& event = parsed.value();
    out << kind(event) << " size=" << bytes.size() << " cpu=" << event.cpu
        << " kernel_seq=" << event.kernel_seq << " monotonic_ns=" << event.monotonic_ns
        << " flags=" << event.flags << " pid=" << event.pid << " tid=" << event.tid
        << " ppid=" << event.ppid << " uid=" << event.uid << " gid=" << event.gid
        << " start_ns=" << event.start_time_ns << " parent_start_ns=" << event.parent_start_time_ns
        << " cgroup=" << event.cgroup_id << " comm=" << event.comm.view();
    if (event.exit_code.has_value()) {
      out << " exit_code=" << *event.exit_code;
    }
    if (!event.filename.view().empty()) {
      out << " filename=present";  // never expected: the capture refuses exec filenames
    }
    if (const auto* file = std::get_if<wire::ParsedFile>(&event.detail)) {
      dump_file(out, *file);
    } else if (const auto* network = std::get_if<wire::ParsedNetwork>(&event.detail)) {
      dump_network(out, *network);
    }
    out << "\n";
  }
  return out.str();
}

TEST(LiveKernelRecords, EveryCapturedRecordParses) {
  for (const auto run : kCaptures) {
    const auto records = load(run);
    EXPECT_EQ(records.size(), 25U) << run;
    for (std::size_t index = 0; index < records.size(); ++index) {
      const auto parsed = wire::parse_raw_event(records[index]);
      EXPECT_TRUE(parsed.has_value()) << run << " record " << index;
    }
  }
}

TEST(LiveKernelRecords, ParsedFieldsMatchTheGoldenDump) {
  for (const auto run : kCaptures) {
    const std::string output = dump(load(run));
    const auto golden = data_dir() / (std::string{run} + ".parsed.txt");
    static_cast<void>(test::update_golden(golden, output));
    EXPECT_EQ(output, read_file(golden)) << run;
  }
}

// The encoder writes every synthetic fixture and the fuzz corpus. A record that re-encodes to the
// kernel's exact bytes shows that the encoder, the parser and the kernel programs agree on the
// layout, including padding and the bytes after a path's terminator.
TEST(LiveKernelRecords, EncoderReproducesTheKernelBytes) {
  for (const auto run : kCaptures) {
    const auto records = load(run);
    for (std::size_t index = 0; index < records.size(); ++index) {
      const auto parsed = wire::parse_raw_event(records[index]);
      ASSERT_TRUE(parsed.has_value()) << run << " record " << index;
      const auto encoded = mock::encode(parsed.value());
      const auto view = encoded.view();
      EXPECT_TRUE(std::ranges::equal(view, records[index])) << run << " record " << index;
    }
  }
}

TEST(LiveKernelRecords, CapturesSpanEveryFileAndNetworkRecordType) {
  for (const auto run : kCaptures) {
    std::set<std::string> kinds;
    std::set<std::uint8_t> families;
    for (const auto& bytes : load(run)) {
      const auto parsed = wire::parse_raw_event(bytes);
      ASSERT_TRUE(parsed.has_value());
      kinds.insert(kind(parsed.value()));
      if (const auto* network = std::get_if<wire::ParsedNetwork>(&parsed.value().detail)) {
        families.insert(network->family);
      }
    }
    for (const std::string_view wanted : {"process_exec", "file_open", "file_unlink", "file_rename",
                                          "tcp_connect", "tcp_established", "tcp_close"}) {
      EXPECT_TRUE(kinds.contains(std::string{wanted})) << run << " " << wanted;
    }
    EXPECT_TRUE(families.contains(AF_RAW_FAMILY_IPV4)) << run;
    EXPECT_TRUE(families.contains(AF_RAW_FAMILY_IPV6)) << run;
  }
}

// The privacy review of the fixtures, repeated on every build: no exec filename, and every path is
// empty or below the run's synthetic root.
TEST(LiveKernelRecords, FixturesHoldOnlySyntheticPaths) {
  constexpr std::string_view kPrefix = "/run/user/1000/af-lab-";
  for (const auto run : kCaptures) {
    for (const auto& bytes : load(run)) {
      const auto parsed = wire::parse_raw_event(bytes);
      ASSERT_TRUE(parsed.has_value());
      EXPECT_TRUE(parsed.value().filename.view().empty()) << run;
      if (const auto* file = std::get_if<wire::ParsedFile>(&parsed.value().detail)) {
        for (const auto* path : {&file->path, &file->new_path}) {
          const std::string_view text = path->text.view();
          const bool synthetic = text.empty() || (text.starts_with(kPrefix) &&
                                                  text.find("/root") != std::string_view::npos);
          EXPECT_TRUE(synthetic) << run << ": " << text;
        }
      }
    }
  }
}

}  // namespace
}  // namespace agentforge::sensor::lab
