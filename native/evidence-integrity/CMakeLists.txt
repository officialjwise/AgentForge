# ForgeForensics evidence integrity (Phase 2A): canonicalization (agentforge-jcs-1), tagged SHA-256,
# Merkle batches and inclusion proofs, Ed25519 signatures, key records and verification policy v1,
# source records, batch manifests, per-stream chains, checkpoints and verification reports.
# The library reads no clock, generates no randomness of its own and does no file or socket I/O:
# time and randomness are injected. The local file anchor sink is a separate target.

find_package(GTest CONFIG REQUIRED)
find_package(OpenSSL REQUIRED)
find_package(Threads REQUIRED)

add_library(
  agentforge_evidence_integrity STATIC
  src/canonical.cpp
  src/chain.cpp
  src/checkpoint.cpp
  src/encoding.cpp
  src/envelope.cpp
  src/hash.cpp
  src/ids.cpp
  src/json.cpp
  src/keys.cpp
  src/manifest.cpp
  src/merkle.cpp
  src/signature.cpp
  src/source_record.cpp
  src/time.cpp
  src/verification.cpp)
add_library(agentforge::evidence_integrity ALIAS agentforge_evidence_integrity)
target_include_directories(agentforge_evidence_integrity
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_compile_features(agentforge_evidence_integrity PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_evidence_integrity
  PRIVATE OpenSSL::Crypto agentforge::warnings agentforge::sanitizers)

# Development anchor sink: writes checkpoints and receipts to a local directory. Its receipts are
# never independent (ADR-0026); a production anchor is a later, separate target.
add_library(agentforge_evidence_anchor_local STATIC anchor_local/src/local_file_anchor.cpp)
add_library(agentforge::evidence_anchor_local ALIAS agentforge_evidence_anchor_local)
target_include_directories(agentforge_evidence_anchor_local
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/anchor_local/include>")
target_link_libraries(
  agentforge_evidence_anchor_local
  PUBLIC agentforge::evidence_integrity
  PRIVATE agentforge::warnings agentforge::sanitizers)

# Test support: deterministic randomness, a fixed clock, sequential IDs and test keys. Linked only by
# tests, fuzzers, benchmarks and the golden-vector generator.
add_library(agentforge_evidence_testing STATIC testing/src/testing.cpp)
add_library(agentforge::evidence_testing ALIAS agentforge_evidence_testing)
target_include_directories(agentforge_evidence_testing
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/testing/include>")
target_link_libraries(
  agentforge_evidence_testing
  PUBLIC agentforge::evidence_integrity
  PRIVATE OpenSSL::Crypto agentforge::warnings agentforge::sanitizers)

add_executable(
  evidence_integrity_tests
  tests/property/property_security_test.cpp
  tests/unit/concurrency_test.cpp
  tests/unit/evidence_objects_test.cpp
  tests/unit/json_canonical_test.cpp
  tests/unit/local_file_anchor_test.cpp
  tests/unit/primitives_test.cpp
  tests/unit/signature_policy_test.cpp)
target_include_directories(evidence_integrity_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/tests")
target_link_libraries(
  evidence_integrity_tests
  PRIVATE agentforge::evidence_anchor_local
          agentforge::evidence_testing
          agentforge::evidence_integrity
          GTest::gtest_main
          Threads::Threads
          agentforge::warnings
          agentforge::sanitizers)
# Tests read the shared contract files in place; they are never copied into the build tree.
target_compile_definitions(
  evidence_integrity_tests PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")
gtest_discover_tests(
  evidence_integrity_tests
  TEST_PREFIX "EvidenceIntegrity."
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 300)

# Golden vectors (packages/contracts/fixtures/evidence) and the fuzz seed corpus are generated,
# never hand-edited: the generator writes them (--write) and this test fails on any drift.
add_executable(evidence_vectors tools/evidence_vectors.cpp)
target_link_libraries(evidence_vectors PRIVATE agentforge::evidence_testing agentforge::evidence_integrity
                                               agentforge::warnings agentforge::sanitizers)
add_test(NAME EvidenceIntegrity.GoldenVectors.MatchGenerator
         COMMAND evidence_vectors --check "${PROJECT_SOURCE_DIR}/packages/contracts"
                 "${CMAKE_CURRENT_SOURCE_DIR}/fuzz/corpus")
set_tests_properties(EvidenceIntegrity.GoldenVectors.MatchGenerator PROPERTIES LABELS portable TIMEOUT 120)

# Fuzz harnesses and their corpus replays.
add_subdirectory(fuzz)

# Portable microbenchmarks, only with AGENTFORGE_BUILD_BENCHMARKS=ON (bench preset).
if(AGENTFORGE_BUILD_BENCHMARKS)
  add_subdirectory(bench)
endif()
