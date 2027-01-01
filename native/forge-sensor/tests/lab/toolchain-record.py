#!/usr/bin/env python3
"""Toolchain record for lab builds and trials (1D-P plan section 14, DEC-1D-89).

Lab tooling, not product code and not sensor evidence. Reads only; runs as the non-root lab user
(no sudo, no network request, no package change):

  toolchain-record.py record --out <file or -> [--build-path <dir>] [--repo <checkout>]
      [--since <YYYY-MM-DD HH:MM:SS>]
    Writes one JSON record: the exact Debian package versions of the compiler, binutils, libbpf,
    libelf, clang and LLVM, CMake, Ninja and the other build inputs; the tools' own version lines;
    the vcpkg commit; the kernel release, architecture and the SHA-256 of /sys/kernel/btf/vmlinux;
    the boot ID; the absolute build path; the repository commit and whether its tree is clean;
    the state of the unattended upgrades and their next run; and the package history from
    /var/log/dpkg.log (its last entry and, with --since, every installed-state change after it).
    Once a month logrotate renames that log to dpkg.log.1 and begins an empty one: while it is empty,
    the last entry is that of dpkg.log.1. A log that cannot be read is never replaced by the other.

  toolchain-record.py compare <earlier> <later>
    Lists every difference in the build inputs (packages, tool versions, vcpkg commit, kernel,
    BTF digest, build path). A comparison of two builds across a difference is labeled as such,
    never presented as a reproduction (section 14 requirement 2).

Run it on the lab from the Mac without copying it: ssh agentforge-lab 'python3 -I - record
--out -' < toolchain-record.py > record.json. Exit codes: record 0 complete, 1 written with
required items that could not be read (null, never guessed); compare 0 the same inputs,
1 different inputs; 2 a usage or input error.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import platform
import re
import socket
import subprocess
import sys
from pathlib import Path

SCHEMA = "agentforge.lab.toolchain_record"
SCHEMA_VERSION = "1.0"

# Build inputs whose exact versions are recorded (section 14 requirement 1, and the libraries the
# native build links). A package that is not installed is recorded as null.
PACKAGES = (
    "gcc-13", "g++-13", "cpp-13", "libstdc++-13-dev", "gcc", "g++", "binutils", "libc6-dev",
    "libbpf-dev", "libbpf1", "libelf-dev", "libelf1t64", "zlib1g-dev", "libssl-dev", "openssl",
    "clang-18", "llvm-18", "libclang-cpp18", "cmake", "ninja-build", "pkg-config",
    "linux-tools-common",
)
TOOLS = {
    "gcc": ["gcc", "--version"], "g++": ["g++", "--version"], "clang": ["clang", "--version"],
    "cmake": ["cmake", "--version"], "ninja": ["ninja", "--version"],
    "bpftool": ["bpftool", "version"], "ld": ["ld", "--version"],
}
# The inputs a complete record must have read; anything else may be null without failing it.
REQUIRED_PACKAGES = ("gcc-13", "g++-13", "binutils", "libbpf-dev", "libelf-dev", "clang-18",
                     "llvm-18", "cmake", "ninja-build")
# The fields compare treats as build inputs.
INPUTS = ("packages", "tools", "vcpkg_commit", "kernel_release", "architecture", "btf_sha256",
          "build_path")


def run(argv: list[str], cwd: str | None = None) -> str | None:
    try:
        done = subprocess.run(argv, capture_output=True, text=True, timeout=30, cwd=cwd,
                              stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout if done.returncode == 0 else None


def read_text(path: str) -> str | None:
    try:
        return Path(path).read_text(encoding="utf-8").strip()
    except OSError:
        return None


def sha256_of(path: str) -> str | None:
    digest = hashlib.sha256()
    try:
        with open(path, "rb") as handle:
            for chunk in iter(lambda: handle.read(1 << 20), b""):
                digest.update(chunk)
    except OSError:
        return None
    return digest.hexdigest()


def package_versions() -> dict:
    versions: dict = {name: None for name in PACKAGES}
    kernel_tools = f"linux-tools-{platform.release().removesuffix('-generic')}"
    versions[kernel_tools] = None
    listed = run(["dpkg-query", "-W", "-f=${Package} ${Status} ${Version}\\n", *versions])
    # dpkg-query exits 1 when any name is unknown but still lists the others: read it anyway.
    if listed is None:
        try:
            listed = subprocess.run(
                ["dpkg-query", "-W", "-f=${Package} ${Status} ${Version}\\n", *versions],
                capture_output=True, text=True, timeout=30, stdin=subprocess.DEVNULL).stdout
        except (OSError, subprocess.TimeoutExpired):
            listed = ""
    for line in listed.splitlines():
        fields = line.split(" ")
        if len(fields) >= 5 and fields[0] in versions and fields[3] == "installed":
            versions[fields[0]] = fields[4]
    return versions


def dpkg_history(since: str | None) -> dict:
    log = "/var/log/dpkg.log"
    # The log first: were it renamed between the two readings, the other order would miss a month.
    text = read_text(log)
    earlier = read_text(f"{log}.1")
    history: dict = {"path": log, "readable": text is not None, "last_entry": None,
                     "last_entry_from": None, "since": since, "installed_since": None}
    if text is None:
        return history
    for path, content in ((log, text), (f"{log}.1", earlier)):
        if content:
            history.update(last_entry=content.splitlines()[-1], last_entry_from=path)
            break
    if since is not None and (earlier is not None or not os.path.lexists(f"{log}.1")):
        lines = (earlier or "").splitlines() + text.splitlines()
        changes = []
        for line in lines:
            match = re.match(r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) status installed (\S+) (\S+)$",
                             line)
            if match and match.group(1) > since:
                changes.append({"time": match.group(1), "package": match.group(2),
                                "version": match.group(3)})
        history["installed_since"] = changes
    return history


def upgrades_state() -> dict:
    def show(unit: str, prop: str) -> str | None:
        out = run(["systemctl", "show", unit, "-p", prop, "--value"])
        return None if out is None else out.strip() or None

    def enabled(unit: str) -> str | None:
        try:
            done = subprocess.run(["systemctl", "is-enabled", unit], capture_output=True,
                                  text=True, timeout=30, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired):
            return None
        return done.stdout.strip() or None

    return {"apt_daily_upgrade_timer": enabled("apt-daily-upgrade.timer"),
            "unattended_upgrades_service": enabled("unattended-upgrades"),
            "next_run": show("apt-daily-upgrade.timer", "NextElapseUSecRealtime"),
            "last_trigger": show("apt-daily-upgrade.timer", "LastTriggerUSec")}


def record(args: argparse.Namespace) -> dict:
    tools = {}
    for name, argv in TOOLS.items():
        out = run(argv)
        tools[name] = None if out is None or not out.strip() else out.strip().splitlines()[0]
    vcpkg_root = os.environ.get("VCPKG_ROOT") or str(Path.home() / "vcpkg")
    vcpkg_commit = run(["git", "-C", vcpkg_root, "rev-parse", "HEAD"])
    repo = None
    if args.repo is not None:
        head = run(["git", "-C", args.repo, "rev-parse", "HEAD"])
        status = run(["git", "-C", args.repo, "status", "--porcelain"])
        repo = {"path": str(Path(args.repo).resolve()),
                "commit": None if head is None else head.strip(),
                "clean": None if status is None else status.strip() == ""}
    build_path = None
    if args.build_path is not None:
        resolved = Path(args.build_path).resolve()
        build_path = str(resolved)
    return {
        "schema": SCHEMA, "schema_version": SCHEMA_VERSION,
        "label": "lab tooling: toolchain record, not sensor evidence",
        "recorded_at_utc": datetime.datetime.now(datetime.timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%S.%fZ"),
        "hostname": socket.gethostname(),
        "boot_id": read_text("/proc/sys/kernel/random/boot_id"),
        "kernel_release": platform.release(), "architecture": platform.machine(),
        "btf_sha256": sha256_of("/sys/kernel/btf/vmlinux"),
        "packages": package_versions(), "tools": tools,
        "vcpkg_root": vcpkg_root,
        "vcpkg_commit": None if vcpkg_commit is None else vcpkg_commit.strip(),
        "build_path": build_path, "repository": repo,
        "unattended_upgrades": upgrades_state(), "dpkg_history": dpkg_history(args.since),
    }


def unread(result: dict) -> list[str]:
    """The required items the record could not read (each is null in the record)."""
    items = [key for key in ("boot_id", "kernel_release", "architecture", "btf_sha256",
                             "vcpkg_commit") if result.get(key) is None]
    items += [f"packages.{name}" for name in REQUIRED_PACKAGES
              if result["packages"].get(name) is None]
    items += [f"tools.{name}" for name, value in result["tools"].items() if value is None]
    items += [f"unattended_upgrades.{name}" for name in
              ("apt_daily_upgrade_timer", "unattended_upgrades_service", "next_run")
              if result["unattended_upgrades"].get(name) is None]
    if result["dpkg_history"]["last_entry"] is None:
        items.append("dpkg_history.last_entry")
    repo = result.get("repository")
    if repo is not None and (repo["commit"] is None or repo["clean"] is None):
        items.append("repository")
    return items


def compare(earlier: dict, later: dict) -> list[str]:
    differences = []
    for key in INPUTS:
        a, b = earlier.get(key), later.get(key)
        if isinstance(a, dict) and isinstance(b, dict):
            for name in sorted(set(a) | set(b)):
                if a.get(name) != b.get(name):
                    differences.append(f"{key}.{name}: {a.get(name)!r} -> {b.get(name)!r}")
        elif a != b:
            differences.append(f"{key}: {a!r} -> {b!r}")
    return differences


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    rec = sub.add_parser("record")
    rec.add_argument("--out", required=True)
    rec.add_argument("--build-path")
    rec.add_argument("--repo")
    rec.add_argument("--since")
    cmp_ = sub.add_parser("compare")
    cmp_.add_argument("earlier")
    cmp_.add_argument("later")
    try:
        args = parser.parse_args(argv)
    except SystemExit as exit_:
        return 2 if exit_.code else 0

    if args.command == "record":
        if args.since is not None and not re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d",
                                                       args.since):
            print("toolchain-record: --since must be YYYY-MM-DD HH:MM:SS", file=sys.stderr)
            return 2
        if args.out != "-" and Path(args.out).exists():
            print(f"toolchain-record: {args.out} exists; a record is never overwritten",
                  file=sys.stderr)
            return 2
        result = record(args)
        text = json.dumps(result, indent=2) + "\n"
        if args.out == "-":
            sys.stdout.write(text)
        else:
            with Path(args.out).open("x", encoding="utf-8") as handle:
                handle.write(text)
            print(f"toolchain-record: written to {args.out}", file=sys.stderr)
        not_read = unread(result)
        for item in not_read:
            print(f"toolchain-record: not read: {item}", file=sys.stderr)
        return 1 if not_read else 0

    try:
        records = []
        for name in (args.earlier, args.later):
            data = json.loads(Path(name).read_text(encoding="utf-8"))
            if data.get("schema") != SCHEMA or data.get("schema_version") != SCHEMA_VERSION:
                raise ValueError(f"{name} is not a {SCHEMA} {SCHEMA_VERSION} record")
            records.append(data)
    except (OSError, ValueError) as error:
        print(f"toolchain-record: input error: {error}", file=sys.stderr)
        return 2
    differences = compare(*records)
    for line in differences:
        print(f"DIFFERENT {line}")
    print("same build inputs" if not differences else
          f"{len(differences)} build inputs differ: label the comparison, do not call it a "
          "reproduction")
    return 1 if differences else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
