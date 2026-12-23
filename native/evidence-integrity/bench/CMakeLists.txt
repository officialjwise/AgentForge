# Portable microbenchmarks (Phase 2A, prompt section 9 measurement). Built only with
# AGENTFORGE_BUILD_BENCHMARKS=ON (bench preset). Results describe this library on the machine that
# ran them, with its build type; no target is asserted.

find_package(benchmark CONFIG REQUIRED)

add_executable(evidence_integrity_bench bench_evidence.cpp)
target_link_libraries(evidence_integrity_bench PRIVATE agentforge::evidence_testing agentforge::evidence_integrity
                                                       benchmark::benchmark_main agentforge::warnings)
