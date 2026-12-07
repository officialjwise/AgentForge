#!/bin/sh
# Tripwire for scripts/tests/verify-ebpf-env.test.sh: installed under the names of commands that
# scripts/verify-ebpf-env.sh must never run (sudo, curl, wget, package managers, mount, vcpkg and
# others). It records the attempt in SHIM_TRIPWIRE_LOG and fails, so the test can report it.

printf '%s %s\n' "${0##*/}" "$*" >>"${SHIM_TRIPWIRE_LOG:-/dev/null}"
exit 97
