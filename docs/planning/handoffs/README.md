# Session handoffs

Every Claude Code session that changes the repository ends with a handoff file here, written from [TEMPLATE.md](TEMPLATE.md) as [SESSION-PROTOCOL.md section 9.2](../../../prompts/SESSION-PROTOCOL.md#92-write-the-handoff-file) requires. A fresh session has no memory of earlier ones: it reads [current.md](../current.md), then the newest handoff here, then the handoffs that one references.

## Naming

`<YYYY-MM-DD>-phase-<id>-<slug>.md`, using the session's end date and the lowercase phase ID, for example `2026-12-06-phase-0a-cloud-session.md`. If several handoffs share a date, read all of them.

## Rules

- A handoff records facts from the session: commands, exit codes, commit SHAs, PR URLs and merge SHAs copied from real output. Never a planned or expected result.
- Every result is PASS, FAIL, BLOCKED, NOT RUN or NOT APPLICABLE, with its environment label (cloud container, macOS portable, Linux compile-only, lab, production never).
- Owner-reported results (for example the two lab smoke tests of 2026-12-06) are cited as historical reference evidence, never as repository test results.
- Handoffs are append-only. A correction is a new handoff or a dated addendum section at the end, not an edit of earlier facts.
- No secrets, personal data or unredacted terminal output.

## Index

| Date | Phase | File | Summary |
|---|---|---|---|
| 2026-12-06 | 0A | [2026-12-06-phase-0a-cloud-session.md](2026-12-06-phase-0a-cloud-session.md) | Repository initialization, engineering docs, all phase prompts, Phase 0A website and visual enhancement pass, delivered from the initial cloud session |
| 2026-12-07 | 0B | [2026-12-07-phase-0b-engineering-foundation.md](2026-12-07-phase-0b-engineering-foundation.md) | Native build foundation, forge-sensor portable core, sensor contract v1 with drift check, eBPF environment script, license check, CI jobs, lab setup and validation, Phase 1 prompt alignment and the Phase 1 plan for approval. Local Mac session and `agentforge-lab` |
| 2026-12-07 | 1A | [2026-12-07-phase-1a-portable-core.md](2026-12-07-phase-1a-portable-core.md) | ForgeSensor portable core with a mock source, fuzz harnesses and benchmarks |
| 2026-12-07 | Migration | [2026-12-07-repository-migration-reconciliation.md](2026-12-07-repository-migration-reconciliation.md) | Repository transfer to `officialjwise/AgentForge`, hosted CI restored, PR #3 to #5 merged, website back-port planned |
| 2026-12-07 | Website back-port | [2026-12-07-website-film-v2-backport.md](2026-12-07-website-film-v2-backport.md) | Film V2 back-ported from `officialjwise/AgentForge-Web` `b89f042`, film-toolchain license exceptions, SRS 0.5 (three approved PM requirements); PR #7 open for owner review |
| 2026-12-08 | 1B | [2026-12-08-phase-1b-ebpf-exec-exit.md](2026-12-08-phase-1b-ebpf-exec-exit.md) | ForgeSensor Linux eBPF process exec and exit: lab-verified on `6.8.0-155-generic` `aarch64` (six automated live runs, owner two-terminal demonstration); x86-64 live BLOCKED; PR #9 merged as `b12f764` |
| 2026-12-08 | 1C | [2026-12-08-phase-1c-file-network-metadata.md](2026-12-08-phase-1c-file-network-metadata.md) | ForgeSensor file and TCP metadata: lab-verified on `6.8.0-155-generic` `aarch64` (five automated live runs, owner three-terminal demonstration); captured records as regression fixtures; ring-buffer delivery capacity recorded as DC-SEN-023; x86-64 live BLOCKED; PR #11 merged as `eb0289d`; accepted by the owner as Verified within the lab scope (DEC-1C-30, addendum) |
| 2026-12-08 | Planning amendment | [2026-12-08-platform-admin-managed-cloud-amendment.md](2026-12-08-platform-admin-managed-cloud-amendment.md) | Platform administration and managed cloud execution: SRS 0.8 (383 requirements), ADR-0016 to ADR-0022 (three Accepted, four Proposed), threat model 1.0, prompts 3C, 9C and 11C, milestone DF-1; approved by the owner (DEC-PAM-37 to DEC-PAM-44). Records only; nothing implemented or provisioned; PR #14 merged as `aa60b71` |
| 2026-12-17 | 1D (interim) | [2026-12-08-phase-1d-transport-spool-health.md](2026-12-08-phase-1d-transport-spool-health.md) | ForgeSensor workload attribution, transport, encrypted spool, TLS, sender, test receiver, delivery output and collector composition: portable, CI and loopback tested; lab harness delivery runs prepared, not run; DC-SEN-036 found; PR #17 draft, open |
| 2026-12-23 | 3B | [2026-12-23-phase-3b-identity-authz-evidence.md](2026-12-23-phase-3b-identity-authz-evidence.md) | Customer backend with 100 operations: sign-in through Keycloak, organizations and personal workspaces, one permission matrix, cases and access to evidence (tested with a synthetic store; the vault of 2B is missing), audit trail, settings, plan limits and email. Seven ADRs proposed, one accepted for local development |
| 2026-12-23 | 3C | [2026-12-23-phase-3c-platform-administration.md](2026-12-23-phase-3c-platform-administration.md) | Administration of the platform as an API of its own with 71 endpoints, and 10 more for support access and notices: nine roles, approvals by class, an audit trail that can be checked offline, the first owner and recovery by ceremony. A complete run passed on one computer. One ADR proposed; private access, the values for production and the place for the heads of the audit trail wait for the owner |
| 2026-12-23 | 2B (interim) | [2026-12-23-phase-2b-ingestion-vault-custody.md](2026-12-23-phase-2b-ingestion-vault-custody.md) | Development evidence vault: storage, ingestion, custody, cases, holds, disposition, access, export and recovery, with `forge-ingestd` and `forge-evidence`. Tested on one Mac and in the hosted jobs on Linux x86-64 with both sanitizers; benchmarks on the Mac only; independently reviewed on 2026-12-24 and 2026-12-25 and merged as `3bc977a1`; not accepted |
| 2026-12-25 | 5A.1 | [2026-12-25-phase-5a1-policy-engine.md](2026-12-25-phase-5a1-policy-engine.md) | The policy engine as a library: 21 default rules, a decision about one exact call, and the fingerprint to which an approval will be bound. Nothing calls it yet, so it enforces nothing. Two ADRs proposed; a review by somebody else and the owner's decision about who may agree to what are open |
| 2026-12-29 | 3 (exit gate) | [2026-12-29-phase-3-gate.md](2026-12-29-phase-3-gate.md) | The run of the Phase 3 exit gate on `b5db479d`, also with the real vault process and with a vault that stays beside the local API. Every tested item passed. The owner accepted the report, and the gate is closed since 29 December 2026, for development with made-up data only. The run before it, on `d0333daa`, did not, because a client could lose an answer. Each item with its test, the measured limits, what was not run, and the risks that the owner acknowledged |
