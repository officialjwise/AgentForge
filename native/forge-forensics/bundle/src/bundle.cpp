#include "agentforge/forensics/bundle/bundle.hpp"

#include <algorithm>
#include <fstream>
#include <ios>
#include <system_error>
#include <tuple>
#include <utility>

namespace agentforge::forensics::bundle {
namespace {

namespace fs = std::filesystem;
using evidence::ErrorCode;

constexpr std::size_t kMaxPathBytes = 200;
constexpr std::size_t kMaxPathParts = 4;

template <typename T>
[[nodiscard]] evidence::Result<T> io_problem(std::string detail) {
  return evidence::fail<T>(ErrorCode::io_error, std::move(detail));
}

[[nodiscard]] bool is_part(std::string_view part) noexcept {
  const auto is_name = [](char c) {
    return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-' || c == '.';
  };
  return !part.empty() && part.front() != '_' && part.front() != '-' && part.front() != '.' &&
         part.back() != '.' && part.find("..") == std::string_view::npos &&
         std::ranges::all_of(part, is_name);
}

/// The size is taken from what was read, never from the directory: a file can grow meanwhile.
[[nodiscard]] evidence::Result<std::string> read_bytes(const fs::path& path, std::uint64_t limit,
                                                       const std::string& name) {
  using Read = evidence::Result<std::string>;
  constexpr std::size_t kChunk = std::size_t{64} << 10U;
  std::ifstream file(path, std::ios::binary);
  if (!file) {
    return io_problem<std::string>(name + ": cannot be opened");
  }
  std::string content;
  std::string chunk(kChunk, '\0');
  while (file) {
    file.read(chunk.data(), static_cast<std::streamsize>(chunk.size()));
    const auto count = static_cast<std::size_t>(file.gcount());
    if (count > limit - content.size()) {
      return io_problem<std::string>(name + ": larger than this program reads");
    }
    content.append(chunk, 0, count);
  }
  return file.bad() ? io_problem<std::string>(name + ": cannot be read to its end")
                    : Read::success(std::move(content));
}

class Reader {
 public:
  explicit Reader(const Limits& limits) : limits_(limits), bytes_left_(limits.bytes) {}

  [[nodiscard]] evidence::Result<void> read(const fs::path& directory, const std::string& prefix,
                                            std::size_t depth) {
    using Read = evidence::Result<void>;
    std::error_code error;
    fs::directory_iterator entry(directory, error);
    for (; !error && entry != fs::directory_iterator(); entry.increment(error)) {
      if (++entries_ > limits_.entries) {
        return io_problem<void>("the directory has more entries than any bundle");
      }
      const auto path = prefix + entry->path().filename().string();
      std::error_code unknown;
      const auto status = entry->symlink_status(unknown);
      if (unknown) {
        return io_problem<void>(shown(path) + ": its kind cannot be read");
      }
      if (fs::is_directory(status) && is_bundle_path(path) && depth < limits_.depth) {
        if (auto below = read(entry->path(), path + "/", depth + 1); !below) {
          return below;
        }
      } else if (fs::is_regular_file(status) && is_bundle_path(path)) {
        auto content = read_bytes(entry->path(), bytes_left_, path);
        if (!content) {
          return Read::failure(std::move(content).error());
        }
        bytes_left_ -= content.value().size();
        bundle_.files.emplace(path, std::move(content).value());
      } else {
        bundle_.strangers.push_back({.path = is_bundle_path(path) ? path : std::string(),
                                     .what = std::string(kind_of(status, path))});
      }
    }
    return error ? io_problem<void>("the directory cannot be listed") : Read::success();
  }

  [[nodiscard]] Bundle take() && {
    std::ranges::sort(bundle_.strangers, [](const Stranger& left, const Stranger& right) {
      return std::tie(left.path, left.what) < std::tie(right.path, right.what);
    });
    return std::move(bundle_);
  }

 private:
  [[nodiscard]] static std::string shown(const std::string& path) {
    return is_bundle_path(path) ? path : "an entry whose name no bundle has";
  }
  [[nodiscard]] static std::string_view kind_of(const fs::file_status& status,
                                                std::string_view path) {
    if (fs::is_symlink(status)) {
      return "a symbolic link";
    }
    if (!is_bundle_path(path)) {
      return "a file or directory with a name that the format does not allow, such as the ones a "
             "desktop adds; its name is not repeated here";
    }
    return fs::is_directory(status) ? "a directory too deep" : "neither a file nor a directory";
  }

  Limits limits_;
  std::uint64_t bytes_left_;
  std::size_t entries_ = 0;
  Bundle bundle_;
};

}  // namespace

bool is_bundle_path(std::string_view path) noexcept {
  if (path.empty() || path.size() > kMaxPathBytes) {
    return false;
  }
  for (std::size_t parts = 1; parts <= kMaxPathParts; ++parts) {
    const auto slash = path.find('/');
    if (!is_part(path.substr(0, slash))) {
      return false;
    }
    if (slash == std::string_view::npos) {
      return true;
    }
    path.remove_prefix(slash + 1);
  }
  return false;
}

evidence::Result<Bundle> read_bundle(const fs::path& directory, const Limits& limits) {
  std::error_code error;
  if (!fs::is_directory(directory, error) || error) {
    return io_problem<Bundle>("the bundle is not a directory that can be read");
  }
  Reader reader(limits);
  if (auto read = reader.read(directory, "", 0); !read) {
    return evidence::Result<Bundle>::failure(std::move(read).error());
  }
  return evidence::Result<Bundle>::success(std::move(reader).take());
}

evidence::Result<std::string> read_file(const fs::path& path, std::uint64_t limit) {
  std::error_code error;
  if (!fs::is_regular_file(path, error) || error) {
    return io_problem<std::string>("not a file that can be read");
  }
  return read_bytes(path, limit, "the file");
}

std::optional<std::vector<std::string_view>> lines_of(std::string_view text) {
  std::vector<std::string_view> lines;
  while (!text.empty()) {
    const auto end = text.find('\n');
    if (end == std::string_view::npos || end == 0) {
      return std::nullopt;
    }
    lines.push_back(text.substr(0, end));
    text.remove_prefix(end + 1);
  }
  return lines;
}

}  // namespace agentforge::forensics::bundle
