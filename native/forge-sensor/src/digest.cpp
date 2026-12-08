#include "agentforge/sensor/digest.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <ios>
#include <memory>
#include <string>
#include <string_view>
#include <system_error>

#include <openssl/evp.h>

namespace agentforge::sensor {
namespace {

constexpr std::string_view kPrefix = "sha256:";
constexpr std::size_t kSha256Bytes = 32;
constexpr std::size_t kChunkBytes = std::size_t{64} * 1024;

struct ContextDeleter {
  void operator()(EVP_MD_CTX* context) const noexcept { EVP_MD_CTX_free(context); }
};
using Context = std::unique_ptr<EVP_MD_CTX, ContextDeleter>;

// One SHA-256 computation; update() may be called repeatedly.
class Sha256 {
 public:
  [[nodiscard]] bool begin() {
    context_.reset(EVP_MD_CTX_new());
    return context_ != nullptr && EVP_DigestInit_ex(context_.get(), EVP_sha256(), nullptr) == 1;
  }

  [[nodiscard]] bool update(const char* data, std::size_t size) {
    return size == 0 || EVP_DigestUpdate(context_.get(), data, size) == 1;
  }

  [[nodiscard]] Result<std::string> finish() {
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int length = 0;
    if (EVP_DigestFinal_ex(context_.get(), digest.data(), &length) != 1 || length != kSha256Bytes) {
      return fail<std::string>(ErrorCode::internal_error, "SHA-256 failed");
    }
    constexpr std::string_view kHex = "0123456789abcdef";
    std::string text(kPrefix);
    text.reserve(kPrefix.size() + 2 * kSha256Bytes);
    for (std::size_t index = 0; index < kSha256Bytes; ++index) {
      const auto byte = digest.at(index);
      text += kHex[byte >> 4U];
      text += kHex[byte & 0x0FU];
    }
    return Result<std::string>::success(std::move(text));
  }

 private:
  Context context_;
};

}  // namespace

Result<std::string> sha256_bytes(std::string_view bytes) {
  Sha256 hash;
  if (!hash.begin() || !hash.update(bytes.data(), bytes.size())) {
    return fail<std::string>(ErrorCode::internal_error, "SHA-256 failed");
  }
  return hash.finish();
}

Result<std::string> sha256_file(const std::filesystem::path& path) {
  std::error_code error;
  const auto size = std::filesystem::file_size(path, error);
  if (error) {
    return fail<std::string>(ErrorCode::io_error, "cannot read the file size");
  }
  if (size > kMaxDigestFileBytes) {
    return fail<std::string>(ErrorCode::capacity_exceeded, "file too large to digest");
  }
  std::ifstream input(path, std::ios::binary);
  if (!input) {
    return fail<std::string>(ErrorCode::io_error, "cannot open the file");
  }
  Sha256 hash;
  if (!hash.begin()) {
    return fail<std::string>(ErrorCode::internal_error, "SHA-256 failed");
  }
  auto buffer = std::make_unique<std::array<char, kChunkBytes>>();
  std::uintmax_t total = 0;
  while (input) {
    input.read(buffer->data(), static_cast<std::streamsize>(buffer->size()));
    const auto count = static_cast<std::size_t>(input.gcount());
    total += count;
    if (total > kMaxDigestFileBytes) {
      return fail<std::string>(ErrorCode::capacity_exceeded, "file too large to digest");
    }
    if (!hash.update(buffer->data(), count)) {
      return fail<std::string>(ErrorCode::internal_error, "SHA-256 failed");
    }
  }
  if (input.bad()) {
    return fail<std::string>(ErrorCode::io_error, "cannot read the file");
  }
  return hash.finish();
}

bool is_sha256_digest(std::string_view text) noexcept {
  if (!text.starts_with(kPrefix) || text.size() != kPrefix.size() + 2 * kSha256Bytes) {
    return false;
  }
  text.remove_prefix(kPrefix.size());
  return std::all_of(text.begin(), text.end(), [](char character) {
    return (character >= '0' && character <= '9') || (character >= 'a' && character <= 'f');
  });
}

}  // namespace agentforge::sensor
