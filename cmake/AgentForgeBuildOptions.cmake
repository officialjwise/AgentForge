# Shared build settings for AgentForge native targets. Targets opt in by linking
# agentforge::warnings and agentforge::sanitizers; nothing here changes global flags.

if(NOT CMAKE_CXX_COMPILER_ID MATCHES "^(AppleClang|Clang|GNU)$")
  message(
    FATAL_ERROR
      "Unsupported C++ compiler '${CMAKE_CXX_COMPILER_ID}'. Supported: GCC, Clang and Apple Clang "
      "(docs/operations/environment-matrix.md).")
endif()

# Warning set, checked on GCC 13, Clang 18 and Apple Clang 17. Third-party headers come from
# imported targets and are included as system headers, so these flags apply to our code only.
add_library(agentforge_warnings INTERFACE)
add_library(agentforge::warnings ALIAS agentforge_warnings)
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
  list(JOIN AGENTFORGE_SANITIZE "," _agentforge_sanitizer_list)
  target_compile_options(agentforge_sanitizers INTERFACE -fsanitize=${_agentforge_sanitizer_list}
                                                         -fno-omit-frame-pointer -fno-sanitize-recover=all)
  target_link_options(agentforge_sanitizers INTERFACE -fsanitize=${_agentforge_sanitizer_list})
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
target_compile_options(agentforge_c_warnings INTERFACE -Wall -Wextra -Wpedantic -Wconversion
                                                       $<$<BOOL:${AGENTFORGE_WERROR}>:-Werror>)
