// Corpus replay driver: runs a fuzz harness over every file of the given corpus directories, so
// the harnesses and their seed corpus are exercised on every platform, including Apple Clang,
// which ships no libFuzzer runtime. Fails when a directory is missing or empty.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <span>
#include <string>
#include <system_error>
#include <vector>

// NOLINTNEXTLINE(readability-identifier-naming): defined by the linked harness.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size);

namespace {

constexpr std::uintmax_t kMaxInputBytes = std::uintmax_t{1024} * 1024;

int replay_directory(const std::filesystem::path& directory) {
  std::error_code error;
  if (!std::filesystem::is_directory(directory, error)) {
    std::cerr << "not a directory: " << directory << '\n';
    return 1;
  }
  std::vector<std::filesystem::path> files;
  for (const auto& entry : std::filesystem::directory_iterator(directory, error)) {
    if (entry.is_regular_file()) {
      files.push_back(entry.path());
    }
  }
  std::sort(files.begin(), files.end());
  if (files.empty()) {
    std::cerr << "empty corpus: " << directory << '\n';
    return 1;
  }
  for (const auto& file : files) {
    if (std::filesystem::file_size(file, error) > kMaxInputBytes) {
      std::cerr << "corpus file too large: " << file << '\n';
      return 1;
    }
    std::ifstream input(file, std::ios::binary);
    const std::vector<char> bytes((std::istreambuf_iterator<char>(input)),
                                  std::istreambuf_iterator<char>());
    std::vector<std::uint8_t> data(bytes.size());
    std::transform(bytes.begin(), bytes.end(), data.begin(),
                   [](char byte) { return static_cast<std::uint8_t>(byte); });
    LLVMFuzzerTestOneInput(data.data(), data.size());
  }
  std::cout << "replayed " << files.size() << " inputs from " << directory.filename() << '\n';
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    const std::span<char*> arguments(argv, static_cast<std::size_t>(argc));
    if (arguments.size() < 2) {
      std::cerr << "usage: replay <corpus-dir>...\n";
      return 2;
    }
    int status = 0;
    for (std::size_t index = 1; index < arguments.size(); ++index) {
      status |= replay_directory(arguments[index]);
    }
    return status;
  } catch (const std::exception& error) {
    std::cerr << "replay failed: " << error.what() << '\n';
    return 1;
  } catch (...) {
    return 1;
  }
}
