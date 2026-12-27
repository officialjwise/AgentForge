# Fuzz harnesses of the offline verifier (Phase 2C), built as the ones of evidence-integrity/fuzz are: a
# replay of the seeds on every platform, and the libFuzzer executable with AGENTFORGE_ENABLE_FUZZING=ON.

set(_verifier "${CMAKE_CURRENT_SOURCE_DIR}/..")
set(_replay "${PROJECT_SOURCE_DIR}/native/evidence-integrity/fuzz/corpus_replay_main.cpp")

add_library(evidence_verifier_fuzz_support STATIC "${_verifier}/tests/alteration/bundle_editor.cpp"
                                                  "${_verifier}/tests/alteration/edit_script.cpp")
target_include_directories(
  evidence_verifier_fuzz_support PUBLIC "${_verifier}/tests" "${_verifier}/../tests" "${_verifier}/../src")
target_link_libraries(
  evidence_verifier_fuzz_support
  PUBLIC agentforge::evidence_verifier agentforge::forge_forensics agentforge::forge_forensics_testing
         agentforge::evidence_testing GTest::gtest
  PRIVATE agentforge::warnings agentforge::sanitizers)
target_compile_definitions(evidence_verifier_fuzz_support
                           PUBLIC AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")

foreach(_harness bundle_edits trust_file)
  set(_corpus "${CMAKE_CURRENT_SOURCE_DIR}/corpus/${_harness}")
  add_executable(verifier_replay_${_harness} fuzz_${_harness}.cpp "${_replay}")
  target_link_libraries(verifier_replay_${_harness} PRIVATE evidence_verifier_fuzz_support
                                                            agentforge::warnings agentforge::sanitizers)
  add_test(NAME Forensics.FuzzCorpusReplay.${_harness} COMMAND verifier_replay_${_harness} "${_corpus}")
  set_tests_properties(Forensics.FuzzCorpusReplay.${_harness} PROPERTIES LABELS portable TIMEOUT 120)
  if(AGENTFORGE_ENABLE_FUZZING)
    add_executable(fuzz_${_harness} fuzz_${_harness}.cpp)
    target_link_libraries(fuzz_${_harness} PRIVATE evidence_verifier_fuzz_support agentforge::warnings
                                                   agentforge::sanitizers)
    target_link_options(fuzz_${_harness} PRIVATE -fsanitize=fuzzer)
  endif()
endforeach()
