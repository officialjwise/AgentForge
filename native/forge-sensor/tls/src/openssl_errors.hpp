#pragma once

// OpenSSL error reporting shared by the TLS library and the development PKI (internal).

#include <string>

namespace agentforge::sensor::tls::detail {

/// Empties this thread's OpenSSL error queue into one line ("no OpenSSL error recorded" when it is
/// empty). OpenSSL error strings name the library, function and reason; they never contain key
/// material or application data.
[[nodiscard]] std::string openssl_errors();

}  // namespace agentforge::sensor::tls::detail
