#!/usr/bin/env python3
"""SIGKILL of the real forge-ingestd at random points, on new vaults with synthetic data.

    kill_points.py --build-dir DIR --work-dir DIR --seed N [--vaults V] [--rounds R]
                   [--records N] [--out FILE] [--stop-file FILE]
                   [--self-test-rollback | --self-test-resend]

--build-dir is the native build directory (build/dev/native). --work-dir is an existing directory
outside every Git working tree; each vault is a new directory in it and is removed when it passed.

Every round starts the service on the vault of the round before and kills it, either while it starts
(recovery) or while a client sends batches over TLS. One stream goes on across the kills. What is
checked:

  1. After a kill, no verification says "fail". Before recovery "incomplete" is allowed.
  2. When the service names what it holds of a stream, that is at least everything it answered.
  3. No batch is refused.
  4. Every stream is closed against a service that is not killed: it names what it holds, which is
     at least everything answered, takes one more batch and ends cleanly on SIGTERM.
  5. At the end the vault verifies with "pass", with objects and custody, and holds exactly the
     batches its streams were closed with: none missing, none twice.
  6. After every kill, at every closing and at the end, the ledger is read as a file, without any
     program of the vault: every answered batch has its entry and its commit entry there, and the
     entry of a batch that was answered earlier is still at the same position with the same hash.

Checks 2, 4 and 5 rest on what the service says and on counts. They cannot tell a batch that
stayed from a batch that was lost and then sent again by the client, which goes on from the number
the service names. Check 6 can: an entry that is written again has another time, another session
and so another hash. It also decides the rounds in which the client learned nothing.

This shows what survives the kill of a process. It shows nothing about a loss of power, where
bytes that were written and not flushed are gone.

The test client reports "held_before" as null in two cases that it cannot tell apart: the service was
killed before its welcome, or the welcome names nothing held. A round with null, no answer and no
duplicate therefore decides nothing (it is counted as "undecided"); the claim of the stream stays, and
check 4 decides it. Null together with answers, on a stream with earlier answers, is a breach.

The two self-tests check the checks. The expected exit status of both is 1.
--self-test-rollback: once, after a round with answers, the vault, its anchors and its keys are put
back to their state from before that round, as if the answered batches had been lost without a trace.
--self-test-resend: the same, and then a client sends the lost batches again to a service that is not
killed, and nobody looks at its answers. The vault then holds the same numbers as before. In this
mode check 6 only collects what it finds, so that the run shows two things: checks 1 to 5 pass to the
end of the vault, and check 6 reports the breach.

One JSON line for each round, each closed stream, each vault and the run. Exit 1 at the first breach;
that vault stays for examination. Exit 2 when the stop file appeared; the run is then not complete.
POSIX only. It is not part of ctest: it takes minutes and kills processes it started.
"""
import argparse
import json
import pathlib
import random
import shutil
import subprocess
import sys
import tempfile
import time

ap = argparse.ArgumentParser()
ap.add_argument("--build-dir", required=True)
ap.add_argument("--work-dir", required=True)
ap.add_argument("--seed", type=int, required=True)
ap.add_argument("--vaults", type=int, default=8)
ap.add_argument("--rounds", type=int, default=25)
ap.add_argument("--records", type=int, default=5)
ap.add_argument("--out", default=None)
ap.add_argument("--stop-file", default=None)
ap.add_argument("--self-test-rollback", action="store_true")
ap.add_argument("--self-test-resend", action="store_true")
a = ap.parse_args()

B = pathlib.Path(a.build_dir).resolve()
WORK = pathlib.Path(a.work_dir).resolve()
FE = B / "forge-forensics/cli/forge-evidence"
SV = B / "forge-forensics/server/forge-ingestd"
CL = B / "forge-forensics/server/forge-ingest-test-client"
PKI = B / "forge-sensor/tls/forge-dev-pki"
for program in (FE, SV, CL, PKI):
    if not program.is_file():
        sys.exit(f"not built: {program}")
if not WORK.is_dir():
    sys.exit(f"no such directory: {WORK}")
STOP = pathlib.Path(a.stop_file) if a.stop_file else None
REPO = pathlib.Path(__file__).resolve().parent


def git(*words):
    done = subprocess.run(["git", "-C", str(REPO), *words], capture_output=True, text=True)
    return done.stdout.strip() if done.returncode == 0 else None


COMMIT, CHANGED = git("rev-parse", "HEAD"), git("status", "--porcelain")
rng = random.Random(a.seed)
out = open(a.out, "a") if a.out else sys.stdout


class Breach(Exception):
    pass


def note(**row):
    out.write(json.dumps(row, sort_keys=True) + "\n")
    out.flush()


def run(*command, ok=(0,)):
    done = subprocess.run([str(c) for c in command], capture_output=True, text=True, timeout=300)
    if done.returncode not in ok:
        raise Breach(f"{command[0]} {command[1]} exit {done.returncode}: {done.stderr[:400]}")
    return done


def verdicts(work, what="ledger"):
    done = run(FE, what, "verify", "--root", work / "vault", ok=(0, 3, 4))
    try:
        tenants = json.loads(done.stdout)["tenants"]
    except (ValueError, KeyError):
        raise Breach(f"{what} verify: no report, exit {done.returncode}: {done.stderr[:400]}")
    return [t.get("verdict") for t in tenants]


def start(work):
    port = work / "port"
    port.unlink(missing_ok=True)
    log = open(work / "service.txt", "a")
    began = time.monotonic()
    service = subprocess.Popen([str(SV), "--root", str(work / "vault"), "--tls-dir",
                                str(work / "pki"), "--port-file", str(port)],
                               stdout=log, stderr=log)
    return service, port, began


def wait_for_port(service, port, limit=60.0):
    end = time.monotonic() + limit
    while time.monotonic() < end:
        if port.exists() and port.stat().st_size:
            return port.read_text().strip()
        if service.poll() is not None:
            raise Breach(f"the service ended by itself with {service.returncode}")
        time.sleep(0.005)
    raise Breach("the service did not start")


def client(work, port, stream, batches, window):
    command = [CL, "--connect", f"127.0.0.1:{port}", "--tls-dir", work / "pki", "--collector", "col-1",
               "--epoch", stream["epoch"], "--batches", batches, "--records", a.records,
               "--window", window]
    if stream["nonce"]:
        command += ["--nonce", stream["nonce"]]
    return subprocess.Popen([str(c) for c in command], stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True)


def new_vault():
    work = pathlib.Path(tempfile.mkdtemp(prefix="kill.", dir=WORK))
    run(PKI, "--out", work / "pki", "--collector", "col-1")
    run(FE, "vault", "init", "--root", work / "vault", "--keystore", work / "keys", "--anchors",
        work / "anchors", "--accept-unsigned")
    run(FE, "enroll", "--root", work / "vault", "--tenant-new", "--collector", "col-1",
        "--certificate", work / "pki/collector-col-1.crt", "--reason", "a trial")
    return work


def ledger_batches(work):
    """The batches in the ledger, read as files. A line that the kill cut off may end the last file.
    Returns {(epoch, nonce, first, last): (position, entry hash, has a commit entry)} and what is
    wrong with the files themselves."""
    accepted, committed, wrong = {}, set(), []
    segments = sorted((work / "vault" / "tenants").glob("*/ledger/segment-*.jsonl"))
    for segment in segments:
        lines = segment.read_bytes().split(b"\n")
        for number, line in enumerate(lines):
            if not line:
                continue
            try:
                entry = json.loads(line)
                body = entry["body"]
                kind = body["entry_type"]
            except (ValueError, KeyError, TypeError):
                if segment is not segments[-1] or number != len(lines) - 1:
                    wrong.append(f"{segment.name} line {number + 1} cannot be read")
                continue
            if kind == "batch_accepted":
                key = (body["stream_epoch"], body["stream_nonce"], int(body["first_sequence"]),
                       int(body["last_sequence"]))
                if key in accepted:
                    wrong.append(f"the batch {key} is in the ledger twice")
                accepted[key] = (entry["position"], entry["entry_hash"], body["batch_id"])
            elif kind == "batch_commit":
                committed.add(body["batch_id"])
    return {key: (position, digest, batch in committed)
            for key, (position, digest, batch) in accepted.items()}, wrong


def examine(work, stream, known, found_late):
    """Check 6. `known` holds the entries of the batches that were answered, as first seen."""
    now, wrong = ledger_batches(work)
    for key, was in known.items():
        if now.get(key, (None, None, None))[:2] != was:
            wrong.append(f"the answered batch {key} was at {was}, now {now.get(key)}")
    if stream["nonce"] and stream["held"]:
        covered = 0
        for key in sorted(k for k in now if k[:2] == (str(stream["epoch"]), stream["nonce"])):
            if key[2] != covered + 1 or key[3] > stream["held"]:
                break
            if not now[key][2]:
                wrong.append(f"the answered batch {key} has no commit entry")
            covered = key[3]
            known.setdefault(key, now[key][:2])
        if covered < stream["held"]:
            wrong.append(f"the ledger has records 1 to {covered} of epoch {stream['epoch']} nonce "
                         f"{stream['nonce']}, answered were {stream['held']}")
    if wrong and not a.self_test_resend:
        raise Breach("the ledger as a file: " + "; ".join(wrong[:3]))
    found_late.update(wrong)


def close(work, stream, more, row):
    """Check 4. The service is started, is not killed, names what it holds of the stream, takes
    `more` batches and ends on SIGTERM. Returns the number of records the stream then holds."""
    service, port, _ = start(work)
    try:
        sender = client(work, wait_for_port(service, port), stream, more, 1)
        text, errors = sender.communicate(timeout=120)
        try:
            report = json.loads(text)
        except ValueError:
            raise Breach(f"closing: no report, exit {sender.returncode}: {errors[:300]}")
        # A stream that no client reached before is begun by this closing. Its number is kept, so
        # that check 6 follows its batches too.
        stream["nonce"] = report["stream_nonce"]
        before = int(report["held_before"] or 0)
        if before < stream["held"]:
            raise Breach(f"closing: it holds {before}, answered were {stream['held']}; "
                         f"epoch {stream['epoch']} nonce {stream['nonce']}")
        if (sender.returncode != 0 or int(report["accepted"]) != more or report["rejected"]
                or int(report["duplicate"]) or report["failure"]):
            raise Breach(f"closing: {text.strip()[:300]} {errors[:200]}")
        service.terminate()
        if service.wait(timeout=60) != 0:
            raise Breach(f"closing: the service ended with {service.returncode}")
    finally:
        if service.poll() is None:
            service.kill()
            service.wait()
    total["unanswered_but_held"] += (before - stream["held"]) // a.records
    total["streams"] += 1
    final = before + more * a.records
    note(kind="stream", seed=a.seed, epoch=stream["epoch"], nonce=report["stream_nonce"],
         answered_records=stream["held"], held_before=before, final_records=final, **row)
    return final


total = {"kills": 0, "while_starting": 0, "while_sending": 0, "not_connected": 0, "undecided": 0,
         "answered": 0, "unanswered_but_held": 0, "recovery_needed": 0, "streams": 0, "batches": 0}
began_all = time.time()
service = None
for index in range(a.vaults):
    work = new_vault()
    stream = {"epoch": 1, "nonce": None, "held": 0}
    closed_records, streams, start_time = 0, 0, 0.3
    rolled_back = not (a.self_test_rollback or a.self_test_resend)
    known, found_late = {}, set()
    try:
        for number in range(a.rounds):
            if STOP is not None and STOP.exists():
                total.update(kind="stopped", seed=a.seed, vault=index, round=number, commit=COMMIT,
                             uncommitted_changes=bool(CHANGED),
                             seconds=round(time.time() - began_all))
                note(**total)
                shutil.rmtree(work)
                sys.exit(2)
            if not rolled_back:
                for part in ("vault", "anchors", "keys"):
                    shutil.rmtree(work / f"before.{part}", ignore_errors=True)
                    shutil.copytree(work / part, work / f"before.{part}")
            service, port, began = start(work)
            starting = rng.random() < 0.25
            row = dict(kind="round", seed=a.seed, vault=index, round=number, epoch=stream["epoch"])
            decided = False
            if starting:
                wait = rng.uniform(0, start_time * 1.1)
                time.sleep(wait)
                service.kill()
                service.wait()
                row.update(phase="starting", wait_ms=round(wait * 1000, 1))
                total["while_starting"] += 1
            else:
                address = wait_for_port(service, port)
                start_time = time.monotonic() - began
                sender = client(work, address, stream, 400, rng.choice((1, 4, 16)))
                wait = rng.uniform(0, 1.2)
                time.sleep(wait)
                service.kill()
                service.wait()
                text, errors = sender.communicate(timeout=60)
                row.update(phase="sending", wait_ms=round(wait * 1000, 1),
                           client_exit=sender.returncode)
                total["while_sending"] += 1
                if not text.strip():
                    # The client never reached the service: no stream was begun.
                    row.update(client_said=errors.strip()[:160])
                    total["not_connected"] += 1
                else:
                    report = json.loads(text)
                    if report["rejected"]:
                        raise Breach(f"refused: {report['rejected']}")
                    answered = int(report["accepted"])
                    # The client made the number of a new stream itself. It is kept from here on,
                    # whatever came back, so that no stream of the vault goes unclosed.
                    stream["nonce"] = report["stream_nonce"]
                    if report["held_before"] is None and not answered and not int(report["duplicate"]):
                        row.update(undecided=True, failure=report["failure"])
                        total["undecided"] += 1
                    else:
                        before = int(report["held_before"] or 0)
                        if before < stream["held"]:
                            raise Breach(f"it holds {before}, answered were {stream['held']}; "
                                         f"report {text.strip()[:300]}")
                        total["unanswered_but_held"] += (before - stream["held"]) // a.records
                        stream["held"] = before + answered * a.records
                        total["answered"] += answered
                        decided = True
                        row.update(held_before=report["held_before"], answered=answered,
                                   duplicate=int(report["duplicate"]))
                    row.update(nonce=stream["nonce"])
            total["kills"] += 1
            examine(work, stream, known, found_late)
            # A verification that passes writes a custody record. Half of the kills go straight into
            # the next start, without anything in between.
            found = verdicts(work) if rng.random() < 0.5 else []
            row["verdicts"] = found
            if any(v not in ("pass", "incomplete") for v in found):
                raise Breach(f"verification after the kill: {found}")
            total["recovery_needed"] += "incomplete" in found
            if not rolled_back and decided and row["answered"]:
                for part in ("vault", "anchors", "keys"):
                    shutil.rmtree(work / part)
                    (work / f"before.{part}").rename(work / part)
                rolled_back = True
                row.update(self_test="the vault was put back to before this round")
                if a.self_test_resend:
                    again, port, _ = start(work)
                    sender = client(work, wait_for_port(again, port), stream, row["answered"], 1)
                    text, errors = sender.communicate(timeout=120)
                    again.terminate()
                    if (sender.returncode != 0 or again.wait(timeout=60) != 0
                            or int(json.loads(text)["accepted"]) != row["answered"]):
                        raise Breach(f"self-test: the batches could not be sent again: {errors[:200]}")
                    row.update(self_test="the vault was put back to before this round, and the "
                                         "answered batches were sent again unseen")
            note(**row)
            if decided and rng.random() < 0.1:
                # A new stream. The old one is closed first, so that its last answers are checked.
                final = close(work, stream, 1, dict(vault=index, after_round=number))
                examine(work, dict(stream, held=final), known, found_late)
                closed_records += final
                streams += 1
                stream = {"epoch": stream["epoch"] + 1, "nonce": None, "held": 0}
        final = close(work, stream, 5, dict(vault=index, after_round=a.rounds))
        examine(work, dict(stream, held=final), known, found_late)
        closed_records += final
        streams += 1
        ledger, custody = verdicts(work), verdicts(work, "custody")
        if set(ledger) != {"pass"} or set(custody) != {"pass"}:
            raise Breach(f"at the end: {ledger} {custody}")
        evidence = json.loads(run(FE, "vault", "status", "--root", work / "vault").stdout)[
            "tenants"][0]["evidence"]
        expected = dict(batches=str(closed_records // a.records), records=str(closed_records),
                        streams=str(streams), conflicts="0", open_gaps="0")
        if any(evidence.get(name) != value for name, value in expected.items()):
            raise Breach(f"the vault holds {evidence}, its streams were closed with {expected}")
        examine(work, dict(stream, held=final), known, found_late)
        if len(known) != closed_records // a.records:
            raise Breach(f"{len(known)} batches were followed in the ledger, the streams were "
                         f"closed with {closed_records // a.records}")
        if found_late:
            raise Breach("checks 1 to 5 passed to the end of the vault; the ledger as a file showed: "
                         + "; ".join(sorted(found_late)[:3]))
        total["batches"] += closed_records // a.records
        note(kind="vault", seed=a.seed, vault=index, evidence=evidence)
    except (Breach, subprocess.TimeoutExpired, ValueError, KeyError) as breach:
        note(kind="breach", seed=a.seed, vault=index, what=repr(breach), kept=str(work),
             commit=COMMIT)
        print("BREACH", repr(breach), "kept", work, file=sys.stderr)
        if service is not None and service.poll() is None:
            service.kill()
        sys.exit(1)
    shutil.rmtree(work)
total.update(kind="run", seed=a.seed, vaults=a.vaults, rounds=a.rounds, records=a.records,
             commit=COMMIT, uncommitted_changes=bool(CHANGED),
             seconds=round(time.time() - began_all))
note(**total)
