# Independent spool audit (Phase 1D pre-merge validation, scenario C1). TEST-ONLY: written from
# ../FORMAT.md, calls OpenSSL directly and does not link agentforge::sensor_spool. Only the tests
# and the fixture helper use the spool library, to write state directories to audit.

find_package(OpenSSL REQUIRED)

add_library(agentforge_sensor_spool_audit STATIC spool_audit.cpp)
add_library(agentforge::sensor_spool_audit ALIAS agentforge_sensor_spool_audit)
target_include_directories(agentforge_sensor_spool_audit
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}>")
target_compile_features(agentforge_sensor_spool_audit PUBLIC cxx_std_20)
target_link_libraries(agentforge_sensor_spool_audit PRIVATE OpenSSL::Crypto agentforge::warnings
                                                            agentforge::sanitizers)

add_executable(forge_sensor_spool_audit spool_audit_main.cpp)
set_target_properties(forge_sensor_spool_audit PROPERTIES OUTPUT_NAME forge-sensor-spool-audit)
target_link_libraries(
  forge_sensor_spool_audit PRIVATE agentforge::sensor_spool_audit nlohmann_json::nlohmann_json
                                   agentforge::warnings agentforge::sanitizers)

# Writes a small state directory with the spool library, for the keyless cross-check.
add_executable(forge_sensor_spool_audit_fixture tests/spool_audit_fixture_main.cpp)
set_target_properties(forge_sensor_spool_audit_fixture
                      PROPERTIES OUTPUT_NAME forge-sensor-spool-audit-fixture)
target_include_directories(forge_sensor_spool_audit_fixture
                           PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/tests")
target_link_libraries(forge_sensor_spool_audit_fixture
                      PRIVATE agentforge::sensor_spool agentforge::warnings agentforge::sanitizers)

add_executable(forge_sensor_spool_audit_tests tests/spool_audit_test.cpp)
target_include_directories(forge_sensor_spool_audit_tests
                           PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/tests")
target_link_libraries(
  forge_sensor_spool_audit_tests
  PRIVATE agentforge::sensor_spool_audit agentforge::sensor_spool OpenSSL::Crypto GTest::gtest_main
          agentforge::warnings agentforge::sanitizers)

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_spool_audit_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)

# The keyless Python cross-check against the audit tool, on a spool written by the fixture helper
# (needs python3, standard library only).
add_test(
  NAME forge_sensor_spool_audit_crosscheck
  COMMAND
    python3 -I "${CMAKE_CURRENT_SOURCE_DIR}/tests/spool_audit_crosscheck.py"
    "${CMAKE_CURRENT_SOURCE_DIR}/spool_frames_check.py" "$<TARGET_FILE:forge_sensor_spool_audit>"
    "$<TARGET_FILE:forge_sensor_spool_audit_fixture>")
set_tests_properties(forge_sensor_spool_audit_crosscheck PROPERTIES LABELS portable TIMEOUT 120)
