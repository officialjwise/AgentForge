# The fuzz harness of the batch decoders (Phase 2B). As in evidence-integrity/fuzz, it builds as a
# replay of its seeds on every platform, and with AGENTFORGE_ENABLE_FUZZING=ON (fuzz preset, LLVM
# Clang) as the libFuzzer executable build/fuzz/native/forge-forensics/fuzz/fuzz_batch_decoder. The
# readers of ledger lines and export manifests are fuzzed there: log_entry and export_bundle.

set(_forensics "${CMAKE_CURRENT_SOURCE_DIR}/..")
set(_corpus "${CMAKE_CURRENT_SOURCE_DIR}/corpus/batch")
set(_libraries agentforge::forge_forensics_testing agentforge::forge_forensics agentforge::evidence_testing
               GTest::gtest agentforge::warnings agentforge::sanitizers)

add_executable(forge_forensics_fuzz_corpus corpus_generator.cpp)
target_include_directories(forge_forensics_fuzz_corpus PRIVATE "${_forensics}/tests")
target_link_libraries(forge_forensics_fuzz_corpus PRIVATE ${_libraries})
add_test(NAME Forensics.FuzzCorpusIsCurrent COMMAND forge_forensics_fuzz_corpus --check "${_corpus}")

add_executable(forensics_replay_batch_decoder fuzz_batch_decoder.cpp
                                              "${_forensics}/../evidence-integrity/fuzz/corpus_replay_main.cpp")
target_include_directories(forensics_replay_batch_decoder PRIVATE "${_forensics}/tests")
target_link_libraries(forensics_replay_batch_decoder PRIVATE ${_libraries})
add_test(NAME Forensics.FuzzCorpusReplay.batch_decoder COMMAND forensics_replay_batch_decoder "${_corpus}")
set_tests_properties(Forensics.FuzzCorpusIsCurrent Forensics.FuzzCorpusReplay.batch_decoder
                     PROPERTIES LABELS portable TIMEOUT 120)

if(AGENTFORGE_ENABLE_FUZZING)
  add_executable(fuzz_batch_decoder fuzz_batch_decoder.cpp)
  target_include_directories(fuzz_batch_decoder PRIVATE "${_forensics}/tests")
  target_link_libraries(fuzz_batch_decoder PRIVATE ${_libraries})
  target_link_options(fuzz_batch_decoder PRIVATE -fsanitize=fuzzer)
endif()
