#include "agentforge/sensor/transport/connection.hpp"

namespace agentforge::sensor::transport {

std::string_view to_string(ConnectionErrorCode code) noexcept {
  switch (code) {
    case ConnectionErrorCode::closed:
      return "closed";
    case ConnectionErrorCode::timed_out:
      return "timed_out";
    case ConnectionErrorCode::network:
      return "network";
    case ConnectionErrorCode::tls:
      return "tls";
    case ConnectionErrorCode::identity:
      return "identity";
    case ConnectionErrorCode::configuration:
      return "configuration";
    case ConnectionErrorCode::shut_down:
      return "shut_down";
    case ConnectionErrorCode::internal:
      return "internal";
  }
  return "unknown";
}

const std::string& Connection::peer_key_sha256() const noexcept {
  static const std::string not_available;
  return not_available;
}

}  // namespace agentforge::sensor::transport
