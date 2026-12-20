#include "agentforge/sensor/spool/format.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <limits>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <utility>

#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/kdf.h>
#include <openssl/rand.h>

#include "byte_io.hpp"

namespace agentforge::sensor::spool {
namespace {

constexpr std::array<std::uint8_t, 8> kSegmentMagic{'A', 'F', 'S', 'P', 'O', 'O', 'L', 0};
constexpr std::uint16_t kFlagEncrypted = 0x0001;
constexpr std::string_view kKeyIdLabel{"agentforge.sensor.spool.key-id.v1"};
constexpr std::string_view kChecksumLabel{"agentforge.sensor.spool.record-checksum.v1"};
constexpr std::string_view kSegmentKeyLabel{"agentforge.sensor.spool.segment-key.v1"};

std::size_t trailer_bytes(bool encrypted) noexcept {
  return encrypted ? kGcmTagBytes : kChecksumBytes;
}

using CipherContext = std::unique_ptr<EVP_CIPHER_CTX, decltype(&EVP_CIPHER_CTX_free)>;
using DigestContext = std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)>;
using KeyContext = std::unique_ptr<EVP_PKEY_CTX, decltype(&EVP_PKEY_CTX_free)>;

// SHA-256 over the concatenation of the parts, with a zero byte after the label.
std::optional<std::array<std::uint8_t, kChecksumBytes>> sha256(
    std::string_view label, std::initializer_list<std::span<const std::uint8_t>> parts) {
  const DigestContext context(EVP_MD_CTX_new(), &EVP_MD_CTX_free);
  if (!context || EVP_DigestInit_ex2(context.get(), EVP_sha256(), nullptr) != 1) {
    return std::nullopt;
  }
  constexpr std::array<std::uint8_t, 1> kSeparator{0};
  if (EVP_DigestUpdate(context.get(), label.data(), label.size()) != 1 ||
      EVP_DigestUpdate(context.get(), kSeparator.data(), kSeparator.size()) != 1) {
    return std::nullopt;
  }
  for (const auto part : parts) {
    if (EVP_DigestUpdate(context.get(), part.data(), part.size()) != 1) {
      return std::nullopt;
    }
  }
  std::array<std::uint8_t, kChecksumBytes> digest{};
  unsigned int length = 0;
  if (EVP_DigestFinal_ex(context.get(), digest.data(), &length) != 1 || length != kChecksumBytes) {
    return std::nullopt;
  }
  return digest;
}

std::array<std::uint8_t, 8> index_bytes(std::uint64_t record_index) noexcept {
  std::array<std::uint8_t, 8> bytes{};
  store_be64(bytes, record_index);
  return bytes;
}

Bytes encode_body(const RecordMeta& meta, std::span<const std::uint8_t> payload) {
  ByteWriter body;
  body.u8(static_cast<std::uint8_t>(meta.kind));
  body.u8(static_cast<std::uint8_t>(meta.reason));
  body.u16(0);
  body.raw(meta.id.bytes);
  body.raw(meta.boot_id.bytes());
  body.u64(meta.stream_epoch);
  body.raw(meta.stream_nonce);
  body.u64(meta.first_sequence);
  body.u64(meta.last_sequence);
  body.u32(meta.event_count);
  body.u32(meta.dropped_batches);
  body.u64(meta.created_monotonic_ns);
  body.u32(static_cast<std::uint32_t>(payload.size()));
  body.raw(payload);
  return std::move(body).take();
}

std::optional<OpenedRecord> decode_body(std::span<const std::uint8_t> body) {
  ByteReader reader(body);
  OpenedRecord record;
  const auto kind = reader.u8();
  const auto reason = reader.u8();
  const auto reserved = reader.u16();
  const auto id = reader.array<kRecordIdBytes>();
  const auto boot = reader.array<BootId::kByteLength>();
  const auto epoch = reader.u64();
  const auto nonce = reader.array<kStreamNonceBytes>();
  const auto first = reader.u64();
  const auto last = reader.u64();
  const auto count = reader.u32();
  const auto dropped = reader.u32();
  const auto created = reader.u64();
  const auto payload_length = reader.u32();
  if (!reader.ok() || reserved != 0 || payload_length != reader.remaining()) {
    return std::nullopt;
  }
  if (kind == static_cast<std::uint8_t>(RecordKind::batch)) {
    if (reason != static_cast<std::uint8_t>(LossReason::none) || dropped != 0) {
      return std::nullopt;
    }
    record.meta.kind = RecordKind::batch;
    record.meta.reason = LossReason::none;
  } else if (kind == static_cast<std::uint8_t>(RecordKind::loss_marker)) {
    if (reason != static_cast<std::uint8_t>(LossReason::spool_budget) || payload_length != 0 ||
        dropped == 0) {
      return std::nullopt;
    }
    record.meta.kind = RecordKind::loss_marker;
    record.meta.reason = LossReason::spool_budget;
  } else {
    return std::nullopt;
  }
  if (first > last) {
    return std::nullopt;
  }
  record.meta.id.bytes = id;
  record.meta.boot_id = BootId(boot);
  record.meta.stream_epoch = epoch;
  record.meta.stream_nonce = nonce;
  record.meta.first_sequence = first;
  record.meta.last_sequence = last;
  record.meta.event_count = count;
  record.meta.dropped_batches = dropped;
  record.meta.created_monotonic_ns = created;
  const auto payload = reader.rest();
  record.payload.assign(payload.begin(), payload.end());
  return record;
}

bool gcm(bool encrypt, const SpoolKey& key, const std::array<std::uint8_t, kNonceBytes>& nonce,
         std::initializer_list<std::span<const std::uint8_t>> aad,
         std::span<const std::uint8_t> input, std::span<std::uint8_t> output,
         std::span<std::uint8_t, kGcmTagBytes> tag) {
  const CipherContext context(EVP_CIPHER_CTX_new(), &EVP_CIPHER_CTX_free);
  if (!context || input.size() > static_cast<std::size_t>(std::numeric_limits<int>::max()) ||
      output.size() != input.size()) {
    return false;
  }
  const auto init = encrypt ? EVP_EncryptInit_ex2 : EVP_DecryptInit_ex2;
  const auto update = encrypt ? EVP_EncryptUpdate : EVP_DecryptUpdate;
  if (init(context.get(), EVP_aes_256_gcm(), key.bytes().data(), nonce.data(), nullptr) != 1) {
    return false;
  }
  int length = 0;
  for (const auto part : aad) {
    if (part.size() > static_cast<std::size_t>(std::numeric_limits<int>::max()) ||
        update(context.get(), nullptr, &length, part.data(), static_cast<int>(part.size())) != 1) {
      return false;
    }
  }
  if (!input.empty() && update(context.get(), output.data(), &length, input.data(),
                               static_cast<int>(input.size())) != 1) {
    return false;
  }
  if (!input.empty() && static_cast<std::size_t>(length) != input.size()) {
    return false;
  }
  int final_length = 0;
  std::array<std::uint8_t, kGcmTagBytes> scratch{};  // GCM writes nothing at the end
  if (encrypt) {
    if (EVP_EncryptFinal_ex(context.get(), scratch.data(), &final_length) != 1 ||
        final_length != 0) {
      return false;
    }
    return EVP_CIPHER_CTX_ctrl(context.get(), EVP_CTRL_GCM_GET_TAG, static_cast<int>(tag.size()),
                               tag.data()) == 1;
  }
  if (EVP_CIPHER_CTX_ctrl(context.get(), EVP_CTRL_GCM_SET_TAG, static_cast<int>(tag.size()),
                          tag.data()) != 1) {
    return false;
  }
  return EVP_DecryptFinal_ex(context.get(), scratch.data(), &final_length) == 1 &&
         final_length == 0;
}

// HKDF-SHA256 (RFC 5869, extract and expand): the spool key is the input key material, the
// segment's random salt the salt, and the label, a zero byte and the segment ID the info. A
// rolled-back state directory can make the spool reuse a segment ID, but a fresh salt gives the
// reused segment a different key, so a nonce never repeats under one key.
bool derive_segment_key(const SpoolKey& key, const SegmentHeader& header,
                        std::array<std::uint8_t, kKeyBytes>& out) {
  const KeyContext context(EVP_PKEY_CTX_new_id(EVP_PKEY_HKDF, nullptr), &EVP_PKEY_CTX_free);
  if (!context || EVP_PKEY_derive_init(context.get()) != 1 ||
      EVP_PKEY_CTX_set_hkdf_md(context.get(), EVP_sha256()) != 1 ||
      EVP_PKEY_CTX_set1_hkdf_salt(context.get(), header.salt.data(),
                                  static_cast<int>(header.salt.size())) != 1 ||
      EVP_PKEY_CTX_set1_hkdf_key(context.get(), key.bytes().data(),
                                 static_cast<int>(key.bytes().size())) != 1) {
    return false;
  }
  std::array<std::uint8_t, kSegmentKeyLabel.size() + 1 + 4> info{};
  std::copy(kSegmentKeyLabel.begin(), kSegmentKeyLabel.end(), info.begin());
  store_be32(std::span<std::uint8_t>(info).last<4>(), header.segment_id);
  if (EVP_PKEY_CTX_add1_hkdf_info(context.get(), info.data(), static_cast<int>(info.size())) != 1) {
    return false;
  }
  std::size_t length = out.size();
  return EVP_PKEY_derive(context.get(), out.data(), &length) == 1 && length == out.size();
}

// AES-256-GCM under the segment's derived key; the derived bytes are cleansed before returning.
bool segment_gcm(bool encrypt, const SpoolKey& key, const SegmentHeader& header,
                 const std::array<std::uint8_t, kNonceBytes>& nonce,
                 std::initializer_list<std::span<const std::uint8_t>> aad,
                 std::span<const std::uint8_t> input, std::span<std::uint8_t> output,
                 std::span<std::uint8_t, kGcmTagBytes> tag) {
  std::array<std::uint8_t, kKeyBytes> derived{};
  const bool ok = derive_segment_key(key, header, derived);
  const SpoolKey segment_key(derived);
  OPENSSL_cleanse(derived.data(), derived.size());
  return ok && gcm(encrypt, segment_key, nonce, aad, input, output, tag);
}

}  // namespace

std::string RecordId::hex() const {
  constexpr std::string_view kDigits{"0123456789abcdef"};
  std::string text;
  text.reserve(bytes.size() * 2);
  for (const auto byte : bytes) {
    text.push_back(kDigits[byte >> 4U]);
    text.push_back(kDigits[byte & 0x0FU]);
  }
  return text;
}

std::string_view to_string(RecordKind kind) noexcept {
  switch (kind) {
    case RecordKind::batch:
      return "batch";
    case RecordKind::loss_marker:
      return "loss_marker";
  }
  return "unknown";
}

std::string_view to_string(LossReason reason) noexcept {
  switch (reason) {
    case LossReason::none:
      return "none";
    case LossReason::spool_budget:
      return "spool_budget";
  }
  return "unknown";
}

SpoolKey::~SpoolKey() { OPENSSL_cleanse(bytes_.data(), bytes_.size()); }

Result<std::array<std::uint8_t, kKeyBytes>> SpoolKey::generate() {
  std::array<std::uint8_t, kKeyBytes> bytes{};
  if (RAND_priv_bytes(bytes.data(), static_cast<int>(bytes.size())) != 1) {
    return fail<std::array<std::uint8_t, kKeyBytes>>(ErrorCode::internal_error,
                                                     "the random generator failed");
  }
  return Result<std::array<std::uint8_t, kKeyBytes>>::success(bytes);
}

std::array<std::uint8_t, kKeyIdBytes> SpoolKey::key_id() const {
  std::array<std::uint8_t, kKeyIdBytes> id{};
  if (const auto digest = sha256(kKeyIdLabel, {bytes_})) {
    std::copy_n(digest->begin(), id.size(), id.begin());
  }
  return id;
}

Result<RecordId> random_record_id() {
  RecordId id;
  if (RAND_bytes(id.bytes.data(), static_cast<int>(id.bytes.size())) != 1) {
    return fail<RecordId>(ErrorCode::internal_error, "the random generator failed");
  }
  return Result<RecordId>::success(id);
}

Result<std::array<std::uint8_t, kSegmentSaltBytes>> random_segment_salt() {
  std::array<std::uint8_t, kSegmentSaltBytes> salt{};
  if (RAND_bytes(salt.data(), static_cast<int>(salt.size())) != 1) {
    return fail<std::array<std::uint8_t, kSegmentSaltBytes>>(ErrorCode::internal_error,
                                                             "the random generator failed");
  }
  return Result<std::array<std::uint8_t, kSegmentSaltBytes>>::success(salt);
}

Bytes encode_segment_header(const SegmentHeader& header) {
  ByteWriter out;
  out.raw(kSegmentMagic);
  out.u16(header.major);
  out.u16(header.minor);
  out.u16(header.encrypted ? kFlagEncrypted : 0);
  out.u16(0);
  out.u32(header.segment_id);
  out.u64(header.stream_epoch);
  out.raw(header.key_id);
  out.raw(header.salt);
  out.u16(static_cast<std::uint16_t>(header.collector_id.size()));
  out.text(header.collector_id);
  return std::move(out).take();
}

Result<ParsedHeader, HeaderParseError> parse_segment_header(std::span<const std::uint8_t> bytes) {
  using R = Result<ParsedHeader, HeaderParseError>;
  ByteReader reader(bytes);
  const auto magic = reader.array<kSegmentMagic.size()>();
  if (!reader.ok()) {
    return R::failure(HeaderParseError::truncated);
  }
  if (magic != kSegmentMagic) {
    return R::failure(HeaderParseError::bad_magic);
  }
  ParsedHeader parsed;
  SegmentHeader& header = parsed.header;
  header.major = reader.u16();
  header.minor = reader.u16();
  const auto flags = reader.u16();
  const auto reserved = reader.u16();
  header.segment_id = reader.u32();
  header.stream_epoch = reader.u64();
  header.key_id = reader.array<kKeyIdBytes>();
  header.salt = reader.array<kSegmentSaltBytes>();
  const auto collector_length = reader.u16();
  if (!reader.ok()) {
    return R::failure(HeaderParseError::truncated);
  }
  if (header.major > kSegmentMajor) {
    return R::failure(HeaderParseError::newer_major);
  }
  if (header.major != 0 && header.major < kSegmentMajor) {
    return R::failure(HeaderParseError::older_major);
  }
  if (header.major != kSegmentMajor || (flags & ~kFlagEncrypted) != 0 || reserved != 0) {
    return R::failure(HeaderParseError::bad_flags);
  }
  header.encrypted = (flags & kFlagEncrypted) != 0;
  if (collector_length == 0 || collector_length > kMaxCollectorIdBytes) {
    return R::failure(HeaderParseError::bad_collector_id);
  }
  const auto collector = reader.take(collector_length);
  if (!reader.ok()) {
    return R::failure(HeaderParseError::truncated);
  }
  const bool printable = std::all_of(collector.begin(), collector.end(), [](std::uint8_t byte) {
    return byte >= 0x21U && byte <= 0x7EU;
  });
  if (!printable) {
    return R::failure(HeaderParseError::bad_collector_id);
  }
  header.collector_id.assign(collector.begin(), collector.end());
  parsed.length = reader.consumed();
  return R::success(std::move(parsed));
}

std::size_t record_frame_bytes(std::size_t payload_bytes, bool encrypted) noexcept {
  return kRecordPrefixBytes + kRecordBodyFixedBytes + payload_bytes + trailer_bytes(encrypted);
}

std::array<std::uint8_t, kNonceBytes> record_nonce(std::uint32_t segment_id,
                                                   std::uint64_t record_index) noexcept {
  std::array<std::uint8_t, kNonceBytes> nonce{};
  store_be32(std::span<std::uint8_t>(nonce).first<4>(), segment_id);
  store_be64(std::span<std::uint8_t>(nonce).subspan<4, 8>(), record_index);
  return nonce;
}

Result<Bytes> seal_record(std::span<const std::uint8_t> header_bytes, const SegmentHeader& header,
                          const SpoolKey* key, std::uint64_t record_index, const RecordMeta& meta,
                          std::span<const std::uint8_t> payload) {
  if (payload.size() > kMaxRecordPayloadBytes) {
    return fail<Bytes>(ErrorCode::invalid_argument, "record payload too large");
  }
  const Bytes body = encode_body(meta, payload);
  const auto trailer = trailer_bytes(header.encrypted);
  const std::size_t after_length = 8 + body.size() + trailer;
  ByteWriter frame;
  frame.u32(static_cast<std::uint32_t>(after_length));
  frame.u64(record_index);
  Bytes out = std::move(frame).take();
  const std::size_t sealed_at = out.size();
  out.resize(sealed_at + body.size() + trailer);
  const auto sealed = std::span<std::uint8_t>(out).subspan(sealed_at);
  const auto index = index_bytes(record_index);
  if (header.encrypted) {
    if (key == nullptr) {
      return fail<Bytes>(ErrorCode::invalid_state, "an encrypted segment needs the spool key");
    }
    const auto nonce = record_nonce(header.segment_id, record_index);
    if (!segment_gcm(true, *key, header, nonce, {header_bytes, index}, body,
                     sealed.first(body.size()),
                     sealed.subspan(body.size()).first<kGcmTagBytes>())) {
      return fail<Bytes>(ErrorCode::internal_error, "record encryption failed");
    }
  } else {
    std::copy(body.begin(), body.end(), sealed.begin());
    const auto digest = sha256(kChecksumLabel, {header_bytes, index, body});
    if (!digest) {
      return fail<Bytes>(ErrorCode::internal_error, "record checksum failed");
    }
    std::copy(digest->begin(), digest->end(),
              sealed.begin() + static_cast<std::ptrdiff_t>(body.size()));
  }
  return Result<Bytes>::success(std::move(out));
}

RecordFrame next_record_frame(std::span<const std::uint8_t> bytes, std::size_t max_payload_bytes,
                              bool encrypted) noexcept {
  RecordFrame frame;
  if (bytes.size() < 4) {
    frame.status = FrameStatus::torn;
    return frame;
  }
  const std::uint64_t after_length = load_be32(bytes.first<4>());
  const std::size_t minimum = 8 + kRecordBodyFixedBytes + trailer_bytes(encrypted);
  const std::size_t maximum = minimum + std::min(max_payload_bytes, kMaxRecordPayloadBytes);
  if (after_length < minimum || after_length > maximum) {
    frame.status = FrameStatus::corrupt;
    return frame;
  }
  if (bytes.size() - 4 < after_length) {
    frame.status = FrameStatus::torn;
    return frame;
  }
  const auto total = static_cast<std::size_t>(4 + after_length);
  frame.frame = bytes.first(total);
  frame.record_index = load_be64(bytes.subspan(4).first<8>());
  frame.sealed = bytes.subspan(kRecordPrefixBytes, total - kRecordPrefixBytes);
  frame.status = FrameStatus::complete;
  return frame;
}

Result<OpenedRecord, OpenError> open_record(std::span<const std::uint8_t> header_bytes,
                                            const SegmentHeader& header, const SpoolKey* key,
                                            const RecordFrame& frame) {
  using R = Result<OpenedRecord, OpenError>;
  const auto trailer = trailer_bytes(header.encrypted);
  if (frame.status != FrameStatus::complete || frame.sealed.size() < trailer) {
    return R::failure(OpenError::unauthenticated);
  }
  const auto body_size = frame.sealed.size() - trailer;
  const auto input = frame.sealed.first(body_size);
  const auto index = index_bytes(frame.record_index);
  Bytes body(body_size);
  if (header.encrypted) {
    if (key == nullptr) {
      return R::failure(OpenError::no_key);
    }
    std::array<std::uint8_t, kGcmTagBytes> tag{};
    std::copy_n(frame.sealed.begin() + static_cast<std::ptrdiff_t>(body_size), tag.size(),
                tag.begin());
    const auto nonce = record_nonce(header.segment_id, frame.record_index);
    if (!segment_gcm(false, *key, header, nonce, {header_bytes, index}, input, body, tag)) {
      OPENSSL_cleanse(body.data(), body.size());
      return R::failure(OpenError::unauthenticated);
    }
  } else {
    const auto digest = sha256(kChecksumLabel, {header_bytes, index, input});
    if (!digest || CRYPTO_memcmp(digest->data(), frame.sealed.subspan(body_size).data(),
                                 kChecksumBytes) != 0) {
      return R::failure(OpenError::unauthenticated);
    }
    std::copy(input.begin(), input.end(), body.begin());
  }
  auto opened = decode_body(body);
  if (!opened) {
    return R::failure(OpenError::malformed_body);
  }
  return R::success(std::move(*opened));
}

}  // namespace agentforge::sensor::spool
