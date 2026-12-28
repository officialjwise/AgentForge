#include <algorithm>
#include <array>
#include <cerrno>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

#include <dirent.h>
#include <fcntl.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>

#if defined(__APPLE__)
#include <sys/mount.h>
#include <sys/param.h>
#else
#include <sys/vfs.h>
#endif

#include "agentforge/forensics/file_system.hpp"

namespace agentforge::forensics {
namespace {

constexpr mode_t kPrivateFile = 0600;
constexpr mode_t kPrivateDirectory = 0700;
constexpr mode_t kSealedFile = 0400;
constexpr std::uint32_t kPermissionMask = 0777;

[[nodiscard]] VaultError errno_error(std::string_view step, int number) {
  VaultErrorCode code = VaultErrorCode::io_error;
  switch (number) {
    case ENOSPC:
    case EDQUOT:
      code = VaultErrorCode::out_of_space;
      break;
    case ENOENT:
      code = VaultErrorCode::not_found;
      break;
    case EEXIST:
      code = VaultErrorCode::already_exists;
      break;
    case ELOOP:
      code = VaultErrorCode::unsafe_path;
      break;
    default:
      break;
  }
  std::string detail(step);
  detail += " failed, errno ";
  detail += std::to_string(number);
  return VaultError{code, std::move(detail)};
}

template <typename T>
[[nodiscard]] VaultResult<T> errno_failure(std::string_view step) {
  return VaultResult<T>::failure(errno_error(step, errno));
}

// Closes a file descriptor when it leaves scope.
class FileDescriptor {
 public:
  explicit FileDescriptor(int fd) noexcept : fd_(fd) {}
  FileDescriptor(FileDescriptor&& other) noexcept : fd_(std::exchange(other.fd_, -1)) {}
  FileDescriptor(const FileDescriptor&) = delete;
  FileDescriptor& operator=(const FileDescriptor&) = delete;
  FileDescriptor& operator=(FileDescriptor&&) = delete;
  ~FileDescriptor() {
    if (fd_ >= 0) {
      ::close(fd_);
    }
  }
  [[nodiscard]] int get() const noexcept { return fd_; }
  [[nodiscard]] bool valid() const noexcept { return fd_ >= 0; }

 private:
  int fd_;
};

[[nodiscard]] FileDescriptor open_path(const std::string& path, int flags, mode_t mode = 0) {
  while (true) {
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic.
    const int fd = ::open(path.c_str(), flags | O_CLOEXEC | O_NOFOLLOW, mode);
    if (fd >= 0 || errno != EINTR) {
      return FileDescriptor(fd);
    }
  }
}

[[nodiscard]] std::int64_t to_nanoseconds(const struct timespec& time) noexcept {
  constexpr std::int64_t kNanosecondsPerSecond = 1'000'000'000;
  return static_cast<std::int64_t>(time.tv_sec) * kNanosecondsPerSecond +
         static_cast<std::int64_t>(time.tv_nsec);
}

[[nodiscard]] FileStatus to_status(const struct stat& info) {
  FileStatus status;
  status.device = static_cast<std::uint64_t>(info.st_dev);
  status.file_number = static_cast<std::uint64_t>(info.st_ino);
#if defined(__APPLE__)
  status.modified_ns = to_nanoseconds(info.st_mtimespec);
  status.changed_ns = to_nanoseconds(info.st_ctimespec);
#else
  status.modified_ns = to_nanoseconds(info.st_mtim);
  status.changed_ns = to_nanoseconds(info.st_ctim);
#endif
  status.exists = true;
  status.is_regular = S_ISREG(info.st_mode);
  status.is_directory = S_ISDIR(info.st_mode);
  status.size = info.st_size > 0 ? static_cast<std::uint64_t>(info.st_size) : 0;
  status.permissions = static_cast<std::uint32_t>(info.st_mode) & kPermissionMask;
  status.owned_by_process_user = info.st_uid == ::geteuid();
  return status;
}

// One attempt, as the system call answers it.
[[nodiscard]] int flush_once(int fd, [[maybe_unused]] bool full_flush) {
#if defined(__APPLE__)
  if (full_flush) {
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): fcntl(2) is variadic.
    return ::fcntl(fd, F_FULLFSYNC);
  }
#endif
  return ::fsync(fd);
}

// Flushes what is behind a descriptor in the configured mode. A platform that refuses the full
// flush is an error, never a reason to use the weaker one.
[[nodiscard]] VaultResult<void> sync_descriptor(int fd, SyncMode mode) {
  const bool full_flush = mode == SyncMode::full;
  int result = flush_once(fd, full_flush);
  while (result != 0 && errno == EINTR) {
    result = flush_once(fd, full_flush);
  }
  if (result == 0) {
    return VaultResult<void>::success();
  }
  const int number = errno;
  if (full_flush && (number == ENOTSUP || number == EINVAL || number == ENOTTY)) {
    return vault_fail<void>(VaultErrorCode::sync_unavailable,
                            "the full flush is not supported on this volume");
  }
  return vault_fail<void>(VaultErrorCode::flush_failed, errno_error("flush", number).detail);
}

class PosixAppendFile final : public AppendFile {
 public:
  PosixAppendFile(FileDescriptor fd, SyncMode mode) : fd_(std::move(fd)), mode_(mode) {}

  [[nodiscard]] VaultResult<void> append(ByteView data) override {
    if (failed_) {
      return stopped();
    }
    while (!data.empty()) {
      const ssize_t written = ::write(fd_.get(), data.data(), data.size());
      if (written < 0) {
        if (errno == EINTR) {
          continue;
        }
        failed_ = true;
        return errno_failure<void>("write");
      }
      data = data.subspan(static_cast<std::size_t>(written));
    }
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> sync() override {
    if (failed_) {
      return stopped();
    }
    auto synced = sync_descriptor(fd_.get(), mode_);
    failed_ = !synced;
    return synced;
  }

  [[nodiscard]] VaultResult<FileStatus> status() override {
    struct stat info {};
    if (::fstat(fd_.get(), &info) != 0) {
      return errno_failure<FileStatus>("fstat");
    }
    return VaultResult<FileStatus>::success(to_status(info));
  }

 private:
  [[nodiscard]] static VaultResult<void> stopped() {
    return vault_fail<void>(VaultErrorCode::writer_stopped, "an earlier write or flush failed");
  }

  FileDescriptor fd_;
  SyncMode mode_;
  bool failed_ = false;
};

// Closing the descriptor releases the lock.
class PosixFileLock final : public FileLock {
 public:
  explicit PosixFileLock(FileDescriptor fd) : fd_(std::move(fd)) {}

 private:
  FileDescriptor fd_;
};

struct DirectoryCloser {
  void operator()(DIR* directory) const noexcept { ::closedir(directory); }
};

#if defined(__APPLE__)
[[nodiscard]] VaultResult<VolumeInfo> volume_info(const std::string& path) {
  struct statfs info {};
  if (::statfs(path.c_str(), &info) != 0) {
    return errno_failure<VolumeInfo>("statfs");
  }
  VolumeInfo volume;
  // NOLINTNEXTLINE(cppcoreguidelines-pro-bounds-array-to-pointer-decay): a C string field.
  volume.type = info.f_fstypename;
  constexpr std::array<std::string_view, 2> kSupported{"apfs", "hfs"};
  volume.supported = (info.f_flags & MNT_LOCAL) != 0 &&
                     std::ranges::find(kSupported, volume.type) != kSupported.end();
  volume.available_bytes = static_cast<std::uint64_t>(info.f_bavail) * info.f_bsize;
  return VaultResult<VolumeInfo>::success(std::move(volume));
}
#else
[[nodiscard]] VaultResult<VolumeInfo> volume_info(const std::string& path) {
  struct statfs info {};
  if (::statfs(path.c_str(), &info) != 0) {
    return errno_failure<VolumeInfo>("statfs");
  }
  // The magic numbers of linux/magic.h. tmpfs and overlayfs hold containers and CI runners: they
  // keep the ordering, and nothing about a loss of power is claimed for them.
  struct Known {
    std::uint64_t magic;
    std::string_view name;
  };
  constexpr std::array<Known, 5> kSupported{{{0xEF53, "ext4"},
                                             {0x58465342, "xfs"},
                                             {0x9123683E, "btrfs"},
                                             {0x01021994, "tmpfs"},
                                             {0x794C7630, "overlay"}}};
  const auto magic = static_cast<std::uint64_t>(info.f_type) & 0xFFFFFFFFU;
  VolumeInfo volume;
  volume.type = "magic " + std::to_string(magic);
  for (const auto& known : kSupported) {
    if (known.magic == magic) {
      volume.supported = true;
      volume.type = known.name;
    }
  }
  volume.available_bytes =
      static_cast<std::uint64_t>(info.f_bavail) * static_cast<std::uint64_t>(info.f_bsize);
  return VaultResult<VolumeInfo>::success(std::move(volume));
}
#endif

class PosixFileSystem final : public VaultFileSystem {
 public:
  explicit PosixFileSystem(SyncMode mode) : mode_(mode) {}

  [[nodiscard]] SyncMode sync_mode() const noexcept override { return mode_; }

  [[nodiscard]] VaultResult<FileStatus> status(const std::string& path) override {
    struct stat info {};
    if (::lstat(path.c_str(), &info) != 0) {
      if (errno == ENOENT) {
        return VaultResult<FileStatus>::success(FileStatus{});
      }
      return errno_failure<FileStatus>("lstat");
    }
    return VaultResult<FileStatus>::success(to_status(info));
  }

  [[nodiscard]] VaultResult<void> create_directory(const std::string& path) override {
    if (::mkdir(path.c_str(), kPrivateDirectory) != 0) {
      return errno_failure<void>("mkdir");
    }
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<std::vector<std::string>> list(const std::string& path) override {
    using Names = std::vector<std::string>;
    FileDescriptor fd = open_path(path, O_RDONLY | O_DIRECTORY);
    if (!fd.valid()) {
      return errno_failure<Names>("open directory");
    }
    // fdopendir takes the descriptor over, so it gets one of its own.
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): fcntl(2) is variadic.
    const int owned = ::fcntl(fd.get(), F_DUPFD_CLOEXEC, 0);
    if (owned < 0) {
      return errno_failure<Names>("duplicate descriptor");
    }
    const std::unique_ptr<DIR, DirectoryCloser> directory(::fdopendir(owned));
    if (directory == nullptr) {
      const int number = errno;
      ::close(owned);
      return VaultResult<Names>::failure(errno_error("open directory", number));
    }
    Names names;
    while (true) {
      errno = 0;
      // readdir(3) is safe here: no other thread uses this directory stream.
      const dirent* entry = ::readdir(directory.get());  // NOLINT(concurrency-mt-unsafe)
      if (entry == nullptr) {
        if (errno != 0) {
          return errno_failure<Names>("read directory");
        }
        break;
      }
      // NOLINTNEXTLINE(cppcoreguidelines-pro-bounds-array-to-pointer-decay): a C string field.
      std::string name(entry->d_name);
      if (name != "." && name != "..") {
        names.push_back(std::move(name));
      }
    }
    std::ranges::sort(names);
    return VaultResult<Names>::success(std::move(names));
  }

  [[nodiscard]] VaultResult<std::unique_ptr<AppendFile>> create_file(
      const std::string& path) override {
    return open_file(path, O_WRONLY | O_APPEND | O_CREAT | O_EXCL, "create file");
  }

  [[nodiscard]] VaultResult<std::unique_ptr<AppendFile>> open_append(
      const std::string& path) override {
    return open_file(path, O_WRONLY | O_APPEND, "open file");
  }

  [[nodiscard]] VaultResult<Bytes> read_range(const std::string& path, std::uint64_t offset,
                                              std::size_t max_bytes) override {
    const FileDescriptor fd = open_path(path, O_RDONLY);
    if (!fd.valid()) {
      return errno_failure<Bytes>("open file");
    }
    struct stat info {};
    if (::fstat(fd.get(), &info) != 0) {
      return errno_failure<Bytes>("fstat");
    }
    if (!S_ISREG(info.st_mode)) {
      return vault_fail<Bytes>(VaultErrorCode::unsafe_path, "not a regular file");
    }
    const auto size = to_status(info).size;
    const auto rest = size > offset ? size - offset : 0;
    Bytes content(static_cast<std::size_t>(std::min<std::uint64_t>(rest, max_bytes)));
    std::size_t filled = 0;
    while (filled < content.size()) {
      const auto target = std::span(content).subspan(filled);
      const ssize_t count =
          ::pread(fd.get(), target.data(), target.size(), static_cast<off_t>(offset + filled));
      if (count < 0) {
        if (errno == EINTR) {
          continue;
        }
        return errno_failure<Bytes>("read");
      }
      if (count == 0) {
        break;
      }
      filled += static_cast<std::size_t>(count);
    }
    content.resize(filled);
    return VaultResult<Bytes>::success(std::move(content));
  }

  [[nodiscard]] VaultResult<void> publish(const std::string& from, const std::string& to) override {
    // link(2) fails when the name exists, which rename(2) does not on any supported platform
    // without an extension. Between the two calls the file has both names and one content.
    if (::link(from.c_str(), to.c_str()) != 0) {
      return errno_failure<void>("publish");
    }
    if (::unlink(from.c_str()) != 0) {
      return errno_failure<void>("remove temporary name");
    }
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> seal(const std::string& path) override {
    const FileDescriptor fd = open_path(path, O_RDONLY);
    if (!fd.valid()) {
      return errno_failure<void>("open file");
    }
    if (::fchmod(fd.get(), kSealedFile) != 0) {
      return errno_failure<void>("seal");
    }
    return sync_descriptor(fd.get(), mode_);
  }

  [[nodiscard]] VaultResult<void> truncate_tail(const std::string& path,
                                                std::uint64_t size) override {
    const FileDescriptor fd = open_path(path, O_WRONLY);
    if (!fd.valid()) {
      return errno_failure<void>("open file");
    }
    struct stat info {};
    if (::fstat(fd.get(), &info) != 0) {
      return errno_failure<void>("fstat");
    }
    if (!S_ISREG(info.st_mode)) {
      return vault_fail<void>(VaultErrorCode::unsafe_path, "not a regular file");
    }
    if (to_status(info).size <= size) {
      return vault_fail<void>(VaultErrorCode::invalid_argument, "the file is not longer");
    }
    if (::ftruncate(fd.get(), static_cast<off_t>(size)) != 0) {
      return errno_failure<void>("truncate");
    }
    return sync_descriptor(fd.get(), mode_);
  }

  [[nodiscard]] VaultResult<void> remove(const std::string& path) override {
    if (::unlink(path.c_str()) != 0) {
      return errno_failure<void>("remove");
    }
    return VaultResult<void>::success();
  }

  [[nodiscard]] VaultResult<void> sync_directory(const std::string& path) override {
    const FileDescriptor fd = open_path(path, O_RDONLY | O_DIRECTORY);
    if (!fd.valid()) {
      return errno_failure<void>("open directory");
    }
    return sync_descriptor(fd.get(), mode_);
  }

  [[nodiscard]] VaultResult<std::unique_ptr<FileLock>> lock(const std::string& path,
                                                            std::chrono::milliseconds timeout,
                                                            std::string_view holder) override {
    using Lock = std::unique_ptr<FileLock>;
    constexpr std::chrono::milliseconds kRetry{5};
    FileDescriptor fd = open_path(path, O_RDWR | O_CREAT, kPrivateFile);
    if (!fd.valid()) {
      return errno_failure<Lock>("open lock file");
    }
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    while (::flock(fd.get(), LOCK_EX | LOCK_NB) != 0) {
      if (errno == EINTR) {
        continue;
      }
      if (errno != EWOULDBLOCK) {
        return errno_failure<Lock>("lock");
      }
      if (std::chrono::steady_clock::now() >= deadline) {
        return vault_fail<Lock>(VaultErrorCode::lock_timeout,
                                "another writer holds the lock: " + path);
      }
      std::this_thread::sleep_for(kRetry);
    }
    // For people only. A failure to write it changes nothing about the lock.
    if (::ftruncate(fd.get(), 0) == 0) {
      const ssize_t ignored = ::pwrite(fd.get(), holder.data(), holder.size(), 0);
      static_cast<void>(ignored);
    }
    return VaultResult<Lock>::success(std::make_unique<PosixFileLock>(std::move(fd)));
  }

  [[nodiscard]] VaultResult<VolumeInfo> volume(const std::string& path) override {
    return volume_info(path);
  }

  [[nodiscard]] VaultResult<std::string> resolve(const std::string& path) override {
    struct Free {
      void operator()(char* text) const noexcept {
        // realpath(3) allocates with malloc.
        std::free(text);  // NOLINT(cppcoreguidelines-no-malloc,cppcoreguidelines-owning-memory)
      }
    };
    const std::unique_ptr<char, Free> resolved(::realpath(path.c_str(), nullptr));
    if (resolved == nullptr) {
      return errno_failure<std::string>("resolve");
    }
    return VaultResult<std::string>::success(std::string(resolved.get()));
  }

 private:
  [[nodiscard]] VaultResult<std::unique_ptr<AppendFile>> open_file(const std::string& path,
                                                                   int flags,
                                                                   std::string_view step) const {
    using File = std::unique_ptr<AppendFile>;
    FileDescriptor fd = open_path(path, flags, kPrivateFile);
    if (!fd.valid()) {
      return errno_failure<File>(step);
    }
    struct stat info {};
    if (::fstat(fd.get(), &info) != 0) {
      return errno_failure<File>("fstat");
    }
    if (!S_ISREG(info.st_mode) || info.st_nlink > 1) {
      // A second name would let a change through it reach a log or an object.
      return vault_fail<File>(VaultErrorCode::unsafe_path, "not a regular file with one name");
    }
    return VaultResult<File>::success(std::make_unique<PosixAppendFile>(std::move(fd), mode_));
  }

  SyncMode mode_;
};

}  // namespace

std::unique_ptr<VaultFileSystem> make_posix_file_system(SyncMode mode) {
  return std::make_unique<PosixFileSystem>(mode);
}

}  // namespace agentforge::forensics
