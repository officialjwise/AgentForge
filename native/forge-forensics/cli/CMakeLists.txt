# forge-evidence: the development vault's command line (Phase 2B, ADR-0040 section 12). Library code,
# so that tests run every command without a process. sensor_tls reads the key of a collector's
# certificate, as the ingestion service does.

add_library(
  agentforge_forge_evidence_tool STATIC
  src/access_command.cpp
  src/case_commands.cpp
  src/command.cpp
  src/evidence_commands.cpp
  src/evidence_tool.cpp
  src/setup_commands.cpp)
add_library(agentforge::forge_evidence_tool ALIAS agentforge_forge_evidence_tool)
target_include_directories(agentforge_forge_evidence_tool
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/src>")
target_link_libraries(
  agentforge_forge_evidence_tool
  PUBLIC agentforge::forge_forensics agentforge::forge_forensics_tooling
  PRIVATE agentforge::forge_forensics_posix agentforge::sensor_tls agentforge::warnings
          agentforge::sanitizers)

add_executable(forge_evidence tools/forge_evidence.cpp)
set_target_properties(forge_evidence PROPERTIES OUTPUT_NAME forge-evidence)
target_link_libraries(forge_evidence PRIVATE agentforge::forge_evidence_tool agentforge::warnings
                                             agentforge::sanitizers)

# Every command against a vault on disk, and what leaves the program for a caller.
add_executable(forge_evidence_tool_tests tests/evidence_tool_test.cpp tests/release_test.cpp)
target_include_directories(
  forge_evidence_tool_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../tests"
                                    "${CMAKE_CURRENT_SOURCE_DIR}/../src")
target_link_libraries(
  forge_evidence_tool_tests
  PRIVATE agentforge::forge_evidence_tool
          agentforge::forge_ingestion
          agentforge::forge_forensics_testing
          agentforge::evidence_testing
          agentforge::sensor_tls
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
target_compile_definitions(
  forge_evidence_tool_tests
  PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")
gtest_discover_tests(
  forge_evidence_tool_tests
  TEST_PREFIX "Forensics."
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
