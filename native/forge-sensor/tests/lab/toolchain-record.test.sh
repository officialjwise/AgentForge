#!/usr/bin/env bash
# Regression tests of the lab's toolchain record (toolchain-record.py; 1D-P plan section 14).
# Portable: needs bash (3.2 or later), python3 and jq, no lab. On a machine without dpkg (the Mac)
# the record is written with nulls and exit 1; compare is tested on synthetic records.
# Run: bash native/forge-sensor/tests/lab/toolchain-record.test.sh
#
# Scenarios: 1 a record off the lab names what it could not read and is never overwritten;
# 2 compare: the same inputs, then each kind of difference; 3 input errors.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
tool="$here/toolchain-record.py"

for need in python3 jq; do
  command -v "$need" >/dev/null || {
    echo "$need not found" >&2
    exit 2
  }
done

work="$(mktemp -d "${TMPDIR:-/tmp}/toolchain-record-test.XXXXXX")"
# shellcheck source=scripts/testing/scenario-ledger.sh
. "$here/../../../../scripts/testing/scenario-ledger.sh"
# shellcheck disable=SC2016 # expanded at exit, when the ledger runs it
ledger_on_exit 'rm -rf -- "$work"'
ledger_init toolchain-record.test.sh 1 2 3
passed=0
failed=0

pass() { passed=$((passed + 1)); }
fail() {
  failed=$((failed + 1))
  ledger_failed 1
  printf 'FAIL: %s\n' "$*" >&2
}

# expect_exit <expected status> <description> <command...>: output in $work/out.
expect_exit() {
  local expected=$1 description=$2 status=0
  shift 2
  "$@" >"$work/out" 2>&1 || status=$?
  if [[ $status -eq $expected ]]; then
    pass
  else
    fail "$description: exit $status, expected $expected"
    sed 's/^/  | /' "$work/out" >&2
  fi
}

expect_line() {
  if grep -qE -- "$1" "$work/out"; then
    pass
  else
    fail "$2: no line matching '$1'"
    sed 's/^/  | /' "$work/out" >&2
  fi
}

ledger_begin 1
if command -v dpkg-query >/dev/null && [[ -r /sys/kernel/btf/vmlinux ]]; then
  # On a Debian-based Linux host the record may be complete; only its form is checked.
  status=0
  python3 -I "$tool" record --out "$work/here.json" >"$work/out" 2>&1 || status=$?
  if [[ $status -le 1 ]]; then pass; else fail "record exited $status"; fi
else
  expect_exit 1 "a record without dpkg or BTF is written with nulls" \
    python3 -I "$tool" record --out "$work/here.json"
  expect_line '^toolchain-record: not read: btf_sha256' "the missing BTF digest is named"
  expect_line '^toolchain-record: not read: packages.gcc-13' "a missing package is named"
fi
if jq -e '.schema == "agentforge.lab.toolchain_record" and .schema_version == "1.0" and
  (.packages | has("libbpf-dev")) and (.label | test("not sensor evidence"))' \
  "$work/here.json" >/dev/null; then
  pass
else
  fail "the record's form"
fi
expect_exit 2 "a record is never overwritten" python3 -I "$tool" record --out "$work/here.json"
ledger_end 1

ledger_begin 2
cat >"$work/a.json" <<'JSON'
{"schema": "agentforge.lab.toolchain_record", "schema_version": "1.0",
 "packages": {"gcc-13": "13.3.0-6ubuntu2~24.04.2", "libbpf-dev": "1:1.3.0-2ubuntu0.1"},
 "tools": {"gcc": "gcc (Ubuntu 13.3.0-6ubuntu2~24.04.2) 13.3.0"},
 "vcpkg_commit": "20cea6e1fcc975e6c3cc4dc406b8030e12bcbe31",
 "kernel_release": "6.8.0-155-generic", "architecture": "aarch64",
 "btf_sha256": "4857c5b697efe8a7b4b32a82a73ad35c7b51ab2b3d3a49a41144cd5308e19f7c",
 "build_path": "/srv/build/a", "recorded_at_utc": "2026-12-21T14:00:00.000000Z"}
JSON
jq '.recorded_at_utc = "2026-12-22T14:00:00.000000Z"' "$work/a.json" >"$work/same.json"
expect_exit 0 "the same inputs at another time" python3 -I "$tool" compare "$work/a.json" \
  "$work/same.json"
expect_line '^same build inputs$' "said so"
jq '.packages["gcc-13"] = "13.3.0-6ubuntu2~24.04.3"' "$work/a.json" >"$work/gcc.json"
expect_exit 1 "a package change" python3 -I "$tool" compare "$work/a.json" "$work/gcc.json"
expect_line '^DIFFERENT packages.gcc-13: ' "the package is named"
expect_line 'do not call it a reproduction' "the label rule is stated"
jq '.btf_sha256 = "00"' "$work/a.json" >"$work/btf.json"
expect_exit 1 "a kernel BTF change" python3 -I "$tool" compare "$work/a.json" "$work/btf.json"
expect_line '^DIFFERENT btf_sha256: ' "the BTF digest is named"
jq '.build_path = "/srv/build/b"' "$work/a.json" >"$work/path.json"
expect_exit 1 "another build path" python3 -I "$tool" compare "$work/a.json" "$work/path.json"
expect_line '^DIFFERENT build_path: ' "the path is named"
jq 'del(.packages["libbpf-dev"])' "$work/a.json" >"$work/gone.json"
expect_exit 1 "a package missing later" python3 -I "$tool" compare "$work/a.json" "$work/gone.json"
expect_line "^DIFFERENT packages.libbpf-dev: '1:1.3.0-2ubuntu0.1' -> None" "named as gone"
ledger_end 2

ledger_begin 3
jq '.schema_version = "2.0"' "$work/a.json" >"$work/v2.json"
expect_exit 2 "another record version" python3 -I "$tool" compare "$work/a.json" "$work/v2.json"
expect_exit 2 "a missing file" python3 -I "$tool" compare "$work/a.json" "$work/none.json"
expect_exit 2 "a malformed --since" python3 -I "$tool" record --out "$work/x.json" --since 2026
expect_exit 2 "no subcommand" python3 -I "$tool"
ledger_end 3

printf 'toolchain-record.test.sh: %d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
