# Signing in the collector (Phase 2C, FR-FOR-002): the batch signing key, the durable end of the
# chain, signed batches and the sink that writes them to files. Portable. It uses the rules of
# evidence-integrity and never the vault.

add_library(agentforge_sensor_signing STATIC src/batch_signer.cpp src/signed_file_sink.cpp
                                             src/signing_store.cpp)
add_library(agentforge::sensor_signing ALIAS agentforge_sensor_signing)
target_include_directories(agentforge_sensor_signing
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_link_libraries(
  agentforge_sensor_signing
  PUBLIC agentforge::sensor agentforge::sensor_spool agentforge::evidence_integrity
  PRIVATE OpenSSL::Crypto agentforge::warnings agentforge::sanitizers)

# The key's command line: keygen, rotate, show.
add_library(agentforge_sensor_signing_tool STATIC tools/signing_tool.cpp)
target_include_directories(agentforge_sensor_signing_tool PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/tools")
target_link_libraries(
  agentforge_sensor_signing_tool
  PUBLIC agentforge::sensor_signing
  PRIVATE agentforge::warnings agentforge::sanitizers)
add_executable(forge_sensor_signing tools/forge_sensor_signing.cpp)
set_target_properties(forge_sensor_signing PROPERTIES OUTPUT_NAME forge-sensor-signing)
target_link_libraries(forge_sensor_signing PRIVATE agentforge_sensor_signing_tool agentforge::warnings
                                                   agentforge::sanitizers)

add_executable(
  forge_sensor_signing_tests
  tests/batch_signer_test.cpp
  tests/signed_file_sink_test.cpp
  tests/signing_store_test.cpp
  tests/signing_tool_test.cpp)
target_link_libraries(
  forge_sensor_signing_tests
  PRIVATE agentforge_sensor_signing_tool
          agentforge::sensor_spool_testing
          agentforge::sensor_mock
          agentforge::evidence_testing
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
gtest_discover_tests(
  forge_sensor_signing_tests
  TEST_PREFIX "SensorSigning."
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
