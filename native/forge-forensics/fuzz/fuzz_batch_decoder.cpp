// Fuzz harness: the readers of what a collector hands in, before anything is trusted. Each input is
// read as a signed batch file and as the payload of a BATCH frame of transport 1.0; what decodes
// goes through every check that comes before the vault writes.
//
//   1. A refusal gives a reason and leaves the received bytes with the caller, who records them.
//   2. An accepted signed batch encodes to a document that reads back as the same batch.
//   3. A batch that passes the checks belongs to the enrolled tenant and has one hash and one
//      envelope for each record, whatever the batch says about itself.
//
// Any violation aborts, which libFuzzer and the replay report.

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <memory>
#include <string>
#include <string_view>
#include <variant>

#include "agentforge/evidence/testing.hpp"
#include "agentforge/forensics/event_validator.hpp"
#include "agentforge/forensics/recovery.hpp"
#include "agentforge/forensics/submission.hpp"
#include "agentforge/transport/frame.hpp"
#include "agentforge/transport/protocol_v1.hpp"
#include "simulated_source.hpp"
#include "support.hpp"

namespace agentforge::forensics {
namespace {

void require(bool condition) {
  if (!condition) {
    std::abort();
  }
}

/// A vault in memory that knows one tenant with one collector, which signs with the key of the
/// seeds. The checks only read its registry.
class Receiver {
 public:
  Receiver() {
    require(init_vault(*files_, testing::init_request(), sources_.get()).has_value());
    auto recovered = recover_vault(*files_, testing::kRoot, sources_.get(), testing::test_tool());
    require(recovered.has_value());
    vault_ = std::move(recovered.value().vault);
    auto request = testing::enrollment_request(testing::kTenantA, "col-1", "key-1");
    request.source_ids.emplace_back("col-1");  // Transport 1.0 names the collector as source.
    require(enroll_collector(*vault_, request, vault_->tool_user(), testing::because("fuzzing"))
                .has_value());
  }

  void check(Submission submission) {
    const auto received = submission.received;
    const auto records = submission.records.size();
    const bool is_signed = submission.manifest.has_value();
    const auto checked = check_submission(vault_->registry().state(), validator_,
                                          {.accept_unsigned = true, .allow_test_keys = true},
                                          submitter_, submission, sources_.clock.now_utc());
    require(checked.has_value());
    if (const auto* refused = std::get_if<Refused>(&checked.value()); refused != nullptr) {
      require(!refused->reason.empty() && submission.received == received);
      return;
    }
    const auto& batch = std::get<CheckedBatch>(checked.value());
    require(batch.tenant_id == testing::kTenantA && batch.submission.received == received);
    require(batch.is_signed() == is_signed && batch.manifest_hash.has_value() == is_signed);
    require(batch.record_hashes.size() == records && batch.envelopes.size() == records);
    require(batch.range().has_value() == (records > 0));
  }

 private:
  testing::TestSources sources_;
  std::unique_ptr<testing::MemoryFileSystem> files_ = testing::new_file_system();
  std::unique_ptr<Vault> vault_;
  EventValidator validator_ = EventValidator::create().value();
  Submitter submitter_ = testing::SimulatedSource().submitter();
};

[[nodiscard]] Receiver& receiver() {
  static Receiver instance;
  return instance;
}

/// The submission, unless it was refused.
[[nodiscard]] Submission* accepted(Checked<Submission>& read, const std::string& left,
                                   std::string_view input) {
  if (const auto* refused = std::get_if<Refused>(&read); refused != nullptr) {
    require(!refused->reason.empty() && left == input);
    return nullptr;
  }
  auto* submission = std::get_if<Submission>(&read);
  require(submission->received == input);
  return submission;
}

void fuzz_signed(std::string_view input) {
  std::string received(input);
  auto read = read_signed_batch(received);
  auto* submission = accepted(read, received, input);
  if (submission == nullptr) {
    return;
  }
  require(!submission->records.empty());
  // The document may spell itself in another way. Its canonical form has to be the same batch.
  const auto canonical =
      encode_signed_batch(*submission->manifest, submission->records, submission->stream_nonce);
  if (canonical) {
    auto text = canonical.value();
    const auto again = read_signed_batch(text);
    const auto* same = std::get_if<Submission>(&again);
    require(same != nullptr && same->batch_id == submission->batch_id);
    require(encode_signed_batch(*same->manifest, same->records, same->stream_nonce).value() ==
            canonical.value());
  }
  receiver().check(std::move(*submission));
}

void fuzz_unsigned(std::string_view input) {
  const auto message = transport::decode_frame(
      {.type = transport::MessageType::batch, .payload = std::string(input)});
  if (!message) {
    return;
  }
  const auto& batch = std::get<transport::BatchV1>(message.value());
  evidence::testing::DeterministicRandom random("batch decoder");
  std::string received(input);
  auto read = read_transport_batch(received, batch, random);
  require(read.has_value());
  auto* submission = accepted(read.value(), received, input);
  if (submission == nullptr) {
    return;
  }
  require(submission->records.size() == batch.events.size() && !submission->manifest.has_value());
  receiver().check(std::move(*submission));
}

}  // namespace
}  // namespace agentforge::forensics

// NOLINTNEXTLINE(readability-identifier-naming): libFuzzer entry point.
extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): bytes viewed as text.
  const std::string_view input(reinterpret_cast<const char*>(data), size);
  agentforge::forensics::fuzz_signed(input);
  agentforge::forensics::fuzz_unsigned(input);
  return 0;
}
