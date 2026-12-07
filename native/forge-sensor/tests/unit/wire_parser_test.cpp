#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <span>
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
}

namespace agentforge::sensor::wire {
namespace {

using test::sample_exec;
using test::sample_exit;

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
  for (const std::uint8_t type : {std::uint8_t{16}, std::uint8_t{31}, std::uint8_t{32},
                                  std::uint8_t{47}, std::uint8_t{255}}) {
    put<std::uint8_t>(bytes, 3, type);
    EXPECT_EQ(rejection(bytes), ParseErrorCode::reserved_type) << int{type};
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

}  // namespace
}  // namespace agentforge::sensor::wire
