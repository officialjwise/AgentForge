#pragma once

#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/result.hpp"

/// Reads the files of an export bundle (ADR-0040 section 10A) from a directory. Read-only, and
/// nothing here says that a file is what it claims to be: that is the verifier's work.
namespace agentforge::forensics::bundle {

inline constexpr std::string_view kManifestFile = "export-manifest.json";

/// Bounds of one bundle. A directory beyond them is refused, never read in part.
struct Limits {
  /// The vault writes at most 256 MiB, and a manifest of at most 1 MiB beside it.
  std::uint64_t bytes = (std::uint64_t{256} << 20U) + (std::uint64_t{1} << 20U);
  /// The manifest names at most 4,096 files; the rest is room for what does not belong there.
  std::size_t entries = 8'192;
  /// Directories below the bundle's own.
  std::size_t depth = 4;
};

/// Something in the directory that no bundle has. It is not read.
struct Stranger {
  /// Below the bundle's directory, or empty when the name is none a report can repeat.
  std::string path;
  std::string what;

  friend bool operator==(const Stranger&, const Stranger&) = default;
};

struct Bundle {
  /// The bytes of every regular file, by its path below the directory with '/' between the parts.
  /// They are read once, so what is hashed is what is decoded.
  std::map<std::string, std::string, std::less<>> files;
  /// In a fixed order.
  std::vector<Stranger> strangers;

  [[nodiscard]] const std::string* find(std::string_view path) const {
    const auto found = files.find(path);
    return found == files.end() ? nullptr : &found->second;
  }
};

/// Lowercase names with inner dots, as export-manifest.v1 allows them.
[[nodiscard]] bool is_bundle_path(std::string_view path) noexcept;

/// io_error when the directory or a file of it cannot be read or is beyond the limits. Symbolic
/// links are never followed.
[[nodiscard]] evidence::Result<Bundle> read_bundle(const std::filesystem::path& directory,
                                                   const Limits& limits = {});

/// One regular file of at most `limit` bytes. For the trust file.
[[nodiscard]] evidence::Result<std::string> read_file(const std::filesystem::path& path,
                                                      std::uint64_t limit);

/// The lines of a JSON Lines file. nullopt: the text does not end with a line feed, or has an empty
/// line.
[[nodiscard]] std::optional<std::vector<std::string_view>> lines_of(std::string_view text);

}  // namespace agentforge::forensics::bundle
