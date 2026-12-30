#!/usr/bin/env python3
"""The four builds of the repeated measurement (h0-repeat.py), in the lab, one at a time. Runs on agentforge-lab
only, as the ordinary user: no sudo, no package, no network use of its own. Python 3 standard library only.
Nothing is checked out, built or removed while h0-repeat.py has no owner's decision.

  h0-repeat-build.py sources --from REPOSITORY
      The two checkouts, ~/src/h0-60fb75a and ~/src/h0-ca951cc: small ones, which borrow their objects from
      REPOSITORY in the lab and hold only what the build and run-file-net.sh read.
  h0-repeat-build.py make --code A|B --build debug|release
      One job, the three programs that a run needs. Refused while another build of the series is not cleaned.
      Writes digests.sha256 over what is kept: the programs, CMakeCache.txt, compile_commands.json, build.log.
  h0-repeat-build.py same-code --kept DIR
      Whether the machine code (.text) of A's Debug loader and load program is that of the two programs of
      8 December, which are found in DIR by their recorded digests. Exit 1 when it is not.
  h0-repeat-build.py clean --code A|B --build debug|release --copied SHA256
      Removes everything else of that build, after the Mac has copied and checked what is kept: SHA256 is the
      digest of its copy of digests.sha256. Nothing outside that build directory is touched, and no link is
      followed.

Exit status: 0 done; 1 it failed or was refused; 2 usage.
"""

import argparse
import hashlib
import importlib.util
import os
import pathlib
import re
import stat
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("h0_repeat", HERE / "h0-repeat.py")
repeat = importlib.util.module_from_spec(spec)
spec.loader.exec_module(repeat)

LIST, LOG = "digests.sha256", "build.log"
KEPT = tuple(f"native/forge-sensor/{name}" for name in repeat.PROGRAMS) + ("CMakeCache.txt", "compile_commands.json",
                                                                          LOG)
FOLDERS = ("cmake", "native", "packages/contracts", "scripts")
TYPES = {"debug": "Debug", "release": "Release"}
# The programs of 8 December (docs/evidence/phase-1d/README.md, section 2.1).
OLD = {"forge_sensor_smoke": "2fc725cc285e45fd48b30a583f616f4aee5d2f45e02050a7db2aca923f1f2f40",
       "af_lab_workload": "38be8239c57c087166895bdff95f5f4460627077cb8e67f428fe0e329f61ecc5"}


class Failed(Exception):
    pass


def digest(path):
    value = hashlib.sha256()
    with open(path, "rb") as file:
        for block in iter(lambda: file.read(1 << 20), b""):
            value.update(block)
    return value.hexdigest()


def run(*command, **options):
    if subprocess.run(command, stdin=subprocess.DEVNULL, check=False, **options).returncode != 0:
        raise Failed("failed: " + " ".join(map(str, command)))


def decided():
    if repeat.OWNER_DECISION is None:
        raise Failed("the owner has not decided about the removals of this series")


def regular(path):
    try:
        return stat.S_ISREG(os.lstat(path).st_mode)
    except OSError:
        return False


def listed(directory):
    """{name: digest} of a digest list that names exactly what is kept."""
    lines = (directory / LIST).read_text(encoding="utf-8").splitlines()
    found = {match[2]: match[1] for line in lines if (match := re.fullmatch(r"([0-9a-f]{64})  (\S+)", line))}
    if sorted(found) != sorted(KEPT) or len(lines) != len(KEPT):
        raise Failed(f"{directory / LIST} does not name exactly what is kept")
    return found


def is_clean(directory):
    """Whether only the kept files are left."""
    files = [os.path.relpath(os.path.join(place, name), directory)
             for place, _, names in os.walk(directory) for name in names]
    return sorted(files) == sorted((*KEPT, LIST))


def sources(arguments):
    decided()
    origin = pathlib.Path(arguments.origin).expanduser().resolve()
    for commit, name in repeat.CODE.values():
        target = pathlib.Path.home() / name
        if os.path.lexists(target):
            raise Failed(f"{target} is there already")
        run("git", "-C", str(origin), "cat-file", "-e", f"{commit}^{{commit}}")
        run("git", "clone", "-q", "--shared", "--no-checkout", str(origin), str(target))
        run("git", "-C", str(target), "sparse-checkout", "set", "--cone", *FOLDERS)
        run("git", "-C", str(target), "checkout", "-q", "--detach", commit)
    for code in repeat.CODE:
        if (wrong := repeat.wrong_checkout(code)) is not None:
            raise Failed(wrong)
        print(f"{repeat.checkout(code)}: {repeat.CODE[code][0]}")


def make(arguments):
    decided()
    if (wrong := repeat.wrong_checkout(arguments.code)) is not None:
        raise Failed(wrong)
    for code in repeat.CODE:
        for build in repeat.BUILDS:
            other = repeat.build_dir(code, build)
            if (code, build) != (arguments.code, arguments.build) and other.exists() and not is_clean(other):
                raise Failed(f"{other} is not cleaned yet")
    source, target = repeat.checkout(arguments.code), repeat.build_dir(arguments.code, arguments.build)
    if os.path.lexists(target):
        raise Failed(f"{target} is there already")
    target.mkdir(parents=True)
    names = [os.path.basename(name) for name in repeat.PROGRAMS]
    environment = {**os.environ, "VCPKG_ROOT": str(pathlib.Path.home() / "vcpkg"), "VCPKG_FORCE_SYSTEM_BINARIES": "1",
                   "VCPKG_MAX_CONCURRENCY": "1", "VCPKG_DISABLE_METRICS": "1"}
    with open(target / LOG, "wb") as log:
        for command in (
                ("bash", "scripts/verify-ebpf-env.sh", "--generate-vmlinux", "--output-dir", str(target / "generated")),
                ("cmake", "--preset", "linux-integration", "-B", str(target),
                 f"-DCMAKE_BUILD_TYPE={TYPES[arguments.build]}"),
                ("cmake", "--build", str(target), "--parallel", "1", "--target", *names)):
            log.write(f"$ {' '.join(command)}\n".encode())
            log.flush()
            run(*command, cwd=source, env=environment, stdout=log, stderr=subprocess.STDOUT)
    cache = (target / "CMakeCache.txt").read_text(encoding="utf-8")
    if f"\nCMAKE_BUILD_TYPE:STRING={TYPES[arguments.build]}\n" not in cache:
        raise Failed("the build does not have the asked type")
    (target / LIST).write_text("".join(f"{digest(target / name)}  {name}\n" for name in KEPT), encoding="utf-8")
    print((target / LIST).read_text(encoding="utf-8"), end="")


def machine_code(path):
    with tempfile.TemporaryDirectory() as place:
        out = os.path.join(place, "text")
        run("objcopy", "-O", "binary", "--only-section=.text", str(path), out)
        if os.path.getsize(out) == 0:
            raise Failed(f"{path} has no .text")
        return digest(out)


def same_code(arguments):
    kept = {digest(path): path for path in sorted(pathlib.Path(arguments.kept).expanduser().rglob("*"))
            if regular(path)}
    new = {os.path.basename(name): repeat.build_dir("A", "debug") / "native/forge-sensor" / name
           for name in repeat.PROGRAMS}
    different = []
    for name, value in OLD.items():
        if value not in kept:
            raise Failed(f"no file of {arguments.kept} has the recorded digest of {name}")
        same = machine_code(kept[value]) == machine_code(new[name])
        print(f"{name}: machine code {'the same' if same else 'DIFFERENT'}")
        different += [] if same else [name]
    if different:
        raise Failed("the machine code differs: " + ", ".join(different))


def clean(arguments):
    decided()
    target = repeat.build_dir(arguments.code, arguments.build)
    if not target.is_dir() or target.resolve() != target or os.lstat(target).st_uid != os.getuid():
        raise Failed(f"{target} is not a plain directory of this user")
    if digest(target / LIST) != arguments.copied:
        raise Failed("the Mac's digest list is not the one in the lab")
    for name, value in listed(target).items():
        if not regular(target / name) or digest(target / name) != value:
            raise Failed(f"{name} is not as recorded")
    keep = {str(target / name) for name in (*KEPT, LIST)}
    count = size = 0
    # os.walk() lists a link to a directory as a directory and does not enter it.
    for place, folders, names in os.walk(target, topdown=False):
        for name in names + [folder for folder in folders if os.path.islink(os.path.join(place, folder))]:
            path = os.path.join(place, name)
            if path not in keep:
                size += os.lstat(path).st_size
                count += 1
                os.unlink(path)
        if not os.listdir(place):
            os.rmdir(place)
    if not is_clean(target):
        raise Failed(f"{target} is not clean")
    print(f"removed {count} files ({size} bytes) of {target}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    actions = parser.add_subparsers(dest="action", required=True)
    parsers = {name: actions.add_parser(name) for name in ("sources", "make", "same-code", "clean")}
    parsers["sources"].add_argument("--from", dest="origin", required=True)
    parsers["same-code"].add_argument("--kept", required=True)
    for name in ("make", "clean"):
        parsers[name].add_argument("--code", choices=sorted(repeat.CODE), required=True)
        parsers[name].add_argument("--build", choices=sorted(repeat.BUILDS), required=True)
    parsers["clean"].add_argument("--copied", required=True)
    arguments = parser.parse_args()
    if os.uname().sysname != "Linux" or os.getuid() == 0:
        print("h0-repeat-build: refusing: runs in the lab, as the ordinary user", file=sys.stderr)
        return 1
    try:
        {"sources": sources, "make": make, "same-code": same_code, "clean": clean}[arguments.action](arguments)
    except (Failed, OSError, ValueError) as error:
        print(f"h0-repeat-build: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
