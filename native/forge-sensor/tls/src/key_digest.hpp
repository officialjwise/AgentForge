#pragma once

// The digest that names a certificate's public key (internal; the file version is in tls.hpp).

#include <string>

#include <openssl/x509.h>

#include "agentforge/sensor/result.hpp"
#include "agentforge/sensor/transport/connection.hpp"

namespace agentforge::sensor::tls::detail {

/// SHA-256 of the certificate's public key as a DER SubjectPublicKeyInfo (X509_get0_pubkey, then
/// i2d_PUBKEY), as 64 lowercase hexadecimal digits. The one place that computes it: the listener
/// uses it for a client's certificate, and certificate_key_sha256() for an enrollment. Fails with
/// `tls` when the key cannot be read or hashed; a success is never empty.
[[nodiscard]] Result<std::string, transport::ConnectionError> public_key_sha256(
    const X509* certificate);

}  // namespace agentforge::sensor::tls::detail
