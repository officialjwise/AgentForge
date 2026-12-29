# The provenance engine (Phase 2C, ADR-0055): from records that somebody else verified to a graph of
# what they state (FR-FOR-007) and a timeline that shows which order is proven (FR-FOR-008). Pure
# functions: no storage, no clock, no network, no randomness and no model. It depends on
# evidence-integrity alone.

find_package(GTest CONFIG REQUIRED)

add_library(
  agentforge_provenance_engine STATIC
  src/coverage.cpp
  src/graph.cpp
  src/interval.cpp
  src/mapping.cpp
  src/mermaid.cpp
  src/output.cpp
  src/rules.cpp
  src/timeline.cpp)
add_library(agentforge::provenance_engine ALIAS agentforge_provenance_engine)
target_include_directories(
  agentforge_provenance_engine
  PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>"
  PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/src")
target_compile_definitions(agentforge_provenance_engine PRIVATE AGENTFORGE_VERSION="${PROJECT_VERSION}")
target_link_libraries(
  agentforge_provenance_engine
  PUBLIC agentforge::evidence_integrity
  PRIVATE agentforge::warnings agentforge::sanitizers)

add_executable(
  provenance_engine_tests
  tests/coverage_test.cpp
  tests/graph_test.cpp
  tests/rules_test.cpp
  tests/timeline_test.cpp)
target_include_directories(provenance_engine_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/tests"
                                                           "${CMAKE_CURRENT_SOURCE_DIR}/src")
target_link_libraries(
  provenance_engine_tests PRIVATE agentforge::provenance_engine GTest::gtest_main agentforge::warnings
                                  agentforge::sanitizers)
gtest_discover_tests(
  provenance_engine_tests
  TEST_PREFIX "Provenance."
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)
