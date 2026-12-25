#!/usr/bin/env bash
# Fails when a portable ForgeSensor, event-processing or ForgeForensics source includes an
# operating-system header (NFR-SEN-007).
#
# The portable core (include/, src/, mock/, tests/, fuzz/, bench/) must build and test on macOS and
# Linux alike; Linux-only code goes behind explicit platform targets (CLAUDE.md section 4), which
# Phase 1B adds under native/forge-sensor/ebpf/ (BPF programs) and native/forge-sensor/linux/
# (libbpf adapter). Those two directories are excluded here. So is
# native/forge-sensor/spool/posix/ (Phase 1D): the spool's file-system adapter needs open(2) flags,
# fsync(2), rename(2) and directory fsync for crash safety, which no standard C++ header offers. It
# is one source behind the SpoolFileSystem interface; the spool logic and its tests stay portable.
# So is native/forge-sensor/tls/ (Phase 1D): TLS over TCP needs POSIX sockets and poll(2).
#
# native/event-processing/ (Phase 2B) holds the transport codec and has no exceptions.
#
# native/forge-forensics/ (Phase 2B) has one: native/forge-forensics/posix/, the file-system adapter
# of the vault, behind the VaultFileSystem interface. It needs open(2) flags, locks, directory flushes
# and F_FULLFSYNC, which no standard C++ header offers.
#
#   scripts/check-native-portability.sh [repository-root]
#
# Exit codes: 0 no platform header found, 1 at least one found, 2 usage or environment error.
# Read-only: it reads tracked and untracked (not ignored) files; no network access, no writes.
set -euo pipefail

root="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
if [[ ! -d "${root}/native/forge-sensor" ]]; then
  echo "check-native-portability: no native/forge-sensor under ${root}" >&2
  exit 2
fi

# Operating-system and kernel headers. Standard C and C++ headers are portable and allowed.
pattern='^[[:space:]]*#[[:space:]]*include[[:space:]]*[<"](linux/|asm/|sys/|bpf/|mach/|mach-o/|libproc\.h|bsd/|unistd\.h|fcntl\.h|pthread\.h|dlfcn\.h|poll\.h|signal\.h|windows\.h|libelf\.h|gelf\.h)'

found=0
while IFS= read -r -d '' file; do
  case "${file}" in
    native/forge-sensor/ebpf/* | native/forge-sensor/linux/*) continue ;;
    # POSIX file-system adapter of the spool (see the header comment); POSIX, not Linux-only.
    native/forge-sensor/spool/posix/*) continue ;;
    # TLS connections over POSIX sockets (see the header comment); POSIX, not Linux-only.
    native/forge-sensor/tls/*) continue ;;
    # POSIX file-system adapter of the evidence vault (see the header comment); macOS and Linux.
    native/forge-forensics/posix/*) continue ;;
  esac
  if matches="$(grep -nE "${pattern}" "${root}/${file}")"; then
    while IFS= read -r line; do
      echo "${file}:${line}"
    done <<<"${matches}"
    found=1
  fi
done < <(git -C "${root}" ls-files -z --cached --others --exclude-standard -- \
  'native/forge-sensor/*.c' 'native/forge-sensor/*.h' 'native/forge-sensor/*.cpp' \
  'native/forge-sensor/*.hpp' 'native/event-processing/*.c' 'native/event-processing/*.h' \
  'native/event-processing/*.cpp' 'native/event-processing/*.hpp' \
  'native/forge-forensics/*.cpp' 'native/forge-forensics/*.hpp')

if [[ "${found}" -ne 0 ]]; then
  echo "check-native-portability: operating-system headers in portable sources (see above)" >&2
  exit 1
fi
echo "check-native-portability: no operating-system headers in portable ForgeSensor, event-processing and ForgeForensics sources"
