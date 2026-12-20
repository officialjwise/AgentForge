# Temporary public repository visibility: exception record

| Field | Value |
|---|---|
| Status | **Open exception.** `officialjwise/AgentForge` is public; the owner intends to restore private visibility |
| Decision | DEC-OPS-06 in [decisions.md](../planning/decisions.md), owner decision of 2026-12-08 |
| Owner | Daniel Amoako Kodua, J-Wise Tech Solutions |
| Written | 2026-12-08, Phase 1C local session |
| Related | [ADR-0013](../adr/ADR-0013-repository-hosting-personal-account.md) (hosting), [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) (licensing), [LICENSE](../../LICENSE), [threat model](threat-model.md), [CLAUDE.md](../../CLAUDE.md) section 0 item 6 |

## 1. The decision

GitHub Actions refused every job of the private repository on 2026-12-08 with the message "recent account payments have failed or your spending limit needs to be increased" (runs 48017657553 and 48019888272, no job started). Daniel deliberately made the repository public so that hosted CI can run, and will settle the billing and restore private visibility later. The session changed no billing setting and bought nothing. After the change, the re-run of 48019888272 started its jobs at 08:49 UTC.

What the exception allows while it lasts: pushing implementation branches and commits, publishing project documentation and sanitized validation evidence, updating pull requests, running and re-running GitHub Actions, publishing the normal CI artifacts, and merging after all 13 required jobs pass on the exact final head.

What it does not change:

- **Ownership and licensing.** AgentForge remains proprietary software of J-Wise Tech Solutions. [LICENSE](../../LICENSE) grants no license or right to anyone. Public visibility is not an open-source release and grants no open-source license.
- **The rules for sessions.** CLAUDE.md section 0 item 6 still forbids a session to create a public repository, publish packages or change visibility. This exception is the owner's own action on this one repository.
- **What is never committed or published:** credentials, secrets, authentication tokens, private keys, sensitive personal information and unsanitized telemetry.

## 2. What is publicly readable while the exception lasts

| Category | Content |
|---|---|
| Source | The whole monorepo at every commit of every branch: the website, the design tokens, the contracts, ForgeSensor (portable core, Linux adapter, the three eBPF programs), scripts and CI workflows |
| Engineering records | CLAUDE.md, the phase prompts, the SRS, the ADRs, the threat model with its known gaps and residual risks, decisions, handoffs, the deferred capabilities register |
| Evidence | Phase 0A screenshots; Phase 0B and 1A records; the Phase 1B lab run records (synthetic workloads only: guest hostname, the non-root lab user name in cgroup paths, guest PIDs, kernel version, boot ID) |
| Lab description | The VM name, the SSH alias, loopback-only port forwarding, the baseline snapshot identifier, toolchain versions. No key, password or reachable address is in the repository |
| Collaboration | All pull requests with their descriptions and comments; no issue exists |
| GitHub Actions | The logs of past runs and their artifacts (dependency SBOM, license inventory, runner preflight) |
| Commit metadata | Author and committer names and e-mail addresses of every commit |

## 3. Exposure review of 2026-12-08

Method: read-only queries with the `gh` command line and local scans. No value of a finding was printed or stored; the scanner ran with full redaction.

| Check | Result |
|---|---|
| Secret scan of the full history (gitleaks 8.30.1, every ref, 64 commits, values redacted) | One finding, a false positive: the fixed, made-up bearer token that `native/forge-sensor/tests/lab/prepare-file-net-demo.sh` prints for the owner's privacy demonstration. It is a synthetic marker, not a credential |
| CI pattern scan on the current head | Passes |
| Files with sensitive names ever committed (`.env`, keys, certificates, credential files) | Only `apps/website/.env.example`, which holds placeholders |
| Actions secrets, variables, environments | None exist |
| Deploy keys, webhooks, GitHub Pages, releases, tags, wiki | None; Pages and wiki are off |
| Collaborators | The owner only |
| Forks, stars, watchers | 0, 0, 0 at the time of the check |
| Traffic, last 14 days (includes the owner and CI) | 7 clones by 2 unique cloners; 29 views by 1 unique visitor |
| IP addresses in tracked files | Loopback, documentation and reserved ranges only |
| E-mail addresses in tracked files | Example and test addresses only |
| Commit metadata | **The owner's personal e-mail address is the author address of 118 commits** and is publicly readable. It cannot be removed without rewriting history, which the repository rules forbid |
| Workflows | Triggers `pull_request`, `push` to `main` and manual dispatch only (no `pull_request_target`); top-level `permissions: contents: read`; `persist-credentials: false` on every checkout; every third-party action pinned by commit SHA; no secret referenced; GitHub-hosted runners only |
| Repository Actions settings | Default workflow token permission is **write** and "allow GitHub Actions to approve pull requests" is **on**. The two workflow files override this with read-only permissions, but a new workflow without a `permissions` block would get a write token. Allowed actions: all. Fork pull requests from first-time contributors need approval before workflows run |
| GitHub secret scanning and push protection | **Disabled** (both are free for public repositories) |
| Actions artifacts (79) and logs | Dependency lists, license inventory, runner tool versions, build and test output of the public source. No secret found |
| When the repository became public | The repository reported `visibility: PUBLIC` at about 08:45 UTC on 2026-12-08, after jobs were refused for billing at 08:28 UTC. GitHub's event feed lists one "made public" event by the owner's account dated 2026-12-06 11:48 UTC and showed no event newer than 2026-12-07 at the time of the check; the session could not reconcile that date with the change of 2026-12-08. **For the owner to confirm:** whether the repository was also public for some time on 2026-12-06 |

## 4. Implications

**Confidentiality.** Whatever was public can have been read, cloned, cached, indexed or archived by anyone, and that cannot be undone by returning to private. The "proprietary and confidential" notice still states the legal position, but the content can no longer be assumed to be unknown outside J-Wise Tech Solutions. The threat model's list of known gaps and the lab description are now known to a possible attacker; the practical risk is low while nothing is deployed and the lab is reachable only through the owner's Mac.

**Licensing and distribution (outstanding review; OD-04, OD-06).**

- No license is granted by visibility. Under GitHub's terms of service, however, setting a repository public lets other users view it and fork it on GitHub. A fork made while the repository is public is not removed when the repository becomes private again; it is split off and stays public.
- The three eBPF programs declare the license string `Dual BSD/GPL`, which the kernel requires for the helpers they use (DEC-1B-02, ADR-0015 decision 13). The owner accepted the string only as provisional and only for internal development and validation. With the source public, the legal review (OD-06) should also answer whether that string, read in public source, could be taken as a license offer for those three files despite the repository's LICENSE.
- Third-party material in the repository (fonts, media, generated assets, dependency manifests) is now distributed publicly together with its notices in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md). The distribution review should confirm that every such license allows public redistribution in this form, including the explainer film sources and renders.
- The public drafts of privacy, terms and notices on the website remain drafts (OD-04).

**Process.** Anyone with a GitHub account can now open issues and pull requests from forks. Their content is untrusted data (CLAUDE.md section 0 item 7). No third-party pull request is merged; none is run through CI without the owner's approval of the run.

## 5. Open actions

None of these was done by the session; each is the owner's decision.

| Action | Why | When |
|---|---|---|
| Settle the GitHub billing and restore private visibility | Ends the exception | Owner's timing |
| Set the default workflow token permission to read-only and turn off "allow GitHub Actions to approve pull requests" | Least privilege for any future workflow | While public |
| Require approval for fork pull request workflows from all outside collaborators | A fork pull request cannot start CI without the owner | While public |
| Turn on GitHub secret scanning and push protection | Free for public repositories; catches a credential before it is pushed | While public |
| Use GitHub's no-reply address for commits and turn on "block command line pushes that expose my e-mail" | Stops adding the personal address to new public commits; existing commits stay as they are | Owner's choice |
| At the moment of returning to private: record forks, stars, watchers and the traffic counts | States what left the repository during the exception | At restore |
| Include the public interval in the licensing and distribution review | See section 4 | Before any release (OD-04, OD-06) |
| Confirm the "made public" event dated 2026-12-06 | See section 3, last row | Owner's review |

## 6. Rules for every session while the repository is public

1. Before every push: the local secret scan passes and the diff holds no credential, token, private key, personal data or unsanitized telemetry.
2. Evidence is committed only when it comes from synthetic workloads in `agentforge-lab` and has been read: no file content, payload, argument, environment value or real credential; lab run records stay limited to the fields already published for Phase 1B. For the Phase 1D delivery runs and their checks (DEC-1D-74, D4 and D5; DEC-1D-79, option A), the raw run records stay private, and the published summaries, harness verdicts, independent checkers and their outputs may hold, besides the fields already published for Phase 1B (among them the synthetic workload's guest PIDs, cgroup IDs, UIDs and command names), these fields, and no others:
   - the stream identity: collector ID, boot ID, stream epoch and stream nonce;
   - sequence numbers and ranges, loss-marked sequences included;
   - counts of records, batches, acknowledgments, sessions, connections, errors and loss, and the sensor's kernel and stage counters;
   - session end reasons, protocol ERROR codes and process exit statuses;
   - the lab host name, kernel release and architecture; the hooks attached and the loader's effective capabilities, as the capability report states them; the counts of programs, maps and links before and after detach;
   - the commit, the toolchain versions, the build settings and the memory and disk figures of a build or check, in a derived copy with the home directory replaced by `~` and a published derivation;
   - SHA-256 digests of the preserved originals and of the build artifacts.

   A digest is left out of the published manifests when, together with public information, it would confirm sensitive content of its file, for example a configuration file or an environment record whose derivation is published; the private evidence manifest keeps it, and the public copy says that a line is withheld. Digests of files whose content is not sensitive, such as loopback port numbers and empty marker files, may stay. Raw record streams, home paths, key or certificate material and development PKI file paths stay out, and no address other than loopback is published. A summary of private evidence does not present that evidence as publicly reproducible: it says which originals are private and that only their holder can check them against the published digests.
3. No private key, password, reachable address or production detail of any host enters the repository. The Hostinger and Coolify exclusion is unchanged.
4. Pull requests and issues from other accounts are reported to the owner, not acted on.
5. The exact-head rule is unchanged: a merge needs all 13 CI jobs green on the final head (DEC-OPS-03).
6. This record is updated when a check is repeated, when an action of section 5 is taken and when private visibility is restored.

Rule 2's Phase 1D fields were approved by the owner on 2026-12-19 with amendments (a) and (b) (DEC-1D-81, DEC-1D-87). Their scope, in the owner's words: "This exception remains limited to the approved synthetic laboratory evidence and Phase 1D scope. It does not extend to future customer data, customer repositories, real production telemetry, credentials, private AI prompts, real-world investigations or unpublished restricted research evidence."

## 7. Log

| Date | Event |
|---|---|
| 2026-12-08 | Actions refused every job for a billing reason (runs created at 08:14 and 08:28 UTC). The owner made the repository public. Jobs started again at 08:49 UTC. Exposure review of section 3 done; exception recorded as DEC-OPS-06 |
| 2026-12-08 | Phase 1C closeout published while public, as authorized: sanitized live-run and demonstration evidence (`docs/evidence/phase-1c/`), two raw kernel record captures as test fixtures. Reviewed before commit: synthetic paths under `/run/user/1000/`, loopback addresses, the lab user's uid 1000, cgroup IDs, PIDs, the lab's boot ID and host name (both already in public records); no credential, token value of a real system, personal data beyond what section 2 lists, or unsanitized telemetry. The demonstration's `Authorization` header used a synthetic token that is in the public demonstration script and appears in no sensor output. gitleaks: no leaks |
| 2026-12-08 | Phase 1D work branch `feat/forgesensor-transport-spool` pushed while public, for pull-request CI. Checks before the push: gitleaks 8.30.1 over the 23 unpushed commits (`origin/main..HEAD`, values redacted), no finding; a read of the 731 evidence files under `docs/evidence/phase-1d/` (the two capacity sweeps and the 8f9ac00 checks) by file type and by pattern. That read found no environment values, no addresses other than loopback, no e-mail addresses, no Mac paths, no file content, arguments or payloads. It found only fields already published for Phases 1B and 1C: synthetic workload paths under `/run/user/1000/af-lab-*`, lab run paths under `/home/officialjwise`, PIDs, cgroup IDs, uid 1000, the lab host name and kernel, and the loader's own process name. Event outputs of the sweeps were never committed |
| 2026-12-08 | Owner decision DEC-1C-33: the exception stays documented; Daniel restores private visibility after resolving the GitHub billing issue. No change to visibility, billing or purchasing without his authorization; publication, sanitization, licensing and security restrictions continue |
| 2026-12-17 | Phase 1D commits `b5a1350` to `a912719` pushed to `feat/forgesensor-transport-spool` while public, for pull-request CI: the loader's clang-tidy fix, the receiver log export, the lab checker's delivery checks, the harness's delivery runs and their records, including evidence section 4 (text only: test counts, CI run IDs and the library test's synthetic results; no new evidence file). Checks before the push: gitleaks 8.30.1 over the unpushed commits (`e502575..HEAD`, values redacted), no finding; the diff searched for home paths, e-mail addresses and private key blocks, none found. The harness's run PKI is generated in the lab per run and removed; no key or certificate is committed |
| 2026-12-17 | Phase 1D commits `34e188b` to `917a130` pushed to `feat/forgesensor-transport-spool` while public, for pull-request CI: the owner-approved Phase 1D boundary changes (DC-SEN-034 stream nonce, P-2 quarantine bound, P-1 loss ledger, DC-SEN-036 stop drain and terminal reserve, DC-SEN-027 demonstration tests) with their contract schemas, fixtures and tests. Checks before the push: gitleaks 8.30.1 over the unpushed commits (`6821463..HEAD`, values redacted), no finding; the diff searched for home paths, e-mail addresses and private key blocks, none found. Test fixtures use synthetic boot IDs, nonces and collector IDs only |
| 2026-12-17 | Phase 1D commits `6f1995e` to `667421a` pushed to `feat/forgesensor-transport-spool` while public, for pull-request CI: the receiver test nonce fix, the receiver's generator warm-up, two clang-tidy fixes in tests, the Phase 1D boundary decision records, owner-review documents (configuration 1.3 review, capacity methodology, research traceability, Dependabot review) and the lab evidence of `6821463` and `917a130` (logs with the lab user's home path, as in earlier evidence). Checks before the push: gitleaks 8.30.1 over the unpushed commits (`12c5283..HEAD`, values redacted), no finding; the added lines searched for Mac home paths, e-mail addresses and private key blocks, none found. No infrastructure identifiers or connection details of the Windows machine or Google Cloud are recorded |
| 2026-12-17 | Phase 1D commit `5fcb121` and this row pushed to `feat/forgesensor-transport-spool` while public, for pull-request CI: the Phase 1D readiness report, the boundary handoff, evidence sections 7 and 8 and the lab evidence of `6f1995e`, `f26a472` and the ThreadSanitizer reproduction (logs with the lab user's home path, as in earlier evidence). Documentation and evidence only; no change under `native/` or `packages/`. Checks before the push: gitleaks 8.30.1 over `12c5283..HEAD` (values redacted), no finding; the added lines searched for Mac home paths, e-mail addresses and private key blocks, none found. No infrastructure identifiers or connection details of the Windows machine or Google Cloud are recorded |
| 2026-12-19 | Rule 2 of section 6 amended for the Phase 1D delivery runs and their checks, as approved by the owner with amendments (a) and (b) (DEC-1D-81, DEC-1D-87): the Phase 1B fields named, the enumerated Phase 1D delivery metadata, sanitized build and environment information, approved digests, the withholding of digests that could confirm sensitive content, complete private manifests and the disclosure of private evidence and of the public reproducibility limits. This exception remains limited to the approved synthetic laboratory evidence and Phase 1D scope. It does not extend to future customer data, customer repositories, real production telemetry, credentials, private AI prompts, real-world investigations or unpublished restricted research evidence. Applied locally in the P10 commit of the clean publication candidate `publish/phase-1d`; not pushed with this row |
| 2026-12-20 | Phase 1D clean publication candidate `publish/phase-1d` (`64be495` to `3b531c8`, the P10 commit that added this row as Pending) pushed to `feat/forgesensor-transport-spool` while public, as a fast-forward of `a5898c1`, for pull-request CI (DEC-1D-75, DEC-1D-78, DEC-1D-91 and the owner's push authorization of 2026-12-20): code identical to `fc23fa2` outside the test gating of `75e413f`; the private-evidence test gating; the public subset of the Phase 1D live-run evidence under option A (DEC-1D-79), with nine digest lines withheld; the public records; and the amendment of rule 2 (DEC-1D-87). Checks before the push, on `3b531c8`: gitleaks over `a5898c1..3b531c8` (11 commits), no finding; gitleaks over the exact tracked tree, one finding, the synthetic demonstration token of section 3; no withheld or original digest in any blob reachable from the candidate (0 of 22); 0 of the 30 private commits reachable; the remote branch at `a5898c1`; the pre-push hook active. The private original branch was not pushed. No change of visibility. CI run 50598207631 on `3b531c8`: 12 of 13 jobs passed; Verify-eBPF-env failed at its ShellCheck step (evidence README section 21) |
| Pending | **Proposed, not yet performed at the time of this row.** Commits `8c5e687` (the ShellCheck correction, DEC-1D-92) and the records commit that adds this row, to be pushed to `feat/forgesensor-transport-spool` while public, as a fast-forward of `3b531c8`, for pull-request CI. Required before the push, on the final head: gitleaks over `3b531c8..` the head and over the tracked tree; the privacy and reachability checks of the [publication strategy](../planning/phase-1d-publication-strategy.md) section 12; the remote branch still at `3b531c8`. The private original branch is not pushed. No change of visibility. The date and the outcome are recorded after the CI result, outside the tested head (DEC-1D-92) |
