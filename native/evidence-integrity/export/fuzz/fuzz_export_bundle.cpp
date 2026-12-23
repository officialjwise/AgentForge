// Fuzz harness: the readers of an export bundle's own formats, which a verifier runs over files it
// does not trust. Each input is read as a manifest, as a signed manifest and as a line of an
// excerpt.
//
//   1. What is decoded encodes to the same document, so one export has one hash.
//   2. A decoded manifest satisfies the rules, and every file it lists stays inside the bundle.
//   3. An elided entry has one spelling, is accepted only after its own predecessor, and an excerpt
//      of that one line is accepted.
//
// Any violation aborts, which libFuzzer and the replay report.

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/exports/excerpt.hpp"
#include "agentforge/evidence/exports/export_manifest.hpp"
#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/ledger/elided_entry.hpp"
#include "agentforge/evidence/ledger/log_entry.hpp"

namespace agentforge::evidence::exports {
namespace {

void require(bool condition) {
  if (!condition) {
    std::abort();
  }
}

void check_manifest(const ExportManifest& manifest) {
  require(check_export_manifest(manifest).has_value());
  require(export_manifest_hash(manifest).has_value());
  for (const auto& file : manifest.files) {
    require(!file.path.empty() && file.path.front() != '/');
    require(file.path.find("..") == std::string::npos);
    require(file.path != "export-manifest.json");
  }
}

void fuzz_documents(std::string_view text) {
  const auto parsed = parse_json(text);
  if (!parsed) {
    return;
  }
  if (const auto manifest = decode_export_manifest(parsed.value()); manifest) {
    check_manifest(manifest.value());
    const auto again = decode_export_manifest(export_manifest_to_json(manifest.value()));
    require(again.has_value());
    require(export_manifest_hash(again.value()).value() ==
            export_manifest_hash(manifest.value()).value());
  }
  if (const auto document = decode_signed_export_manifest(parsed.value()); document) {
    check_manifest(document.value().manifest);
    require(document.value().signature.key_id == document.value().manifest.key_id);
  }
}

void fuzz_line(std::string_view line) {
  const auto entry = ledger::decode_elided_entry(line);
  if (!entry) {
    return;
  }
  const auto again = ledger::encode_elided_entry(entry.value());
  require(again.has_value() && again.value() == line);
  constexpr auto kKind = ledger::LogKind::evidence;
  const auto head = ledger::head_after(kKind, entry.value());
  require(head.has_value());
  const Excerpt excerpt{entry.value().log_id,
                        {entry.value().position - 1, entry.value().prev_entry_hash},
                        head.value(),
                        1};
  const auto finding = check_excerpt(kKind, excerpt, std::vector<std::string>{std::string(line)});
  require(finding.has_value() && finding.value().check == ExcerptCheck::ok);
}

}  // namespace
}  // namespace agentforge::evidence::exports

// NOLINTNEXTLINE(readability-identifier-naming): libFuzzer entry point.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  using namespace agentforge::evidence::exports;  // NOLINT(google-build-using-namespace)
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as text.
  const std::string_view text(reinterpret_cast<const char*>(data), size);
  fuzz_documents(text);
  fuzz_line(text);
  return 0;
}
