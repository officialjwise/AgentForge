#include "files.hpp"

#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <utility>

namespace agentforge::sensor::receiver::detail {

std::span<const std::uint8_t> bytes_of(std::string_view text) noexcept {
  return {reinterpret_cast<const std::uint8_t*>(text.data()),  // NOLINT(*-reinterpret-cast)
          text.size()};
}

std::string_view text_of(std::span<const std::uint8_t> bytes) noexcept {
  return {reinterpret_cast<const char*>(bytes.data()),  // NOLINT(*-reinterpret-cast)
          bytes.size()};
}

std::string parent_directory(const std::string& path) {
  const auto slash = path.find_last_of('/');
  if (slash == std::string::npos) {
    return ".";
  }
  return slash == 0 ? std::string("/") : path.substr(0, slash);
}

std::string join(std::string_view directory, std::string_view name) {
  std::string path(directory);
  if (path.empty() || path.back() != '/') {
    path += '/';
  }
  path += name;
  return path;
}

Result<void> check_private(const spool::FileStatus& status, const std::string& path,
                           bool directory) {
  const auto invalid = [&path](std::string_view problem) {
    return Result<void>::failure(
        Error{ErrorCode::invalid_state, "'" + path + "' " + std::string(problem)});
  };
  if (!status.exists || (directory ? !status.is_directory : !status.is_regular)) {
    return invalid(directory ? "is not a directory" : "is not a regular file");
  }
  if (!status.owned_by_process_user) {
    return invalid("is owned by another user");
  }
  if ((status.permissions & kGroupAndOtherPermissions) != 0) {
    return invalid("is accessible to other users; owner only");
  }
  return Result<void>::success();
}

Result<void> write_file_atomically(spool::SpoolFileSystem& file_system, const std::string& path,
                                   std::string_view content) {
  const std::string temporary = path + std::string(kTemporarySuffix);
  auto file = file_system.create_file(temporary, spool::CreateMode::truncate);
  if (!file) {
    return Result<void>::failure(std::move(file).error());
  }
  auto written = file.value()->append(bytes_of(content));
  if (written) {
    written = file.value()->sync();
  }
  auto closed = file.value()->close();
  if (!written) {
    return written;
  }
  if (!closed) {
    return closed;
  }
  if (auto renamed = file_system.rename(temporary, path); !renamed) {
    return renamed;
  }
  return file_system.sync_directory(parent_directory(path));
}

Result<std::string> read_text_file(spool::SpoolFileSystem& file_system, const std::string& path,
                                   std::uint64_t max_bytes) {
  auto read = file_system.read_file(path, max_bytes);
  if (!read) {
    return Result<std::string>::failure(std::move(read).error());
  }
  return Result<std::string>::success(std::string(text_of(read.value())));
}

}  // namespace agentforge::sensor::receiver::detail
