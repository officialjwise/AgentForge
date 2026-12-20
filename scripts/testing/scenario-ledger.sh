# shellcheck shell=bash
# Scenario ledger: evidence that every expected scenario of a test script ran exactly once, in the
# declared order, to its end, and passed. A final PASS line is not enough: a script can stop early
# with status 0 (an `exit 0`, or a here-document that is never closed and swallows the rest of the
# file), and then everything after the stop silently never runs.
#
# Source it, then:
#   ledger_init NAME SCENARIO...   the scenarios the script must run, in order; installs the
#                                  EXIT trap that judges them
#   ledger_on_exit COMMAND         a cleanup to run at exit, before the verdict. A script that uses
#                                  the ledger must not set its own EXIT trap: that would replace
#                                  the verdict (scenario-ledger.test.sh checks every user for it)
#   ledger_begin SCENARIO          the scenario starts
#   ledger_failed [N]              N (default 1) checks of the open scenario failed: for scripts
#                                  that count failures instead of stopping at the first one
#   ledger_end SCENARIO            the scenario reached its end; it passed if nothing failed in it
#
# At exit the ledger fails the script (exit 1, or the script's own non-zero status) when a scenario
# never began, began or ended more than once, began out of order or inside another one, began but
# never ended (the script stopped inside it), had failed checks, or was not declared; or when a
# check failed outside every scenario. Otherwise, with exit status 0, its last line is
#   SCENARIO LEDGER OK (NAME): N of N scenarios ran once, in order, to their end and passed: LIST
# which run-with-ledger.sh compares with the list declared where the test is registered.
#
# Written for bash 3.2 (macOS /bin/bash, which CTest uses there) as well as bash 5: no associative
# arrays, and no expansion of an array that may be empty under `set -u`.

_ledger_script=""
_ledger_count=0
_ledger_open=-1
_ledger_next=0
_ledger_failed_outside=0
_ledger_problem_count=0
_ledger_cleanup_count=0

_ledger_problem() {
  _ledger_problems[_ledger_problem_count]=$1
  _ledger_problem_count=$((_ledger_problem_count + 1))
}

# _ledger_index NAME: prints the scenario's index; status 1 when it was not declared.
_ledger_index() {
  local i=0
  while [ "$i" -lt "$_ledger_count" ]; do
    if [ "${_ledger_expected[$i]}" = "$1" ]; then
      echo "$i"
      return 0
    fi
    i=$((i + 1))
  done
  return 1
}

ledger_init() {
  if [ "$#" -lt 2 ]; then
    echo "ledger_init: needs a script name and at least one scenario" >&2
    exit 2
  fi
  _ledger_script=$1
  shift
  _ledger_count=0
  while [ "$#" -gt 0 ]; do
    if _ledger_index "$1" >/dev/null; then
      echo "ledger_init: scenario $1 declared twice" >&2
      exit 2
    fi
    _ledger_expected[_ledger_count]=$1
    _ledger_began[_ledger_count]=0
    _ledger_ended[_ledger_count]=0
    _ledger_failed[_ledger_count]=0
    _ledger_count=$((_ledger_count + 1))
    shift
  done
  trap '_ledger_exit "$?"' EXIT
}

ledger_on_exit() {
  _ledger_cleanup[_ledger_cleanup_count]=$1
  _ledger_cleanup_count=$((_ledger_cleanup_count + 1))
}

ledger_begin() {
  local index
  if [ "$_ledger_open" -ge 0 ]; then
    _ledger_problem "scenario $1 began while ${_ledger_expected[$_ledger_open]} was still open"
  fi
  if ! index=$(_ledger_index "$1"); then
    _ledger_problem "scenario $1 began but was never declared"
    _ledger_open=-1
    return 0
  fi
  if [ "$index" -ne "$_ledger_next" ] && [ "${_ledger_began[$index]}" -eq 0 ]; then
    _ledger_problem "scenario $1 began out of order"
  fi
  _ledger_began[index]=$((${_ledger_began[$index]} + 1))
  _ledger_next=$((index + 1))
  _ledger_open=$index
  echo "ledger: begin $1"
}

ledger_failed() {
  local count=${1:-1}
  if [ "$_ledger_open" -ge 0 ]; then
    _ledger_failed[_ledger_open]=$((${_ledger_failed[$_ledger_open]} + count))
  else
    _ledger_failed_outside=$((_ledger_failed_outside + count))
  fi
}

ledger_end() {
  local index
  if ! index=$(_ledger_index "$1"); then
    _ledger_problem "scenario $1 ended but was never declared"
    return 0
  fi
  if [ "$_ledger_open" -ne "$index" ]; then
    _ledger_problem "scenario $1 ended but was not the open scenario"
  fi
  _ledger_ended[index]=$((${_ledger_ended[$index]} + 1))
  _ledger_open=-1
  echo "ledger: end $1"
}

_ledger_exit() {
  local status=$1 i name began ended failed list=""
  set +eu
  trap - EXIT
  i=0
  while [ "$i" -lt "$_ledger_cleanup_count" ]; do
    eval "${_ledger_cleanup[$i]}"
    i=$((i + 1))
  done
  i=0
  while [ "$i" -lt "$_ledger_count" ]; do
    name=${_ledger_expected[$i]}
    began=${_ledger_began[$i]}
    ended=${_ledger_ended[$i]}
    failed=${_ledger_failed[$i]}
    list="$list${list:+ }$name"
    if [ "$began" -eq 0 ]; then
      _ledger_problem "scenario $name never began"
    elif [ "$began" -gt 1 ]; then
      _ledger_problem "scenario $name began $began times"
    fi
    if [ "$began" -gt 0 ] && [ "$ended" -eq 0 ]; then
      _ledger_problem "scenario $name began but never ended: the script stopped inside it"
    elif [ "$ended" -gt 1 ]; then
      _ledger_problem "scenario $name ended $ended times"
    fi
    if [ "$failed" -gt 0 ]; then
      _ledger_problem "scenario $name had $failed failed checks"
    fi
    i=$((i + 1))
  done
  if [ "$_ledger_failed_outside" -gt 0 ]; then
    _ledger_problem "$_ledger_failed_outside failed checks outside every scenario"
  fi
  if [ "$_ledger_problem_count" -gt 0 ]; then
    i=0
    while [ "$i" -lt "$_ledger_problem_count" ]; do
      echo "SCENARIO LEDGER FAIL ($_ledger_script): ${_ledger_problems[$i]}"
      i=$((i + 1))
    done
    [ "$status" -eq 0 ] && status=1
    exit "$status"
  fi
  if [ "$status" -ne 0 ]; then
    echo "SCENARIO LEDGER: every scenario of $_ledger_script ran and ended, but it exits $status"
    exit "$status"
  fi
  echo "SCENARIO LEDGER OK ($_ledger_script): $_ledger_count of $_ledger_count scenarios ran once, in order, to their end and passed: $list"
  exit 0
}
