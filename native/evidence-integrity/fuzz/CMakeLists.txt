# Fuzz harnesses. Each also builds as a corpus replay executable that runs on every platform and
# compiler (ctest label portable); with AGENTFORGE_ENABLE_FUZZING=ON (fuzz preset, LLVM Clang) each
# also builds as a libFuzzer executable: build/fuzz/native/evidence-integrity/fuzz/fuzz_<name>.
function(agentforge_evidence_fuzz_harness name source corpus)
  set(_libraries ${ARGN} agentforge::evidence_integrity agentforge::warnings agentforge::sanitizers)
  add_executable(evidence_replay_${name} "${source}" corpus_replay_main.cpp)
  target_link_libraries(evidence_replay_${name} PRIVATE ${_libraries})
  add_test(NAME EvidenceIntegrity.FuzzCorpusReplay.${name} COMMAND evidence_replay_${name} "${corpus}")
  set_tests_properties(EvidenceIntegrity.FuzzCorpusReplay.${name} PROPERTIES LABELS portable TIMEOUT 120)
  if(AGENTFORGE_ENABLE_FUZZING)
    add_executable(fuzz_${name} "${source}")
    target_link_libraries(fuzz_${name} PRIVATE ${_libraries})
    target_link_options(fuzz_${name} PRIVATE -fsanitize=fuzzer)
  endif()
endfunction()

set(_evidence "${CMAKE_CURRENT_SOURCE_DIR}/..")
agentforge_evidence_fuzz_harness(json_parser fuzz_json_parser.cpp "${CMAKE_CURRENT_SOURCE_DIR}/corpus/json")
agentforge_evidence_fuzz_harness(merkle_proof fuzz_merkle_proof.cpp "${CMAKE_CURRENT_SOURCE_DIR}/corpus/merkle_proof")
agentforge_evidence_fuzz_harness(
  access_request "${_evidence}/access/fuzz/fuzz_access_request.cpp" "${_evidence}/access/fuzz/corpus"
  agentforge::evidence_access agentforge::evidence_testing)
agentforge_evidence_fuzz_harness(
  log_entry "${_evidence}/ledger/fuzz/fuzz_log_entry.cpp" "${_evidence}/ledger/fuzz/corpus"
  agentforge::evidence_ledger agentforge::evidence_testing)
agentforge_evidence_fuzz_harness(
  export_bundle "${_evidence}/export/fuzz/fuzz_export_bundle.cpp" "${_evidence}/export/fuzz/corpus"
  agentforge::evidence_export agentforge::evidence_testing)
