#include "alteration/edit_script.hpp"

#include <algorithm>
#include <iterator>
#include <set>
#include <string_view>
#include <utility>
#include <vector>

namespace agentforge::forensics::verifier::testing {
namespace {

constexpr std::size_t kEditBytes = 6;
constexpr std::size_t kMostEdits = 16;
constexpr std::size_t kPlaces = 65'536;
constexpr std::string_view kManifest = "export-manifest.json";

struct Edit {
  std::size_t file = 0;
  /// Of 65,536 equal parts of the file.
  std::size_t place = 0;
  std::uint8_t kind = 0;
  std::uint8_t first = 0;
  std::uint8_t second = 0;
};

/// The line around a place, with its line feed.
[[nodiscard]] std::pair<std::size_t, std::size_t> line_at(const std::string& text,
                                                          std::size_t place) {
  const auto before = place == 0 ? std::string::npos : text.rfind('\n', place - 1);
  const auto start = before == std::string::npos ? 0 : before + 1;
  const auto end = text.find('\n', place);
  return {start, end == std::string::npos ? text.size() : end + 1};
}

/// The lines of a file, each once. What follows the last line feed is a line too.
[[nodiscard]] std::set<std::string_view> statements_of(std::string_view text) {
  std::set<std::string_view> lines;
  while (!text.empty()) {
    const auto end = text.find('\n');
    const auto size = end == std::string_view::npos ? text.size() : end + 1;
    lines.insert(text.substr(0, size));
    text.remove_prefix(size);
  }
  return lines;
}

void apply(const Edit& edit, std::string& text) {
  if (text.empty()) {
    text.push_back(static_cast<char>(edit.first));
    return;
  }
  const auto place = std::min(edit.place * text.size() / kPlaces, text.size() - 1);
  const auto [start, end] = line_at(text, place);
  switch (edit.kind % 8) {
    case 0:  // One byte changes.
      text[place] = static_cast<char>(static_cast<unsigned char>(text[place]) ^
                                      std::max<unsigned int>(edit.first, 1U));
      return;
    case 1:  // Some bytes go.
      text.erase(place, 1U + edit.first);
      return;
    case 2:  // Some bytes come.
      text.insert(place, 1U + (edit.first % 32U), static_cast<char>(edit.second));
      return;
    case 3:  // A line goes.
      text.erase(start, end - start);
      return;
    case 4:  // A line is there twice.
      text.insert(end, text.substr(start, end - start));
      return;
    case 5: {  // A line moves to the front.
      const auto line = text.substr(start, end - start);
      text.erase(start, end - start);
      text.insert(0, line);
      return;
    }
    case 6:  // The rest goes.
      text.resize(place);
      return;
    default: {  // A digit becomes another one: still well-formed, and it says something else.
      const auto digit = text.find_first_of("0123456789", place);
      if (digit != std::string::npos) {
        text[digit] = static_cast<char>('0' + ((text[digit] - '0' + 1 + (edit.first % 9)) % 10));
      }
      return;
    }
  }
}

}  // namespace

EditedBundle apply_script(const bundle::Bundle& honest, const Keystore& keys,
                          std::span<const std::uint8_t> script) {
  EditedBundle edited{.bundle = honest, .changed = false, .signed_again = false, .altered = {}};
  if (script.empty()) {
    return edited;
  }
  const bool sign_again = (script.front() & 1U) != 0;
  script = script.subspan(1);
  for (std::size_t count = 0; count < kMostEdits && script.size() >= kEditBytes; ++count) {
    const Edit edit{.file = script[0],
                    .place = (std::size_t{script[1]} << 8U) | script[2],
                    .kind = script[3],
                    .first = script[4],
                    .second = script[5]};
    script = script.subspan(kEditBytes);
    auto& files = edited.bundle.files;
    apply(edit,
          std::next(files.begin(), static_cast<std::ptrdiff_t>(edit.file % files.size()))->second);
  }
  for (const auto& [path, content] : honest.files) {
    const auto& now = *edited.bundle.find(path);
    edited.changed = edited.changed || now != content;
    if (statements_of(now) != statements_of(content)) {
      edited.altered.insert(path);
    }
  }
  // A manifest that was changed itself cannot be read back to sign it.
  if (sign_again && *honest.find(kManifest) == *edited.bundle.find(kManifest)) {
    BundleEditor editor(std::move(edited.bundle), keys);
    edited.signed_again = editor.list_and_sign();
    edited.bundle = editor.bundle();
  }
  return edited;
}

std::string broken_promise(const EditedBundle& edited, evidence::Verdict verdict) {
  if (verdict != evidence::Verdict::pass || !edited.changed) {
    return "";
  }
  if (!edited.signed_again) {
    return "a changed bundle passes without a new signature";
  }
  // Key records are for information, and a receipt is nothing but the vault's own word.
  const bool harmless = std::ranges::all_of(edited.altered, [](const std::string& path) {
    return path == "key-records.jsonl" || path == "anchor-receipts.jsonl";
  });
  return harmless ? "" : "a change of evidence passes";
}

}  // namespace agentforge::forensics::verifier::testing
