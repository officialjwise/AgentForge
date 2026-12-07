# ForgeSensor, Phase 0B minimum: portable event contract types, the fixture loader and the mock
# event source. Linux-only code arrives in Phase 1B under linux/ and ebpf/, behind
# AGENTFORGE_ENABLE_EBPF.

find_package(nlohmann_json CONFIG REQUIRED)
find_package(GTest CONFIG REQUIRED)

add_library(agentforge_sensor STATIC src/event.cpp src/fixture_loader.cpp src/mock_event_source.cpp)
add_library(agentforge::sensor ALIAS agentforge_sensor)
target_include_directories(agentforge_sensor PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_compile_features(agentforge_sensor PUBLIC cxx_std_20)
target_link_libraries(agentforge_sensor PRIVATE nlohmann_json::nlohmann_json agentforge::warnings
                                                agentforge::sanitizers)

add_executable(forge_sensor_tests tests/event_contract_test.cpp tests/fixture_loader_test.cpp
                                  tests/mock_event_source_test.cpp)
target_link_libraries(
  forge_sensor_tests
  PRIVATE agentforge::sensor
          nlohmann_json::nlohmann_json
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
# Tests read the shared contract files in place; they are never copied into the build tree.
target_compile_definitions(forge_sensor_tests PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
