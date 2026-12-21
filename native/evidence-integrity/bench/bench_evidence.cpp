// Canonicalize-and-hash throughput (1 KiB and 16 KiB source records), Merkle root of 1,000 leaves,
// and Ed25519 sign and verify rates. Inputs are synthetic and deterministic.

#include <cstdint>
#include <string>
#include <vector>

#include <benchmark/benchmark.h>

#include "agentforge/evidence/canonical.hpp"
#include "agentforge/evidence/hash.hpp"
#include "agentforge/evidence/merkle.hpp"
#include "agentforge/evidence/signature.hpp"
#include "agentforge/evidence/source_record.hpp"
#include "agentforge/evidence/testing.hpp"

namespace {

using namespace agentforge::evidence;  // NOLINT(google-build-using-namespace)

// A source record whose canonical form is close to `bytes` long.
SourceRecord record_of_size(std::size_t bytes) {
  testing::DeterministicRandom random("bench");
  SourceRecord record;
  record.ordering =
      SourceOrdering{"bench-source", 1, 1, std::string("00000000-0000-4000-8000-000000000001")};
  record.salt = generate_salt(random).value();
  record.event_type = "sensor.process";
  JsonArray items;
  std::size_t size = 0;
  for (std::int64_t index = 0; size < bytes; ++index) {
    items.push_back(JsonValue::object(
        {{"index", index}, {"path", "/srv/synthetic/work/file.txt"}, {"ok", true}}));
    size = canonical_source_record(SourceRecord{record.ordering, record.salt, std::nullopt,
                                                record.event_type,
                                                JsonValue::object({{"items", JsonArray(items)}})})
               .value()
               .size();
  }
  record.event = JsonValue::object({{"items", JsonValue(std::move(items))}});
  return record;
}

void BM_CanonicalizeAndHash(benchmark::State& state) {
  const auto record = record_of_size(static_cast<std::size_t>(state.range(0)));
  const auto json = source_record_to_json(record);
  std::size_t bytes = 0;
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    auto canonical = canonicalize(json);
    auto digest = tagged_hash(HashTag::source_record, std::string_view{canonical.value()});
    benchmark::DoNotOptimize(digest);
    bytes += canonical.value().size();
  }
  state.SetBytesProcessed(static_cast<std::int64_t>(bytes));
  state.counters["canonical_bytes"] = static_cast<double>(canonicalize(json).value().size());
}
BENCHMARK(BM_CanonicalizeAndHash)->Arg(1024)->Arg(std::int64_t{16} * 1024);

void BM_ParseCanonicalizeAndHash(benchmark::State& state) {
  const auto record = record_of_size(static_cast<std::size_t>(state.range(0)));
  const auto text = canonical_source_record(record).value();
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    auto canonical = canonicalize_json_text(text);
    auto digest = tagged_hash(HashTag::source_record, std::string_view{canonical.value()});
    benchmark::DoNotOptimize(digest);
  }
  state.SetBytesProcessed(static_cast<std::int64_t>(state.iterations()) *
                          static_cast<std::int64_t>(text.size()));
}
BENCHMARK(BM_ParseCanonicalizeAndHash)->Arg(1024)->Arg(std::int64_t{16} * 1024);

void BM_MerkleRoot(benchmark::State& state) {
  std::vector<Sha256Digest> leaves;
  for (std::int64_t index = 0; index < state.range(0); ++index) {
    leaves.push_back(tagged_hash(HashTag::raw_object, std::to_string(index)).value());
  }
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    benchmark::DoNotOptimize(merkle_root(leaves));
  }
}
BENCHMARK(BM_MerkleRoot)->Arg(1000);

void BM_Ed25519Sign(benchmark::State& state) {
  const auto key = testing::test_key("bench");
  const std::string message(256, 'm');
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    benchmark::DoNotOptimize(sign_in_domain(key, SignatureTag::batch_manifest, message));
  }
}
BENCHMARK(BM_Ed25519Sign);

void BM_Ed25519Verify(benchmark::State& state) {
  const auto key = testing::test_key("bench");
  const auto public_key = key.public_key().value();
  const std::string message(256, 'm');
  const auto signature = sign_in_domain(key, SignatureTag::batch_manifest, message).value();
  for (auto iteration : state) {
    static_cast<void>(iteration);  // the loop variable carries no data
    benchmark::DoNotOptimize(
        verify_in_domain(public_key, SignatureTag::batch_manifest, message, signature));
  }
}
BENCHMARK(BM_Ed25519Verify);

}  // namespace
