#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <span>
#include <string>

#include "alteration/edit_script.hpp"
#include "verifier_fixture.hpp"

// Random edits of a real bundle, with and without a new signature by the vault's export key. The
// verifier never crashes, and never passes what it must not (alteration/edit_script.hpp).
namespace agentforge::forensics::verifier {
namespace {

/// The fixture of the tests, used once and without a test around it.
class Honest final : public testing::VerifierFixture {
 public:
  Honest() {
    SetUp();
    fill();
    bundle_ = exported();
    trust_ = trust();
    if (HasFailure()) {
      std::cerr << "the honest bundle could not be made\n";
      std::abort();
    }
  }
  void TestBody() override {}

  void check(std::span<const std::uint8_t> script) const {
    const auto edited = testing::apply_script(bundle_, vault_->keys(), script);
    const auto report = verify_bundle(edited.bundle, trust_, lenient());
    if (!report) {
      std::abort();
    }
    if (const auto broken = testing::broken_promise(edited, report.value().verdict);
        !broken.empty()) {
      std::cerr << broken << '\n';
      std::abort();
    }
  }

 private:
  bundle::Bundle bundle_;
  TrustFile trust_;
};

}  // namespace
}  // namespace agentforge::forensics::verifier

// NOLINTNEXTLINE(readability-identifier-naming): libFuzzer entry point.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  static const agentforge::forensics::verifier::Honest honest;
  honest.check({data, size});
  return 0;
}
