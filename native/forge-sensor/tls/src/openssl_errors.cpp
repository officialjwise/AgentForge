#include "openssl_errors.hpp"

#include <array>

#include <openssl/err.h>

namespace agentforge::sensor::tls::detail {

std::string openssl_errors() {
  std::string text;
  for (unsigned long code = ERR_get_error(); code != 0; code = ERR_get_error()) {
    std::array<char, 256> buffer{};
    ERR_error_string_n(code, buffer.data(), buffer.size());
    if (!text.empty()) {
      text += "; ";
    }
    text += buffer.data();
  }
  return text.empty() ? std::string("no OpenSSL error recorded") : text;
}

}  // namespace agentforge::sensor::tls::detail
