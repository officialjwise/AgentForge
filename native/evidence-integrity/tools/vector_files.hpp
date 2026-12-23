#pragma once

// Files of the golden-vector generators evidence_log_vectors and evidence_export_vectors: written
// with --write, compared byte for byte with --check. Tool code only; it ends the process on error.

#include <cstddef>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <optional>
#include <string>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/result.hpp"

namespace agentforge::evidence::vectors {

[[noreturn]] inline void die(const std::string& what) {
  std::cerr << "golden vectors: " << what << '\n';
  std::exit(1);  // NOLINT(concurrency-mt-unsafe): single-threaded tools
}

template <typename T>
T must(Result<T> result, const std::string& what) {
  if (!result) {
    die(what + ": " + std::string(to_string(result.error().code)) + " " + result.error().detail);
  }
  return std::move(result).value();
}

/// Generated files by their path below the output directory.
using Files = std::map<std::string, std::string>;

inline std::optional<std::string> read_file(const std::filesystem::path& path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) {
    return std::nullopt;
  }
  return std::string{std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
}

/// One member per line, and one array item per line: a changed log line is one changed line here.
inline void add(Files& files, const std::string& path, const JsonValue& value) {
  const auto* object = value.if_object();
  if (object == nullptr) {
    die("not an object: " + path);
  }
  std::string out = "{\n";
  for (std::size_t index = 0; index < object->size(); ++index) {
    const auto& member = (*object)[index];
    out += "  " + must(canonicalize(JsonValue(member.name)), "name") + ": ";
    const auto* array = member.value.if_array();
    if (array == nullptr || array->empty()) {
      out += must(canonicalize(member.value), "member");
    } else {
      out += "[\n";
      for (std::size_t item = 0; item < array->size(); ++item) {
        out += "    " + must(canonicalize((*array)[item]), "item");
        out += item + 1 < array->size() ? ",\n" : "\n";
      }
      out += "  ]";
    }
    out += index + 1 < object->size() ? ",\n" : "\n";
  }
  out += "}\n";
  if (!files.emplace(path, std::move(out)).second) {
    die("generated twice: " + path);
  }
}

/// 0 written or identical, 1 drift, 2 a file could not be written.
inline int write_or_check(bool write, const std::filesystem::path& root, const Files& files) {
  namespace fs = std::filesystem;
  int drift = 0;
  for (const auto& [path, bytes] : files) {
    const fs::path target = root / path;
    if (write) {
      fs::create_directories(target.parent_path());
      std::ofstream out(target, std::ios::binary | std::ios::trunc);
      out << bytes;
      if (!out) {
        std::cerr << "golden vectors: cannot write " << target << '\n';
        return 2;
      }
    } else if (read_file(target) != bytes) {
      std::cerr << "missing or different: " << path << '\n';
      drift = 1;
    }
  }
  if (!fs::is_directory(root)) {
    return drift;
  }
  for (const auto& entry : fs::recursive_directory_iterator(root)) {
    const std::string relative = fs::relative(entry.path(), root).generic_string();
    if (!entry.is_regular_file() || relative == ".gitattributes" || files.contains(relative)) {
      continue;
    }
    // Never removed here, not even with --write: a file the tool did not write is reported.
    std::cerr << "unexpected: " << relative << '\n';
    drift = 1;
  }
  return drift;
}

}  // namespace agentforge::evidence::vectors
