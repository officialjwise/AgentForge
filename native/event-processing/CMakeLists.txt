# Event processing (Phase 2B, extracted from ForgeSensor): the sensor transport codec, that is the
# framing and the strict protocol v1 messages (ADR-0023), shared by the sensor and the ingestion side.
# Portable: no sockets, TLS sessions, clocks or OS headers; OpenSSL is used only for random
# identifiers.

find_package(nlohmann_json CONFIG REQUIRED)
find_package(GTest CONFIG REQUIRED)
find_package(OpenSSL REQUIRED)

add_library(agentforge_event_processing STATIC src/frame.cpp src/ids.cpp src/protocol_v1.cpp)
add_library(agentforge::event_processing ALIAS agentforge_event_processing)
target_include_directories(agentforge_event_processing
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_compile_features(agentforge_event_processing PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_event_processing
  PRIVATE nlohmann_json::nlohmann_json OpenSSL::Crypto agentforge::warnings agentforge::sanitizers)

add_executable(event_processing_tests tests/contract_fixtures_test.cpp tests/frame_test.cpp
                                      tests/protocol_v1_test.cpp)
target_link_libraries(
  event_processing_tests
  PRIVATE agentforge::event_processing
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
target_compile_definitions(event_processing_tests
                           PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  event_processing_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
