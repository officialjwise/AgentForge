# Fuzz harnesses (NFR-SEN-002). Every harness also builds as a corpus replay executable, which runs
# the harness over the checked-in corpus on every platform and compiler (ctest label portable).
# With AGENTFORGE_ENABLE_FUZZING=ON (fuzz preset, LLVM Clang) each harness also builds as a
# libFuzzer executable: build/fuzz/native/forge-sensor/fuzz/fuzz_<name>.

# harness name -> corpus directory
set(_agentforge_fuzz_harnesses raw_event_parser config_loader fixture_loader frame_decoder
                                protocol_message spool_segment)
set(_agentforge_corpus_raw_event_parser raw_event)
set(_agentforge_corpus_config_loader config)
set(_agentforge_corpus_fixture_loader fixture)
set(_agentforge_corpus_frame_decoder frame)
set(_agentforge_corpus_protocol_message protocol_message)
# Phase 1D: the transport harnesses link the transport library; the spool segment harness has its
# own generated corpus root and extra libraries.
set(_agentforge_fuzz_libraries_frame_decoder agentforge::sensor_transport)
set(_agentforge_fuzz_libraries_protocol_message agentforge::sensor_transport)
set(_agentforge_corpus_path_spool_segment "${CMAKE_CURRENT_SOURCE_DIR}/corpus-spool/segment")
set(_agentforge_fuzz_libraries_spool_segment agentforge::sensor_spool_testing agentforge::sensor_spool)

foreach(_harness IN LISTS _agentforge_fuzz_harnesses)
  if(DEFINED _agentforge_corpus_path_${_harness})
    set(_corpus "${_agentforge_corpus_path_${_harness}}")
  else()
    set(_corpus "${CMAKE_CURRENT_SOURCE_DIR}/corpus/${_agentforge_corpus_${_harness}}")
  endif()

  add_executable(forge_sensor_replay_${_harness} fuzz_${_harness}.cpp corpus_replay_main.cpp)
  target_link_libraries(
    forge_sensor_replay_${_harness} PRIVATE ${_agentforge_fuzz_libraries_${_harness}} agentforge::sensor_mock
                                            agentforge::sensor agentforge::warnings agentforge::sanitizers)
  add_test(NAME FuzzCorpusReplay.${_harness} COMMAND forge_sensor_replay_${_harness} "${_corpus}")
  set_tests_properties(FuzzCorpusReplay.${_harness} PROPERTIES LABELS portable TIMEOUT 120)

  if(AGENTFORGE_ENABLE_FUZZING)
    add_executable(fuzz_${_harness} fuzz_${_harness}.cpp)
    target_link_libraries(fuzz_${_harness} PRIVATE ${_agentforge_fuzz_libraries_${_harness}} agentforge::sensor_mock
                                                   agentforge::sensor agentforge::warnings agentforge::sanitizers)
    target_link_options(fuzz_${_harness} PRIVATE -fsanitize=fuzzer)
  endif()
endforeach()

# The seed corpus is generated, never hand-edited: the generator writes it (--write) and this test
# fails when the checked-in files differ from what it would write.
add_executable(forge_sensor_corpus_generator corpus_generator.cpp)
target_link_libraries(forge_sensor_corpus_generator PRIVATE agentforge::sensor_transport agentforge::sensor_mock
                                                            agentforge::sensor
                                                            agentforge::warnings agentforge::sanitizers)
add_test(NAME FuzzCorpus.MatchesGenerator COMMAND forge_sensor_corpus_generator --check
                                                  "${CMAKE_CURRENT_SOURCE_DIR}/corpus")
set_tests_properties(FuzzCorpus.MatchesGenerator PROPERTIES LABELS portable TIMEOUT 60)

# The spool seed corpus (Phase 1D), generated and checked the same way from the spool's encoder.
add_executable(forge_sensor_spool_corpus_generator spool_corpus_generator.cpp)
target_link_libraries(forge_sensor_spool_corpus_generator PRIVATE agentforge::sensor_spool agentforge::sensor
                                                                  agentforge::warnings agentforge::sanitizers)
add_test(NAME FuzzCorpus.SpoolMatchesGenerator COMMAND forge_sensor_spool_corpus_generator --check
                                                       "${CMAKE_CURRENT_SOURCE_DIR}/corpus-spool")
set_tests_properties(FuzzCorpus.SpoolMatchesGenerator PROPERTIES LABELS portable TIMEOUT 60)
