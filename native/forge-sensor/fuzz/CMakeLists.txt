# Fuzz harnesses (NFR-SEN-002). Every harness also builds as a corpus replay executable, which runs
# the harness over the checked-in corpus on every platform and compiler (ctest label portable).
# With AGENTFORGE_ENABLE_FUZZING=ON (fuzz preset, LLVM Clang) each harness also builds as a
# libFuzzer executable: build/fuzz/native/forge-sensor/fuzz/fuzz_<name>.

# harness name -> corpus directory
set(_agentforge_fuzz_harnesses raw_event_parser config_loader fixture_loader frame_decoder
                                protocol_message)
set(_agentforge_corpus_raw_event_parser raw_event)
set(_agentforge_corpus_config_loader config)
set(_agentforge_corpus_fixture_loader fixture)
set(_agentforge_corpus_frame_decoder frame)
set(_agentforge_corpus_protocol_message protocol_message)

foreach(_harness IN LISTS _agentforge_fuzz_harnesses)
  set(_corpus "${CMAKE_CURRENT_SOURCE_DIR}/corpus/${_agentforge_corpus_${_harness}}")

  add_executable(forge_sensor_replay_${_harness} fuzz_${_harness}.cpp corpus_replay_main.cpp)
  target_link_libraries(forge_sensor_replay_${_harness} PRIVATE agentforge::sensor_transport agentforge::sensor_mock
                                                                agentforge::sensor
                                                                agentforge::warnings agentforge::sanitizers)
  add_test(NAME FuzzCorpusReplay.${_harness} COMMAND forge_sensor_replay_${_harness} "${_corpus}")
  set_tests_properties(FuzzCorpusReplay.${_harness} PROPERTIES LABELS portable TIMEOUT 120)

  if(AGENTFORGE_ENABLE_FUZZING)
    add_executable(fuzz_${_harness} fuzz_${_harness}.cpp)
    target_link_libraries(fuzz_${_harness} PRIVATE agentforge::sensor_transport agentforge::sensor_mock agentforge::sensor
                                                   agentforge::warnings agentforge::sanitizers)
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
