// Writes the seeds of the batch decoder's fuzz harness, or checks that the ones in the repository
// are what this program would write:
//
//   forge_forensics_fuzz_corpus --write|--check <corpus-directory>
//
// The key is a public test key, and every event is synthetic.

#include <exception>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <map>
#include <string>
#include <string_view>
#include <utility>

#include "agentforge/evidence/json.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/forensics/submission.hpp"
#include "agentforge/transport/protocol_v1.hpp"
#include "simulated_source.hpp"

namespace agentforge::forensics {
namespace {

using testing::SimulatedSource;

[[nodiscard]] std::string signed_batch(const SimulatedSource& source) {
  return encode_signed_batch(source.sign(source.records(), 1), source.records(), source.nonce())
      .value();
}

[[nodiscard]] std::string payload(const transport::BatchV1& batch) {
  return transport::encode_payload(batch).value();
}

/// A source that has recorded something. It cannot be copied, so it is made where it is used.
class RecordedSource : public SimulatedSource {
 public:
  explicit RecordedSource(std::size_t records, Options options = {})
      : SimulatedSource(std::move(options)) {
    produce(records);
  }
};

[[nodiscard]] std::map<std::string, std::string> make_seeds() {
  std::map<std::string, std::string> seeds;
  const RecordedSource source(3);
  const auto valid = signed_batch(source);
  seeds["signed-valid"] = valid;
  seeds["signed-without-the-last-line-feed"] = valid.substr(0, valid.size() - 1);
  seeds["signed-without-records"] = valid.substr(0, valid.find('\n') + 1);

  RecordedSource with_loss(2);
  with_loss.lose(3);
  with_loss.state_loss(SequenceRange{.first = 3, .last = 5}, 3);
  seeds["signed-loss-statement"] = signed_batch(with_loss);

  // Changed after it was signed.
  auto changed = source.records();
  changed.back().event.set("sequence", "4");
  seeds["signed-changed-record"] =
      encode_signed_batch(source.sign(source.records(), 1), changed, source.nonce()).value();
  auto manifest = source.sign(source.records(), 1);
  manifest.manifest.record_count += 1;
  seeds["signed-changed-manifest"] =
      encode_signed_batch(manifest, source.records(), source.nonce()).value();
  seeds["signed-unknown-key"] = signed_batch(RecordedSource(1, {.key_label = "key-9"}));
  seeds["signed-foreign-source"] = signed_batch(RecordedSource(1, {.source_id = "src-z"}));

  RecordedSource other_type(1);
  other_type.add("build.finished", evidence::JsonValue::object({{"status", "passed"}}));
  seeds["signed-unknown-event-type"] = signed_batch(other_type);

  // Transport 1.0 names the collector as source.
  const RecordedSource collector(3, {.source_id = "col-1"});
  seeds["unsigned-valid"] = payload(collector.transport_batch(1, 3, 1));
  seeds["unsigned-with-a-hole"] =
      payload(collector.transport_batch(1, 3, 1, SequenceRange{.first = 1, .last = 9}));
  auto foreign = collector.transport_batch(1, 1, 1);
  foreign.events.front().json = R"({"schema":"example.other","value":1})";
  seeds["unsigned-unknown-schema"] = payload(foreign);
  foreign.events.front().json = R"({"tenant_id":"tnt_01j0000000e008000000000002"})";
  seeds["unsigned-names-a-tenant"] = payload(foreign);
  return seeds;
}

[[nodiscard]] std::string content_of(const std::filesystem::path& path) {
  std::ifstream file(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}

int run(std::string_view mode, const std::filesystem::path& directory) {
  const auto seeds = make_seeds();
  if (mode == "--write") {
    std::filesystem::create_directories(directory);
    for (const auto& [name, content] : seeds) {
      std::ofstream(directory / name, std::ios::binary) << content;
    }
    std::cout << "wrote " << seeds.size() << " seeds\n";
    return 0;
  }
  int differences = 0;
  for (const auto& [name, content] : seeds) {
    if (!std::filesystem::is_regular_file(directory / name) ||
        content_of(directory / name) != content) {
      std::cerr << "missing or different: " << name << '\n';
      ++differences;
    }
  }
  for (const auto& entry : std::filesystem::directory_iterator(directory)) {
    if (!seeds.contains(entry.path().filename().string())) {
      std::cerr << "not a seed: " << entry.path().filename() << '\n';
      ++differences;
    }
  }
  std::cout << "checked " << seeds.size() << " seeds, " << differences << " differences\n";
  return differences == 0 ? 0 : 1;
}

}  // namespace
}  // namespace agentforge::forensics

int main(int argc, char** argv) {
  try {
    // NOLINTBEGIN(cppcoreguidelines-pro-bounds-pointer-arithmetic): argc is checked.
    if (argc == 3 &&
        (std::string_view(argv[1]) == "--write" || std::string_view(argv[1]) == "--check")) {
      return agentforge::forensics::run(argv[1], argv[2]);
    }
    // NOLINTEND(cppcoreguidelines-pro-bounds-pointer-arithmetic)
    std::cerr << "usage: forge_forensics_fuzz_corpus --write|--check <corpus-directory>\n";
  } catch (const std::exception& error) {
    std::cerr << "forge_forensics_fuzz_corpus: " << error.what() << '\n';
  }
  return 2;
}
