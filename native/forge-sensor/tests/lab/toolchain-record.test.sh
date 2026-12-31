#!/usr/bin/env bash
# Regression tests of the lab's toolchain record (toolchain-record.py; 1D-P plan section 14).
# Portable: needs bash (3.2 or later), python3 and jq, no lab. On a machine without dpkg (the Mac)
# the record is written with nulls and exit 1; compare is tested on synthetic records.
# Run: bash native/forge-sensor/tests/lab/toolchain-record.test.sh
#
# Scenarios: 1 a record off the lab names what it could not read and is never overwritten; the last
# change of a package is found in a new month too, and is unknown when the log cannot be read;
# 2 compare: the same inputs, then each kind of difference; 3 input errors.
# shellcheck disable=SC2016 # the conditions name jq's own variables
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
# Expanded at exit, when the ledger runs it.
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

# The package log of a new month, on stand-ins for dpkg.log and dpkg.log.1.
log="$work/log/dpkg.log"
sed "s#\"/var/log/dpkg.log\"#\"$log\"#" "$tool" >"$work/record.py"
# expect_log <description> <jq condition on .dpkg_history; $old, $first and $next are the entries>
expect_log() {
  python3 -I "$work/record.py" record --out - --since "2026-12-08 00:00:00" >"$work/log.json" 2>"$work/out" || true
  if jq -e --arg old "$old" --arg first "$first" --arg next "$next" --arg log "$log" \
    ".dpkg_history | $2" "$work/log.json" >/dev/null; then
    pass
  else
    fail "$1: $(jq -c .dpkg_history "$work/log.json")"
  fi
}
old="2026-12-07 09:00:00 status installed a:arm64 1"
first="2026-12-09 09:00:00 status installed b:arm64 1"
next="2027-01-02 09:00:00 status installed c:arm64 1"
unknown='.last_entry == null and .last_entry_from == null'
mkdir "$work/log"
printf '%s\n' "$old" "$first" >"$log"
expect_log "one log" '.last_entry == $first and .last_entry_from == $log and [.installed_since[].package] == ["b:arm64"]'
mkdir "$log.1"
expect_log "the log before cannot be read and is not needed" \
  '.last_entry == $first and .readable and .installed_since == null'
rmdir "$log.1"
mv "$log" "$log.1"
expect_log "the log is missing" "$unknown and .readable == false"
mkdir "$log"
expect_log "the log cannot be read" "$unknown and .readable == false"
rmdir "$log"
: >"$log"
expect_log "a new month without a change" \
  '.last_entry == $first and .last_entry_from == $log + ".1" and [.installed_since[].package] == ["b:arm64"]'
printf '%s\n' "$next" >"$log"
expect_log "a change in the new month" \
  '.last_entry == $next and .last_entry_from == $log and [.installed_since[].package] == ["b:arm64", "c:arm64"]'
: >"$log"
: >"$log.1"
expect_log "both empty" "$unknown and .readable"
rm "$log.1"
printf '%s\n' "$old" | gzip >"$log.2.gz"
expect_log "empty, with only a compressed older log" "$unknown and .readable"
python3 -I "$work/record.py" record --out "$work/empty.json" >"$work/out" 2>&1 || true
expect_line '^toolchain-record: not read: dpkg_history.last_entry' "the unknown entry is named"
# Renamed between the two readings: December's last entry, never November's.
printf '%s\n' "$first" >"$log"
printf '%s\n' "$old" >"$log.1"
expect_exit 0 "renamed between the two readings" python3 -I - "$work/record.py" "$log" <<'PYTHON'
import os, runpy, sys
sys.argv, (program, log) = ["record"], sys.argv[1:]
module = runpy.run_path(program)
read, names = module["read_text"], []


def read_and_rename(name):
    text = read(name)
    if not names:
        os.replace(log, f"{log}.1")
        open(log, "w").close()
    names.append(name)
    return text


module["dpkg_history"].__globals__["read_text"] = read_and_rename
history = module["dpkg_history"](None)
print(history)
sys.exit("2026-12-09" not in (history["last_entry"] or "") or len(names) != 2)
PYTHON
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
