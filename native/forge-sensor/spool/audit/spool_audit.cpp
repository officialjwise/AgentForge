// Independent spool audit; see spool_audit.hpp. Written from native/forge-sensor/spool/FORMAT.md.
// No spool library header is included on purpose.

#include "spool_audit.hpp"

#include <algorithm>
#include <array>
#include <cstring>
#include <fstream>
#include <iterator>
#include <limits>
#include <map>
#include <memory>
#include <set>
#include <span>
#include <string_view>
#include <system_error>
#include <utility>

#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/kdf.h>
#include <openssl/params.h>

namespace agentforge::sensor::spool_audit {
namespace {

namespace fs = std::filesystem;

using Bytes = std::vector<std::uint8_t>;
using ByteSpan = std::span<const std::uint8_t>;

constexpr std::array<std::uint8_t, 8> kSegmentMagic{'A', 'F', 'S', 'P', 'O', 'O', 'L', 0};
constexpr std::array<std::uint8_t, 8> kCommitMagic{'A', 'F', 'S', 'P', 'C', 'M', 'T', 0};
constexpr std::uint16_t kSegmentMajor = 2;
constexpr std::uint16_t kStateFileMajor = 1;
constexpr std::size_t kKeyBytes = 32;
constexpr std::size_t kKeyIdBytes = 16;
constexpr std::size_t kSaltBytes = 32;
constexpr std::size_t kHeaderFixedBytes = 78;
constexpr std::size_t kMaxCollectorIdBytes = 128;
constexpr std::size_t kTagBytes = 16;
constexpr std::size_t kChecksumBytes = 32;
constexpr std::size_t kBodyFixedBytes = 96;
constexpr std::size_t kIndexBytes = 8;
constexpr std::size_t kMaxPayloadBytes = std::size_t{16} * 1024 * 1024;
constexpr std::uint64_t kMaxSegmentFileBytes = std::uint64_t{1} << 30;
constexpr std::size_t kCommitFixedBytes = 45;
constexpr std::size_t kCommitEntryBytes = 13;
constexpr std::uint32_t kMaxCommitEntries = 1'000'000;
constexpr std::uint64_t kMaxCommitFileBytes =
    kCommitFixedBytes + std::uint64_t{kMaxCommitEntries} * kCommitEntryBytes + kChecksumBytes;
constexpr std::string_view kKeyIdLabel = "agentforge.sensor.spool.key-id.v1";
constexpr std::string_view kSegmentKeyLabel = "agentforge.sensor.spool.segment-key.v1";
constexpr std::string_view kRecordChecksumLabel = "agentforge.sensor.spool.record-checksum.v1";
constexpr std::string_view kCommitLabel = "agentforge.sensor.spool.commit.v1";

using KeyIdBytes = std::array<std::uint8_t, kKeyIdBytes>;
using Digest = std::array<std::uint8_t, 32>;

// ---------------------------------------------------------------------------------------------
// Bytes, hex, bounds-checked reading
// ---------------------------------------------------------------------------------------------

std::string to_hex(ByteSpan bytes) {
  constexpr std::string_view kDigits = "0123456789abcdef";
  std::string text;
  text.reserve(bytes.size() * 2);
  for (const std::uint8_t byte : bytes) {
    text.push_back(kDigits[byte >> 4U]);
    text.push_back(kDigits[byte & 0x0FU]);
  }
  return text;
}

std::string to_uuid_text(ByteSpan bytes) {
  const std::string hex = to_hex(bytes);
  return hex.substr(0, 8) + "-" + hex.substr(8, 4) + "-" + hex.substr(12, 4) + "-" +
         hex.substr(16, 4) + "-" + hex.substr(20, 12);
}

std::uint64_t be(ByteSpan bytes) {
  std::uint64_t value = 0;
  for (const std::uint8_t byte : bytes) {
    value = (value << 8U) | byte;
  }
  return value;
}

void append_be32(Bytes& out, std::uint32_t value) {
  for (int shift = 24; shift >= 0; shift -= 8) {
    out.push_back(static_cast<std::uint8_t>(value >> static_cast<unsigned>(shift)));
  }
}

void append_be64(Bytes& out, std::uint64_t value) {
  for (int shift = 56; shift >= 0; shift -= 8) {
    out.push_back(static_cast<std::uint8_t>(value >> static_cast<unsigned>(shift)));
  }
}

void append_text(Bytes& out, std::string_view text) {
  out.insert(out.end(), text.begin(), text.end());
}

/// Reads from a span; every read is checked, a short read sets `ok` to false and returns zeros.
class Reader {
 public:
  explicit Reader(ByteSpan bytes) : bytes_(bytes) {}
  [[nodiscard]] bool ok() const noexcept { return ok_; }
  [[nodiscard]] std::size_t remaining() const noexcept { return bytes_.size() - position_; }
  [[nodiscard]] std::size_t position() const noexcept { return position_; }
  ByteSpan take(std::size_t count) {
    if (!ok_ || count > remaining()) {
      ok_ = false;
      return {};
    }
    const ByteSpan out = bytes_.subspan(position_, count);
    position_ += count;
    return out;
  }
  std::uint8_t u8() { return static_cast<std::uint8_t>(be(take(1))); }
  std::uint16_t u16() { return static_cast<std::uint16_t>(be(take(2))); }
  std::uint32_t u32() { return static_cast<std::uint32_t>(be(take(4))); }
  std::uint64_t u64() { return be(take(8)); }

 private:
  ByteSpan bytes_;
  std::size_t position_{0};
  bool ok_{true};
};

// ---------------------------------------------------------------------------------------------
// OpenSSL
// ---------------------------------------------------------------------------------------------

struct KdfDeleter {
  void operator()(EVP_KDF* kdf) const noexcept { EVP_KDF_free(kdf); }
};
struct KdfCtxDeleter {
  void operator()(EVP_KDF_CTX* ctx) const noexcept { EVP_KDF_CTX_free(ctx); }
};
struct CipherCtxDeleter {
  void operator()(EVP_CIPHER_CTX* ctx) const noexcept { EVP_CIPHER_CTX_free(ctx); }
};
struct MdCtxDeleter {
  void operator()(EVP_MD_CTX* ctx) const noexcept { EVP_MD_CTX_free(ctx); }
};

/// SHA-256 over the concatenation of the parts; nullopt only when OpenSSL fails.
std::optional<Digest> sha256(std::initializer_list<ByteSpan> parts) {
  const std::unique_ptr<EVP_MD_CTX, MdCtxDeleter> ctx(EVP_MD_CTX_new());
  if (!ctx || EVP_DigestInit_ex(ctx.get(), EVP_sha256(), nullptr) != 1) {
    return std::nullopt;
  }
  for (const ByteSpan part : parts) {
    if (!part.empty() && EVP_DigestUpdate(ctx.get(), part.data(), part.size()) != 1) {
      return std::nullopt;
    }
  }
  Digest digest{};
  unsigned int length = 0;
  if (EVP_DigestFinal_ex(ctx.get(), digest.data(), &length) != 1 || length != digest.size()) {
    return std::nullopt;
  }
  return digest;
}

/// SHA-256(label, a zero byte, parts...) as every labelled digest of FORMAT.md.
std::optional<Digest> labelled_sha256(std::string_view label,
                                      std::initializer_list<ByteSpan> parts) {
  Bytes prefix;
  append_text(prefix, label);
  prefix.push_back(0);
  Bytes joined = std::move(prefix);
  for (const ByteSpan part : parts) {
    joined.insert(joined.end(), part.begin(), part.end());
  }
  return sha256({joined});
}

/// A secret that is wiped when it goes out of scope.
template <std::size_t N>
struct Secret {
  std::array<std::uint8_t, N> bytes{};
  Secret() = default;
  Secret(const Secret&) = delete;
  Secret& operator=(const Secret&) = delete;
  Secret(Secret&&) = delete;
  Secret& operator=(Secret&&) = delete;
  ~Secret() { OPENSSL_cleanse(bytes.data(), bytes.size()); }
};

/// HKDF-SHA256 (RFC 5869, extract then expand): ikm = the spool key, salt = the segment salt,
/// info = label, a zero byte and the segment ID (4 bytes, big-endian).
bool derive_segment_key(ByteSpan spool_key, ByteSpan salt, std::uint32_t segment_id,
                        Secret<kKeyBytes>& out) {
  Bytes info;
  append_text(info, kSegmentKeyLabel);
  info.push_back(0);
  append_be32(info, segment_id);
  const std::unique_ptr<EVP_KDF, KdfDeleter> kdf(EVP_KDF_fetch(nullptr, "HKDF", nullptr));
  if (!kdf) {
    return false;
  }
  const std::unique_ptr<EVP_KDF_CTX, KdfCtxDeleter> ctx(EVP_KDF_CTX_new(kdf.get()));
  if (!ctx) {
    return false;
  }
  // OSSL_PARAM takes non-const pointers but HKDF only reads the key and the salt, so work on
  // copies; the key copy is wiped at once.
  Secret<kKeyBytes> key_copy;
  std::copy_n(spool_key.begin(), std::min(spool_key.size(), key_copy.bytes.size()),
              key_copy.bytes.begin());
  Bytes salt_copy(salt.begin(), salt.end());
  std::array<char, 7> digest_name{"SHA256"};
  std::array<OSSL_PARAM, 5> params{
      OSSL_PARAM_construct_utf8_string(OSSL_KDF_PARAM_DIGEST, digest_name.data(), 0),
      OSSL_PARAM_construct_octet_string(OSSL_KDF_PARAM_KEY, key_copy.bytes.data(),
                                        key_copy.bytes.size()),
      OSSL_PARAM_construct_octet_string(OSSL_KDF_PARAM_SALT, salt_copy.data(), salt_copy.size()),
      OSSL_PARAM_construct_octet_string(OSSL_KDF_PARAM_INFO, info.data(), info.size()),
      OSSL_PARAM_construct_end()};
  return EVP_KDF_derive(ctx.get(), out.bytes.data(), out.bytes.size(), params.data()) == 1;
}

/// AES-256-GCM decryption with a 12-byte nonce, AAD and a 16-byte tag; nullopt on a tag mismatch.
std::optional<Bytes> gcm_open(const Secret<kKeyBytes>& key, ByteSpan nonce, ByteSpan aad,
                              ByteSpan ciphertext, ByteSpan tag) {
  const std::unique_ptr<EVP_CIPHER_CTX, CipherCtxDeleter> ctx(EVP_CIPHER_CTX_new());
  if (!ctx || EVP_DecryptInit_ex(ctx.get(), EVP_aes_256_gcm(), nullptr, nullptr, nullptr) != 1 ||
      EVP_CIPHER_CTX_ctrl(ctx.get(), EVP_CTRL_GCM_SET_IVLEN, static_cast<int>(nonce.size()),
                          nullptr) != 1 ||
      EVP_DecryptInit_ex(ctx.get(), nullptr, nullptr, key.bytes.data(), nonce.data()) != 1) {
    return std::nullopt;
  }
  int written = 0;
  if (EVP_DecryptUpdate(ctx.get(), nullptr, &written, aad.data(), static_cast<int>(aad.size())) !=
      1) {
    return std::nullopt;
  }
  Bytes plain(ciphertext.size());
  int plain_length = 0;
  if (!ciphertext.empty()) {
    if (EVP_DecryptUpdate(ctx.get(), plain.data(), &plain_length, ciphertext.data(),
                          static_cast<int>(ciphertext.size())) != 1) {
      return std::nullopt;
    }
  }
  std::array<std::uint8_t, kTagBytes> tag_copy{};
  std::memcpy(tag_copy.data(), tag.data(), tag_copy.size());
  if (EVP_CIPHER_CTX_ctrl(ctx.get(), EVP_CTRL_GCM_SET_TAG, static_cast<int>(tag_copy.size()),
                          tag_copy.data()) != 1) {
    return std::nullopt;
  }
  // GCM is a stream mode: the final call writes no bytes, it only checks the tag.
  std::array<std::uint8_t, 16> final_block{};
  int final_length = 0;
  if (EVP_DecryptFinal_ex(ctx.get(), final_block.data(), &final_length) <= 0 || final_length != 0 ||
      static_cast<std::size_t>(plain_length) != ciphertext.size()) {
    return std::nullopt;
  }
  return plain;
}

bool equal_constant_time(ByteSpan left, ByteSpan right) {
  return left.size() == right.size() && CRYPTO_memcmp(left.data(), right.data(), left.size()) == 0;
}

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------

/// Reads a whole regular file of at most `limit` bytes. Returns an error text, empty on success.
std::string read_regular_file(const fs::path& path, std::uint64_t limit, Bytes& out) {
  std::error_code ec;
  const fs::file_status status = fs::symlink_status(path, ec);
  if (ec) {
    return "cannot stat " + path.string() + ": " + ec.message();
  }
  if (fs::is_symlink(status)) {
    return "refusing symbolic link " + path.string();
  }
  if (!fs::is_regular_file(status)) {
    return path.string() + " is not a regular file";
  }
  const std::uintmax_t size = fs::file_size(path, ec);
  if (ec) {
    return "cannot size " + path.string() + ": " + ec.message();
  }
  if (size > limit) {
    return path.string() + " is larger than the audit limit";
  }
  std::ifstream stream(path, std::ios::binary);
  if (!stream) {
    return "cannot open " + path.string();
  }
  out.assign(std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>());
  if (out.size() != size) {
    return "short read of " + path.string();
  }
  return {};
}

/// "segment-" + ten decimal digits + ".afs"; the ID must be 1 to 4294967295.
bool parse_segment_name(const std::string& name, bool& well_formed, std::uint32_t& id) {
  constexpr std::string_view kPrefix = "segment-";
  constexpr std::string_view kSuffix = ".afs";
  well_formed = false;
  if (name.size() != kPrefix.size() + 10 + kSuffix.size() || !name.starts_with(kPrefix) ||
      name.compare(name.size() - kSuffix.size(), kSuffix.size(), kSuffix) != 0) {
    return false;
  }
  std::uint64_t value = 0;
  for (std::size_t index = kPrefix.size(); index < kPrefix.size() + 10; ++index) {
    if (name[index] < '0' || name[index] > '9') {
      return false;
    }
    value = value * 10 + static_cast<std::uint64_t>(name[index] - '0');
  }
  well_formed = true;
  if (value == 0 || value > std::numeric_limits<std::uint32_t>::max()) {
    return false;
  }
  id = static_cast<std::uint32_t>(value);
  return true;
}

// ---------------------------------------------------------------------------------------------
// The audit
// ---------------------------------------------------------------------------------------------

struct Header {
  bool encrypted{false};
  std::uint32_t segment_id{0};
  std::uint64_t stream_epoch{0};
  KeyIdBytes key_id{};
  std::array<std::uint8_t, kSaltBytes> salt{};
  std::string collector_id;
  Bytes raw;
};

/// Parses and validates the header; returns a reason text when it cannot be trusted. `torn` is set
/// when the file ends before the header does.
std::string parse_header(ByteSpan bytes, std::uint32_t name_id, Header& header, bool& torn) {
  torn = false;
  if (bytes.size() < kHeaderFixedBytes) {
    torn = true;
    return "header cut short";
  }
  Reader reader(bytes);
  const ByteSpan magic = reader.take(kSegmentMagic.size());
  const std::uint16_t major = reader.u16();
  static_cast<void>(reader.u16());  // minor: any
  const std::uint16_t flags = reader.u16();
  const std::uint16_t reserved = reader.u16();
  header.segment_id = reader.u32();
  header.stream_epoch = reader.u64();
  const ByteSpan key_id = reader.take(kKeyIdBytes);
  const ByteSpan salt = reader.take(kSaltBytes);
  const std::uint16_t collector_length = reader.u16();
  if (!reader.ok()) {
    torn = true;
    return "header cut short";
  }
  if (!std::equal(magic.begin(), magic.end(), kSegmentMagic.begin())) {
    return "bad magic";
  }
  if (major != kSegmentMajor) {
    return "unsupported segment major version " + std::to_string(major);
  }
  if ((flags & ~std::uint16_t{1}) != 0) {
    return "unknown flag bits";
  }
  if (reserved != 0) {
    return "reserved field is not zero";
  }
  if (header.segment_id != name_id) {
    return "segment ID " + std::to_string(header.segment_id) + " differs from the file name";
  }
  if (collector_length < 1 || collector_length > kMaxCollectorIdBytes) {
    return "collector ID length out of range";
  }
  if (reader.remaining() < collector_length) {
    torn = true;
    return "header cut short";
  }
  const ByteSpan collector = reader.take(collector_length);
  for (const std::uint8_t byte : collector) {
    if (byte < 0x21 || byte > 0x7E) {
      return "collector ID has a character that is not printable ASCII";
    }
  }
  header.encrypted = (flags & 1U) != 0;
  std::copy(key_id.begin(), key_id.end(), header.key_id.begin());
  std::copy(salt.begin(), salt.end(), header.salt.begin());
  header.collector_id.assign(collector.begin(), collector.end());
  header.raw.assign(bytes.begin(), bytes.begin() + static_cast<std::ptrdiff_t>(reader.position()));
  return {};
}

struct Body {
  RecordKind kind{RecordKind::batch};
  std::uint8_t reason{0};
  ByteSpan record_id;
  ByteSpan boot_id;
  std::uint64_t stream_epoch{0};
  ByteSpan stream_nonce;
  std::uint64_t first_sequence{0};
  std::uint64_t last_sequence{0};
  std::uint32_t event_count{0};
  std::uint32_t dropped_batches{0};
  std::uint64_t created_ns{0};
  ByteSpan payload;
};

/// Parses the 96-byte body and the payload; returns a reason text when it is invalid.
std::string parse_body(ByteSpan bytes, Body& body) {
  if (bytes.size() < kBodyFixedBytes) {
    return "body shorter than 96 bytes";
  }
  Reader reader(bytes);
  const std::uint8_t kind = reader.u8();
  body.reason = reader.u8();
  const std::uint16_t reserved = reader.u16();
  body.record_id = reader.take(16);
  body.boot_id = reader.take(16);
  body.stream_epoch = reader.u64();
  body.stream_nonce = reader.take(16);
  body.first_sequence = reader.u64();
  body.last_sequence = reader.u64();
  body.event_count = reader.u32();
  body.dropped_batches = reader.u32();
  body.created_ns = reader.u64();
  const std::uint32_t payload_length = reader.u32();
  if (!reader.ok()) {
    return "body shorter than 96 bytes";
  }
  if (kind != 1 && kind != 2) {
    return "unknown record kind";
  }
  body.kind = kind == 1 ? RecordKind::batch : RecordKind::loss_marker;
  if (reserved != 0) {
    return "reserved field is not zero";
  }
  if (body.first_sequence > body.last_sequence) {
    return "first sequence is after the last";
  }
  if (payload_length > kMaxPayloadBytes || payload_length != reader.remaining()) {
    return "payload length does not match the body";
  }
  if (body.kind == RecordKind::batch) {
    if (body.reason != 0) {
      return "a batch has a loss reason";
    }
    if (body.dropped_batches != 0) {
      return "a batch reports dropped batches";
    }
  } else {
    if (body.reason != 1) {
      return "unknown loss reason";
    }
    if (payload_length != 0) {
      return "a loss marker has a payload";
    }
    if (body.dropped_batches < 1) {
      return "a loss marker reports no dropped batch";
    }
  }
  body.payload = reader.take(payload_length);
  return {};
}

/// One frame of a segment, after its length was checked and found whole.
struct Frame {
  std::size_t offset{0};
  std::uint64_t index{0};
  ByteSpan index_bytes;
  ByteSpan sealed;
  ByteSpan tail;
};

/// What the frames of one segment are read with.
// NOLINTBEGIN(cppcoreguidelines-avoid-const-or-ref-data-members): a short-lived bundle of the
// segment being read; it never outlives the references it holds.
struct SegmentContext {
  const Header& header;
  SegmentReport& segment;
  const Secret<kKeyBytes>& key;
  bool can_decrypt{false};
  // NOLINTEND(cppcoreguidelines-avoid-const-or-ref-data-members)
  std::size_t trailer{0};
  std::optional<std::uint64_t> last_index;
};

class Auditor {
 public:
  Auditor(AuditReport& report, std::optional<Bytes> key, bool keep_payloads)
      : report_(report), key_(std::move(key)), keep_payloads_(keep_payloads) {
    if (key_) {
      const auto id = labelled_sha256(kKeyIdLabel, {*key_});
      if (id) {
        std::copy_n(id->begin(), derived_key_id_.size(), derived_key_id_.begin());
        report_.key_id_hex = to_hex(derived_key_id_);
      }
    }
  }
  ~Auditor() {
    if (key_) {
      OPENSSL_cleanse(key_->data(), key_->size());
    }
  }
  Auditor(const Auditor&) = delete;
  Auditor& operator=(const Auditor&) = delete;
  Auditor(Auditor&&) = delete;
  Auditor& operator=(Auditor&&) = delete;

  /// Audits one segment; returns false when the audit cannot continue (fatal error recorded).
  bool audit_segment(const fs::path& path, const std::string& file_name, std::uint32_t name_id);
  void audit_commit(const fs::path& path);
  void finish();

 private:
  struct Position {
    std::uint32_t segment_id;
    std::uint64_t record_index;
    friend auto operator<=>(const Position&, const Position&) = default;
  };

  void unauthenticated(const SegmentContext& context, std::uint64_t offset, std::string reason) {
    report_.unauthenticated.push_back({context.segment.segment_id, offset, std::move(reason)});
    ++context.segment.unauthenticated_frames;
  }
  void torn(const SegmentContext& context, std::uint64_t offset, std::string detail) {
    report_.torn.push_back({context.segment.segment_id, offset, std::move(detail)});
    ++context.segment.torn_frames;
  }

  void note_bad_header(const std::string& file_name, std::uint32_t name_id, std::size_t size,
                       const std::string& problem, bool header_torn);
  bool prepare_segment_key(const Header& header, SegmentReport& segment,
                           Secret<kKeyBytes>& segment_key, bool& can_decrypt);
  bool read_frames(ByteSpan all, SegmentContext& context);
  std::optional<Frame> next_frame(ByteSpan all, std::size_t& offset, const SegmentContext& context);
  /// Authenticates the frame; returns the reason it did not, empty on success.
  static std::string authenticate(const Frame& frame, const SegmentContext& context, Bytes& plain);
  /// Accepts a parsed record; false when the audit cannot continue.
  bool accept_record(const Frame& frame, const Body& body, SegmentContext& context);
  std::string parse_commit(ByteSpan content, CommitReport& commit);

  AuditReport& report_;
  std::optional<Bytes> key_;
  bool keep_payloads_{false};
  KeyIdBytes derived_key_id_{};
  std::optional<std::string> collector_id_;
  std::set<std::string> record_ids_;
  int encrypted_segments_{0};
  int plain_segments_{0};
};

void Auditor::note_bad_header(const std::string& file_name, std::uint32_t name_id, std::size_t size,
                              const std::string& problem, bool header_torn) {
  if (!header_torn) {
    report_.bad_segments.push_back({file_name, name_id, problem});
    return;
  }
  // A header cut short never held a record: the header is fsynced before any record.
  report_.torn.push_back({name_id, 0, problem});
  SegmentReport segment;
  segment.segment_id = name_id;
  segment.file_name = file_name;
  segment.size_bytes = size;
  segment.torn_frames = 1;
  report_.segments.push_back(std::move(segment));
}

bool Auditor::prepare_segment_key(const Header& header, SegmentReport& segment,
                                  Secret<kKeyBytes>& segment_key, bool& can_decrypt) {
  can_decrypt = false;
  if (!header.encrypted) {
    return true;
  }
  if (!key_) {
    report_.fatal_error =
        "segment " + segment.file_name + " is encrypted and the spool key was not read";
    return false;
  }
  segment.key_id_matches = equal_constant_time(header.key_id, derived_key_id_);
  if (!segment.key_id_matches) {
    report_.bad_segments.push_back(
        {segment.file_name, segment.segment_id, "the header's key ID differs from the key's ID"});
    return true;
  }
  can_decrypt = derive_segment_key(*key_, header.salt, segment.segment_id, segment_key);
  if (!can_decrypt) {
    report_.fatal_error = "HKDF failed in OpenSSL";
  }
  return can_decrypt;
}

bool Auditor::audit_segment(const fs::path& path, const std::string& file_name,
                            std::uint32_t name_id) {
  Bytes bytes;
  if (const std::string problem = read_regular_file(path, kMaxSegmentFileBytes, bytes);
      !problem.empty()) {
    if (problem.starts_with("refusing symbolic link")) {
      report_.fatal_error = problem;
      return false;
    }
    report_.bad_segments.push_back({file_name, name_id, problem});
    return true;
  }
  Header header;
  bool header_torn = false;
  if (const std::string problem = parse_header(bytes, name_id, header, header_torn);
      !problem.empty()) {
    note_bad_header(file_name, name_id, bytes.size(), problem, header_torn);
    return true;
  }

  SegmentReport segment;
  segment.segment_id = name_id;
  segment.file_name = file_name;
  segment.size_bytes = bytes.size();
  segment.encrypted = header.encrypted;
  segment.collector_id = header.collector_id;
  segment.stream_epoch = header.stream_epoch;
  segment.key_id_hex = to_hex(header.key_id);
  ++(header.encrypted ? encrypted_segments_ : plain_segments_);
  if (!collector_id_) {
    collector_id_ = header.collector_id;
  } else if (*collector_id_ != header.collector_id) {
    report_.bad_segments.push_back(
        {file_name, name_id,
         "collector ID \"" + header.collector_id + "\" differs from \"" + *collector_id_ + "\""});
  }

  Secret<kKeyBytes> segment_key;
  bool can_decrypt = false;
  if (!prepare_segment_key(header, segment, segment_key, can_decrypt)) {
    return false;
  }
  SegmentContext context{
      header,      segment, segment_key, can_decrypt, header.encrypted ? kTagBytes : kChecksumBytes,
      std::nullopt};
  const bool proceed = read_frames(bytes, context);
  report_.segments.push_back(std::move(segment));
  return proceed;
}

/// Frames the next record at `offset` and advances past it; nullopt at the end of the segment or
/// where framing stops (a torn or impossible frame, recorded).
std::optional<Frame> Auditor::next_frame(ByteSpan all, std::size_t& offset,
                                         const SegmentContext& context) {
  const std::size_t min_frame = kIndexBytes + kBodyFixedBytes + context.trailer;
  const std::size_t max_frame = min_frame + kMaxPayloadBytes;
  const std::size_t left = all.size() - offset;
  if (left < 4) {
    torn(context, offset, "incomplete length prefix (" + std::to_string(left) + " bytes)");
    return std::nullopt;
  }
  const std::uint64_t length = be(all.subspan(offset, 4));
  if (length < min_frame || length > max_frame) {
    unauthenticated(context, offset, "impossible_length");
    return std::nullopt;  // the rest of the segment cannot be framed
  }
  if (left - 4 < length) {
    torn(context, offset,
         "incomplete frame (" + std::to_string(left - 4) + " of " + std::to_string(length) +
             " bytes)");
    return std::nullopt;
  }
  const ByteSpan frame_bytes = all.subspan(offset + 4, static_cast<std::size_t>(length));
  Frame frame;
  frame.offset = offset;
  frame.index_bytes = frame_bytes.first(kIndexBytes);
  frame.index = be(frame.index_bytes);
  const std::size_t body_length = frame_bytes.size() - kIndexBytes - context.trailer;
  frame.sealed = frame_bytes.subspan(kIndexBytes, body_length);
  frame.tail = frame_bytes.subspan(kIndexBytes + body_length);
  offset += 4 + static_cast<std::size_t>(length);
  return frame;
}

std::string Auditor::authenticate(const Frame& frame, const SegmentContext& context, Bytes& plain) {
  const Header& header = context.header;
  if (!header.encrypted) {
    const auto checksum =
        labelled_sha256(kRecordChecksumLabel, {header.raw, frame.index_bytes, frame.sealed});
    if (!checksum || !equal_constant_time(*checksum, frame.tail)) {
      return "checksum_mismatch";
    }
    plain.assign(frame.sealed.begin(), frame.sealed.end());
    return {};
  }
  if (!context.can_decrypt) {
    return "wrong_key";
  }
  Bytes nonce;
  append_be32(nonce, header.segment_id);
  append_be64(nonce, frame.index);
  Bytes aad = header.raw;
  aad.insert(aad.end(), frame.index_bytes.begin(), frame.index_bytes.end());
  auto opened = gcm_open(context.key, nonce, aad, frame.sealed, frame.tail);
  if (!opened) {
    return "authentication_failed";
  }
  plain = std::move(*opened);
  return {};
}

bool Auditor::accept_record(const Frame& frame, const Body& body, SegmentContext& context) {
  const std::uint32_t segment_id = context.segment.segment_id;
  const std::uint64_t expected = context.last_index ? *context.last_index + 1 : 0;
  if (frame.index > expected) {
    report_.index_gaps.push_back({segment_id, expected, frame.index});
  }
  context.last_index = frame.index;

  AuditRecord record;
  record.segment_id = segment_id;
  record.record_index = frame.index;
  record.kind = body.kind;
  record.loss_reason = body.reason == 1 ? "spool_budget" : "none";
  record.record_id_hex = to_hex(body.record_id);
  record.boot_id = to_uuid_text(body.boot_id);
  record.stream_epoch = body.stream_epoch;
  record.stream_nonce_hex = to_hex(body.stream_nonce);
  record.first_sequence = body.first_sequence;
  record.last_sequence = body.last_sequence;
  record.event_count = body.event_count;
  record.dropped_batches = body.dropped_batches;
  record.created_monotonic_ns = body.created_ns;
  record.payload_length = static_cast<std::uint32_t>(body.payload.size());
  const auto digest = sha256({body.payload});
  if (!digest) {
    report_.fatal_error = "SHA-256 failed in OpenSSL";
    return false;
  }
  record.payload_sha256_hex = to_hex(*digest);
  if (keep_payloads_) {
    record.payload.assign(body.payload.begin(), body.payload.end());
  }
  record.duplicate_record_id = !record_ids_.insert(record.record_id_hex).second;
  report_.records.push_back(std::move(record));
  ++context.segment.authenticated_records;
  return true;
}

bool Auditor::read_frames(ByteSpan all, SegmentContext& context) {
  std::size_t offset = context.header.raw.size();
  while (offset < all.size()) {
    const std::size_t frame_offset = offset;
    const std::optional<Frame> frame = next_frame(all, offset, context);
    if (!frame) {
      break;
    }
    Bytes plain;
    if (const std::string reason = authenticate(*frame, context, plain); !reason.empty()) {
      unauthenticated(context, frame_offset, reason);
      continue;
    }
    Body body;
    if (const std::string problem = parse_body(plain, body); !problem.empty()) {
      unauthenticated(context, frame_offset, "invalid_body: " + problem);
      continue;
    }
    if (context.last_index && frame->index <= *context.last_index) {
      unauthenticated(context, frame_offset, "repeated_or_decreasing_index");
      continue;
    }
    if (!accept_record(*frame, body, context)) {
      return false;
    }
  }
  return true;
}

/// Parses the checksummed commit bytes; returns why they are not valid, empty when they are.
std::string Auditor::parse_commit(ByteSpan content, CommitReport& commit) {
  Reader reader(content);
  const ByteSpan magic = reader.take(kCommitMagic.size());
  const std::uint16_t major = reader.u16();
  static_cast<void>(reader.u16());
  const ByteSpan key_id = reader.take(kKeyIdBytes);
  const std::uint8_t has_pointer = reader.u8();
  const std::uint32_t pointer_segment = reader.u32();
  const std::uint64_t pointer_index = reader.u64();
  const std::uint32_t extras = reader.u32();
  if (!reader.ok() || !std::equal(magic.begin(), magic.end(), kCommitMagic.begin())) {
    return "bad magic";
  }
  commit.key_id_hex = to_hex(key_id);
  if (major != kStateFileMajor) {
    return "unsupported commit state major version " + std::to_string(major);
  }
  if (has_pointer > 1) {
    return "the settled-through flag is neither 0 nor 1";
  }
  if (extras > kMaxCommitEntries ||
      reader.remaining() != std::uint64_t{extras} * kCommitEntryBytes) {
    return "out-of-order entry count does not match the file size";
  }
  // Encrypted spools bind the state to the key's ID; an unencrypted one has the zero ID.
  const bool encrypted_spool =
      encrypted_segments_ > 0 || (plain_segments_ == 0 && !report_.key_id_hex.empty());
  KeyIdBytes expected{};
  if (encrypted_spool) {
    expected = derived_key_id_;
  }
  if (!equal_constant_time(key_id, expected)) {
    return "the commit state belongs to another key";
  }
  std::vector<SettledEntry> entries;
  entries.reserve(extras);
  for (std::uint32_t index = 0; index < extras; ++index) {
    SettledEntry entry;
    entry.segment_id = reader.u32();
    entry.record_index = reader.u64();
    const std::uint8_t state = reader.u8();
    if (state != 1 && state != 2) {
      return "an out-of-order entry has an unknown state";
    }
    entry.state = state == 2 ? SettledState::quarantined : SettledState::acknowledged;
    entries.push_back(entry);
  }
  if (has_pointer == 1) {
    commit.settled_through = SettledThrough{pointer_segment, pointer_index};
  }
  commit.out_of_order = std::move(entries);
  return {};
}

void Auditor::audit_commit(const fs::path& path) {
  CommitReport& commit = report_.commit;
  std::error_code ec;
  const fs::file_status status = fs::symlink_status(path, ec);
  if (ec || !fs::exists(status)) {
    return;  // never acknowledged anything: no commit state
  }
  commit.present = true;
  Bytes bytes;
  if (const std::string problem = read_regular_file(path, kMaxCommitFileBytes, bytes);
      !problem.empty()) {
    if (problem.starts_with("refusing symbolic link")) {
      report_.fatal_error = problem;
    } else {
      commit.problem = problem;
    }
    return;
  }
  if (bytes.size() < kCommitFixedBytes + kChecksumBytes) {
    commit.problem = "shorter than the smallest commit state";
    return;
  }
  const ByteSpan content = ByteSpan(bytes).first(bytes.size() - kChecksumBytes);
  const ByteSpan stored = ByteSpan(bytes).last(kChecksumBytes);
  const auto checksum = labelled_sha256(kCommitLabel, {content});
  if (!checksum || !equal_constant_time(*checksum, stored)) {
    commit.problem = "checksum mismatch";
    return;
  }
  commit.problem = parse_commit(content, commit);
  commit.valid = commit.problem.empty();
}

void Auditor::finish() {
  if (encrypted_segments_ > 0 && plain_segments_ == 0) {
    report_.encrypted = true;
  } else if (plain_segments_ > 0 && encrypted_segments_ == 0) {
    report_.encrypted = false;
  }
  const CommitReport& commit = report_.commit;
  std::map<Position, SettledState> out_of_order;
  if (commit.valid) {
    for (const SettledEntry& entry : commit.out_of_order) {
      out_of_order.emplace(Position{entry.segment_id, entry.record_index}, entry.state);
    }
  }
  AuditSummary& summary = report_.summary;
  for (AuditRecord& record : report_.records) {
    record.settled = SettledState::unsettled;
    if (commit.valid) {
      const Position position{record.segment_id, record.record_index};
      if (commit.settled_through && position <= Position{commit.settled_through->segment_id,
                                                         commit.settled_through->record_index}) {
        record.settled = SettledState::acknowledged;
      } else if (const auto found = out_of_order.find(position); found != out_of_order.end()) {
        record.settled = found->second;
      }
    }
    ++summary.records;
    ++(record.kind == RecordKind::batch ? summary.batches : summary.loss_markers);
    switch (record.settled) {
      case SettledState::unsettled:
        ++summary.unsettled;
        break;
      case SettledState::acknowledged:
        ++summary.acknowledged;
        break;
      case SettledState::quarantined:
        ++summary.quarantined;
        break;
    }
    if (record.duplicate_record_id) {
      ++summary.duplicate_record_ids;
    }
  }
  summary.segments = report_.segments.size();
  summary.unauthenticated = report_.unauthenticated.size();
  summary.torn = report_.torn.size();
  summary.bad_segments = report_.bad_segments.size();
  summary.index_gaps = report_.index_gaps.size();
}

/// The key bytes, or an error text. A key file is exactly 32 raw bytes.
std::string load_key(const fs::path& path, Bytes& key) {
  if (std::string problem = read_regular_file(path, kKeyBytes + 1, key); !problem.empty()) {
    return problem;
  }
  if (key.size() != kKeyBytes) {
    OPENSSL_cleanse(key.data(), key.size());
    key.clear();
    return "the key file " + path.string() + " is not 32 bytes";
  }
  return {};
}

/// Reads the explicit key file, or the default one when it exists. An error text, empty on
/// success; `key` stays empty when the default key file is absent.
std::string load_optional_key(const fs::path& state_dir, const std::optional<fs::path>& key_file,
                              std::optional<Bytes>& key) {
  const fs::path key_path = key_file ? *key_file : state_dir / "spool.key";
  std::error_code ec;
  const bool exists = fs::symlink_status(key_path, ec).type() != fs::file_type::not_found;
  if (!key_file && !exists) {
    return {};
  }
  Bytes bytes;
  if (std::string problem = load_key(key_path, bytes); !problem.empty()) {
    return problem;
  }
  key = std::move(bytes);
  return {};
}

struct Candidate {
  std::uint32_t segment_id;
  std::string file_name;
};

/// Lists the state directory: segments by ID, other entries by name. Symbolic links are refused.
/// An error text, empty on success.
std::string list_state_directory(const fs::path& state_dir, AuditReport& report,
                                 std::vector<Candidate>& candidates) {
  std::error_code ec;
  fs::directory_iterator iterator(state_dir, ec);
  if (ec) {
    return "cannot list " + state_dir.string() + ": " + ec.message();
  }
  for (const fs::directory_iterator end; iterator != end; iterator.increment(ec)) {
    if (ec) {
      return "cannot list " + state_dir.string() + ": " + ec.message();
    }
    const std::string name = iterator->path().filename().string();
    std::error_code entry_ec;
    const fs::file_status status = iterator->symlink_status(entry_ec);
    if (entry_ec) {
      return "cannot stat " + name + ": " + entry_ec.message();
    }
    if (fs::is_symlink(status)) {
      return "refusing symbolic link " + (state_dir / name).string();
    }
    bool well_formed = false;
    std::uint32_t id = 0;
    if (parse_segment_name(name, well_formed, id)) {
      candidates.push_back({id, name});
    } else if (well_formed) {
      report.bad_segments.push_back(
          {name, std::nullopt, "segment ID in the file name is not valid"});
    } else if (name != "commit") {
      report.ignored_entries.push_back(name);
    }
  }
  std::sort(candidates.begin(), candidates.end(),
            [](const Candidate& left, const Candidate& right) {
              return left.segment_id < right.segment_id;
            });
  std::sort(report.ignored_entries.begin(), report.ignored_entries.end());
  return {};
}

}  // namespace

std::size_t AuditReport::integrity_findings() const noexcept {
  return unauthenticated.size() + torn.size() + bad_segments.size() + index_gaps.size() +
         ((commit.present && !commit.valid) ? 1U : 0U);
}

AuditReport audit_state_directory(const fs::path& state_dir,
                                  const std::optional<fs::path>& key_file, bool keep_payloads) {
  AuditReport report;
  std::error_code ec;
  const fs::file_status dir_status = fs::symlink_status(state_dir, ec);
  if (ec || !fs::exists(dir_status)) {
    report.fatal_error = "cannot read the state directory " + state_dir.string();
    return report;
  }
  if (fs::is_symlink(dir_status)) {
    report.fatal_error = "refusing symbolic link " + state_dir.string();
    return report;
  }
  if (!fs::is_directory(dir_status)) {
    report.fatal_error = state_dir.string() + " is not a directory";
    return report;
  }

  // An explicit key file must be readable; the default may be absent (unencrypted test mode).
  std::optional<Bytes> key;
  if (std::string problem = load_optional_key(state_dir, key_file, key); !problem.empty()) {
    report.fatal_error = std::move(problem);
    return report;
  }
  std::vector<Candidate> candidates;
  if (std::string problem = list_state_directory(state_dir, report, candidates); !problem.empty()) {
    report.fatal_error = std::move(problem);
    return report;
  }
  Auditor auditor(report, std::move(key), keep_payloads);
  for (const Candidate& candidate : candidates) {
    if (!auditor.audit_segment(state_dir / candidate.file_name, candidate.file_name,
                               candidate.segment_id)) {
      return report;
    }
  }
  auditor.audit_commit(state_dir / "commit");
  if (report.fatal_error) {
    return report;
  }
  auditor.finish();
  return report;
}

}  // namespace agentforge::sensor::spool_audit
