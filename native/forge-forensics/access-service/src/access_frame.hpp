#pragma once

#include <cstddef>
#include <cstdint>
#include <string_view>

#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"

/// How a request and its response travel over the local socket of forge-accessd. The documents are
/// those of evidence-access-v1, byte for byte; this is only the wrapping that a stream needs in
/// place of standard input, standard output and an exit code.
///
///   request:  "AFA1"  kind (1 byte)  length (4 bytes, big-endian)  document
///   reply:    "AFR1"  length (4 bytes, big-endian)  document  status (1 byte)
///
/// One request per connection. The status is the exit code of evidence-access-v1 section 7 and
/// comes last, as an exit code does: after the document was written, and after the vault recorded
/// how that ended. A reply that ends before its status counts as status 1.
namespace agentforge::forensics {

inline constexpr std::size_t kRequestHeaderBytes = 9;
inline constexpr std::size_t kReplyHeaderBytes = 8;

enum class FrameKind : std::uint8_t {
  /// A signed access request. The reply is its response document.
  access = 1,
  /// No document. The reply says what state the service is in: metadata, never evidence.
  status = 2,
};

struct RequestHeader {
  FrameKind kind = FrameKind::access;
  std::uint32_t length = 0;
};

[[nodiscard]] Bytes encode_request(FrameKind kind, std::string_view document);
/// invalid_argument for anything that is not a request header of this version.
[[nodiscard]] VaultResult<RequestHeader> decode_request_header(ByteView header);

[[nodiscard]] Bytes encode_reply_header(std::size_t length);
/// The length of the document that follows.
[[nodiscard]] VaultResult<std::uint32_t> decode_reply_header(ByteView header);

}  // namespace agentforge::forensics
