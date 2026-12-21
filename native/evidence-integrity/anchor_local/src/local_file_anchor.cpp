#include "agentforge/evidence/local_file_anchor.hpp"

#include <array>
#include <cerrno>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/json.hpp"

namespace agentforge::evidence {
namespace {

namespace fs = std::filesystem;

constexpr std::string_view kAnchorType = "local_file";

// Closes a file descriptor when it leaves scope.
class FileDescriptor {
 public:
  explicit FileDescriptor(int fd) noexcept : fd_(fd) {}
  FileDescriptor(const FileDescriptor&) = delete;
  FileDescriptor& operator=(const FileDescriptor&) = delete;
  FileDescriptor(FileDescriptor&&) = delete;
  FileDescriptor& operator=(FileDescriptor&&) = delete;
  ~FileDescriptor() {
    if (fd_ >= 0) {
      ::close(fd_);
    }
  }
  [[nodiscard]] int get() const noexcept { return fd_; }
  [[nodiscard]] bool valid() const noexcept { return fd_ >= 0; }
  int release() noexcept {
    const int fd = fd_;
    fd_ = -1;
    return fd;
  }

 private:
  int fd_;
};

Error io_error(std::string what) { return Error{ErrorCode::io_error, std::move(what)}; }
Error rejected(std::string what) { return Error{ErrorCode::anchor_rejected, std::move(what)}; }

int open_file(const fs::path& path, int flags, mode_t mode) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic.
  return ::open(path.c_str(), flags | O_CLOEXEC | O_NOFOLLOW, mode);
}

Result<void> write_all(int fd, std::string_view content) {
  std::size_t written = 0;
  while (written < content.size()) {
    const ssize_t result = ::write(fd, content.data() + written,
                                   content.size() - written);  // NOLINT(*-pointer-arithmetic)
    if (result < 0) {
      if (errno == EINTR) {
        continue;
      }
      return Result<void>::failure(io_error("write failed"));
    }
    written += static_cast<std::size_t>(result);
  }
  return Result<void>::success();
}

Result<void> sync_directory(const fs::path& directory) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg): open(2) is variadic.
  const FileDescriptor fd(::open(directory.c_str(), O_RDONLY | O_CLOEXEC | O_DIRECTORY));
  if (!fd.valid() || ::fsync(fd.get()) != 0) {
    return Result<void>::failure(io_error("directory synchronization failed"));
  }
  return Result<void>::success();
}

// Temporary file, fsync, rename, directory fsync.
Result<void> write_atomic(const fs::path& directory, const std::string& name,
                          std::string_view content) {
  const fs::path final_path = directory / name;
  const fs::path temporary = directory / ("." + name + ".tmp");
  ::unlink(temporary.c_str());  // A stale temporary from an interrupted write; ours to remove.
  FileDescriptor fd(open_file(temporary, O_WRONLY | O_CREAT | O_EXCL, 0600));
  if (!fd.valid()) {
    return Result<void>::failure(io_error("cannot create the temporary anchor file"));
  }
  if (auto written = write_all(fd.get(), content); !written) {
    ::unlink(temporary.c_str());
    return written;
  }
  if (::fsync(fd.get()) != 0) {
    ::unlink(temporary.c_str());
    return Result<void>::failure(io_error("fsync failed"));
  }
  if (::close(fd.release()) != 0) {
    ::unlink(temporary.c_str());
    return Result<void>::failure(io_error("close failed"));
  }
  if (::rename(temporary.c_str(), final_path.c_str()) != 0) {
    ::unlink(temporary.c_str());
    return Result<void>::failure(io_error("rename failed"));
  }
  return sync_directory(directory);
}

// Whole file, bounded by the profile's document limit; nullopt-like error when missing.
Result<std::string> read_file(const fs::path& path) {
  const FileDescriptor fd(open_file(path, O_RDONLY, 0));
  if (!fd.valid()) {
    return fail<std::string>(ErrorCode::io_error, "anchor file missing or unreadable");
  }
  std::string content;
  std::array<char, 4096> buffer{};
  while (true) {
    const ssize_t result = ::read(fd.get(), buffer.data(), buffer.size());
    if (result < 0) {
      if (errno == EINTR) {
        continue;
      }
      return fail<std::string>(ErrorCode::io_error, "read failed");
    }
    if (result == 0) {
      break;
    }
    content.append(buffer.data(), static_cast<std::size_t>(result));
    if (content.size() > kMaxDocumentBytes) {
      return Result<std::string>::failure(rejected("anchor file exceeds the document limit"));
    }
  }
  return Result<std::string>::success(std::move(content));
}

bool is_within(const fs::path& inner, const fs::path& outer) {
  auto inner_part = inner.begin();
  for (auto outer_part = outer.begin(); outer_part != outer.end(); ++outer_part, ++inner_part) {
    if (outer_part->empty()) {
      continue;  // A trailing separator.
    }
    if (inner_part == inner.end() || *inner_part != *outer_part) {
      return false;
    }
  }
  return true;
}

std::string checkpoint_file_name(const Sha256Digest& hash) {
  return to_hex(hash.view()) + ".checkpoint.json";
}
std::string receipt_file_name(const Sha256Digest& hash) {
  return to_hex(hash.view()) + ".receipt.json";
}

// The directory, resolved, when it lies outside every forbidden root (in either direction).
Result<fs::path> check_forbidden(const fs::path& directory,
                                 const std::vector<fs::path>& forbidden_roots) {
  std::error_code error;
  fs::path resolved = fs::weakly_canonical(directory, error);
  if (error) {
    return Result<fs::path>::failure(io_error("cannot resolve the anchor directory"));
  }
  for (const auto& root : forbidden_roots) {
    const fs::path forbidden = fs::weakly_canonical(root, error);
    if (error) {
      return Result<fs::path>::failure(io_error("cannot resolve a forbidden root"));
    }
    if (is_within(resolved, forbidden) || is_within(forbidden, resolved)) {
      return Result<fs::path>::failure(rejected("the anchor directory overlaps a forbidden root"));
    }
  }
  return Result<fs::path>::success(std::move(resolved));
}

}  // namespace

UtcTime SystemClock::now_utc() {
  const auto since_epoch = std::chrono::system_clock::now().time_since_epoch();
  const auto nanos = std::chrono::duration_cast<std::chrono::nanoseconds>(since_epoch).count();
  constexpr std::int64_t kNanosPerSecond = 1'000'000'000;
  std::int64_t seconds = nanos / kNanosPerSecond;
  std::int64_t rest = nanos % kNanosPerSecond;
  if (rest < 0) {
    rest += kNanosPerSecond;
    seconds -= 1;
  }
  return UtcTime{seconds, static_cast<std::uint32_t>(rest)};
}

Result<std::unique_ptr<LocalFileAnchorSink>> LocalFileAnchorSink::open(
    const fs::path& directory, Clock& clock, const std::vector<fs::path>& forbidden_roots) {
  using Out = Result<std::unique_ptr<LocalFileAnchorSink>>;
  if (!directory.is_absolute()) {
    return Out::failure(rejected("the anchor directory must be an absolute path"));
  }
  // Before anything is created: a directory inside a forbidden root is never made.
  if (auto checked = check_forbidden(directory, forbidden_roots); !checked) {
    return Out::failure(std::move(checked).error());
  }
  struct stat info {};
  if (::lstat(directory.c_str(), &info) != 0) {
    if (errno != ENOENT || ::mkdir(directory.c_str(), 0700) != 0 ||
        ::lstat(directory.c_str(), &info) != 0) {
      return Out::failure(io_error("cannot create the anchor directory"));
    }
  }
  if (S_ISLNK(info.st_mode) || !S_ISDIR(info.st_mode)) {
    return Out::failure(rejected("the anchor directory is not a plain directory"));
  }
  if (info.st_uid != ::geteuid()) {
    return Out::failure(rejected("the anchor directory is owned by another user"));
  }
  if ((info.st_mode & 0077U) != 0) {
    return Out::failure(rejected("the anchor directory grants group or other permissions"));
  }
  // Again after creation: resolution can differ once the directory exists.
  auto resolved = check_forbidden(directory, forbidden_roots);
  if (!resolved) {
    return Out::failure(std::move(resolved).error());
  }
  return Out::success(std::unique_ptr<LocalFileAnchorSink>(
      new LocalFileAnchorSink(std::move(resolved).value(), clock)));
}

Result<AnchorReceipt> LocalFileAnchorSink::anchor(const SignedCheckpoint& checkpoint) {
  auto hash = checkpoint_hash(checkpoint.checkpoint);
  if (!hash) {
    return Result<AnchorReceipt>::failure(std::move(hash).error());
  }
  auto canonical = canonicalize(signed_checkpoint_to_json(checkpoint));
  if (!canonical) {
    return Result<AnchorReceipt>::failure(std::move(canonical).error());
  }
  const std::string checkpoint_name = checkpoint_file_name(hash.value());
  const fs::path checkpoint_path = directory_ / checkpoint_name;

  auto existing = read_file(checkpoint_path);
  if (existing) {
    if (existing.value() != canonical.value()) {
      return Result<AnchorReceipt>::failure(
          rejected("a different signed checkpoint is already anchored under this hash"));
    }
    auto stored = read(hash.value());
    if (stored) {
      return Result<AnchorReceipt>::success(std::move(stored).value().second);
    }
    if (stored.error().code != ErrorCode::io_error) {
      return Result<AnchorReceipt>::failure(std::move(stored).error());
    }
    // The checkpoint was written but its receipt was not (an interrupted anchor): finish it.
  } else if (existing.error().code != ErrorCode::io_error) {
    return Result<AnchorReceipt>::failure(std::move(existing).error());
  } else if (auto written = write_atomic(directory_, checkpoint_name, canonical.value());
             !written) {
    return Result<AnchorReceipt>::failure(std::move(written).error());
  }

  AnchorReceipt receipt{hash.value(), std::string(kAnchorType), checkpoint_name, clock_.now_utc(),
                        false};
  auto receipt_text = canonicalize(anchor_receipt_to_json(receipt));
  if (!receipt_text) {
    return Result<AnchorReceipt>::failure(std::move(receipt_text).error());
  }
  if (auto written =
          write_atomic(directory_, receipt_file_name(hash.value()), receipt_text.value());
      !written) {
    return Result<AnchorReceipt>::failure(std::move(written).error());
  }
  return Result<AnchorReceipt>::success(std::move(receipt));
}

Result<std::pair<SignedCheckpoint, AnchorReceipt>> LocalFileAnchorSink::read(
    const Sha256Digest& checkpoint_hash_value) const {
  using Out = Result<std::pair<SignedCheckpoint, AnchorReceipt>>;
  const std::string checkpoint_name = checkpoint_file_name(checkpoint_hash_value);
  auto checkpoint_text = read_file(directory_ / checkpoint_name);
  if (!checkpoint_text) {
    return Out::failure(std::move(checkpoint_text).error());
  }
  auto receipt_text = read_file(directory_ / receipt_file_name(checkpoint_hash_value));
  if (!receipt_text) {
    return Out::failure(std::move(receipt_text).error());
  }
  // Each file must be exactly the canonical form of a valid document: a truncated or edited file
  // fails one of these checks.
  auto checkpoint_json = parse_json(checkpoint_text.value());
  auto receipt_json = parse_json(receipt_text.value());
  if (!checkpoint_json || !receipt_json) {
    return Out::failure(rejected("an anchor file is not valid JSON"));
  }
  auto checkpoint_canonical = canonicalize(checkpoint_json.value());
  auto receipt_canonical = canonicalize(receipt_json.value());
  if (!checkpoint_canonical || !receipt_canonical ||
      checkpoint_canonical.value() != checkpoint_text.value() ||
      receipt_canonical.value() != receipt_text.value()) {
    return Out::failure(rejected("an anchor file is not in canonical form"));
  }
  auto signed_checkpoint = decode_signed_checkpoint(checkpoint_json.value());
  auto receipt = decode_anchor_receipt(receipt_json.value());
  if (!signed_checkpoint || !receipt) {
    return Out::failure(rejected("an anchor file does not match its contract"));
  }
  auto actual_hash = checkpoint_hash(signed_checkpoint.value().checkpoint);
  if (!actual_hash || actual_hash.value() != checkpoint_hash_value ||
      receipt.value().checkpoint_hash != checkpoint_hash_value ||
      receipt.value().anchor_type != kAnchorType || receipt.value().independent ||
      receipt.value().location != checkpoint_name) {
    return Out::failure(rejected("the anchor files do not match each other or their names"));
  }
  return Out::success({std::move(signed_checkpoint).value(), std::move(receipt).value()});
}

}  // namespace agentforge::evidence
