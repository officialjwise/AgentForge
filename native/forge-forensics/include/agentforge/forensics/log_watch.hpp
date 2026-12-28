#pragma once

#include <cstdint>
#include <vector>

#include "agentforge/evidence/hash.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/file_system.hpp"
#include "agentforge/forensics/segmented_log.hpp"

/// For a program that keeps a log open for a long time: are the files still the ones it verified?
///
/// A log object verifies every entry when it reads it, and afterwards reads only what was
/// appended. An entry it takes from the disk again later is checked against its own hashes, not
/// against what stood there before. A program that opens the vault for one call has no "before"
/// to speak of. One that stays open for days does, and this holds it.
namespace agentforge::forensics {

/// Do two looks at a file show the same state of it? The volume, the file's number, its size, its
/// permissions and both of its times agree.
[[nodiscard]] bool same_file_state(const FileStatus& one, const FileStatus& other) noexcept;

/// The files of one log as they were when their content was last known, with a hash of every
/// part. Not thread-safe.
class LogWatch {
 public:
  /// Holds the log's files against the record, and then records them as they are now.
  ///
  /// A file whose identity is the recorded one counts as unchanged without being read: the
  /// volume, the file's number, its size, its permissions and both of its times (FileStatus). A
  /// file with another identity is read: the part that was recorded must still have its hashes,
  /// and what was appended behind it is hashed and recorded. The first call records everything.
  ///
  /// The caller holds the log's lock and has just let the log read what was appended, so the
  /// bytes recorded now are bytes the log has verified. log_changed: a recorded part has other
  /// content, a file is shorter or gone, or the files did not hold still while they were read.
  /// Then the record stays as it was.
  ///
  /// What it cannot see: a change by someone who can also set a file's change time back, which
  /// needs administrator rights, and a change between the log's own read of appended bytes and
  /// this call, by a process that ignores the lock. The full verification reads everything again
  /// and finds both.
  [[nodiscard]] VaultResult<void> check(VaultFileSystem& files, const SegmentedLog& log);

  /// How far reread() has come.
  struct Place {
    std::size_t segment = 0;
    std::size_t part = 0;
  };
  /// Reads the recorded megabyte at `place` again, whatever the file's times say, holds it against
  /// its hash and moves `place` on. false: nothing is left to read. log_changed: it has other
  /// content, or the file ends before it.
  ///
  /// Every recorded byte was verified by the log. So when a whole pass finds nothing, the files
  /// still hold the entries that were verified, and there is no need to verify them once more.
  [[nodiscard]] VaultResult<bool> reread(VaultFileSystem& files, const SegmentedLog& log,
                                         Place& place);

  [[nodiscard]] std::uint64_t recorded_bytes() const noexcept;
  /// Bytes read from the disk by every check so far. Zero more for a log that nobody touched.
  [[nodiscard]] std::uint64_t bytes_read() const noexcept { return bytes_read_; }

 private:
  struct Segment {
    FileStatus seen;
    /// One hash for each megabyte of the file, the last one for what is left.
    std::vector<evidence::Sha256Digest> parts;
  };
  [[nodiscard]] VaultResult<Segment> read_segment(VaultFileSystem& files, const std::string& path,
                                                  const FileStatus& now, const Segment* recorded);

  std::vector<Segment> segments_;
  std::uint64_t bytes_read_ = 0;
};

}  // namespace agentforge::forensics
