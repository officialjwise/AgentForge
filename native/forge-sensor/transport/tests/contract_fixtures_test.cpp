// The native reader against the shared transport fixtures (packages/contracts/fixtures/transport).
// The TypeScript contract test validates the same files against the JSON Schemas, so a message
// both sides accept or reject is checked from both sides:
//   valid/        schema-valid; the native reader decodes it and re-encodes the identical bytes.
//   invalid/      rejected by the schema and by the native reader.
//   reader-only/  schema-valid, but rejected by the native reader (rules a schema cannot express).

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>

#include "agentforge/sensor/transport/protocol_v1.hpp"

namespace agentforge::sensor::transport {
namespace {

const std::filesystem::path kFixtures =
    std::filesystem::path(AGENTFORGE_CONTRACTS_DIR) / "fixtures" / "transport";

std::string read_file(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

std::vector<std::filesystem::path> files_in(std::string_view folder) {
  std::vector<std::filesystem::path> files;
  for (const auto& entry : std::filesystem::directory_iterator(kFixtures / folder)) {
    if (entry.is_regular_file()) {
      files.push_back(entry.path());
    }
  }
  std::sort(files.begin(), files.end());
  return files;
}

// The frame type comes from the file name: <message>[-<case>].json, hello-ack before hello.
MessageType type_of(const std::filesystem::path& path) {
  const std::string name = path.filename().string();
  if (name.starts_with("hello-ack")) {
    return MessageType::hello_ack;
  }
  if (name.starts_with("hello")) {
    return MessageType::hello;
  }
  if (name.starts_with("batch")) {
    return MessageType::batch;
  }
  if (name.starts_with("ack")) {
    return MessageType::ack;
  }
  if (name.starts_with("heartbeat")) {
    return MessageType::heartbeat;
  }
  EXPECT_TRUE(name.starts_with("error")) << name;
  return MessageType::error;
}

std::string without_newline(std::string text) {
  if (!text.empty() && text.back() == '\n') {
    text.pop_back();
  }
  return text;
}

TEST(TransportFixtures, ValidMessagesDecodeAndReencodeIdentically) {
  const auto files = files_in("valid");
  EXPECT_EQ(files.size(), 11U);
  for (const auto& path : files) {
    const std::string payload = without_newline(read_file(path));
    const auto decoded = decode_frame(Frame{type_of(path), payload});
    ASSERT_TRUE(decoded.has_value()) << path << ": " << decoded.error().message;
    const auto encoded = encode_payload(decoded.value());
    ASSERT_TRUE(encoded.has_value()) << path;
    EXPECT_EQ(encoded.value(), payload) << path;
  }
}

TEST(TransportFixtures, InvalidAndReaderOnlyMessagesAreRejected) {
  auto files = files_in("invalid");
  EXPECT_EQ(files.size(), 28U);
  const auto reader_only = files_in("reader-only");
  EXPECT_EQ(reader_only.size(), 11U);
  files.insert(files.end(), reader_only.begin(), reader_only.end());
  for (const auto& path : files) {
    const auto decoded = decode_frame(Frame{type_of(path), without_newline(read_file(path))});
    EXPECT_FALSE(decoded.has_value()) << path;
    if (!decoded.has_value()) {
      EXPECT_EQ(decoded.error().code, ProtocolErrorCode::malformed_message) << path;
    }
  }
}

}  // namespace
}  // namespace agentforge::sensor::transport
