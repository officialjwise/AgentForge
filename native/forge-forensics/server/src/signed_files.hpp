#pragma once

#include <cstdint>
#include <ostream>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "agentforge/evidence/json.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/ids.hpp"
#include "ingestd_tool.hpp"

/// Signed batches of synthetic events as files. Transport 1.0 cannot carry them, so this is how a
/// development vault gets signed evidence: `forge-evidence ingest` takes the files.
namespace agentforge::forensics {

struct SignedFilesOptions {
  /// Does not exist yet; its parent does.
  std::string directory;
  std::string collector_id;
  std::string source_id;
  std::uint64_t stream_epoch = 1;
  std::uint32_t batches = 10;
  std::uint32_t records = 100;
};

/// What to enroll before the files are ingested. The private key existed in this process only.
struct SignedFiles {
  std::string public_key;  // base64url
  std::string key_id;
  std::string stream_nonce;
  std::vector<std::string> files;
  std::uint64_t bytes = 0;
};
[[nodiscard]] evidence::JsonValue to_json(const SignedFiles& files);

/// Writes one file for each batch of a new stream, signed with a new key.
[[nodiscard]] VaultResult<SignedFiles> write_signed_files(const SignedFilesOptions& options,
                                                          const Sources& sources);

/// Prints the result as one JSON object.
[[nodiscard]] ExitStatus signed_files_main(std::span<const std::string_view> arguments,
                                           std::ostream& out, std::ostream& err);

}  // namespace agentforge::forensics
