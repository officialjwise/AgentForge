# ForgeSensor portable core (Phase 1A): interfaces, wire layout and parser, bounded queue,
# sequencing, normalizer, sinks, health, configuration and pipeline. Linux-only code (Phase 1B)
# lives under linux/ and ebpf/ and is built only on Linux; nothing else includes a Linux, BSD or
# Apple system header (checked by the native-portability CI job).

find_package(nlohmann_json CONFIG REQUIRED)
find_package(GTest CONFIG REQUIRED)
find_package(Threads REQUIRED)
# Phase 1D: SHA-256 of the sensor binary (sha256_file) through OpenSSL EVP.
find_package(OpenSSL REQUIRED)

add_library(
  agentforge_sensor STATIC
  src/address_scope.cpp
  src/clock.cpp
  src/config.cpp
  src/coverage_report.cpp
  src/digest.cpp
  src/event.cpp
  src/event_sink.cpp
  src/file_net_normalizer.cpp
  src/fixture_loader.cpp
  src/health.cpp
  src/ids.cpp
  src/kernel_names.cpp
  src/lifecycle.cpp
  src/normalized_event.cpp
  src/normalizer.cpp
  src/pipeline.cpp
  src/redaction.cpp
  src/sequence.cpp
  src/wire_parser.cpp
  src/workload_resolver.cpp)
add_library(agentforge::sensor ALIAS agentforge_sensor)
target_include_directories(agentforge_sensor PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>")
target_compile_features(agentforge_sensor PUBLIC cxx_std_20)
target_link_libraries(
  agentforge_sensor
  PUBLIC Threads::Threads
  PRIVATE nlohmann_json::nlohmann_json agentforge::warnings agentforge::sanitizers)
target_link_libraries(agentforge_sensor PRIVATE OpenSSL::Crypto)

# Test double: the mock source, its fault plan and the wire encoder. Never linked into a collector.
add_library(agentforge_sensor_mock STATIC mock/src/mock_event_source.cpp mock/src/wire_encoder.cpp)
add_library(agentforge::sensor_mock ALIAS agentforge_sensor_mock)
target_include_directories(agentforge_sensor_mock
                           PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/mock/include>")
target_link_libraries(
  agentforge_sensor_mock
  PUBLIC agentforge::sensor
  PRIVATE agentforge::warnings agentforge::sanitizers)

# The wire layout must compile as C (it is shared with eBPF C code in Phase 1B).
add_library(forge_sensor_wire_layout_c OBJECT tests/unit/wire_layout_c.c)
target_include_directories(forge_sensor_wire_layout_c PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_link_libraries(forge_sensor_wire_layout_c PRIVATE agentforge::c_warnings agentforge::sanitizers)

add_executable(
  forge_sensor_tests
  tests/event_contract_test.cpp
  tests/fixture_loader_test.cpp
  tests/unit/address_scope_test.cpp
  tests/unit/bounded_queue_test.cpp
  tests/unit/clock_test.cpp
  tests/unit/config_test.cpp
  tests/unit/coverage_report_test.cpp
  tests/unit/file_net_normalizer_test.cpp
  tests/unit/health_test.cpp
  tests/unit/ids_test.cpp
  tests/unit/lifecycle_test.cpp
  tests/unit/mock_event_source_test.cpp
  tests/unit/normalizer_test.cpp
  tests/unit/pipeline_test.cpp
  tests/unit/privacy_test.cpp
  tests/unit/redaction_test.cpp
  tests/unit/result_test.cpp
  tests/unit/sequence_test.cpp
  tests/unit/sink_test.cpp
  tests/unit/wire_parser_test.cpp
  tests/unit/workload_resolver_test.cpp
  tests/unit/lab_check_test.cpp
  tests/unit/lab_check_file_net_test.cpp
  tests/unit/lab_tools_test.cpp
  tests/unit/delivery_latency_test.cpp
  tests/unit/control_pacing_test.cpp
  tests/unit/live_kernel_records_test.cpp
  tests/property/sensor_property_test.cpp
  $<TARGET_OBJECTS:forge_sensor_wire_layout_c>)
target_include_directories(forge_sensor_tests PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/tests")
target_link_libraries(
  forge_sensor_tests
  PRIVATE agentforge::sensor_labcheck
          agentforge::sensor_mock
          agentforge::sensor
          nlohmann_json::nlohmann_json
          GTest::gtest_main
          agentforge::warnings
          agentforge::sanitizers)
# Tests read the shared contract files in place; they are never copied into the build tree.
target_compile_definitions(
  forge_sensor_tests PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts"
                             AGENTFORGE_SENSOR_DIR="${CMAKE_CURRENT_SOURCE_DIR}")

# Discovery runs at test time (not after linking), so a build never executes test binaries.
gtest_discover_tests(
  forge_sensor_tests
  DISCOVERY_MODE PRE_TEST
  DISCOVERY_TIMEOUT 60
  PROPERTIES LABELS portable TIMEOUT 120)

# The allocation test replaces the global allocator, so it gets its own executable: the replacement
# must not reach the other tests, and under AddressSanitizer every allocation in the binary must
# pair with the same allocator family (a partial replacement causes alloc-dealloc mismatches).
# ThreadSanitizer's static runtime defines the global operator new and delete itself, so a
# replacement fails to link there; the test is left out of ThreadSanitizer builds only.
if(NOT "thread" IN_LIST AGENTFORGE_SANITIZE)
  add_executable(forge_sensor_allocation_test tests/unit/allocation_test.cpp)
  target_include_directories(forge_sensor_allocation_test PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/tests")
  target_link_libraries(
    forge_sensor_allocation_test
    PRIVATE agentforge::sensor_mock
            agentforge::sensor
            GTest::gtest_main
            agentforge::warnings
            agentforge::sanitizers)
  target_compile_definitions(
    forge_sensor_allocation_test
    PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts"
            AGENTFORGE_SENSOR_DIR="${CMAKE_CURRENT_SOURCE_DIR}")
  gtest_discover_tests(
    forge_sensor_allocation_test
    DISCOVERY_MODE PRE_TEST
    DISCOVERY_TIMEOUT 60
    PROPERTIES LABELS portable TIMEOUT 120)
endif()

# Phase 1D: framing, protocol v1, batching, backoff and receiver stream tracking.
add_subdirectory(transport)
# Durable encrypted spool (Phase 1D); before fuzz, which links it.
add_subdirectory(spool)
# Delivery output (Phase 1D): SpoolSink, stream epoch store and delivery health.
add_subdirectory(delivery)
# TLS 1.3 connections and the development PKI (Phase 1D, ADR-0023 decision 3).
add_subdirectory(tls)
# Sender (Phase 1D): drains the spool to the receiver; links transport and spool.
add_subdirectory(sender)
# Development test receiver (Phase 1D, ADR-0023 decision 13): loopback only, never a service.
add_subdirectory(receiver)
# Collector delivery composition (Phase 1D): delivery output, sender and TLS connector in one
# process (ADR-0023 decision 12).
add_subdirectory(collector)
# End-to-end loopback tests of delivery (Phase 1D): spool, sender, TLS and receiver together.
add_subdirectory(loopback)

add_subdirectory(fuzz)

# Lab checker (Phase 1B, 1C) and the portable parts of the lab harness: they only read text and
# wrap portable interfaces, so their tests run everywhere.
add_library(
  agentforge_sensor_labcheck STATIC tools/lab_check.cpp tools/lab_check_file_net.cpp
                                    tools/lab_check_delivery.cpp tools/lab_tools.cpp
                                    tools/delivery_latency.cpp)
add_library(agentforge::sensor_labcheck ALIAS agentforge_sensor_labcheck)
target_include_directories(agentforge_sensor_labcheck PUBLIC "$<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/tools>")
target_link_libraries(
  agentforge_sensor_labcheck
  PUBLIC agentforge::sensor agentforge::sensor_sender
  PRIVATE nlohmann_json::nlohmann_json agentforge::warnings agentforge::sanitizers)
add_executable(forge_sensor_lab_check tools/forge_sensor_lab_check.cpp)
target_link_libraries(forge_sensor_lab_check PRIVATE agentforge::sensor_labcheck agentforge::warnings
                                                     agentforge::sanitizers)

# The capacity workloads W-file, W-exec and W-net (1D-P, prerequisite P-k): lab tooling, portable
# POSIX, no privilege. They write ground-truth manifests (tests/lab/GROUND-TRUTH.md).
if(UNIX)
  add_executable(af_capacity_workload tools/posix/af_capacity_workload.cpp)
  target_link_libraries(af_capacity_workload PRIVATE agentforge::warnings agentforge::sanitizers)
endif()

# Phase 1B: Linux clock and capabilities on every Linux build; BPF programs, the libbpf source and
# the lab harness only with AGENTFORGE_ENABLE_EBPF=ON.
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
  if(AGENTFORGE_ENABLE_EBPF)
    add_subdirectory(ebpf)
  endif()
  add_subdirectory(linux)
endif()

if(AGENTFORGE_BUILD_BENCHMARKS)
  add_subdirectory(bench)
endif()
