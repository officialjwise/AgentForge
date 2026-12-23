#include "agentforge/evidence/ids.hpp"

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>

namespace agentforge::evidence {
namespace {

constexpr std::string_view kAlphabet = "0123456789abcdefghjkmnpqrstvwxyz";
constexpr std::size_t kSuffixLength = 26;

int alphabet_value(char c) noexcept {
  const auto position = kAlphabet.find(c);
  return position == std::string_view::npos ? -1 : static_cast<int>(position);
}

// Bit `index` (0 = most significant) of the 130-bit value: two zero bits, then the UUID.
unsigned bit_at(const Uuid& uuid, std::size_t index) noexcept {
  if (index < 2) {
    return 0;
  }
  const std::size_t bit = index - 2;
  return (static_cast<unsigned>(uuid[bit / 8]) >> (7U - static_cast<unsigned>(bit % 8))) & 1U;
}

Result<std::string> new_id(IdGenerator& generator, std::string_view prefix) {
  auto uuid = generator.next();
  if (!uuid) {
    return Result<std::string>::failure(std::move(uuid).error());
  }
  return Result<std::string>::success(format_id(prefix, uuid.value()));
}

}  // namespace

std::string encode_id_suffix(const Uuid& uuid) {
  std::string out;
  out.reserve(kSuffixLength);
  for (std::size_t group = 0; group < kSuffixLength; ++group) {
    unsigned value = 0;
    for (std::size_t offset = 0; offset < 5; ++offset) {
      value = (value << 1U) | bit_at(uuid, group * 5 + offset);
    }
    out.push_back(kAlphabet[value]);
  }
  return out;
}

Result<Uuid> decode_id_suffix(std::string_view suffix) {
  if (suffix.size() != kSuffixLength) {
    return fail<Uuid>(ErrorCode::invalid_id, "the suffix is 26 characters");
  }
  if (alphabet_value(suffix.front()) < 0 || alphabet_value(suffix.front()) > 7) {
    return fail<Uuid>(ErrorCode::invalid_id, "the first character exceeds 7");
  }
  Uuid uuid{};
  std::size_t bit_index = 0;  // Index into the 130-bit value.
  for (const char c : suffix) {
    const int value = alphabet_value(c);
    if (value < 0) {
      return fail<Uuid>(ErrorCode::invalid_id, "character outside the lowercase alphabet");
    }
    for (int shift = 4; shift >= 0; --shift, ++bit_index) {
      const unsigned bit = (static_cast<unsigned>(value) >> static_cast<unsigned>(shift)) & 1U;
      if (bit_index < 2) {
        continue;  // The two leading zero bits (guaranteed by the first-character check).
      }
      const std::size_t uuid_bit = bit_index - 2;
      if (bit != 0) {
        uuid[uuid_bit / 8] = static_cast<std::uint8_t>(
            uuid[uuid_bit / 8] | (1U << (7U - static_cast<unsigned>(uuid_bit % 8))));
      }
    }
  }
  return Result<Uuid>::success(uuid);
}

std::string format_id(std::string_view prefix, const Uuid& uuid) {
  std::string out(prefix);
  out.push_back('_');
  out += encode_id_suffix(uuid);
  return out;
}

Result<Uuid> parse_id(std::string_view expected_prefix, std::string_view text) {
  if (text.size() != expected_prefix.size() + 1 + kSuffixLength ||
      text.substr(0, expected_prefix.size()) != expected_prefix ||
      text[expected_prefix.size()] != '_') {
    return fail<Uuid>(ErrorCode::invalid_id, "expected the prefix " + std::string(expected_prefix));
  }
  return decode_id_suffix(text.substr(expected_prefix.size() + 1));
}

Result<Uuid> UuidV7Generator::next() {
  Uuid uuid{};
  auto filled = random_.fill(uuid);
  if (!filled) {
    return Result<Uuid>::failure(std::move(filled).error());
  }
  const UtcTime now = clock_.now_utc();
  if (now.seconds < 0) {
    return fail<Uuid>(ErrorCode::invalid_argument, "UUIDv7 needs a time after 1970");
  }
  const std::uint64_t millis = static_cast<std::uint64_t>(now.seconds) * 1000U +
                               static_cast<std::uint64_t>(now.nanoseconds / 1'000'000U);
  for (std::size_t index = 0; index < 6; ++index) {
    uuid[index] = static_cast<std::uint8_t>((millis >> (8U * (5U - index))) & 0xFFU);
  }
  uuid[6] = static_cast<std::uint8_t>(0x70U | (uuid[6] & 0x0FU));  // Version 7.
  uuid[8] = static_cast<std::uint8_t>(0x80U | (uuid[8] & 0x3FU));  // Variant 10.
  return Result<Uuid>::success(uuid);
}

Result<std::string> new_evidence_id(IdGenerator& generator) {
  return new_id(generator, kEvidenceIdPrefix);
}

Result<std::string> new_batch_id(IdGenerator& generator) {
  return new_id(generator, kBatchIdPrefix);
}

}  // namespace agentforge::evidence
