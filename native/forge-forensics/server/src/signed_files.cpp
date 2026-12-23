#include "signed_files.hpp"

#include <filesystem>
#include <fstream>
#include <limits>
#include <optional>
#include <system_error>
#include <utility>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/encoding.hpp"
#include "agentforge/evidence/keys.hpp"
#include "agentforge/evidence/manifest.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/forensics/submission.hpp"
#include "arguments.hpp"
#include "ingest_client.hpp"
#include "opened_vault.hpp"

namespace agentforge::forensics {
namespace {

using evidence::JsonValue;
using evidence::SourceRecord;
using evidence::to_decimal;

constexpr std::uint64_t kMostBatches = 10'000;
constexpr std::uint64_t kMostRecords = 1'000;
constexpr std::size_t kNonceBytes = 16;

template <typename T>
[[nodiscard]] VaultResult<T> failed(std::string_view what) {
  return vault_fail<T>(VaultErrorCode::internal_error, std::string(what) + " could not be made");
}

/// One stream of one source, and the key that signs its batches.
class Signer {
 public:
  Signer(const SignedFilesOptions& options, const Sources& sources, evidence::Ed25519PrivateKey key,
         std::string key_id)
      : options_(&options), sources_(sources), key_(std::move(key)), key_id_(std::move(key_id)) {
    stream_.collector_id = options.collector_id;
    stream_.boot_id = *transport::BootId::parse(kSyntheticBootId);
    stream_.stream_epoch = options.stream_epoch;
  }

  /// The next records of the stream, signed, as `forge-evidence ingest` reads them.
  [[nodiscard]] VaultResult<std::string> next_batch(std::string_view nonce) {
    using Made = VaultResult<std::string>;
    std::vector<SourceRecord> records;
    records.reserve(options_->records);
    for (std::uint32_t count = 0; count < options_->records; ++count) {
      auto record = next_record();
      if (!record) {
        return Made::failure(record.error());
      }
      records.push_back(std::move(record).value());
    }
    auto batch_id = new_id(*sources_.ids, evidence::kBatchIdPrefix);
    if (!batch_id) {
      return Made::failure(batch_id.error());
    }
    evidence::ManifestParameters parameters;
    parameters.batch_id = std::move(batch_id).value();
    parameters.source_type = "synthetic_fixture";
    parameters.collector_id = options_->collector_id;
    parameters.prev_manifest_hash = last_manifest_;
    if (!last_manifest_.has_value()) {
      parameters.previous_epoch_reason = std::string(evidence::kFirstEpochOfSource);
    }
    parameters.key_id = key_id_;
    auto manifest = evidence::build_manifest(records, std::move(parameters));
    if (!manifest) {
      return failed<std::string>("a manifest");
    }
    const auto hash = evidence::manifest_hash(manifest.value());
    const auto signed_manifest = evidence::sign_manifest(std::move(manifest).value(), key_);
    if (!hash || !signed_manifest) {
      return failed<std::string>("a signature");
    }
    last_manifest_ = hash.value();
    return encode_signed_batch(signed_manifest.value(), records, nonce);
  }

 private:
  [[nodiscard]] VaultResult<SourceRecord> next_record() {
    using Made = VaultResult<SourceRecord>;
    ++sequence_;
    auto event = evidence::parse_json(synthetic_event(stream_, sequence_));
    auto salt = evidence::generate_salt(*sources_.random);
    if (!event || !salt) {
      return failed<SourceRecord>("a record");
    }
    SourceRecord record;
    record.ordering = {.source_id = options_->source_id,
                       .stream_epoch = options_->stream_epoch,
                       .source_sequence = sequence_,
                       .boot_id = std::string(kSyntheticBootId)};
    record.salt = std::move(salt).value();
    record.predecessor_hash = last_record_;
    record.event_type = "sensor.process";
    record.event = std::move(event).value();
    const auto hash = evidence::source_record_hash(record);
    if (!hash) {
      return failed<SourceRecord>("the hash of a record");
    }
    last_record_ = hash.value();
    return Made::success(std::move(record));
  }

  const SignedFilesOptions* options_;
  Sources sources_;
  evidence::Ed25519PrivateKey key_;
  std::string key_id_;
  transport::StreamIdentity stream_;
  std::uint64_t sequence_ = 0;
  std::optional<evidence::Sha256Digest> last_record_;
  std::optional<evidence::Sha256Digest> last_manifest_;
};

[[nodiscard]] VaultResult<void> write_file(const std::string& path, std::string_view content) {
  std::ofstream file(path, std::ios::binary);
  file.write(content.data(), static_cast<std::streamsize>(content.size()));
  file.close();
  return file ? VaultResult<void>::success()
              : vault_fail<void>(VaultErrorCode::invalid_argument, "cannot write " + path);
}

[[nodiscard]] VaultResult<SignedFilesOptions> parse(std::span<const std::string_view> given) {
  using Parsed = VaultResult<SignedFilesOptions>;
  const auto parsed =
      Arguments::parse(given, {.options = {"--signed-files", "--collector", "--source", "--epoch",
                                           "--batches", "--records"},
                               .repeated = {},
                               .flags = {}});
  if (!parsed) {
    return Parsed::failure(parsed.error());
  }
  const auto& arguments = parsed.value();
  const auto directory = arguments.required("--signed-files");
  const auto collector = arguments.required("--collector");
  SignedFilesOptions options;
  const auto epoch = arguments.number("--epoch", options.stream_epoch, 1,
                                      std::numeric_limits<std::uint64_t>::max());
  const auto batches = arguments.number("--batches", options.batches, 1, kMostBatches);
  const auto records = arguments.number("--records", options.records, 1, kMostRecords);
  for (const auto* text : {&directory, &collector}) {
    if (!*text) {
      return Parsed::failure(text->error());
    }
  }
  for (const auto* number : {&epoch, &batches, &records}) {
    if (!*number) {
      return Parsed::failure(number->error());
    }
  }
  options.directory = directory.value();
  options.collector_id = collector.value();
  options.source_id = arguments.text("--source", options.collector_id);
  options.stream_epoch = epoch.value();
  options.batches = static_cast<std::uint32_t>(batches.value());
  options.records = static_cast<std::uint32_t>(records.value());
  return Parsed::success(std::move(options));
}

}  // namespace

JsonValue to_json(const SignedFiles& files) {
  evidence::JsonArray paths;
  paths.reserve(files.files.size());
  for (const auto& path : files.files) {
    paths.emplace_back(path);
  }
  return JsonValue::object({{"public_key", files.public_key},
                            {"key_id", files.key_id},
                            {"stream_nonce", files.stream_nonce},
                            {"files", std::move(paths)},
                            {"bytes", to_decimal(files.bytes)}});
}

VaultResult<SignedFiles> write_signed_files(const SignedFilesOptions& options,
                                            const Sources& sources) {
  using Written = VaultResult<SignedFiles>;
  auto key = evidence::Ed25519PrivateKey::generate(*sources.random);
  if (!key) {
    return failed<SignedFiles>("a key");
  }
  const auto public_key = key.value().public_key();
  if (!public_key) {
    return failed<SignedFiles>("a public key");
  }
  auto key_id = evidence::derive_key_id("ed25519", public_key.value());
  auto nonce = random_hex(*sources.random, kNonceBytes);
  if (!key_id || !nonce) {
    return failed<SignedFiles>("the identity of a stream");
  }
  std::error_code problem;
  if (!std::filesystem::create_directory(options.directory, problem)) {
    return vault_fail<SignedFiles>(VaultErrorCode::invalid_argument,
                                   "--signed-files must be a new directory in one that exists");
  }
  SignedFiles written;
  written.public_key = evidence::to_base64url(public_key.value().raw());
  written.key_id = key_id.value();
  written.stream_nonce = std::move(nonce).value();
  Signer signer(options, sources, std::move(key).value(), std::move(key_id).value());
  const auto digits = std::to_string(options.batches).size();
  for (std::uint32_t number = 1; number <= options.batches; ++number) {
    const auto batch = signer.next_batch(written.stream_nonce);
    if (!batch) {
      return Written::failure(batch.error());
    }
    // As many digits in every name, so that the names sort as the batches do.
    const auto text = std::to_string(number);
    auto path =
        options.directory + "/batch-" + std::string(digits - text.size(), '0') + text + ".jsonl";
    if (const auto stored = write_file(path, batch.value()); !stored) {
      return Written::failure(stored.error());
    }
    written.files.push_back(std::move(path));
    written.bytes += batch.value().size();
  }
  return Written::success(std::move(written));
}

ExitStatus signed_files_main(std::span<const std::string_view> arguments, std::ostream& out,
                             std::ostream& err) {
  const auto options = parse(arguments);
  if (!options) {
    err << kIngestClientName << ": " << options.error().detail << "\n\n" << ingest_client_usage();
    return ExitStatus::usage;
  }
  SystemSources sources;
  const auto written = write_signed_files(options.value(), sources.get());
  if (!written) {
    err << kIngestClientName << ": " << written.error().detail << '\n';
    return ExitStatus::run;
  }
  out << evidence::canonicalize(to_json(written.value())).value() << '\n';
  return ExitStatus::ok;
}

}  // namespace agentforge::forensics
