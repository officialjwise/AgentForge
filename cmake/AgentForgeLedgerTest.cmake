# agentforge_add_ledger_test(NAME <name> SCENARIOS <scenario>... COMMAND <command> [<arg>...]
#                            [TIMEOUT <seconds>] [LABELS <label>...] [MAY_SKIP])
#
# Registers a script test that uses the scenario ledger (scripts/testing/scenario-ledger.sh)
# through scripts/testing/run-with-ledger.sh. The test passes only when the script exits 0 AND its
# output ends with the ledger's verdict that exactly SCENARIOS, declared here independently of the
# script, ran once each, in order, to their end, with no failed check. An exit status of 0 alone,
# or a final PASS line alone, is not enough: on 2026-12-18 an unclosed here-document in
# delivery-lib.test.sh swallowed scenarios D to H, the script still exited 0 and CTest reported
# PASS. FAIL_REGULAR_EXPRESSION also fails the test on a ledger failure line or on bash's warning
# about a here-document closed by the end of a file, whatever the exit status.
#
# MAY_SKIP is for the tests that read private evidence (DEC-1D-78): the wrapper then passes exit
# 77 through, as SKIP_RETURN_CODE, only when the script began no scenario and printed its reason
# as its last line (run-with-ledger.sh). Without MAY_SKIP an exit 77 fails the test. CI checks that
# the skipped tests are exactly the approved ones (scripts/testing/check-ctest-skips.sh).
function(agentforge_add_ledger_test)
  cmake_parse_arguments(PARSE_ARGV 0 ARG "MAY_SKIP" "NAME;TIMEOUT" "SCENARIOS;COMMAND;LABELS")
  if(NOT ARG_NAME
     OR NOT ARG_SCENARIOS
     OR NOT ARG_COMMAND)
    message(FATAL_ERROR "agentforge_add_ledger_test needs NAME, SCENARIOS and COMMAND")
  endif()
  if(NOT ARG_TIMEOUT)
    set(ARG_TIMEOUT 300)
  endif()
  if(NOT ARG_LABELS)
    set(ARG_LABELS portable)
  endif()
  list(JOIN ARG_SCENARIOS " " _scenarios)
  set(_skip_option)
  if(ARG_MAY_SKIP)
    set(_skip_option --may-skip)
  endif()
  add_test(NAME ${ARG_NAME} COMMAND bash "${PROJECT_SOURCE_DIR}/scripts/testing/run-with-ledger.sh"
                                    ${_skip_option} "${_scenarios}" -- ${ARG_COMMAND})
  set_tests_properties(
    ${ARG_NAME}
    PROPERTIES LABELS "${ARG_LABELS}"
               TIMEOUT ${ARG_TIMEOUT}
               FAIL_REGULAR_EXPRESSION
               "SCENARIO LEDGER FAIL;run-with-ledger: FAIL;here-document at line [0-9]+ delimited by end-of-file")
  if(ARG_MAY_SKIP)
    set_tests_properties(${ARG_NAME} PROPERTIES SKIP_RETURN_CODE 77)
  endif()
endfunction()
