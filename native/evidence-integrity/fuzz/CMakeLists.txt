# Fuzz harnesses. Each also builds as a corpus replay executable that runs on every platform and
# compiler (ctest label portable); with AGENTFORGE_ENABLE_FUZZING=ON (fuzz preset, LLVM Clang) each
# also builds as a libFuzzer executable: build/fuzz/native/evidence-integrity/fuzz/fuzz_<name>.
foreach(_harness IN ITEMS json_parser merkle_proof)
  if(_harness STREQUAL "json_parser")
    set(_corpus "${CMAKE_CURRENT_SOURCE_DIR}/corpus/json")
  else()
    set(_corpus "${CMAKE_CURRENT_SOURCE_DIR}/corpus/merkle_proof")
  endif()
  add_executable(evidence_replay_${_harness} fuzz_${_harness}.cpp corpus_replay_main.cpp)
  target_link_libraries(evidence_replay_${_harness} PRIVATE agentforge::evidence_integrity agentforge::warnings
                                                            agentforge::sanitizers)
  add_test(NAME EvidenceIntegrity.FuzzCorpusReplay.${_harness} COMMAND evidence_replay_${_harness} "${_corpus}")
  set_tests_properties(EvidenceIntegrity.FuzzCorpusReplay.${_harness} PROPERTIES LABELS portable TIMEOUT 120)
  if(AGENTFORGE_ENABLE_FUZZING)
    add_executable(fuzz_${_harness} fuzz_${_harness}.cpp)
    target_link_libraries(fuzz_${_harness} PRIVATE agentforge::evidence_integrity agentforge::warnings
                                                   agentforge::sanitizers)
    target_link_options(fuzz_${_harness} PRIVATE -fsanitize=fuzzer)
  endif()
endforeach()
