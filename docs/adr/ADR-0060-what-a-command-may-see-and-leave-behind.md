# ADR-0060: What a command may see and leave behind

| Field | Value |
|---|---|
| Status | Proposed (Phase 4B). It describes the third slice of 4B |
| Date | 2026-12-30 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 4B Claude Code session |
| Finalize in | The review of the pull request of the third slice |
| Related | [Prompt 04b](../../prompts/04b-forgeterminal-execution.md) (4B-F02, F03, F05, F10, F11, F15); [ADR-0051](ADR-0051-runtime-rpc-and-module-layout.md); [ADR-0054](ADR-0054-supervised-execution.md); [runtime state machines, section 6](../architecture/runtime-state-machines.md); [runtime operations](../operations/runtime-operations.md); [threat model, section 6.6](../security/threat-model.md) |

## Context

The first slice of 4B starts a program, keeps its limits and stores its output. It does not yet say what the program may be given, it stores the output as it came, and it records little about the end. A shell could be started like any other program, so a permission for "a program" was in fact one for any script.

Whoever allows a run has to know what it covers. So everything that decides what runs belongs to the decision, and nothing may be added after it.

## Decision

### 1. Everything that is started is in the hash of the run

The specification of a run gets four optional members: the mode, the shell, the script, and the input by its SHA-256 and length. A run without them keeps the hash that it had before. The mode `argv` is never written into the canonical form, so there is one form for each run. Whoever approves a run sees the whole script. Of the input they see the hash and the length only.

### 2. A shell needs a mark of its own

- In the mode `shell` a script goes to a shell that the backend offers, by default `/bin/sh` and `/bin/bash`. The decision has to carry the mark `shell_allowed`. This holds for a resumed run too.
- In the mode `argv` a known shell is refused. The worker compares the file that it has found with the shells of the machine, so neither a link nor another path helps. A shell that the backend offers counts too, wherever it lies. The list of known shells is longer than the list of offered ones.
- `busybox` and `toybox` count as shells under each of their names, since they are one file. On a system where every tool is such a link, everything is refused in the mode `argv`.

### 3. Variables

The environment starts empty and gets `PATH`, `HOME`, `LANG` and `TMPDIR`. A run may set others, and may replace `PATH`, `LANG` and `TMPDIR`. Refused are `HOME`, `XDG_CONFIG_HOME`, everything that begins with `GIT_`, `LD_` or `DYLD_`, the variables that make a shell run something at its start, and `GCONV_PATH`, from which the C library of Linux loads code. The broker refuses them when a run is made or resumed, and the worker does so again.

Other programs have variables of their own that make them load or run something, such as `NODE_OPTIONS`, `PYTHONPATH`, `PERL5OPT`, `SSH_ASKPASS` and `PAGER`. No list of them would be complete, so they are not refused. They are in the hash, and whoever approves a run sees them.

### 4. Input

A run can be given up to 1 MiB for its standard input. The broker keeps the bytes in a table of their own and only for as long as the run can get another attempt. It deletes them in the transaction that makes one impossible: when the run succeeds, when the removal of its workspace begins or the workspace fails, and when the permission for its directory is taken back. If the bytes are missing, the run ends without a start. The worker compares them with the hash, and the supervisor hands them over through a pipe. They are in no file of the worker, no event, no log and no error. **The input is no place for secrets** before the secret broker of Phase 4C.

The hash and the length of the input are part of the run, so everybody who may see the run has them. A short input can be found from them by trying.

### 5. Secrets are taken out of the output before it is stored

The supervisor replaces registered values, private keys in PEM form and the formats below by `[redacted]`. This happens before the first byte is written, so neither the stored output nor its reader ever has a secret that is recognized. It does not depend on how the output was cut into parts. A run cannot switch it off. The number of replacements is recorded for each output.

| Issuer | Recognized by its beginning |
|---|---|
| AWS | Access key IDs: `AKIA`, `ASIA`. **The secret access key has no fixed beginning and stays** |
| Google | API keys: `AIza` |
| GitHub | `ghp_`, `gho_`, `ghu_`, `ghr_`, `ghs_` in its [old and its new form](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/about-authentication-to-github), and fine-grained tokens |
| Anthropic | API keys |
| Slack | `xoxa-`, `xoxb-`, `xoxp-`, `xoxr-`, `xoxs-` |

The digest of an output is shown only to those who may read the output. A part can be a few bytes long, and whoever knows its digest and its length can find its content by trying. Everybody else who may see the run sees that there is output, and how much. The published events keep the digest, since evidence is compared with it later. They are C3 for that reason.

**No redaction finds every secret.** One that is encoded, broken up or of an unknown format stays. So the output is still shown in `dev` and `test` only, and it needs a permission of its own.

### 6. What is recorded about the end and the start

- **The end** has the CPU time, the largest memory of one process, whether a core of the program itself was dumped, the time, and for each output how much was produced, kept and redacted. It says if something still held an output open or if a descendant may be left that nobody can see, and the cleanup report repeats that. If the record of the end has details that cannot be, they are left out, and the report says that something may be left. What is not known is null.
- **The start** names the program, its SHA-256 and that of a script. A program of the workspace is named by its path there. Such a path may belong to a customer, so the event is C3.

The hash is taken just before the start. It says which file was found and does not prove what ran: with the same user, a program could replace the file in between. The hash of an unchanged file is remembered by its number, size and times.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Allow a shell and check the script | No check of a script says what it does |
| Recognize a shell by its name | A link or a copy of the path would get around it |
| Keep the input in the specification | It may hold content that whoever approves should not see, and it would stay with the run for good |
| Redact when the output is read | The secret would be on the disk, in the artifact and in every copy |
| Leave out what the system does not say | A missing value would look like a zero |

## Consequences

**Positive**

- A decision covers exactly what runs, and one about a program is never one about a known shell.
- A secret that is recognized is never stored.
- The record of a run can be compared with what a sensor sees later: program, hash and times.

**Negative and risks**

- A copy of a shell under another name, a script of the workspace that starts one, and other interpreters (`python`, `node`, `env`) are not recognized. Their arguments and their input are in the hash of the run. The content of a file in the workspace is not.
- A program can set any variable for the programs that it starts itself. Only the isolation of Phase 4C changes that.
- An installation that a program starts by itself is neither seen nor stopped. An installation as the command of a run needs a decision about exactly that command. FR-TRM-004 stays partial until 4C, 5A and 6B.
- If a program crashes, the system may write its memory to a file or hand it to a crash handler of the system (a core dump), depending on the settings of the machine. Secrets and the input can be in it. The record says so only for the program itself, not for programs that it started. The runtime does not prevent a dump, does not redact it, and does not look for it outside the workspace. If it lies in the workspace, it can be read like any other file there, without the permission to read the output. This has to be settled before anything but synthetic work is allowed.
- The hash of a script is shown to everybody who may see the run. A short script can be found from it by trying.
- Where nobody sees a process that has left the group, as on macOS, every cleanup report says that one may be left. The record of the end cannot take that back, since a program with the same user could have written it.
- The CPU time and the memory include the start by the runtime. For very small programs they say little.

## Follow-ups

- Before staging and before anything but synthetic work is allowed, whichever comes first: prevent core dumps, also those of programs that a program starts.
- Phase 4C: secrets from a broker, whose values are then registered for the redaction.
- Phase 5A and 6B: rules for installations.

## Owner decisions pending

None.
