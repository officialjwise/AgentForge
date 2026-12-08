#include <algorithm>
#include <cerrno>
#include <string>

#include <sys/stat.h>
#include <unistd.h>

#include "agentforge/sensor/tls/tls.hpp"
#include "posix_socket.hpp"

namespace agentforge::sensor::tls {

bool is_collector_id(std::string_view text) noexcept {
  constexpr std::size_t kMaxCollectorIdBytes = 128;
  return !text.empty() && text.size() <= kMaxCollectorIdBytes &&
         std::all_of(text.begin(), text.end(), [](char character) {
           return (character >= 'A' && character <= 'Z') ||
                  (character >= 'a' && character <= 'z') ||
                  (character >= '0' && character <= '9') || character == '.' || character == '_' ||
                  character == '-';
         });
}

std::optional<std::string> collector_id_from_uri(std::string_view uri) {
  if (!uri.starts_with(kCollectorUriPrefix)) {
    return std::nullopt;
  }
  const std::string_view id = uri.substr(kCollectorUriPrefix.size());
  if (!is_collector_id(id)) {
    return std::nullopt;
  }
  return std::string(id);
}

Result<void, transport::ConnectionError> check_key_file(const std::string& path) {
  using R = Result<void, transport::ConnectionError>;
  using transport::ConnectionErrorCode;
  if (path.empty()) {
    return R::failure(detail::error(ConnectionErrorCode::configuration, "a key file is required"));
  }
  struct stat status {};
  if (::stat(path.c_str(), &status) != 0) {
    return R::failure(detail::system_error(ConnectionErrorCode::configuration,
                                           "cannot read the key file '" + path + "'", errno));
  }
  if (!S_ISREG(status.st_mode)) {
    return R::failure(detail::error(ConnectionErrorCode::configuration,
                                    "the key file '" + path + "' is not a regular file"));
  }
  // The same rule as the spool key: a key another user owns could be replaced by that user.
  if (status.st_uid != ::geteuid()) {
    return R::failure(detail::error(ConnectionErrorCode::configuration,
                                    "the key file '" + path + "' is owned by another user"));
  }
  constexpr mode_t kGroupAndOthers = 077;
  if ((status.st_mode & kGroupAndOthers) != 0) {
    const auto mode = static_cast<unsigned>(status.st_mode & 0777U);
    std::string octal = "0";
    for (int shift = 6; shift >= 0; shift -= 3) {
      octal += static_cast<char>('0' + ((mode >> static_cast<unsigned>(shift)) & 7U));
    }
    return R::failure(
        detail::error(ConnectionErrorCode::configuration,
                      "the key file '" + path + "' has mode " + octal +
                          "; it must not be readable or writable by group or others (use 0600)"));
  }
  return R::success();
}

}  // namespace agentforge::sensor::tls
