#include "access_frame.hpp"

#include <algorithm>
#include <array>

namespace agentforge::forensics {
namespace {

constexpr std::array<std::uint8_t, 4> kRequestMagic{'A', 'F', 'A', '1'};
constexpr std::array<std::uint8_t, 4> kReplyMagic{'A', 'F', 'R', '1'};
constexpr unsigned kByteBits = 8;
constexpr std::uint32_t kByteMask = 0xFF;

void put_length(Bytes& out, std::size_t length) {
  const auto value = static_cast<std::uint32_t>(length);
  for (int shift = 3; shift >= 0; --shift) {
    out.push_back(static_cast<std::uint8_t>((value >> (kByteBits * static_cast<unsigned>(shift))) &
                                            kByteMask));
  }
}

[[nodiscard]] std::uint32_t get_length(ByteView four) {
  std::uint32_t value = 0;
  for (const auto byte : four) {
    value = (value << kByteBits) | byte;
  }
  return value;
}

}  // namespace

Bytes encode_request(FrameKind kind, std::string_view document) {
  Bytes out(kRequestMagic.begin(), kRequestMagic.end());
  out.push_back(static_cast<std::uint8_t>(kind));
  put_length(out, document.size());
  out.insert(out.end(), document.begin(), document.end());
  return out;
}

VaultResult<RequestHeader> decode_request_header(ByteView header) {
  if (header.size() != kRequestHeaderBytes ||
      !std::ranges::equal(header.first(kRequestMagic.size()), kRequestMagic)) {
    return vault_fail<RequestHeader>(VaultErrorCode::invalid_argument, "not a request of AFA1");
  }
  const auto kind = header[kRequestMagic.size()];
  if (kind != static_cast<std::uint8_t>(FrameKind::access) &&
      kind != static_cast<std::uint8_t>(FrameKind::status)) {
    return vault_fail<RequestHeader>(VaultErrorCode::invalid_argument,
                                     "an unknown kind of request");
  }
  return VaultResult<RequestHeader>::success(
      {.kind = static_cast<FrameKind>(kind),
       .length = get_length(header.subspan(kRequestMagic.size() + 1))});
}

Bytes encode_reply_header(std::size_t length) {
  Bytes out(kReplyMagic.begin(), kReplyMagic.end());
  put_length(out, length);
  return out;
}

VaultResult<std::uint32_t> decode_reply_header(ByteView header) {
  if (header.size() != kReplyHeaderBytes ||
      !std::ranges::equal(header.first(kReplyMagic.size()), kReplyMagic)) {
    return vault_fail<std::uint32_t>(VaultErrorCode::invalid_argument, "not a reply of AFR1");
  }
  return VaultResult<std::uint32_t>::success(get_length(header.subspan(kReplyMagic.size())));
}

}  // namespace agentforge::forensics
