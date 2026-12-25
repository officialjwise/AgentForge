#include "key_digest.hpp"

#include <array>
#include <memory>
#include <string>
#include <utility>

#include <openssl/bio.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/x509.h>

#include "agentforge/sensor/tls/tls.hpp"
#include "openssl_errors.hpp"
#include "posix_socket.hpp"

namespace agentforge::sensor::tls {
namespace {

using transport::ConnectionErrorCode;

struct BioFree {
  void operator()(BIO* bio) const noexcept { BIO_free_all(bio); }
};
struct CertificateFree {
  void operator()(X509* certificate) const noexcept { X509_free(certificate); }
};
struct OpenSslFree {
  void operator()(unsigned char* bytes) const noexcept { OPENSSL_free(bytes); }
};

int refuse_passphrase(char* /*buffer*/, int /*size*/, int /*writing*/, void* /*user_data*/) {
  return -1;  // A certificate needs none, and a tool must not wait for a terminal.
}

}  // namespace

Result<std::string, transport::ConnectionError> detail::public_key_sha256(const X509* certificate) {
  using R = Result<std::string, transport::ConnectionError>;
  const EVP_PKEY* key = certificate == nullptr ? nullptr : X509_get0_pubkey(certificate);
  if (key == nullptr) {
    return R::failure(error(ConnectionErrorCode::tls,
                            "the certificate's public key cannot be read: " + openssl_errors()));
  }
  unsigned char* encoded = nullptr;
  const int length = i2d_PUBKEY(key, &encoded);
  const std::unique_ptr<unsigned char, OpenSslFree> owned(encoded);
  std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
  unsigned int size = 0;
  if (length <= 0 || EVP_Digest(owned.get(), static_cast<std::size_t>(length), digest.data(), &size,
                                EVP_sha256(), nullptr) != 1) {
    return R::failure(error(ConnectionErrorCode::tls,
                            "the certificate's public key cannot be hashed: " + openssl_errors()));
  }
  constexpr std::string_view kDigits = "0123456789abcdef";
  std::string text;
  text.reserve(std::size_t{size} * 2);
  for (std::size_t index = 0; index < size; ++index) {
    const unsigned value = digest.at(index);
    text += kDigits[value >> 4U];
    text += kDigits[value & 0x0FU];
  }
  return R::success(std::move(text));
}

Result<std::string, transport::ConnectionError> certificate_key_sha256(
    const std::string& certificate_file) {
  using R = Result<std::string, transport::ConnectionError>;
  const std::unique_ptr<BIO, BioFree> file(BIO_new_file(certificate_file.c_str(), "r"));
  if (file == nullptr) {
    return R::failure(detail::error(ConnectionErrorCode::configuration,
                                    "cannot read the certificate file '" + certificate_file +
                                        "': " + detail::openssl_errors()));
  }
  const std::unique_ptr<X509, CertificateFree> certificate(
      PEM_read_bio_X509(file.get(), nullptr, refuse_passphrase, nullptr));
  if (certificate == nullptr) {
    return R::failure(detail::error(
        ConnectionErrorCode::configuration,
        "'" + certificate_file + "' holds no PEM certificate: " + detail::openssl_errors()));
  }
  return detail::public_key_sha256(certificate.get());
}

}  // namespace agentforge::sensor::tls
