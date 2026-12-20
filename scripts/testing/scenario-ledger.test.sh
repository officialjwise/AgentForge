#!/usr/bin/env bash
# Self-test of the scenario ledger (scenario-ledger.sh) and its wrapper (run-with-ledger.sh).
#
# It writes small test scripts that fail in each way a test run can go wrong without a failed
# check: a here-document that is never closed and swallows the rest of the file (the pattern that
# let scenarios D to H of delivery-lib.test.sh go unrun while CTest reported PASS, 2026-12-18), a
# scenario skipped, run twice, left by an early exit, run out of order or inside another, a script
# that replaces the ledger's EXIT trap, and a script that drops a scenario from its own list. For
# each it checks that the failure was invisible without the ledger (the script exits 0) and is
# reported with it. It also checks every script in the repository that uses the ledger for its own
# EXIT trap, which would silently replace the verdict.
#
#   scenario-ledger.test.sh [REPOSITORY_ROOT]
#
# Written for bash 3.2 (macOS /bin/bash) as well as bash 5. Exit 0 when every check passes.
set -u

here=$(cd "$(dirname "$0")" && pwd)
root=${1:-$(cd "$here/../.." && pwd)}
ledger="$here/scenario-ledger.sh"
wrapper="$here/run-with-ledger.sh"
shell=${BASH:-bash}

work=$(mktemp -d "${TMPDIR:-/tmp}/scenario-ledger-test.XXXXXX") || exit 2

# shellcheck source=scripts/testing/scenario-ledger.sh
. "$ledger"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init scenario-ledger.test.sh \
  unledgered-heredoc good heredoc skipped duplicated early-exit-inside early-exit-between \
  undeclared out-of-order nested failed-checks failed-outside non-zero-status clobbered-trap \
  declaration wrapper skip repository-lint

failures=0
check() {
  # check DESCRIPTION COMMAND...: the command must succeed.
  local description=$1
  shift
  if "$@"; then
    echo "ok: $description"
  else
    echo "FAILED: $description"
    failures=$((failures + 1))
    ledger_failed 1
  fi
}

# write_script NAME BODY: a test script that sources the ledger. BODY is plain shell.
write_script() {
  {
    echo 'set -u'
    printf '. %q\n' "$ledger"
    printf '%s\n' "$2"
  } >"$work/$1.sh"
}

# run NAME: runs a written script; sets out (its output) and rc (its exit status).
run() {
  out=$("$shell" "$work/$1.sh" 2>&1)
  rc=$?
}

# wrap DECLARED NAME: runs a written script through the wrapper; sets wout and wrc.
wrap() {
  wout=$("$shell" "$wrapper" "$1" -- "$shell" "$work/$2.sh" 2>&1)
  wrc=$?
}

has() { printf '%s\n' "$out" | grep -qF -- "$1"; }
matches() { printf '%s\n' "$out" | grep -q -- "$1"; }
lacks() { ! printf '%s\n' "$out" | grep -q -- "$1"; }
# no_exit_trap FILE: FILE sets no EXIT trap (one would replace the ledger's verdict).
no_exit_trap() { ! grep -nE '^[^#]*trap[[:space:]].*(EXIT|[[:space:]]0)[[:space:]]*$' "$1"; }
whas() { printf '%s\n' "$wout" | grep -qF -- "$1"; }
no_ok() { ! printf '%s\n' "$out" | grep -q '^SCENARIO LEDGER OK'; }

# The original failure: an unclosed here-document swallows the rest of the script. Bash only warns
# on standard error, and the script exits 0, so a runner that looks at the exit status (CTest) or
# at a final PASS line that happens to be swallowed too passes it.
heredoc_body='echo "scenario A ran"
cat >/dev/null <<'"'"'EOF2'"'"'
a fixture that should have ended at EOF2
EOF
echo "scenario B ran"
echo "scenario C ran"'
ledger_begin unledgered-heredoc
printf '%s\n' "$heredoc_body" >"$work/unledgered.sh"
out=$("$shell" "$work/unledgered.sh" 2>&1)
rc=$?
check "an unclosed here-document exits 0 without a ledger" test "$rc" -eq 0
check "and the scenarios after it never ran" lacks "scenario B ran"
# Bash 4 and later warn on standard error; bash 3.2 (macOS /bin/bash) says nothing at all.
if [ "${BASH_VERSINFO[0]}" -ge 4 ]; then
  check "and bash $BASH_VERSION only warns" matches "here-document at line [0-9]* delimited by end-of-file"
else
  check "and bash $BASH_VERSION does not even warn" lacks "here-document"
fi
ledger_end unledgered-heredoc

ledger_begin good
write_script good 'ledger_init good A B C
ledger_begin A; ledger_end A
ledger_begin B; ledger_end B
ledger_begin C; ledger_end C'
run good
check "a complete run exits 0" test "$rc" -eq 0
check "and ends with the OK line" has "SCENARIO LEDGER OK (good): 3 of 3 scenarios ran once, in order, to their end and passed: A B C"
wrap "A B C" good
check "the wrapper accepts it" test "$wrc" -eq 0
check "and says so" whas "run-with-ledger: verified: 3 declared scenarios ran once, in order, and passed: A B C"
ledger_end good

ledger_begin heredoc
write_script heredoc 'ledger_init heredoc A B C
ledger_begin A
cat >/dev/null <<'"'"'EOF2'"'"'
a fixture that should have ended at EOF2
EOF
ledger_end A
ledger_begin B; ledger_end B
ledger_begin C; ledger_end C'
run heredoc
check "the ledger fails an unclosed here-document" test "$rc" -eq 1
check "the open scenario is reported" has "scenario A began but never ended"
check "the swallowed scenarios are reported" has "scenario C never began"
wrap "A B C" heredoc
check "the wrapper rejects it" test "$wrc" -eq 1
# The same here-document before the ledger is even set up: no verdict at all.
printf '%s\n' "$heredoc_body" >"$work/heredoc-first.sh"
wout=$("$shell" "$wrapper" "A B C" -- "$shell" "$work/heredoc-first.sh" 2>&1)
wrc=$?
check "the wrapper rejects a script with no ledger verdict" test "$wrc" -eq 1
if [ "${BASH_VERSINFO[0]}" -ge 4 ]; then
  check "and names the here-document" whas "here-document closed by the end of the file"
else
  check "for the missing OK line" whas "does not end with the scenario ledger's OK line"
fi
ledger_end heredoc

ledger_begin skipped
write_script skipped 'ledger_init skipped A B C
ledger_begin A; ledger_end A
if false; then ledger_begin B; ledger_end B; fi
ledger_begin C; ledger_end C'
run skipped
check "a skipped scenario fails the run" test "$rc" -eq 1
check "and is named" has "scenario B never began"
ledger_end skipped

ledger_begin duplicated
write_script duplicated 'ledger_init duplicated A B
ledger_begin A; ledger_end A
ledger_begin A; ledger_end A
ledger_begin B; ledger_end B'
run duplicated
check "a scenario run twice fails the run" test "$rc" -eq 1
check "and is named" has "scenario A began 2 times"
ledger_end duplicated

ledger_begin early-exit-inside
write_script early-exit-inside 'ledger_init early-exit-inside A B
ledger_begin A
exit 0
ledger_end A
ledger_begin B; ledger_end B'
run early-exit-inside
check "an exit 0 inside a scenario fails the run" test "$rc" -eq 1
check "and is named" has "scenario A began but never ended: the script stopped inside it"
ledger_end early-exit-inside

ledger_begin early-exit-between
write_script early-exit-between 'ledger_init early-exit-between A B
ledger_begin A; ledger_end A
exit 0
ledger_begin B; ledger_end B'
run early-exit-between
check "an exit 0 between scenarios fails the run" test "$rc" -eq 1
check "and the scenario not reached is named" has "scenario B never began"
ledger_end early-exit-between

ledger_begin undeclared
write_script undeclared 'ledger_init undeclared A
ledger_begin A; ledger_end A
ledger_begin Z; ledger_end Z'
run undeclared
check "an undeclared scenario fails the run" test "$rc" -eq 1
check "and is named" has "scenario Z began but was never declared"
ledger_end undeclared

ledger_begin out-of-order
write_script out-of-order 'ledger_init out-of-order A B
ledger_begin B; ledger_end B
ledger_begin A; ledger_end A'
run out-of-order
check "scenarios out of order fail the run" test "$rc" -eq 1
check "and the first one out of place is named" has "scenario B began out of order"
ledger_end out-of-order

ledger_begin nested
write_script nested 'ledger_init nested A B
ledger_begin A
ledger_begin B; ledger_end B
ledger_end A'
run nested
check "a scenario begun inside another fails the run" test "$rc" -eq 1
check "and is named" has "scenario B began while A was still open"
ledger_end nested

ledger_begin failed-checks
write_script failed-checks 'ledger_init failed-checks A B
ledger_begin A; ledger_failed 2; ledger_end A
ledger_begin B; ledger_end B'
run failed-checks
check "failed checks in a scenario fail a run that exits 0" test "$rc" -eq 1
check "and are counted" has "scenario A had 2 failed checks"
ledger_end failed-checks

ledger_begin failed-outside
write_script failed-outside 'ledger_init failed-outside A
ledger_begin A; ledger_end A
ledger_failed'
run failed-outside
check "a failed check outside every scenario fails the run" test "$rc" -eq 1
check "and is reported" has "1 failed checks outside every scenario"
ledger_end failed-outside

ledger_begin non-zero-status
write_script non-zero-status 'ledger_init non-zero-status A
ledger_begin A; ledger_end A
exit 3'
run non-zero-status
check "the script's own non-zero status is kept" test "$rc" -eq 3
check "and no OK line is printed" no_ok
ledger_end non-zero-status

ledger_begin clobbered-trap
write_script clobbered-trap 'ledger_init clobbered-trap A B
trap "true" EXIT
ledger_begin A; ledger_end A'
run clobbered-trap
check "a script that replaces the EXIT trap still exits 0" test "$rc" -eq 0
check "but prints no verdict" no_ok
wrap "A B" clobbered-trap
check "and the wrapper rejects it" test "$wrc" -eq 1
check "for the missing OK line" whas "does not end with the scenario ledger's OK line"
ledger_end clobbered-trap

ledger_begin declaration
# A script that drops a scenario from its body and from its own list passes its own ledger, so
# the list is declared again where the test is registered.
write_script declaration 'ledger_init declaration A B
ledger_begin A; ledger_end A
ledger_begin B; ledger_end B'
wrap "A B C" declaration
check "the wrapper rejects a ledger list shorter than the declared one" test "$wrc" -eq 1
check "and says why" whas "the ledger's scenarios are not the declared ones (A B C)"
wrap "B A" declaration
check "the wrapper rejects the declared scenarios in another order" test "$wrc" -eq 1
write_script declared-twice 'ledger_init declared-twice A A'
run declared-twice
check "a scenario declared twice is a usage error" test "$rc" -eq 2
ledger_end declaration

ledger_begin wrapper
# An OK line from a nested script, followed by more output, does not count.
write_script nested-ok 'ledger_init nested-ok A
ledger_begin A; ledger_end A'
printf '%s\n' "$shell $(printf %q "$work/nested-ok.sh")" 'echo "outer script output"' >"$work/outer.sh"
wout=$("$shell" "$wrapper" "A" -- "$shell" "$work/outer.sh" 2>&1)
wrc=$?
check "an OK line that is not the last line does not count" test "$wrc" -eq 1
wrap "A B" skipped
check "the wrapper rejects a non-zero exit" whas "the command exited 1"
"$shell" "$wrapper" "A" >/dev/null 2>&1
check "the wrapper refuses a missing command" test "$?" -eq 2
"$shell" "$wrapper" "" -- true >/dev/null 2>&1
check "the wrapper refuses an empty declaration" test "$?" -eq 2
ledger_end wrapper

ledger_begin skip
# A private-evidence test may skip (exit 77) only through --may-skip, before any scenario began,
# with its reason as its last line (DEC-1D-78).
reason='SKIPPED: private evidence not available (AGENTFORGE_PRIVATE_EVIDENCE is not set)'
write_script clean-skip "echo '$reason'
exit 77"
"$shell" "$wrapper" --may-skip "A" -- "$shell" "$work/clean-skip.sh" >"$work/clean-skip.out" 2>&1
check "a skip before any scenario, with its reason, passes through as 77" test "$?" -eq 77
check "and the wrapper names the reason" grep -qF "run-with-ledger: skipped, no scenario ran: $reason" \
  "$work/clean-skip.out"
wrap "A" clean-skip
check "without --may-skip the same skip fails" test "$wrc" -eq 1
check "and the wrapper says the command exited 77" whas "the command exited 77"
write_script late-skip "ledger_init late-skip A B
ledger_begin A; ledger_end A
echo '$reason'
exit 77"
wout=$("$shell" "$wrapper" --may-skip "A B" -- "$shell" "$work/late-skip.sh" 2>&1)
wrc=$?
check "a skip after a scenario began fails" test "$wrc" -eq 1
write_script quiet-skip 'exit 77'
wout=$("$shell" "$wrapper" --may-skip "A" -- "$shell" "$work/quiet-skip.sh" 2>&1)
wrc=$?
check "a skip without a reason fails" test "$wrc" -eq 1
check "and says why" whas "without exactly one SKIPPED line"
write_script empty-reason "echo 'SKIPPED: private evidence not available ()'
exit 77"
wout=$("$shell" "$wrapper" --may-skip "A" -- "$shell" "$work/empty-reason.sh" 2>&1)
wrc=$?
check "a skip with an empty reason fails" test "$wrc" -eq 1
write_script other-skip "echo 'SKIPPED: not today'
exit 77"
wout=$("$shell" "$wrapper" --may-skip "A" -- "$shell" "$work/other-skip.sh" 2>&1)
wrc=$?
check "a skip for another reason than private evidence fails" test "$wrc" -eq 1
write_script trailing-skip "echo '$reason'
echo 'more output'
exit 77"
wout=$("$shell" "$wrapper" --may-skip "A" -- "$shell" "$work/trailing-skip.sh" 2>&1)
wrc=$?
check "a skip whose reason is not the last line fails" test "$wrc" -eq 1
write_script verdict-skip "ledger_init verdict-skip A
ledger_begin A; ledger_end A
trap - EXIT
echo 'SCENARIO LEDGER OK (verdict-skip): 1 of 1 scenarios ran once, in order, to their end and passed: A'
echo '$reason'
exit 77"
wout=$("$shell" "$wrapper" --may-skip "A" -- "$shell" "$work/verdict-skip.sh" 2>&1)
wrc=$?
check "a skip after a ledger verdict fails" test "$wrc" -eq 1
write_script ok-run 'ledger_init ok-run A
ledger_begin A; ledger_end A'
wout=$("$shell" "$wrapper" --may-skip "A" -- "$shell" "$work/ok-run.sh" 2>&1)
wrc=$?
check "--may-skip does not change a passing run" test "$wrc" -eq 0
ledger_end skip

ledger_begin repository-lint
# Every script that sources the ledger must leave the EXIT trap to it.
users=$(grep -rlE --include='*.sh' '^[[:space:]]*(\.|source)[[:space:]].*scenario-ledger\.sh' \
  "$root/scripts" "$root/native" 2>/dev/null | grep -v '/scripts/testing/scenario-ledger.test.sh' || true)
check "some repository scripts use the ledger" test -n "$users"
for user in $users; do
  check "${user#"$root"/} sets no EXIT trap of its own" no_exit_trap "$user"
  check "${user#"$root"/} calls ledger_init" grep -q 'ledger_init' "$user"
done
ledger_end repository-lint

if [ "$failures" -ne 0 ]; then
  echo "scenario-ledger.test: $failures checks FAILED"
  exit 1
fi
