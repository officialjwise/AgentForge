# Shared build settings for AgentForge native targets. Targets opt in by linking
# agentforge::warnings and agentforge::sanitizers; nothing here changes global flags.

# MSVC and clang-cl (Clang with the MSVC command-line front end) take MSVC-style options; GCC, Clang
# and Apple Clang take GCC-style options. Windows support is milestone W-1 of the Windows track
# (docs/planning/windows-compatibility-assessment.md, ADR-0033): the portable core and its tests.
if(CMAKE_CXX_COMPILER_ID STREQUAL "MSVC" OR CMAKE_CXX_COMPILER_FRONTEND_VARIANT STREQUAL "MSVC")
  set(AGENTFORGE_MSVC_STYLE ON)
else()
  set(AGENTFORGE_MSVC_STYLE OFF)
endif()

if(NOT CMAKE_CXX_COMPILER_ID MATCHES "^(AppleClang|Clang|GNU|MSVC)$")
  message(
    FATAL_ERROR
      "Unsupported C++ compiler '${CMAKE_CXX_COMPILER_ID}'. Supported: GCC, Clang and Apple Clang; "
      "MSVC and clang-cl for the Windows portable build (docs/operations/environment-matrix.md).")
endif()

# Warning set, checked on GCC 13, Clang 18 and Apple Clang 17. Third-party headers come from
# imported targets and are included as system headers, so these flags apply to our code only.
add_library(agentforge_warnings INTERFACE)
add_library(agentforge::warnings ALIAS agentforge_warnings)
if(AGENTFORGE_MSVC_STYLE)
  # /W4 is the closest MSVC level to the GCC-style set; /permissive- enforces standard conformance,
  # /utf-8 fixes the source and execution character sets and /Zc:__cplusplus reports the real
  # standard. CMake passes the imported targets' headers as external (system) includes.
  target_compile_options(
    agentforge_warnings
    INTERFACE /W4
              /permissive-
              /utf-8
              /Zc:__cplusplus
              $<$<BOOL:${AGENTFORGE_WERROR}>:/WX>)
  # The CRT marks standard functions such as std::getenv as deprecated in favour of its own
  # non-standard _s variants (C4996). Only those CRT notices are turned off; C4996 still reports
  # anything marked [[deprecated]].
  target_compile_definitions(agentforge_warnings INTERFACE _CRT_SECURE_NO_WARNINGS)
else()
  target_compile_options(
    agentforge_warnings
    INTERFACE -Wall
              -Wextra
              -Wpedantic
              -Wconversion
              -Wsign-conversion
              -Wshadow
              -Wnon-virtual-dtor
              -Wold-style-cast
              -Woverloaded-virtual
              -Wcast-align
              -Wdouble-promotion
              -Wformat=2
              -Wimplicit-fallthrough
              $<$<BOOL:${AGENTFORGE_WERROR}>:-Werror>)
endif()

# Sanitizers. ThreadSanitizer cannot be combined with AddressSanitizer, so it has its own preset.
add_library(agentforge_sanitizers INTERFACE)
add_library(agentforge::sanitizers ALIAS agentforge_sanitizers)
if(AGENTFORGE_SANITIZE)
  set(_agentforge_known_sanitizers address undefined thread)
  foreach(_sanitizer IN LISTS AGENTFORGE_SANITIZE)
    if(NOT _sanitizer IN_LIST _agentforge_known_sanitizers)
      message(FATAL_ERROR "AGENTFORGE_SANITIZE: unknown sanitizer '${_sanitizer}'. Use 'address;undefined' or 'thread'.")
    endif()
  endforeach()
  if("thread" IN_LIST AGENTFORGE_SANITIZE AND "address" IN_LIST AGENTFORGE_SANITIZE)
    message(FATAL_ERROR "ThreadSanitizer cannot be combined with AddressSanitizer. Use the tsan preset.")
  endif()
  if(AGENTFORGE_MSVC_STYLE AND NOT AGENTFORGE_SANITIZE STREQUAL "address")
    message(FATAL_ERROR "With MSVC and clang-cl only AGENTFORGE_SANITIZE=address is supported.")
  endif()
  list(JOIN AGENTFORGE_SANITIZE "," _agentforge_sanitizer_list)
  if(AGENTFORGE_MSVC_STYLE)
    target_compile_options(agentforge_sanitizers INTERFACE /fsanitize=address)
  else()
    target_compile_options(agentforge_sanitizers INTERFACE -fsanitize=${_agentforge_sanitizer_list}
                                                           -fno-omit-frame-pointer -fno-sanitize-recover=all)
    target_link_options(agentforge_sanitizers INTERFACE -fsanitize=${_agentforge_sanitizer_list})
  endif()
  message(STATUS "AgentForge sanitizers: ${_agentforge_sanitizer_list}")
endif()
# Fuzzing builds instrument every target for coverage; only the fuzz executables link libFuzzer.
if(AGENTFORGE_ENABLE_FUZZING)
  target_compile_options(agentforge_sanitizers INTERFACE -fsanitize=fuzzer-no-link)
  target_link_options(agentforge_sanitizers INTERFACE -fsanitize=fuzzer-no-link)
endif()

# Warning set for the few C sources (the wire layout check). Kept separate because several C++
# warnings above are invalid for C.
add_library(agentforge_c_warnings INTERFACE)
add_library(agentforge::c_warnings ALIAS agentforge_c_warnings)
if(AGENTFORGE_MSVC_STYLE)
  target_compile_options(agentforge_c_warnings INTERFACE /W4 /utf-8 $<$<BOOL:${AGENTFORGE_WERROR}>:/WX>)
else()
  target_compile_options(agentforge_c_warnings INTERFACE -Wall -Wextra -Wpedantic -Wconversion
                                                         $<$<BOOL:${AGENTFORGE_WERROR}>:-Werror>)
endif()

# POSIX-only components (the POSIX spool file system, TLS over POSIX sockets, the receiver, the
# collector, the loopback tests, the evidence vault's local anchor) are not built on Windows until
# their Windows seams exist (milestone W-2, ADR-0033). The portable core is built everywhere.
if(WIN32)
  set(AGENTFORGE_POSIX_COMPONENTS OFF)
else()
  set(AGENTFORGE_POSIX_COMPONENTS ON)
endif()
