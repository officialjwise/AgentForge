# Portable microbenchmarks (Phase 1A). Built only with AGENTFORGE_BUILD_BENCHMARKS=ON (bench preset),
# which also enables the vcpkg manifest feature 'benchmarks' for Google Benchmark. Results describe
# the portable core on the machine that ran them; they are not sensor performance claims.

find_package(benchmark CONFIG REQUIRED)

add_executable(forge_sensor_bench bench_parser.cpp bench_queue.cpp bench_pipeline.cpp)
target_include_directories(forge_sensor_bench PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../tests")
target_link_libraries(
  forge_sensor_bench
  PRIVATE agentforge::sensor_mock agentforge::sensor benchmark::benchmark_main
          agentforge::warnings)
target_compile_definitions(
  forge_sensor_bench PRIVATE AGENTFORGE_CONTRACTS_DIR="${PROJECT_SOURCE_DIR}/packages/contracts")

# Spool (Phase 1D): append with and without an fsync per batch, and read-back, on the local disk.
# It writes through the POSIX file system, so on Windows it waits for milestone W-2 (ADR-0033).
if(AGENTFORGE_POSIX_COMPONENTS)
  add_executable(forge_sensor_spool_bench bench_spool.cpp)
  target_link_libraries(forge_sensor_spool_bench PRIVATE agentforge::sensor_spool benchmark::benchmark_main
                                                         agentforge::warnings)
endif()
