# Durable encrypted spool of the ForgeSensor collector (Phase 1D; ADR-0023 decisions 6 to 9 and 11).
# Format: FORMAT.md. The library stores opaque payload bytes with record metadata; it does not depend
# on the transport library. Only posix/posix_file_system.cpp includes POSIX system headers (an
# exemption of the native-portability check); everything else, the fault-injecting test file system
# included, is portable.

find_package(OpenSSL REQUIRED)

add_library(agentforge_sensor_spool STATIC src/format.cpp src/spool.cpp)
# The POSIX file system; the Windows one is milestone W-2 (ADR-0033).
if(AGENTFORGE_POSIX_COMPONENTS)
  target_sources(agentforge_sensor_spool PRIVATE posix/posix_file_system.cpp)
endif()
add_library(agentforge::sensor_spool ALIAS agentforge_sensor_spool)
target_include_directories(agentforge_sensor_spool PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_compile_features(agentforge_sensor_spool PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_sensor_spool
  PUBLIC agentforge::sensor
  PRIVATE OpenSSL::Crypto agentforge::warnings agentforge::sanitizers)

# Test double: the in-memory file system with its crash model and fault injection. Used by the
# tests and the fuzz harness; never linked into a collector.
add_library(agentforge_sensor_spool_testing STATIC tests/memory_file_system.cpp)
add_library(agentforge::sensor_spool_testing ALIAS agentforge_sensor_spool_testing)
target_include_directories(agentforge_sensor_spool_testing
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/tests>")
target_link_libraries(
  agentforge_sensor_spool_testing
  PUBLIC agentforge::sensor_spool
  PRIVATE agentforge::warnings agentforge::sanitizers)

add_executable(
  forge_sensor_spool_tests
  tests/memory_file_system_test.cpp
  tests/format_test.cpp
  tests/spool_test.cpp
  tests/spool_crash_test.cpp)
if(AGENTFORGE_POSIX_COMPONENTS)
  target_sources(forge_sensor_spool_tests PRIVATE tests/posix_file_system_test.cpp)
endif()
target_link_libraries(
  forge_sensor_spool_tests
  PRIVATE agentforge::sensor_spool_testing
          agentforge::sensor_spool
          agentforge::sensor
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_spool_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)

# Independent, test-only audit of a state directory (written from FORMAT.md; never linked into a
# collector) and its keyless Python cross-check. Its fixture writes through the POSIX file system.
if(AGENTFORGE_POSIX_COMPONENTS)
  add_subdirectory(audit)
endif()
