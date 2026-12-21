// Corpus replay driver: runs a fuzz harness over every file of a corpus directory, so the
// harnesses and their seed corpus run on every platform and compiler, including Apple Clang,
// which ships no libFuzzer runtime. Fails when the directory is missing or empty.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>
#include <system_error>
#include <vector>

// NOLINTNEXTLINE(readability-identifier-naming): defined by the linked harness.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size);

namespace {

int replay(int argc, char** argv) {
  constexpr std::uintmax_t kMaxInputBytes = std::uintmax_t{2} * 1024 * 1024;
  if (argc != 2) {
    std::cerr << "usage: corpus_replay <corpus-directory>\n";
    return 2;
  }
  const std::filesystem::path directory(
      argv[1]);  // NOLINT(cppcoreguidelines-pro-bounds-pointer-arithmetic)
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
    return replay(argc, argv);
  } catch (const std::exception& error) {
    std::cerr << "corpus_replay: " << error.what() << '\n';
  } catch (...) {
    std::cerr << "corpus_replay: unknown exception\n";
  }
  return 2;
}
