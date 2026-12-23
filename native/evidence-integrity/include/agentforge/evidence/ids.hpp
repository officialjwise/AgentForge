#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <string_view>

#include "agentforge/evidence/result.hpp"
#include "agentforge/evidence/time.hpp"

namespace agentforge::evidence {

/// A 128-bit UUID in network byte order.
using Uuid = std::array<std::uint8_t, 16>;

/// ID prefixes of conventions section 5 used by 2A.
inline constexpr std::string_view kEvidenceIdPrefix = "evd";
inline constexpr std::string_view kBatchIdPrefix = "bat";

/// The 26-character suffix of the TypeID format (spec 0.3.0): the 128 bits, preceded by two zero
/// bits, in 5-bit groups of the alphabet 0123456789abcdefghjkmnpqrstvwxyz, lowercase.
[[nodiscard]] std::string encode_id_suffix(const Uuid& uuid);
/// Strict decoding: 26 characters of the lowercase alphabet, the first at most '7' (invalid_id).
/// Uppercase is rejected so that every ID has one spelling inside hashed records.
[[nodiscard]] Result<Uuid> decode_id_suffix(std::string_view suffix);

/// "<prefix>_<suffix>".
[[nodiscard]] std::string format_id(std::string_view prefix, const Uuid& uuid);
/// Parses an ID with this exact prefix (invalid_id otherwise). The UUID version is not checked:
/// IDs are opaque and carry no meaning that verification uses.
[[nodiscard]] Result<Uuid> parse_id(std::string_view expected_prefix, std::string_view text);

/// Source of new UUIDs. IDs never carry meaning used by verification; the UUIDv7 time is not
/// evidence time.
class IdGenerator {
 public:
  IdGenerator() = default;
  IdGenerator(const IdGenerator&) = delete;
  IdGenerator& operator=(const IdGenerator&) = delete;
  IdGenerator(IdGenerator&&) = delete;
  IdGenerator& operator=(IdGenerator&&) = delete;
  virtual ~IdGenerator() = default;

  [[nodiscard]] virtual Result<Uuid> next() = 0;
};

/// UUIDv7 (RFC 9562 section 5.7): 48-bit Unix milliseconds from the injected clock, version 7,
/// 74 random bits from the injected randomness, variant 10.
class UuidV7Generator final : public IdGenerator {
 public:
  UuidV7Generator(Clock& clock, RandomSource& random) : clock_(clock), random_(random) {}
  [[nodiscard]] Result<Uuid> next() override;

 private:
  Clock& clock_;  // NOLINT(cppcoreguidelines-avoid-const-or-ref-data-members): injected, outlives
  RandomSource& random_;  // NOLINT(cppcoreguidelines-avoid-const-or-ref-data-members)
};

/// A new "evd_..." or "bat_..." ID.
[[nodiscard]] Result<std::string> new_evidence_id(IdGenerator& generator);
[[nodiscard]] Result<std::string> new_batch_id(IdGenerator& generator);

}  // namespace agentforge::evidence
