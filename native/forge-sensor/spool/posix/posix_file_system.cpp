// POSIX implementation of the spool's file operations (macOS and Linux).
//
// The only spool source that includes operating-system headers; scripts/check-native-portability.sh
// exempts native/forge-sensor/spool/posix/ for that reason. Every open uses O_NOFOLLOW and
// O_CLOEXEC; status uses lstat, so a symbolic link is never followed.

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include <dirent.h>
#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

#include "agentforge/sensor/spool/file_system.hpp"

namespace agentforge::sensor::spool {
namespace {

constexpr mode_t kPrivateFileMode = 0600;
constexpr mode_t kPrivateDirectoryMode = 0700;
constexpr std::uint32_t kPermissionMask = 0777;

Error io_error(const std::string& what, const std::string& path, int error_number) {
  return Error{ErrorCode::io_error, what + " '" + path + "': " + std::strerror(error_number)};
}

// Owns a file descriptor.
class Descriptor {
 public:
  explicit Descriptor(int descriptor) noexcept : descriptor_(descriptor) {}
  Descriptor(const Descriptor&) = delete;
  Descriptor& operator=(const Descriptor&) = delete;
  Descriptor(Descriptor&& other) noexcept : descriptor_(std::exchange(other.descriptor_, -1)) {}
  Descriptor& operator=(Descriptor&&) = delete;
  ~Descriptor() {
    if (descriptor_ >= 0) {
      static_cast<void>(::close(descriptor_));
    }
  }
  [[nodiscard]] int get() const noexcept { return descriptor_; }
  [[nodiscard]] int release() noexcept { return std::exchange(descriptor_, -1); }

 private:
  int descriptor_;
};

int open_retrying(const std::string& path, int flags, mode_t mode = 0) {
  for (;;) {
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic.
    const int descriptor = ::open(path.c_str(), flags | O_CLOEXEC | O_NOFOLLOW, mode);
    if (descriptor >= 0 || errno != EINTR) {
      return descriptor;
    }
  }
}

int fsync_descriptor(int descriptor) {
#if defined(__APPLE__)
  // fsync on macOS does not ask the drive to flush its cache; F_FULLFSYNC does. Fall back to
  // fsync on file systems that do not support it.
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): fcntl(2) is variadic.
  if (::fcntl(descriptor, F_FULLFSYNC) == 0) {
    return 0;
  }
#endif
  return ::fsync(descriptor);
}

class PosixWritableFile final : public WritableFile {
 public:
  PosixWritableFile(Descriptor descriptor, std::string path)
      : descriptor_(std::move(descriptor)), path_(std::move(path)) {}

  Result<void> append(std::span<const std::uint8_t> data) override {
    std::size_t written = 0;
    while (written < data.size()) {
      const auto remaining = data.subspan(written);
      const auto count = ::write(descriptor_.get(), remaining.data(), remaining.size());
      if (count < 0) {
        if (errno == EINTR) {
          continue;
        }
        return Result<void>::failure(io_error("cannot write", path_, errno));
      }
      written += static_cast<std::size_t>(count);
    }
    return Result<void>::success();
  }

  Result<void> sync() override {
    if (fsync_descriptor(descriptor_.get()) != 0) {
      return Result<void>::failure(io_error("cannot sync", path_, errno));
    }
    return Result<void>::success();
  }

  Result<void> close() override {
    const int descriptor = descriptor_.release();
    if (descriptor >= 0 && ::close(descriptor) != 0) {
      return Result<void>::failure(io_error("cannot close", path_, errno));
    }
    return Result<void>::success();
  }

 private:
  Descriptor descriptor_;
  std::string path_;
};

class PosixFileLock final : public FileLock {
 public:
  explicit PosixFileLock(Descriptor descriptor) : descriptor_(std::move(descriptor)) {}

 private:
  Descriptor descriptor_;  // Closing it gives the lock back.
};

Result<Bytes> read_from(const Descriptor& descriptor, const std::string& path, std::uint64_t offset,
                        std::uint64_t length) {
  Bytes bytes(static_cast<std::size_t>(length));
  std::size_t done = 0;
  while (done < bytes.size()) {
    const auto target = std::span<std::uint8_t>(bytes).subspan(done);
    const auto count =
        ::pread(descriptor.get(), target.data(), target.size(), static_cast<off_t>(offset + done));
    if (count < 0) {
      if (errno == EINTR) {
        continue;
      }
      return Result<Bytes>::failure(io_error("cannot read", path, errno));
    }
    if (count == 0) {
      return fail<Bytes>(ErrorCode::io_error, "unexpected end of file '" + path + "'");
    }
    done += static_cast<std::size_t>(count);
  }
  return Result<Bytes>::success(std::move(bytes));
}

class PosixFileSystem final : public SpoolFileSystem {
 public:
  PosixFileSystem() = default;

  Result<FileStatus> status(const std::string& path) override {
    struct stat info {};
    if (::lstat(path.c_str(), &info) != 0) {
      if (errno == ENOENT) {
        return Result<FileStatus>::success(FileStatus{});
      }
      return Result<FileStatus>::failure(io_error("cannot stat", path, errno));
    }
    FileStatus status;
    status.exists = true;
    status.is_regular = S_ISREG(info.st_mode);
    status.is_directory = S_ISDIR(info.st_mode);
    status.size = static_cast<std::uint64_t>(info.st_size);
    status.permissions = static_cast<std::uint32_t>(info.st_mode) & kPermissionMask;
    status.owned_by_process_user = info.st_uid == ::geteuid();
    return Result<FileStatus>::success(status);
  }

  Result<void> create_private_directory(const std::string& path) override {
    if (::mkdir(path.c_str(), kPrivateDirectoryMode) != 0) {
      if (errno == EEXIST) {
        return Result<void>::success();
      }
      return Result<void>::failure(io_error("cannot create directory", path, errno));
    }
    // The new entry is durable only once its parent directory is synced.
    const auto slash = path.find_last_of('/');
    if (slash == std::string::npos) {
      return sync_directory(".");
    }
    return sync_directory(slash == 0 ? std::string("/") : path.substr(0, slash));
  }

  Result<std::vector<std::string>> list(const std::string& directory) override {
    const std::unique_ptr<DIR, int (*)(DIR*)> handle(::opendir(directory.c_str()), &::closedir);
    if (!handle) {
      return Result<std::vector<std::string>>::failure(io_error("cannot list", directory, errno));
    }
    std::vector<std::string> names;
    errno = 0;
    while (const dirent* entry = ::readdir(handle.get())) {
      const std::string name(static_cast<const char*>(entry->d_name));
      if (name != "." && name != "..") {
        names.push_back(name);
      }
    }
    if (errno != 0) {
      return Result<std::vector<std::string>>::failure(io_error("cannot list", directory, errno));
    }
    return Result<std::vector<std::string>>::success(std::move(names));
  }

  Result<std::unique_ptr<WritableFile>> create_file(const std::string& path,
                                                    CreateMode mode) override {
    int flags = O_WRONLY | O_CREAT | O_APPEND;
    flags |= mode == CreateMode::exclusive ? O_EXCL : O_TRUNC;
    Descriptor descriptor(open_retrying(path, flags, kPrivateFileMode));
    if (descriptor.get() < 0) {
      return Result<std::unique_ptr<WritableFile>>::failure(io_error("cannot create", path, errno));
    }
    // An existing file opened with O_TRUNC keeps its mode; make it owner-only.
    if (::fchmod(descriptor.get(), kPrivateFileMode) != 0) {
      return Result<std::unique_ptr<WritableFile>>::failure(
          io_error("cannot set permissions of", path, errno));
    }
    return Result<std::unique_ptr<WritableFile>>::success(
        std::make_unique<PosixWritableFile>(std::move(descriptor), path));
  }

  Result<Bytes> read_file(const std::string& path, std::uint64_t max_bytes) override {
    Descriptor descriptor(open_retrying(path, O_RDONLY));
    if (descriptor.get() < 0) {
      return Result<Bytes>::failure(io_error("cannot open", path, errno));
    }
    struct stat info {};
    if (::fstat(descriptor.get(), &info) != 0) {
      return Result<Bytes>::failure(io_error("cannot stat", path, errno));
    }
    if (!S_ISREG(info.st_mode)) {
      return fail<Bytes>(ErrorCode::invalid_state, "not a regular file '" + path + "'");
    }
    const auto size = static_cast<std::uint64_t>(info.st_size);
    if (size > max_bytes) {
      return fail<Bytes>(ErrorCode::capacity_exceeded, "file too large '" + path + "'");
    }
    return read_from(descriptor, path, 0, size);
  }

  Result<Bytes> read_range(const std::string& path, std::uint64_t offset,
                           std::uint64_t length) override {
    Descriptor descriptor(open_retrying(path, O_RDONLY));
    if (descriptor.get() < 0) {
      return Result<Bytes>::failure(io_error("cannot open", path, errno));
    }
    return read_from(descriptor, path, offset, length);
  }

  Result<void> rename(const std::string& from, const std::string& to) override {
    if (::rename(from.c_str(), to.c_str()) != 0) {
      return Result<void>::failure(io_error("cannot rename", from, errno));
    }
    return Result<void>::success();
  }

  Result<void> remove(const std::string& path) override {
    if (::unlink(path.c_str()) != 0) {
      return Result<void>::failure(io_error("cannot remove", path, errno));
    }
    return Result<void>::success();
  }

  Result<void> sync_directory(const std::string& path) override {
    Descriptor descriptor(open_retrying(path, O_RDONLY | O_DIRECTORY));
    if (descriptor.get() < 0) {
      return Result<void>::failure(io_error("cannot open directory", path, errno));
    }
    if (fsync_descriptor(descriptor.get()) != 0) {
      return Result<void>::failure(io_error("cannot sync directory", path, errno));
    }
    return Result<void>::success();
  }

  Result<std::unique_ptr<FileLock>> try_lock(const std::string& path) override {
    using Locked = Result<std::unique_ptr<FileLock>>;
    Descriptor descriptor(open_retrying(path, O_RDWR | O_CREAT, kPrivateFileMode));
    if (descriptor.get() < 0) {
      return Locked::failure(io_error("cannot open", path, errno));
    }
    while (::flock(descriptor.get(), LOCK_EX | LOCK_NB) != 0) {
      if (errno == EWOULDBLOCK) {
        return fail<std::unique_ptr<FileLock>>(ErrorCode::invalid_state,
                                               "'" + path + "' is locked by somebody else");
      }
      if (errno != EINTR) {
        return Locked::failure(io_error("cannot lock", path, errno));
      }
    }
    return Locked::success(std::make_unique<PosixFileLock>(std::move(descriptor)));
  }
};

}  // namespace

std::unique_ptr<SpoolFileSystem> make_posix_file_system() {
  return std::make_unique<PosixFileSystem>();
}

}  // namespace agentforge::sensor::spool
