#!/usr/bin/env python3
"""Ground-truth manifests of the capacity evaluation, and their reconciliation (prerequisite P-e).

Lab tooling and research oracle, not product code (capacity methodology section 4,
DEC-1D-15). The sensor and the receiver never read a manifest, and no inference uses one.

  ground-truth.py validate --manifest <file> [--json-out <file>]
      Checks one manifest against format 1.0 (GROUND-TRUTH.md): the header first, one line per
      operation numbered 1..N without a gap, monotonic times that never go back, and the trailer
      last, whose counts match the lines. A manifest without its trailer is incomplete: the
      workload stopped before it finished writing, so it states nothing about completeness.

  ground-truth.py reconcile --manifest <file> [--manifest <file> ...] --events <file>
      [--events <file> ...] [--counted-losses <file>] [--control <workload id> ...]
      [--json-out <file>]
    Count-level identity 7 of the methodology (section 6), per workload. Each operation of a
    valid manifest expects the sensor events that mapping 1 below gives; operations the sensor
    cannot see are excluded by rule, before any event is read. The events are the sensor's JSON
    lines (an I1 event file, or the events of a receiver export), attributed by their
    synthetic_workload_id.
      - Expected and received match for every workload and kind: loss-free (exit 0).
      - Fewer received than expected: lossy, and the shortfall must be covered by the losses
        the run counted (--counted-losses: {"stages": {"<stage>": <count>, ...}}). Counted losses
        are global, not per workload, so the check is that the total shortfall does not exceed
        their total (exit 1). A shortfall beyond them is silent loss: invalid (exit 3).
      - More received than expected for a workload, any event for a --control workload, or an
        event of a known workload whose kind the mapping does not expect: invalid (exit 3).
      - A manifest that fails validation, or an operation whose result is not "ok" (the
        generator misbehaved): invalid (exit 3).
    Event level (format 1.1, DEC-1D-124): where every operation of a kind carries an
    "identity" (facts the generator knows independently of the sensor: the PID and TID it ran
    on, the child's PID, the socket's ports and peer), each expected event is matched to one
    sensor event with the same identity key (identity 1 below), in operation order against
    monotonic order. Unmatched operations are missing; a second event for an identity is a
    duplicate; an event whose identity no operation has is unexpected. Duplicates and unexpected
    events are invalid (exit 3) even when the counts balance, and a miss that a count comparison
    would have hidden (a compensating omission) is named. A record repeated with the same
    collector, boot, stream epoch and sequence is counted once and makes the trial invalid. A
    kind whose operations lack identities stays count level, and the report says which: count
    level alone never establishes event-level completeness.

Mapping 1 (operation -> expected sensor events; ARM64 and x86-64 alike):
  file_open   -> file_event "open"
  file_close  -> nothing: the sensor has no close hook (excluded by rule)
  exec        -> process_event "process_exec"
  exit        -> process_event "process_exit"
  tcp_connect -> network_event "tcp_connect" and "tcp_established" (a successful connect)
  tcp_close   -> network_event "tcp_close"

Identity 1 (expected event -> the key compared; manifest fields -> sensor event fields):
  file_event open                     (pid, tid, target)       -> (process.pid, tid, path)
  process_exec, process_exit          (pid: the child's)       -> (process.pid)
  network tcp_connect, tcp_established,
    tcp_close                         (src_port, dst_addr, dst_port) -> the same fields
  A matched key shows that an event with that identity arrived, not that its other fields are
  right. PID reuse within a workload is resolved by order only. Not validated live: whether the
  sensor fills every key field for every kind is first checked by the 1D-P.1 runs.

Exit codes: 0 valid and loss-free; 1 valid and lossy, every missing event covered by counted
losses; 2 usage or input error (a file that cannot be read or parsed); 3 invalid.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

SCHEMA = "agentforge.sensor.lab_ground_truth"
SCHEMA_MAJOR = 1
MAPPING_VERSION = 1
IDENTITY_VERSION = 1
MISSING_LISTED = 20  # operation numbers listed per kind in a report

EXIT_OK = 0
EXIT_LOSSY = 1
EXIT_USAGE = 2
EXIT_INVALID = 3

WORKLOAD_ID = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
DECIMAL = re.compile(r"^(0|[1-9][0-9]{0,19})$")

# Operation -> the (contract, kind) pairs a sensor observing it must report.
MAPPING: dict[str, list[tuple[str, str]]] = {
    "file_open": [("agentforge.sensor.file_event", "open")],
    "file_close": [],
    "exec": [("agentforge.sensor.process_event", "process_exec")],
    "exit": [("agentforge.sensor.process_event", "process_exit")],
    "tcp_connect": [
        ("agentforge.sensor.network_event", "tcp_connect"),
        ("agentforge.sensor.network_event", "tcp_established"),
    ],
    "tcp_close": [("agentforge.sensor.network_event", "tcp_close")],
}
EXCLUDED_BY_RULE = {op for op, kinds in MAPPING.items() if not kinds}

PORT = range(1, 65536)
ID_ONE = range(1, 2**32)
# Operation -> the identity fields its manifest line carries and their allowed values.
IDENTITY_FIELDS: dict[str, dict[str, Any]] = {
    "file_open": {"pid": ID_ONE, "tid": ID_ONE},
    "exec": {"pid": ID_ONE},
    "exit": {"pid": ID_ONE},
    "tcp_connect": {"src_port": PORT, "dst_addr": str, "dst_port": PORT},
    "tcp_close": {"src_port": PORT, "dst_addr": str, "dst_port": PORT},
}

Key = tuple[Any, ...]


def operation_key(op: str, identity: dict[str, Any], target: str) -> Key:
    if op == "file_open":
        return (identity["pid"], identity["tid"], target)
    if op in ("exec", "exit"):
        return (identity["pid"],)
    return (identity["src_port"], identity["dst_addr"], identity["dst_port"])


def event_key(kind: tuple[str, str], event: dict[str, Any]) -> Key:
    process = event.get("process")
    if not isinstance(process, dict):
        process = {}
    if kind[0] == "agentforge.sensor.file_event":
        return (process.get("pid"), event.get("tid"), event.get("path"))
    if kind[0] == "agentforge.sensor.process_event":
        return (process.get("pid"),)
    return (event.get("src_port"), event.get("dst_addr"), event.get("dst_port"))


@dataclass
class Operation:
    n: int
    op: str
    key: Key | None  # None: no identity, so this operation can only be counted


class InputError(Exception):
    """A file that cannot be read or parsed (exit 2)."""


@dataclass
class Manifest:
    path: str
    workload_id: str | None = None
    # Format 1.1: the generator's own process and the window of its operations, for the rule
    # that excludes its startup and teardown.
    generator_pid: int | None = None
    window: tuple[int, int] | None = None
    operations: Counter[str] = field(default_factory=Counter)
    lines: list[Operation] = field(default_factory=list)
    not_ok: int = 0
    problems: list[str] = field(default_factory=list)

    @property
    def valid(self) -> bool:
        return not self.problems


def read_json_lines(path: str) -> list[Any]:
    try:
        text = Path(path).read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise InputError(f"cannot read {path}: {error}") from error
    values = []
    for number, line in enumerate(text.splitlines(), start=1):
        if not line.strip():
            continue
        try:
            values.append(json.loads(line))
        except json.JSONDecodeError as error:
            raise InputError(f"{path}:{number}: not JSON: {error}") from error
    return values


def decimal(value: Any) -> int | None:
    if isinstance(value, str) and DECIMAL.match(value):
        return int(value)
    return None


def check_header(manifest: Manifest, header: Any) -> None:
    problems = manifest.problems
    if not isinstance(header, dict) or header.get("schema") != SCHEMA:
        problems.append(f"line 1 is not a {SCHEMA} header")
        return
    version = header.get("schema_version")
    if not isinstance(version, str) or not re.match(r"^[0-9]+\.[0-9]+$", version):
        problems.append("header: schema_version is not MAJOR.MINOR")
    elif int(version.split(".")[0]) != SCHEMA_MAJOR:
        problems.append(f"header: schema_version {version} is not major {SCHEMA_MAJOR}")
    workload = header.get("workload_id")
    if not isinstance(workload, str) or not WORKLOAD_ID.match(workload):
        problems.append(
            "header: workload_id is missing or does not match the sensor's pattern"
        )
    else:
        manifest.workload_id = workload
    for name in ("generator", "mode"):
        if not isinstance(header.get(name), str) or not header[name]:
            problems.append(f"header: {name} is missing")
    for name in ("started_monotonic_ns", "started_realtime_ns"):
        if decimal(header.get(name)) is None:
            problems.append(f"header: {name} is not a decimal string")
    pid = header.get("generator_pid")
    if pid is not None:
        if isinstance(pid, int) and not isinstance(pid, bool) and pid in ID_ONE:
            manifest.generator_pid = pid
        else:
            problems.append("header: generator_pid is not a PID")


def validate(path: str) -> Manifest:
    manifest = Manifest(path)
    lines = read_json_lines(path)
    if not lines:
        manifest.problems.append("the manifest is empty")
        return manifest
    check_header(manifest, lines[0])
    trailer_at = next(
        (
            index
            for index, value in enumerate(lines)
            if isinstance(value, dict) and "end" in value
        ),
        None,
    )
    if trailer_at is None:
        manifest.problems.append("no trailer: the manifest is incomplete")
        body = lines[1:]
    else:
        body = lines[1:trailer_at]
        if trailer_at != len(lines) - 1:
            manifest.problems.append("lines follow the trailer")
    previous_ns = (
        decimal(lines[0].get("started_monotonic_ns"))
        if isinstance(lines[0], dict)
        else None
    )
    for offset, entry in enumerate(body, start=2):
        expected_n = offset - 1
        if not isinstance(entry, dict):
            manifest.problems.append(f"line {offset}: not an object")
            continue
        if entry.get("n") != expected_n:
            manifest.problems.append(
                f"line {offset}: n is {entry.get('n')!r}, expected {expected_n}"
            )
        op = entry.get("op")
        if op not in MAPPING:
            manifest.problems.append(f"line {offset}: unknown op {op!r}")
        else:
            manifest.operations[op] += 1
        mono = decimal(entry.get("monotonic_ns"))
        if mono is None or decimal(entry.get("realtime_ns")) is None:
            manifest.problems.append(
                f"line {offset}: monotonic_ns or realtime_ns is not decimal"
            )
        elif previous_ns is not None and mono < previous_ns:
            manifest.problems.append(f"line {offset}: monotonic_ns goes back")
        if mono is not None:
            previous_ns = mono
        if not isinstance(entry.get("target"), str):
            manifest.problems.append(f"line {offset}: target is not a string")
        key = check_identity(manifest, offset, op, entry)
        if op in MAPPING and isinstance(entry.get("n"), int):
            manifest.lines.append(Operation(entry["n"], op, key))
        result = entry.get("result")
        if not isinstance(result, str) or not result:
            manifest.problems.append(f"line {offset}: result is missing")
        elif result != "ok":
            manifest.not_ok += 1
    if trailer_at is not None:
        trailer = lines[trailer_at]
        if trailer.get("end") is not True:
            manifest.problems.append("trailer: end is not true")
        if trailer.get("operations") != len(body):
            manifest.problems.append(
                f"trailer: operations {trailer.get('operations')!r}, but {len(body)} lines"
            )
        by_op = trailer.get("by_op")
        if not isinstance(by_op, dict) or {k: v for k, v in by_op.items() if v} != dict(
            manifest.operations
        ):
            manifest.problems.append("trailer: by_op does not match the lines")
        finished = decimal(trailer.get("finished_monotonic_ns"))
        if finished is None:
            manifest.problems.append("trailer: finished_monotonic_ns is not decimal")
        elif previous_ns is not None and finished < previous_ns:
            manifest.problems.append(
                "trailer: finished_monotonic_ns is before the last operation"
            )
        started = (
            decimal(lines[0].get("started_monotonic_ns"))
            if isinstance(lines[0], dict)
            else None
        )
        if started is not None and finished is not None:
            manifest.window = (started, finished)
    return manifest


def check_identity(
    manifest: Manifest, offset: int, op: Any, entry: dict[str, Any]
) -> Key | None:
    """The operation's identity key (format 1.1), or None when it has none."""
    identity = entry.get("identity")
    if identity is None:
        return None
    fields = IDENTITY_FIELDS.get(op) if isinstance(op, str) else None
    if fields is None:
        manifest.problems.append(f"line {offset}: {op!r} has nothing to identify")
        return None
    if not isinstance(identity, dict) or set(identity) != set(fields):
        manifest.problems.append(
            f"line {offset}: identity must have exactly {sorted(fields)}"
        )
        return None
    for name, allowed in fields.items():
        value = identity[name]
        good = (
            isinstance(value, str) and bool(value)
            if allowed is str
            else isinstance(value, int)
            and not isinstance(value, bool)
            and value in allowed
        )
        if not good:
            manifest.problems.append(f"line {offset}: identity {name} is out of range")
            return None
    if not isinstance(entry.get("target"), str):
        return None
    return operation_key(op, identity, entry["target"])


def expected_events(manifest: Manifest) -> Counter[tuple[str, str]]:
    expected: Counter[tuple[str, str]] = Counter()
    for op, count in manifest.operations.items():
        for kind in MAPPING[op]:
            expected[kind] += count
    return expected


def event_kind(event: dict[str, Any]) -> tuple[str, str] | None:
    schema = event.get("schema")
    if schema == "agentforge.sensor.process_event":
        return schema, str(event.get("event_type"))
    if schema in ("agentforge.sensor.file_event", "agentforge.sensor.network_event"):
        return schema, str(event.get("operation"))
    return None  # lifecycle, health and loss records are not workload operations


def read_counted_losses(path: str | None) -> tuple[int, dict[str, int]]:
    if path is None:
        return 0, {}
    try:
        value = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise InputError(f"cannot read counted losses {path}: {error}") from error
    stages = value.get("stages") if isinstance(value, dict) else None
    if not isinstance(stages, dict) or not all(
        isinstance(count, int) and not isinstance(count, bool) and count >= 0
        for count in stages.values()
    ):
        raise InputError(
            f'{path}: expected {{"stages": {{name: non-negative integer}}}}'
        )
    return sum(stages.values()), dict(stages)


def reconcile(arguments: argparse.Namespace) -> tuple[int, dict[str, Any]]:
    manifests = [validate(path) for path in arguments.manifest]
    counted_total, stages = read_counted_losses(arguments.counted_losses)
    invalid: list[str] = []
    expected: dict[str, Counter[tuple[str, str]]] = {}
    for manifest in manifests:
        if not manifest.valid:
            invalid.append(f"{manifest.path}: " + "; ".join(manifest.problems))
            continue
        if manifest.not_ok:
            invalid.append(f"{manifest.path}: {manifest.not_ok} operation(s) not ok")
        if manifest.workload_id in expected:
            invalid.append(
                f"workload {manifest.workload_id} has more than one manifest"
            )
            continue
        expected[str(manifest.workload_id)] = expected_events(manifest)
    controls = set(arguments.control or [])
    for control in controls & set(expected):
        invalid.append(f"workload {control} is both a control and an in-scope manifest")
    lines = {str(m.workload_id): m.lines for m in manifests if m.valid}
    generators = {
        str(m.workload_id): (m.generator_pid, m.window)
        for m in manifests
        if m.valid and m.generator_pid is not None and m.window is not None
    }
    excluded: Counter[str] = Counter()
    received: dict[str, Counter[tuple[str, str]]] = {}
    events_of: dict[tuple[str, tuple[str, str]], list[tuple[int, int, int, Key]]] = {}
    unattributed = 0
    repeated_records = 0
    seen_records: set[tuple[Any, ...]] = set()
    order = 0
    for path in arguments.events:
        for event in read_json_lines(path):
            if not isinstance(event, dict):
                continue
            kind = event_kind(event)
            if kind is None:
                continue
            record = tuple(
                event.get(name)
                for name in ("collector_id", "boot_id", "stream_epoch", "sequence")
            )
            if all(part is not None for part in record):
                if record in seen_records:
                    repeated_records += 1
                    continue
                seen_records.add(record)
            workload = event.get("synthetic_workload_id")
            if workload is None:
                unattributed += 1
                continue
            if outside_window(generators.get(str(workload)), event):
                excluded[str(workload)] += 1
                continue
            received.setdefault(str(workload), Counter())[kind] += 1
            order += 1
            events_of.setdefault((str(workload), kind), []).append(
                (
                    decimal(event.get("monotonic_ns")) or 0,
                    decimal(event.get("sequence")) or 0,
                    order,
                    event_key(kind, event),
                )
            )
    if repeated_records:
        invalid.append(
            f"{repeated_records} record(s) repeated with the same collector, boot, "
            "stream epoch and sequence (counted once)"
        )
    shortfall = 0
    levels: set[str] = set()
    per_workload: dict[str, Any] = {}
    for workload in sorted(set(expected) | set(received) | controls):
        want = expected.get(workload, Counter())
        got = received.get(workload, Counter())
        kinds = {}
        for kind in sorted(set(want) | set(got)):
            name = f"{kind[0].rsplit('.', 1)[-1]}:{kind[1]}"
            entry: dict[str, Any] = {"expected": want[kind], "received": got[kind]}
            kinds[name] = entry
            operations = [
                line for line in lines.get(workload, []) if kind in MAPPING[line.op]
            ]
            if (
                workload in expected
                and operations
                and all(line.key is not None for line in operations)
            ):
                levels.add("event_level")
                matched = match_events(operations, events_of.get((workload, kind), []))
                entry.update(matched)
                entry["comparison"] = "event_level"
                hidden = matched["missing"] - max(0, want[kind] - got[kind])
                if hidden:
                    invalid.append(
                        f"workload {workload}: {hidden} {kind[1]} event(s) missing behind "
                        "duplicates or unexpected events: a compensating omission that a "
                        "count comparison would not show"
                    )
                for label in ("duplicate", "unexpected"):
                    if matched[label]:
                        invalid.append(
                            f"workload {workload}: {matched[label]} {label} {kind[1]} event(s)"
                        )
                shortfall += matched["missing"]
                continue
            if workload in expected and want[kind]:
                levels.add("count_level")
                entry["comparison"] = "count_level"
            if got[kind] > want[kind]:
                if workload in controls:
                    invalid.append(
                        f"control {workload}: {got[kind]} {kind[1]} event(s) received"
                    )
                elif workload in expected:
                    invalid.append(
                        f"workload {workload}: {got[kind]} {kind[1]} received, "
                        f"{want[kind]} expected"
                    )
            shortfall += max(0, want[kind] - got[kind])
        per_workload[workload] = {
            "role": "control"
            if workload in controls
            else "in_scope"
            if workload in expected
            else "no_manifest",
            "kinds": kinds,
            "excluded_generator_outside_window": excluded[workload],
        }
    if shortfall > counted_total:
        invalid.append(
            f"shortfall {shortfall} exceeds the counted losses {counted_total}: silent loss"
        )
    completeness = (
        "matched_by_identity"
        if levels == {"event_level"}
        else "not_established: some or all kinds compared by count only"
        if levels
        else "not_established: nothing expected"
    )
    if invalid:
        verdict, status = "invalid", EXIT_INVALID
    elif shortfall:
        verdict, status = "lossy", EXIT_LOSSY
    else:
        verdict, status = "loss_free", EXIT_OK
    report = {
        "tool": "ground-truth.py reconcile",
        "mapping_version": MAPPING_VERSION,
        "comparison": "mixed"
        if len(levels) > 1
        else (levels.pop() if levels else "none"),
        "identity_version": IDENTITY_VERSION,
        "event_level_completeness": completeness,
        "excluded_by_rule": sorted(EXCLUDED_BY_RULE),
        "verdict": verdict,
        "shortfall": shortfall,
        "counted_losses": {"total": counted_total, "stages": stages},
        "events_without_workload": unattributed,
        "workloads": per_workload,
        "problems": invalid,
    }
    return status, report


def outside_window(
    generator: tuple[int | None, tuple[int, int] | None] | None, event: dict[str, Any]
) -> bool:
    """The rule for the generator's own startup and teardown (format 1.1): an event of the
    generator's own process strictly before started_monotonic_ns or after finished_monotonic_ns.
    Decided from the header and the event's own process and time, never from a match."""
    if generator is None:
        return False
    pid, window = generator
    process = event.get("process")
    mono = decimal(event.get("monotonic_ns"))
    if (
        window is None
        or not isinstance(process, dict)
        or process.get("pid") != pid
        or mono is None
    ):
        return False
    return mono < window[0] or mono > window[1]


def match_events(
    operations: list[Operation], events: list[tuple[int, int, int, Key]]
) -> dict[str, Any]:
    """Pairs operations (in n order) with events of the same key (in monotonic order)."""
    by_key: dict[Key, list[int]] = {}
    for operation in sorted(operations, key=lambda line: line.n):
        by_key.setdefault(operation.key, []).append(operation.n)  # type: ignore[arg-type]
    arrived: Counter[Key] = Counter(key for *_, key in sorted(events))
    matched = missing = duplicate = unexpected = 0
    missing_ns: list[int] = []
    for key, numbers in by_key.items():
        pairs = min(len(numbers), arrived[key])
        matched += pairs
        missing += len(numbers) - pairs
        missing_ns.extend(numbers[pairs:])
        duplicate += max(0, arrived[key] - len(numbers))
    for key, count in arrived.items():
        if key not in by_key:
            unexpected += count
    return {
        "matched": matched,
        "missing": missing,
        "missing_operations": sorted(missing_ns)[:MISSING_LISTED],
        "duplicate": duplicate,
        "unexpected": unexpected,
    }


def write_report(report: dict[str, Any], path: str | None) -> None:
    text = json.dumps(report, indent=2, sort_keys=True) + "\n"
    if path is None:
        sys.stdout.write(text)
        return
    try:
        with open(path, "x", encoding="utf-8") as out:
            out.write(text)
    except FileExistsError as error:
        raise InputError(f"{path} exists; refusing to overwrite") from error
    except OSError as error:
        raise InputError(f"cannot write {path}: {error}") from error


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("validate")
    check.add_argument("--manifest", required=True)
    check.add_argument("--json-out")
    match = commands.add_parser("reconcile")
    match.add_argument("--manifest", action="append", required=True)
    match.add_argument("--events", action="append", required=True)
    match.add_argument("--counted-losses")
    match.add_argument("--control", action="append")
    match.add_argument("--json-out")
    try:
        arguments = parser.parse_args(argv)
    except SystemExit as error:
        return EXIT_USAGE if error.code else EXIT_OK
    try:
        if arguments.command == "validate":
            manifest = validate(arguments.manifest)
            report = {
                "tool": "ground-truth.py validate",
                "manifest": manifest.path,
                "workload_id": manifest.workload_id,
                "valid": manifest.valid,
                "operations": dict(sorted(manifest.operations.items())),
                "with_identity": sum(
                    1 for line in manifest.lines if line.key is not None
                ),
                "not_ok": manifest.not_ok,
                "problems": manifest.problems,
            }
            write_report(report, arguments.json_out)
            return EXIT_OK if manifest.valid else EXIT_INVALID
        status, report = reconcile(arguments)
        write_report(report, arguments.json_out)
        return status
    except InputError as error:
        print(f"ground-truth.py: {error}", file=sys.stderr)
        return EXIT_USAGE


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
