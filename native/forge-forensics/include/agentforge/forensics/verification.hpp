#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "agentforge/evidence/verification.hpp"
#include "agentforge/forensics/actor.hpp"
#include "agentforge/forensics/error.hpp"
#include "agentforge/forensics/tenant_store.hpp"
#include "agentforge/forensics/vault.hpp"

/// The full check of a tenant's stored objects (ADR-0040 section 3). TenantStore::open verifies
/// every entry of the logs and compares the objects by name and size. This reads every object.
namespace agentforge::forensics {

struct ObjectProblem {
  std::string batch_id;
  /// What does not agree, for the operator. Never content of the evidence.
  std::string what;
};

struct ObjectReport {
  /// Batches as received whose bytes still have the recorded hash.
  std::uint64_t originals = 0;
  /// Originals that an explicit disposition removed. Their absence is recorded, not checked bytes.
  std::uint64_t disposed = 0;
  /// Envelopes whose hash, identifier and source record are those of their ledger entry.
  std::uint64_t envelopes = 0;
  /// Batch signatures that hold for the bytes stored now, with the key the registry has.
  std::uint64_t signatures = 0;
  /// Batches that arrived without a signature.
  std::uint64_t unsigned_batches = 0;
  std::uint64_t bytes = 0;
  std::uint64_t problem_count = 0;
  /// The first ones.
  std::vector<ObjectProblem> problems;

  [[nodiscard]] bool verified() const noexcept { return problem_count == 0; }
};
inline constexpr std::size_t kMaxListedProblems = 100;

/// Reads everything the evidence ledger names and holds it against the ledger. The caller holds the
/// tenant's lock. A difference is a problem in the report. An error means that it could not look.
///
/// It does not judge again whether a key was allowed to sign: that was decided when the batch
/// arrived, and the ledger has the answer.
[[nodiscard]] VaultResult<ObjectReport> verify_objects(TenantStore& store);

enum class VerificationScope : std::uint8_t {
  /// Every entry of the three logs, their references to each other, and the anchored checkpoint.
  logs,
  /// That, and every stored object.
  logs_and_objects,
};

struct TenantVerification {
  /// pass, fail, or incomplete: a writer had not finished, and recovery has not run since.
  evidence::Verdict verdict = evidence::Verdict::incomplete;
  /// Canonical JSON. What the custody record names by its hash.
  std::string report;
  /// Empty when the custody ledger could not take the record, as after a failed verification.
  std::string custody_id;
};

/// Verifies one tenant as it is, repairs nothing, and records the result in the custody ledger. An
/// error means that no verdict was reached: the report would say nothing about the evidence.
[[nodiscard]] VaultResult<TenantVerification> verify_tenant(Vault& vault,
                                                            const std::string& tenant_id,
                                                            VerificationScope scope,
                                                            const Actor& actor);

/// The same for a store that is open and verified as TenantStore::open verifies: the report
/// describes its logs, every object is read when the scope says so, and the custody ledger records
/// the result. The caller holds the tenant's lock, and has read what other processes wrote.
[[nodiscard]] VaultResult<TenantVerification> verify_open_tenant(TenantStore& store,
                                                                 VerificationScope scope,
                                                                 const Actor& actor);

/// verify_open_tenant in steps, by the same code, for a program that keeps a store open and has
/// other work in between. The caller holds the tenant's lock when it makes this, for every step and
/// for the end. In between it may release the lock; whenever it takes it again it first reads what
/// other processes wrote.
///
/// The report describes the logs as they were at the beginning and the objects they named then.
/// What arrives in between is left to the next verification.
class SteppedVerification {
 public:
  /// The store outlives this.
  SteppedVerification(TenantStore& store, VerificationScope scope);
  ~SteppedVerification();
  SteppedVerification(const SteppedVerification&) = delete;
  SteppedVerification& operator=(const SteppedVerification&) = delete;
  SteppedVerification(SteppedVerification&&) = delete;
  SteppedVerification& operator=(SteppedVerification&&) = delete;

  /// Reads the objects of one more batch. false: none was left.
  [[nodiscard]] VaultResult<bool> step();
  /// The verdict with its report and its custody record. Called once, after the last step.
  [[nodiscard]] VaultResult<TenantVerification> finish(const Actor& actor);

 private:
  class Work;
  std::unique_ptr<Work> work_;
};

}  // namespace agentforge::forensics
