#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <span>
#include <string>
#include <variant>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/mock/wire_encoder.hpp"
#include "agentforge/sensor/wire/parser.hpp"
#include "agentforge/sensor/wire/raw_event_v1.h"
#include "sensor_harness.hpp"

// Sizes and offsets as the C compiler sees them (tests/unit/wire_layout_c.c).
extern "C" {
extern const size_t af_c_header_size;
extern const size_t af_c_exec_size;
extern const size_t af_c_exit_size;
extern const size_t af_c_exec_cgroup_offset;
extern const size_t af_c_exec_comm_offset;
extern const size_t af_c_exec_filename_len_offset;
extern const size_t af_c_exec_filename_offset;
extern const size_t af_c_exit_exit_code_offset;
extern const size_t af_c_exit_comm_offset;
extern const size_t af_c_header_flags_offset;
extern const size_t af_c_file_path_size;
extern const size_t af_c_file_rename_size;
extern const size_t af_c_tcp_state_size;
extern const size_t af_c_file_path_dirfd_offset;
extern const size_t af_c_file_path_flags_offset;
extern const size_t af_c_file_path_path_len_offset;
extern const size_t af_c_file_path_abi_offset;
extern const size_t af_c_file_path_path_offset;
extern const size_t af_c_file_rename_result_offset;
extern const size_t af_c_file_rename_new_path_len_offset;
extern const size_t af_c_file_rename_new_path_offset;
extern const size_t af_c_tcp_src_addr_offset;
extern const size_t af_c_tcp_dst_port_offset;
extern const size_t af_c_tcp_attribution_offset;
extern const size_t af_c_tcp_socket_cookie_offset;
}

namespace agentforge::sensor::wire {
namespace {

using test::sample_exec;
using test::sample_exit;
using test::sample_file_open;
using test::sample_file_rename;
using test::sample_file_unlink;
using test::sample_tcp_close;
using test::sample_tcp_connect;
using test::sample_tcp_established;

std::vector<std::byte> bytes_of(const ParsedEvent& event) {
  const RawRecord record = mock::encode(event);
  const auto view = record.view();
  return {view.begin(), view.end()};
}

template <typename T>
void put(std::vector<std::byte>& bytes, std::size_t offset, T value) {
  ASSERT_LE(offset + sizeof(T), bytes.size());
  std::memcpy(&bytes[offset], &value, sizeof(T));
}

ParseErrorCode rejection(const std::vector<std::byte>& bytes) {
  const auto result = parse_raw_event(bytes);
  EXPECT_FALSE(result.has_value());
  return result.has_value() ? ParseErrorCode::truncated_header : result.error();
}

TEST(WireLayout, CAndCppAgree) {
  EXPECT_EQ(af_c_header_size, sizeof(af_raw_header));
  EXPECT_EQ(af_c_exec_size, sizeof(af_raw_process_exec));
  EXPECT_EQ(af_c_exit_size, sizeof(af_raw_process_exit));
  EXPECT_EQ(af_c_exec_cgroup_offset, offsetof(af_raw_process_exec, cgroup_id));
  EXPECT_EQ(af_c_exec_comm_offset, offsetof(af_raw_process_exec, comm));
  EXPECT_EQ(af_c_exec_filename_len_offset, offsetof(af_raw_process_exec, filename_len));
  EXPECT_EQ(af_c_exec_filename_offset, offsetof(af_raw_process_exec, filename));
  EXPECT_EQ(af_c_exit_exit_code_offset, offsetof(af_raw_process_exit, exit_code));
  EXPECT_EQ(af_c_exit_comm_offset, offsetof(af_raw_process_exit, comm));
  EXPECT_EQ(af_c_header_flags_offset, offsetof(af_raw_header, flags));
  EXPECT_EQ(kHeaderBytes, 32U);
  EXPECT_EQ(kExecRecordBytes, 360U);
  EXPECT_EQ(kExitRecordBytes, 96U);
  EXPECT_LE(kExecRecordBytes, kMaxRecordBytes);
}

TEST(WireParser, ExecRoundTrips) {
  const ParsedEvent original = sample_exec();
  const auto parsed = parse_raw_event(bytes_of(original));
  ASSERT_TRUE(parsed.has_value()) << to_string(parsed.error());
  EXPECT_EQ(parsed.value(), original);
  EXPECT_EQ(parsed.value().filename.view(), "/opt/synthetic/bin/syn-shell");
  EXPECT_FALSE(parsed.value().exit_code.has_value());
}

TEST(WireParser, ExitRoundTripsIncludingNegativeExitCode) {
  ParsedEvent original = sample_exit();
  original.exit_code = -9;
  const auto parsed = parse_raw_event(bytes_of(original));
  ASSERT_TRUE(parsed.has_value()) << to_string(parsed.error());
  EXPECT_EQ(parsed.value(), original);
  EXPECT_EQ(parsed.value().exit_code, -9);
}

TEST(WireParser, BoundaryTextLengths) {
  ParsedEvent event = sample_exec();
  event.comm = *decltype(event.comm)::from("fifteen-bytes-x");  // 15 bytes, the maximum
  event.filename = *decltype(event.filename)::from(std::string(255, 'f'));
  const auto full = parse_raw_event(bytes_of(event));
  ASSERT_TRUE(full.has_value()) << to_string(full.error());
  EXPECT_EQ(full.value().comm.size(), 15U);
  EXPECT_EQ(full.value().filename.size(), 255U);

  event.comm = {};
  event.filename = {};
  const auto empty = parse_raw_event(bytes_of(event));
  ASSERT_TRUE(empty.has_value()) << to_string(empty.error());
  EXPECT_TRUE(empty.value().comm.empty());
  EXPECT_TRUE(empty.value().filename.empty());
}

TEST(WireParser, FilenameTruncatedFlag) {
  ParsedEvent event = sample_exec();
  event.filename_truncated = true;
  const auto parsed = parse_raw_event(bytes_of(event));
  ASSERT_TRUE(parsed.has_value());
  EXPECT_TRUE(parsed.value().filename_truncated);
  EXPECT_EQ(parsed.value().flags, AF_RAW_FLAG_FILENAME_TRUNCATED);
}

TEST(WireParser, TrailingBufferBytesAreIgnored) {
  auto bytes = bytes_of(sample_exit());
  bytes.resize(bytes.size() + 40, std::byte{0xEE});
  EXPECT_TRUE(parse_raw_event(bytes).has_value());
}

TEST(WireParser, RejectsTruncatedHeader) {
  const auto bytes = bytes_of(sample_exec());
  for (std::size_t size = 0; size < kHeaderBytes; ++size) {
    const auto result = parse_raw_event(std::span(bytes).first(size));
    ASSERT_FALSE(result.has_value());
    EXPECT_EQ(result.error(), ParseErrorCode::truncated_header) << size;
  }
}

TEST(WireParser, RejectsHeaderFieldErrors) {
  const auto valid = bytes_of(sample_exec());
  auto bytes = valid;
  put<std::uint16_t>(bytes, 0, 0x1234);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::bad_magic);

  bytes = valid;
  put<std::uint8_t>(bytes, 2, 2);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::unsupported_version);
  put<std::uint8_t>(bytes, 2, 0);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::unsupported_version);

  bytes = valid;
  put<std::uint32_t>(bytes, 4, 31);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::size_too_small);

  bytes = valid;
  put<std::uint32_t>(bytes, 4, 1025);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::size_too_large);
  put<std::uint32_t>(bytes, 4, 0xFFFFFFFFU);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::size_too_large);

  bytes = valid;
  bytes.resize(kExecRecordBytes - 1);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::size_exceeds_buffer);
}

TEST(WireParser, RejectsTypeErrors) {
  const auto valid = bytes_of(sample_exec());
  auto bytes = valid;
  for (const std::uint8_t type :
       {std::uint8_t{0}, std::uint8_t{3}, std::uint8_t{15}, std::uint8_t{48}, std::uint8_t{254}}) {
    put<std::uint8_t>(bytes, 3, type);
    EXPECT_EQ(rejection(bytes), ParseErrorCode::unknown_type) << int{type};
  }
  // Codes of the file and network ranges that version 1 does not define, among them the
  // tcp_accept (35) and udp_connect (36) codes that nothing emits, and the test code.
  for (const std::uint8_t type : {std::uint8_t{19}, std::uint8_t{31}, std::uint8_t{35},
                                  std::uint8_t{36}, std::uint8_t{47}, std::uint8_t{255}}) {
    put<std::uint8_t>(bytes, 3, type);
    EXPECT_EQ(rejection(bytes), ParseErrorCode::reserved_type) << int{type};
  }
  // A defined file or network type on a record of another size. (The open and unlink record
  // has the size of the exec record, so those two codes are told apart by content, below.)
  for (const std::uint8_t type :
       {std::uint8_t{18}, std::uint8_t{32}, std::uint8_t{33}, std::uint8_t{34}}) {
    put<std::uint8_t>(bytes, 3, type);
    EXPECT_EQ(rejection(bytes), ParseErrorCode::size_mismatch) << int{type};
  }
  // An exec record relabelled as a file record is rejected by the file record's own checks.
  for (const std::uint8_t type : {std::uint8_t{16}, std::uint8_t{17}}) {
    put<std::uint8_t>(bytes, 3, type);
    EXPECT_FALSE(parse_raw_event(bytes).has_value()) << int{type};
  }
  // An exec header with the exit size, and an exit header on an exec-sized record.
  bytes = valid;
  put<std::uint32_t>(bytes, 4, static_cast<std::uint32_t>(kExitRecordBytes));
  EXPECT_EQ(rejection(bytes), ParseErrorCode::size_mismatch);
  bytes = valid;
  put<std::uint8_t>(bytes, 3, AF_RAW_TYPE_PROCESS_EXIT);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::size_mismatch);
}

TEST(WireParser, RejectsUnknownFlags) {
  auto exec = bytes_of(sample_exec());
  put<std::uint32_t>(exec, offsetof(af_raw_header, flags), 0x2);
  EXPECT_EQ(rejection(exec), ParseErrorCode::unknown_flags);
  auto exit = bytes_of(sample_exit());
  put<std::uint32_t>(exit, offsetof(af_raw_header, flags), AF_RAW_FLAG_FILENAME_TRUNCATED);
  EXPECT_EQ(rejection(exit), ParseErrorCode::unknown_flags);
}

TEST(WireParser, RejectsNonZeroPadding) {
  auto exec = bytes_of(sample_exec());
  put<std::uint32_t>(exec, offsetof(af_raw_process_exec, reserved0), 1);
  EXPECT_EQ(rejection(exec), ParseErrorCode::nonzero_padding);
  exec = bytes_of(sample_exec());
  put<std::uint8_t>(exec, offsetof(af_raw_process_exec, reserved1) + 5, 1);
  EXPECT_EQ(rejection(exec), ParseErrorCode::nonzero_padding);
  auto exit = bytes_of(sample_exit());
  put<std::uint32_t>(exit, offsetof(af_raw_process_exit, reserved0), 1);
  EXPECT_EQ(rejection(exit), ParseErrorCode::nonzero_padding);
}

TEST(WireParser, RejectsUnterminatedText) {
  for (auto bytes : {bytes_of(sample_exec()), bytes_of(sample_exit())}) {
    const std::size_t comm = bytes.size() == kExecRecordBytes ? offsetof(af_raw_process_exec, comm)
                                                              : offsetof(af_raw_process_exit, comm);
    for (std::size_t offset = 0; offset < AF_RAW_COMM_BYTES; ++offset) {
      bytes[comm + offset] = std::byte{'A'};
    }
    EXPECT_EQ(rejection(bytes), ParseErrorCode::unterminated_comm);
  }

  auto bytes = bytes_of(sample_exec());
  put<std::uint16_t>(bytes, offsetof(af_raw_process_exec, filename_len), 256);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::filename_length_out_of_range);
  put<std::uint16_t>(bytes, offsetof(af_raw_process_exec, filename_len), 0xFFFF);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::filename_length_out_of_range);

  // The declared length must match the NUL position exactly.
  bytes = bytes_of(sample_exec());
  put<std::uint16_t>(bytes, offsetof(af_raw_process_exec, filename_len), 4);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::unterminated_filename);
  bytes = bytes_of(sample_exec());
  for (std::size_t offset = 0; offset < AF_RAW_FILENAME_BYTES; ++offset) {
    bytes[offsetof(af_raw_process_exec, filename) + offset] = std::byte{'f'};
  }
  put<std::uint16_t>(bytes, offsetof(af_raw_process_exec, filename_len), 255);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::unterminated_filename);
}

TEST(WireParser, EveryErrorCodeHasAName) {
  for (std::size_t index = 0; index < kParseErrorCodeNames.size(); ++index) {
    EXPECT_EQ(to_string(static_cast<ParseErrorCode>(index)), kParseErrorCodeNames[index]);
  }
}

TEST(WireParser, ParsesFromAnUnalignedBuffer) {
  const auto valid = bytes_of(sample_exit());
  std::vector<std::byte> shifted(valid.size() + 1);
  std::memcpy(&shifted[1], valid.data(), valid.size());
  const auto parsed = parse_raw_event(std::span(shifted).subspan(1));
  ASSERT_TRUE(parsed.has_value());
  EXPECT_EQ(parsed.value(), sample_exit());
}

// ---- Phase 1C: file and network records ----

TEST(WireLayout, FileAndNetworkRecordsAgreeBetweenCAndCpp) {
  EXPECT_EQ(af_c_file_path_size, sizeof(af_raw_file_path));
  EXPECT_EQ(af_c_file_rename_size, sizeof(af_raw_file_rename));
  EXPECT_EQ(af_c_tcp_state_size, sizeof(af_raw_tcp_state));
  EXPECT_EQ(af_c_file_path_dirfd_offset, offsetof(af_raw_file_path, dirfd));
  EXPECT_EQ(af_c_file_path_flags_offset, offsetof(af_raw_file_path, flags));
  EXPECT_EQ(af_c_file_path_path_len_offset, offsetof(af_raw_file_path, path_len));
  EXPECT_EQ(af_c_file_path_abi_offset, offsetof(af_raw_file_path, abi));
  EXPECT_EQ(af_c_file_path_path_offset, offsetof(af_raw_file_path, path));
  EXPECT_EQ(af_c_file_rename_result_offset, offsetof(af_raw_file_rename, result));
  EXPECT_EQ(af_c_file_rename_new_path_len_offset, offsetof(af_raw_file_rename, new_path_len));
  EXPECT_EQ(af_c_file_rename_new_path_offset, offsetof(af_raw_file_rename, new_path));
  EXPECT_EQ(af_c_tcp_src_addr_offset, offsetof(af_raw_tcp_state, src_addr));
  EXPECT_EQ(af_c_tcp_dst_port_offset, offsetof(af_raw_tcp_state, dst_port));
  EXPECT_EQ(af_c_tcp_attribution_offset, offsetof(af_raw_tcp_state, attribution));
  EXPECT_EQ(af_c_tcp_socket_cookie_offset, offsetof(af_raw_tcp_state, socket_cookie));
  EXPECT_EQ(kFilePathRecordBytes, 360U);
  EXPECT_EQ(kFileRenameRecordBytes, 616U);
  EXPECT_EQ(kTcpStateRecordBytes, 128U);
  EXPECT_LE(kFileRenameRecordBytes, kMaxRecordBytes);
}

TEST(WireParserFile, OpenUnlinkAndRenameRoundTrip) {
  for (const ParsedEvent& original :
       {sample_file_open(), sample_file_unlink(), sample_file_rename()}) {
    const auto parsed = parse_raw_event(bytes_of(original));
    ASSERT_TRUE(parsed.has_value()) << to_string(parsed.error());
    EXPECT_EQ(parsed.value(), original);
    EXPECT_EQ(parsed.value().record_class, RecordClass::file);
  }
  const auto rename = parse_raw_event(bytes_of(sample_file_rename()));
  ASSERT_TRUE(rename.has_value());
  const auto& file = std::get<ParsedFile>(rename.value().detail);
  EXPECT_EQ(file.path.text.view(), "/srv/synthetic/work/alpha.txt");
  EXPECT_EQ(file.new_path.text.view(), "/srv/synthetic/work/beta.txt");
  EXPECT_EQ(file.new_dirfd, AF_RAW_DIRFD_CWD);
}

TEST(WireParserFile, CarriesTruncationAndReadFailureFlags) {
  ParsedEvent event = sample_file_open();
  auto& file = std::get<ParsedFile>(event.detail);
  file.path.text = *decltype(file.path.text)::from(std::string(255, 'p'));
  file.path.truncated = true;
  event.flags = AF_RAW_FLAG_PATH_TRUNCATED;
  auto parsed = parse_raw_event(bytes_of(event));
  ASSERT_TRUE(parsed.has_value()) << to_string(parsed.error());
  EXPECT_EQ(parsed.value(), event);

  file.path = {};
  file.path.read_failed = true;
  file.how_read_failed = true;
  file.flags = 0;
  file.mode = 0;
  event.flags = AF_RAW_FLAG_PATH_READ_FAILED | AF_RAW_FLAG_HOW_READ_FAILED;
  parsed = parse_raw_event(bytes_of(event));
  ASSERT_TRUE(parsed.has_value()) << to_string(parsed.error());
  EXPECT_EQ(parsed.value(), event);

  ParsedEvent rename = sample_file_rename();
  auto& renamed = std::get<ParsedFile>(rename.detail);
  renamed.new_path = {};
  renamed.new_path.read_failed = true;
  rename.flags = AF_RAW_FLAG_NEW_PATH_READ_FAILED;
  parsed = parse_raw_event(bytes_of(rename));
  ASSERT_TRUE(parsed.has_value()) << to_string(parsed.error());
  EXPECT_EQ(parsed.value(), rename);
}

TEST(WireParserFile, RejectsFlagsOfAnotherRecordType) {
  auto unlink = bytes_of(sample_file_unlink());
  put<std::uint32_t>(unlink, offsetof(af_raw_header, flags), AF_RAW_FLAG_HOW_READ_FAILED);
  EXPECT_EQ(rejection(unlink), ParseErrorCode::unknown_flags);
  auto open = bytes_of(sample_file_open());
  put<std::uint32_t>(open, offsetof(af_raw_header, flags), AF_RAW_FLAG_NEW_PATH_TRUNCATED);
  EXPECT_EQ(rejection(open), ParseErrorCode::unknown_flags);
  auto rename = bytes_of(sample_file_rename());
  put<std::uint32_t>(rename, offsetof(af_raw_header, flags), 0x20);
  EXPECT_EQ(rejection(rename), ParseErrorCode::unknown_flags);
}

TEST(WireParserFile, RejectsNonZeroPadding) {
  auto open = bytes_of(sample_file_open());
  put<std::uint32_t>(open, offsetof(af_raw_file_path, reserved0), 1);
  EXPECT_EQ(rejection(open), ParseErrorCode::nonzero_padding);
  open = bytes_of(sample_file_open());
  put<std::uint8_t>(open, offsetof(af_raw_file_path, reserved1), 1);
  EXPECT_EQ(rejection(open), ParseErrorCode::nonzero_padding);
  auto rename = bytes_of(sample_file_rename());
  put<std::uint8_t>(rename, offsetof(af_raw_file_rename, reserved1) + 2, 1);
  EXPECT_EQ(rejection(rename), ParseErrorCode::nonzero_padding);
}

TEST(WireParserFile, RejectsBadPathLengthsAndTermination) {
  auto open = bytes_of(sample_file_open());
  put<std::uint16_t>(open, offsetof(af_raw_file_path, path_len), 256);
  EXPECT_EQ(rejection(open), ParseErrorCode::filename_length_out_of_range);
  open = bytes_of(sample_file_open());
  put<std::uint16_t>(open, offsetof(af_raw_file_path, path_len), 3);
  EXPECT_EQ(rejection(open), ParseErrorCode::unterminated_filename);
  open = bytes_of(sample_file_open());
  for (std::size_t offset = 0; offset < AF_RAW_PATH_BYTES; ++offset) {
    open[offsetof(af_raw_file_path, path) + offset] = std::byte{'p'};
  }
  put<std::uint16_t>(open, offsetof(af_raw_file_path, path_len), 255);
  EXPECT_EQ(rejection(open), ParseErrorCode::unterminated_filename);

  auto rename = bytes_of(sample_file_rename());
  put<std::uint16_t>(rename, offsetof(af_raw_file_rename, new_path_len), 300);
  EXPECT_EQ(rejection(rename), ParseErrorCode::filename_length_out_of_range);
  rename = bytes_of(sample_file_rename());
  put<std::uint16_t>(rename, offsetof(af_raw_file_rename, new_path_len), 1);
  EXPECT_EQ(rejection(rename), ParseErrorCode::unterminated_filename);
  auto comm = bytes_of(sample_file_unlink());
  for (std::size_t offset = 0; offset < AF_RAW_COMM_BYTES; ++offset) {
    comm[offsetof(af_raw_file_path, comm) + offset] = std::byte{'A'};
  }
  EXPECT_EQ(rejection(comm), ParseErrorCode::unterminated_comm);
}

TEST(WireParserFile, RejectsInvalidFieldValues) {
  const auto valid = bytes_of(sample_file_open());
  auto bytes = valid;
  put<std::uint8_t>(bytes, offsetof(af_raw_file_path, abi), 0);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);
  put<std::uint8_t>(bytes, offsetof(af_raw_file_path, abi), 3);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);

  // A result is 0 or a negated errno: a descriptor number or a value below -4095 is malformed.
  bytes = valid;
  put<std::int32_t>(bytes, offsetof(af_raw_file_path, result), 3);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);
  put<std::int32_t>(bytes, offsetof(af_raw_file_path, result), -4096);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);
  put<std::int32_t>(bytes, offsetof(af_raw_file_path, result), -4095);
  EXPECT_TRUE(parse_raw_event(bytes).has_value());

  bytes = valid;
  put<std::uint32_t>(bytes, offsetof(af_raw_file_path, mode), 010000);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);

  // A path flagged as unreadable has no bytes; a path flagged as truncated fills the field.
  bytes = valid;
  put<std::uint32_t>(bytes, offsetof(af_raw_header, flags), AF_RAW_FLAG_PATH_READ_FAILED);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);
  bytes = valid;
  put<std::uint32_t>(bytes, offsetof(af_raw_header, flags), AF_RAW_FLAG_PATH_TRUNCATED);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);
  // Flags that could not be read are carried as zero.
  bytes = valid;
  put<std::uint32_t>(bytes, offsetof(af_raw_header, flags), AF_RAW_FLAG_HOW_READ_FAILED);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);

  auto unlink = bytes_of(sample_file_unlink());
  put<std::uint32_t>(unlink, offsetof(af_raw_file_path, mode), 0644);
  EXPECT_EQ(rejection(unlink), ParseErrorCode::invalid_field_value);
  unlink = bytes_of(sample_file_unlink());
  put<std::uint64_t>(unlink, offsetof(af_raw_file_path, flags), std::uint64_t{1} << 32U);
  EXPECT_EQ(rejection(unlink), ParseErrorCode::invalid_field_value);

  auto rename = bytes_of(sample_file_rename());
  put<std::int32_t>(rename, offsetof(af_raw_file_rename, result), 1);
  EXPECT_EQ(rejection(rename), ParseErrorCode::invalid_field_value);
  rename = bytes_of(sample_file_rename());
  put<std::uint8_t>(rename, offsetof(af_raw_file_rename, abi), 9);
  EXPECT_EQ(rejection(rename), ParseErrorCode::invalid_field_value);
}

TEST(WireParserNetwork, TransitionsRoundTrip) {
  for (const ParsedEvent& original :
       {sample_tcp_connect(), sample_tcp_established(), sample_tcp_close()}) {
    const auto parsed = parse_raw_event(bytes_of(original));
    ASSERT_TRUE(parsed.has_value()) << to_string(parsed.error());
    EXPECT_EQ(parsed.value(), original);
    EXPECT_EQ(parsed.value().record_class, RecordClass::network);
  }
}

TEST(WireParserNetwork, Ipv6RoundTrips) {
  ParsedEvent event = sample_tcp_connect();
  auto& network = std::get<ParsedNetwork>(event.detail);
  network.family = AF_RAW_FAMILY_IPV6;
  network.src_addr = {0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1};
  network.dst_addr = {0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2};
  const auto parsed = parse_raw_event(bytes_of(event));
  ASSERT_TRUE(parsed.has_value()) << to_string(parsed.error());
  EXPECT_EQ(parsed.value(), event);
}

TEST(WireParserNetwork, RejectsInvalidFieldValues) {
  const auto valid = bytes_of(sample_tcp_established());
  auto bytes = valid;
  put<std::uint8_t>(bytes, offsetof(af_raw_tcp_state, family), 2);  // AF_INET is not a wire code
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);

  for (const std::uint8_t state : {std::uint8_t{0}, std::uint8_t{14}, std::uint8_t{255}}) {
    bytes = valid;
    put<std::uint8_t>(bytes, offsetof(af_raw_tcp_state, old_state), state);
    EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value) << int{state};
  }
  // The record type fixes the new state, and a transition changes the state.
  bytes = valid;
  put<std::uint8_t>(bytes, offsetof(af_raw_tcp_state, new_state), AF_RAW_TCP_CLOSE);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);
  bytes = valid;
  put<std::uint8_t>(bytes, offsetof(af_raw_tcp_state, old_state), AF_RAW_TCP_ESTABLISHED);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);
  bytes = bytes_of(sample_tcp_connect());
  put<std::uint8_t>(bytes, 3, AF_RAW_TYPE_TCP_CLOSE);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value);

  for (const std::uint8_t attribution : {std::uint8_t{0}, std::uint8_t{3}}) {
    bytes = valid;
    put<std::uint8_t>(bytes, offsetof(af_raw_tcp_state, attribution), attribution);
    EXPECT_EQ(rejection(bytes), ParseErrorCode::invalid_field_value) << int{attribution};
  }
}

TEST(WireParserNetwork, RejectsPaddingFlagsAndUnterminatedComm) {
  const auto valid = bytes_of(sample_tcp_connect());
  auto bytes = valid;
  put<std::uint32_t>(bytes, offsetof(af_raw_header, flags), 1);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::unknown_flags);
  bytes = valid;
  put<std::uint32_t>(bytes, offsetof(af_raw_tcp_state, reserved0), 7);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::nonzero_padding);
  // An IPv4 record keeps the twelve unused address bytes zero.
  bytes = valid;
  put<std::uint8_t>(bytes, offsetof(af_raw_tcp_state, dst_addr) + 9, 1);
  EXPECT_EQ(rejection(bytes), ParseErrorCode::nonzero_padding);
  bytes = valid;
  for (std::size_t offset = 0; offset < AF_RAW_COMM_BYTES; ++offset) {
    bytes[offsetof(af_raw_tcp_state, comm) + offset] = std::byte{'A'};
  }
  EXPECT_EQ(rejection(bytes), ParseErrorCode::unterminated_comm);
}

TEST(WireParserFile, EveryTruncationOfAValidRecordIsRejected) {
  for (const ParsedEvent& event : {sample_file_open(), sample_file_rename(), sample_tcp_close()}) {
    const auto bytes = bytes_of(event);
    for (std::size_t size = 0; size < bytes.size(); ++size) {
      EXPECT_FALSE(parse_raw_event(std::span(bytes).first(size)).has_value()) << size;
    }
  }
}

}  // namespace
}  // namespace agentforge::sensor::wire
