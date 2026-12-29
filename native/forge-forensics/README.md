# forge-forensics

The development evidence vault of ForgeForensics (Phase 2B, [prompt 02b](../../prompts/02b-ingestion-vault-custody.md)). It takes batches of evidence from enrolled collectors, checks them, stores them durably before it answers, records what happened in append-only signed logs, and gives evidence out again only for a registered case and with a custody record. The design is [ADR-0040](../../docs/adr/ADR-0040-development-evidence-vault.md).

**Status:** implemented for development, [accepted for development only](../../docs/planning/current.md#accepted-for-development-only), and not for real evidence. The offline verifier belongs to Phase 2C, which is not accepted. What was tested, where, and what was not is in the [evidence record of Phase 2B](../../docs/evidence/phase-2b/README.md). Section 15 of the ADR lists where the code does not follow the design yet. The timeline, the graph and the offline verifier belong to Phase 2C.

## What this vault guarantees

> A directory tree on one host, written by one operating system account, for synthetic and development data. It makes alteration **detectable** against an independent copy of a checkpoint. It cannot **prevent** alteration: anyone with the same account, or an administrator, can change files, keys and anchors together. Its anchors are local files and are not independent. Its actor is unauthenticated. There is no write-once storage.

Production guarantees come from Phase 9B: a separate evidence account, write-once storage, managed keys and separate identities.

- A durable answer means that the original bytes, the envelopes, the ledger and the custody record were flushed first. The tests end processes at every step and model a loss of power in memory. **They do not show what a real loss of power does to a real disk.**
- After an error `flush_failed`, restart the machine before you open the vault again. The system may still show bytes from memory that never reached the disk (ADR-0040, section 6, addition 12).
- Nothing is ever deleted by itself, whatever the retention policy or the free space. A full vault refuses new batches.

## Try it

Everything below is synthetic. The three directories of a vault are absolute, new, apart from each other, and outside every Git working tree.

```bash
cmake --preset dev
cmake --build --preset dev --parallel 1 --target forge_evidence forge_ingestd forge_ingest_test_client forge_dev_pki
B=build/dev/native; V="$(mktemp -d)"
FE=$B/forge-forensics/cli/forge-evidence

# 1. A vault, a throwaway PKI, and five signed batches of a synthetic collector.
$FE vault init --root "$V/vault" --keystore "$V/keys" --anchors "$V/anchors" --accept-unsigned
$B/forge-sensor/tls/forge-dev-pki --out "$V/pki" --collector col-1
$B/forge-forensics/server/forge-ingest-test-client --signed-files "$V/signed" --collector col-1 --batches 5

# 2. Enroll the collector for a new tenant. The key is in the report of the step before.
$FE enroll --root "$V/vault" --tenant-new --collector col-1 \
  --certificate "$V/pki/collector-col-1.crt" --signing-key <public_key> --reason "a trial"

# 3. Store the signed batches, then verify everything.
$FE ingest --root "$V/vault" --collector col-1 --file "$V/signed/batch-1.jsonl"
$FE ledger verify --root "$V/vault"

# 4. The same over the network: unsigned batches of transport 1.0, TLS 1.3 on 127.0.0.1.
$B/forge-forensics/server/forge-ingestd --root "$V/vault" --tls-dir "$V/pki" --listen 127.0.0.1:47100 &
$B/forge-forensics/server/forge-ingest-test-client --connect 127.0.0.1:47100 --tls-dir "$V/pki" \
  --collector col-1 --epoch 2

# 5. A case, a question about it, and a bundle of it.
$FE case create --root "$V/vault" --tenant <tenant_id> --source col-1 \
  --purpose incident_investigation --reason "a trial"
$FE query --root "$V/vault" --tenant <tenant_id> --case <case_id> --operation evidence.list
$FE export --root "$V/vault" --tenant <tenant_id> --case <case_id> --output "$V/bundle" --reason "a trial"
```

`forge-evidence --help` lists every command. Each prints one JSON object. Exit status: 0 done, 1 a release did not finish, 2 usage, 3 refused or not verified, 4 the vault cannot serve now, 5 internal error. `vault status`, `ledger verify` and `custody verify` repair nothing; every other command first finishes what a crash left.

## What an export bundle shows

`forge-evidence export` writes a redacted bundle, or a full one with `--mode full`. Its defaults are approved for controlled development only, not for production.

- **"Redacted" speaks of the evidence records alone.** The custody records in a bundle, redacted or full, are as they were written: they name the people and services that acted, and the reasons in the words that were given. A bundle of a whole case holds every custody record of the case. The manifest says so in `not_redacted`, together with its own actor, purpose, reason and approval, and `forge-evidence export` warns of it at every export. Read them before you pass a bundle on. Removing these names is required before any use other than development with synthetic data.
- **The identifiers that the proofs need stay**, among them those of the source and the collector.
- **`export-manifest.json` names what is left out.** In a full bundle, `withheld` lists each batch whose original is not there, with the reason: `partly_outside_export` when the batch also holds records outside the case, `original_disposed` when the original was disposed of. A redacted bundle never holds an original, so its list is empty.
- The bundle shows how many other ledger entries exist, and nothing of what they say.
- **Do not export a case of a converted personal workspace yet.** The vault cannot recognize one ([ADR-0048](../../docs/adr/ADR-0048-personal-workspaces.md)).

## A vault that stays open: `forge-accessd`

`forge-evidence access` opens the vault for one request and reads every log of the tenant first, so its time grows with the vault. `forge-accessd` reads them once and stays. It was built after the review of the vault and has a review of its own (ADR-0040, section 12.7). It is for development with made-up data, like the vault.

```bash
mkdir -m 700 "$V/run"
$B/forge-forensics/access-service/forge-accessd serve --root "$V/vault" --socket "$V/run/access.sock" &
$B/forge-forensics/access-service/forge-accessd status --socket "$V/run/access.sock"   # verifying, then ready
$B/forge-forensics/access-service/forge-accessd call --socket "$V/run/access.sock" < request.json
```

- **Local only.** A Unix domain socket with mode 0600 in a directory with mode 0700. There is no network port. The operating system says which user calls, and only one user is served.
- **The eight operations of the access contract, and nothing else.** The five that read (`evidence.list`, `evidence.get`, `custody.history`, `case_scope.get`, `case_scope.confirm_sources`), and `case_scope.register`, `custody.record_access` and `custody.record_outcome`, with the same checks, lock, order of records and time limit. `--reads-only` turns the last three off. A scope may be narrowed or revoked while a hold is in force, as through the command; the hold keeps protecting all its evidence. The process never ingests, deletes, disposes of or exports anything and changes no hold, retention rule or key.
- **It records every read itself.** The attempt is appended and flushed before a byte of the answer leaves, the outcome after, both under the tenant's lock, as the command does. No read waits for another program. A request is taken once, also when it was refused without a record. An attempt that a killed program left open is closed as not known after 30 seconds.
- **Verified first.** Every tenant is verified in full before anything is served: recovery, every log entry, every stored object. Until then `status` says `verifying` and a call is refused with `lock_timeout`. Every 24 hours each tenant is verified in full again, in small steps between the calls. `status` gives the time of the last full verification: an answer was checked for that answer, and everything else at that time.
- **It notices changes.** It reads what other programs appended and holds the log files against what it verified: about once a second, before each call, twice under the lock of the reading, and once more when the response is ready, just before it leaves. If verified content was replaced, a file is shorter or a segment is gone, nothing is released and the tenant is refused with `vault_unverified` until the process is started again, which verifies it in full. New batches that the ingestion service stores are not such a change, at whatever moment they come. An evidence file that a call reads and that is not what the ledger names closes the tenant in the same way. One that is missing or cannot be read closes it until a full verification has passed.
- **`--call-times`** writes one event for each call with the microseconds of each step. Names and durations only.
- **`call` takes the place of `forge-evidence access`**: the same request on standard input, the same document on standard output, the same exit codes. 2 also means that nothing listens on the socket; 1 means that the reply did not arrive whole, and then nothing is passed on.
- **Time limit** 6 seconds unless `--time-limit-seconds` gives another from 1 to 30. It counts from the receipt of the request, and every wait is inside it.
- **In this version** the caller must be the user the process runs as. Running the vault under a user of its own is not built yet.
- **Not covered:** someone with administrator rights, or the process's own user, changing the running program, its memory, its clock or the system under it. The checks are made by the program and are worth what the program is worth (ADR-0040, section 12.7, "What is not covered").

## What is where

| Part | Contents |
|---|---|
| `include/`, `src/` | `agentforge::forge_forensics`, the vault itself. It reaches the disk only through `VaultFileSystem`, and has no operating-system header and no socket |
| `posix/` | `agentforge::forge_forensics_posix`, that interface on macOS and Linux: exclusive creation, no symbolic links, full flush, advisory locks |
| `server/` | `agentforge::forge_ingestion` and the programs `forge-ingestd` (sessions over transport 1.0, one writer for the vault) and `forge-ingest-test-client` (synthetic collector, also writes signed batch files) |
| `cli/` | `forge-evidence` |
| `access-service/` | `forge-accessd`: a vault process that stays open and answers signed access requests for reads over a local socket (below). The socket itself is `posix/src/local_socket.cpp` |
| `tooling/` | What the programs share: arguments, and opening a vault with recovery |
| `testing/` | A file system in memory that knows which bytes a flush made durable. Linked only by tests |
| `fuzz/`, `bench/` | The fuzz harness of the batch readers with its seeds; `forge-vault-bench` |

A vault on disk:

```text
<root>/VAULT_FORMAT              agentforge-dev-vault/1, written last: without it the vault is not complete
<root>/config/vault.json         written once; its hash is in the first registry event
<root>/registry/                 signed log: enrollments, public keys, policies, recoveries
<root>/policies/                 policy documents, named by their hash
<root>/recovery/                 ends of logs without a tenant that recovery moved
<root>/_unattributed/rejections/ refusals that no tenant could be assigned to
<root>/tenants/<tenant>/ledger/      what was accepted, noticed, checkpointed and disposed of
<root>/tenants/<tenant>/custody/     signed log: who did what with it
<root>/tenants/<tenant>/rejections/  what was refused, and why
<root>/tenants/<tenant>/objects/     acquired/ (batches exactly as received), derived/ (envelopes)
<root>/tenants/<tenant>/quarantine/  copies of refused batches that contradict held evidence
<root>/tenants/<tenant>/recovery/    bytes that recovery moved
<keystore>/                      the vault's private keys. Mode 0700, checked at every start
<anchors>/<tenant>/              signed checkpoints with their receipts
```

## Rules worth knowing before you change something

- **The order of a batch** is acquired object, derived object, ledger group, custody record, answer, with a flush after each. No other path sends a durable answer.
- **No function opens an existing file for writing**, except to append to a log and to shorten a damaged end during recovery. A test records every open mode.
- **The tenant comes from the enrollment** of the certificate or the signing key, never from the batch. A batch that names a tenant is refused.
- **A failed append or flush blocks the tenant** until a new process has recovered it. A failed flush is never repeated and trusted.
- **Every answer that gives out evidence has a custody record first.** If the record cannot be written, nothing is given out.
- **A signed access request has a time limit**, 30 seconds unless `access --time-limit-seconds` gives another from 1 to 30. It counts from the receipt of the request, which is read before the vault is opened, and includes the opening and the wait for every lock, the registry's too. At the limit nothing is released and the answer is a refusal. A call that never gets its lock, or whose limit is reached while the vault is opened, is refused with `lock_timeout` and leaves no custody record; the owner accepted that for development only, and it must be resolved before production (ADR-0040, section 13; DC-EVD-018).
- **An original that was disposed of is not erased evidence.** Its envelopes, ledger entries and custody records stay.
- **A vault is for development data only.** No command opens a vault whose configuration names another data class, so nothing can be exported from one. The program cannot recognize real evidence that somebody puts into a development vault.
- `forge-ingestd` answers only in the published meaning of transport 1.0. A batch it refuses for a reason that 1.0 cannot say stays with the collector and holds up its stream (ADR-0040, section 14).

## Test

```bash
ctest --preset dev -R 'Forensics|Ingest'            # everything of this component
ctest --preset dev -L '^crash-matrix$'              # the crash matrix alone
```

The crash matrix stops the vault at every single file operation of a scenario, starts it again and sends everything again: in a model of the file system that also knows a loss of power, and with real processes and files (`posix/tests/`). It takes several minutes of processor time in a debug build.

The kill test is not part of `ctest`. It ends the real `forge-ingestd` with SIGKILL at seeded random points, while it starts or while a client sends, and follows every answered batch in the ledger file. It takes about seven minutes for one seed in a debug build, and it kills the processes it started. It shows what survives the kill of a process, not a loss of power. The work directory must exist and be outside every Git working tree:

```bash
python3 -I native/forge-forensics/tests/kill/kill_points.py --build-dir build/dev/native \
  --work-dir "$HOME/vault-kill" --seed 1 --out kill.jsonl
```

The seeds of the fuzz harness are written by a program and checked by a test. After an intended change of the batch formats:

```bash
build/dev/native/forge-forensics/fuzz/forge_forensics_fuzz_corpus --write native/forge-forensics/fuzz/corpus/batch
```

Measure on this machine's disk (bench preset, Release). The directory must be new, on the disk in question, and have a few gigabytes free for large runs. The program removes what it wrote:

```bash
cmake --preset bench && cmake --build --preset bench --parallel 1 --target forge_vault_bench
build/bench/native/forge-forensics/bench/forge-vault-bench --directory "$HOME/vault-bench" --batches 100
```
