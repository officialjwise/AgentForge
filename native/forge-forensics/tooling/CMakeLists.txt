# What the vault's command lines share: reading arguments, and opening a vault with the real clock,
# randomness and file system.

add_library(agentforge_forge_forensics_tooling STATIC src/arguments.cpp src/opened_vault.cpp)
add_library(agentforge::forge_forensics_tooling ALIAS agentforge_forge_forensics_tooling)
target_include_directories(agentforge_forge_forensics_tooling
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/src>")
target_link_libraries(
  agentforge_forge_forensics_tooling
  PUBLIC agentforge::forge_forensics agentforge::evidence_anchor_local
  PRIVATE agentforge::forge_forensics_posix agentforge::warnings agentforge::sanitizers)
target_compile_definitions(agentforge_forge_forensics_tooling
                           PRIVATE AGENTFORGE_VERSION="${PROJECT_VERSION}")

add_executable(forge_forensics_tooling_tests tests/arguments_test.cpp)
target_link_libraries(
  forge_forensics_tooling_tests
  PRIVATE agentforge::forge_forensics_tooling GTest::gtest_main agentforge::warnings
          agentforge::sanitizers)
gtest_discover_tests(
  forge_forensics_tooling_tests
  TEST_PREFIX "Forensics."
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 60)
