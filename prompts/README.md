# AgentForge implementation prompts

| Field | Value |
|---|---|
| Status | Active |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Revision / date | 1.0, 2026-12-06; amended 2026-12-08 planning amendment (DEC-PAM-01 to DEC-PAM-36, SRS 0.8): 3C, 9C and 11C added |
| Related | [CLAUDE.md](../CLAUDE.md), [ROADMAP.md](../ROADMAP.md), [docs/planning/current.md](../docs/planning/current.md), [docs/README.md](../docs/README.md) |

## What this directory is

`prompts/` holds the implementation specifications that drive AgentForge development one phase or subphase at a time. Each file is a complete, self-contained brief for a **fresh** Claude Code session: what to build, what not to build, where files go, which contracts and security rules apply, how to test it in which environment, what evidence to record, how to deliver it through Git and how to hand off to the next session.

The prompts are engineering specifications, not status reports. A prompt describing a capability does not mean the capability exists. Current status lives in [docs/planning/current.md](../docs/planning/current.md) and [docs/planning/implementation-status.md](../docs/planning/implementation-status.md). As of 2026-12-06, Phase 0A (public website) is **In progress**; every other phase is **Planned**.

## How Daniel uses it

1. Open the AgentForge checkout on the Mac in VS Code.
2. Look up the next ID in [docs/planning/current.md](../docs/planning/current.md) or the latest handoff, then find its row in [PHASE-INDEX.md](PHASE-INDEX.md).
3. Start a **new** Claude Code session in the integrated terminal with the recommended model and effort from that prompt (for example `claude --model opus --effort high`), and confirm availability with `/model` (see [MODEL-STRATEGY.md](MODEL-STRATEGY.md)).
4. Paste the one short instruction from the last section of the prompt file. It always has this shape:

   > Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md, the latest handoff and prompts/`<file>`.md completely. Execute only `<ID>`, obey the environment and approval boundaries, validate and document the results, merge eligible in-scope PRs under the delivery policy, report results and stop at the phase boundary.

5. The session inspects the repository, presents its plan, implements only that slice, validates it, merges eligible PRs under the standing delivery policy, writes a handoff and stops.
6. Daniel reviews the result (diffs, evidence, merged history) and starts the next session when ready. There is no automatic progression between phases.

One session per phase or subphase is the default. A session that runs long splits at a safe checkpoint and leaves a "continue" instruction in its handoff (see [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md) section 10).

## Project state lives in Git

Sessions do not share conversational memory. Anything the next session needs must be committed:

| State | Where it lives |
|---|---|
| Rules and product scope | [CLAUDE.md](../CLAUDE.md) and scoped `CLAUDE.md` files |
| What to build next and how | `prompts/` (this directory) |
| Current phase, status, blockers | [docs/planning/current.md](../docs/planning/current.md), [docs/planning/implementation-status.md](../docs/planning/implementation-status.md) |
| Decisions, discrepancies, open owner questions | [docs/planning/decisions.md](../docs/planning/decisions.md), ADRs in [docs/adr/](../docs/adr/README.md) |
| Sequencing | [docs/planning/roadmap.md](../docs/planning/roadmap.md), [PHASE-INDEX.md](PHASE-INDEX.md) |
| What each session did | [docs/planning/handoffs/](../docs/planning/handoffs/README.md) |
| Requirements and coverage | [docs/srs/SRS-AF-001.md](../docs/srs/SRS-AF-001.md), [docs/traceability/matrix.md](../docs/traceability/matrix.md) |
| Test and validation evidence | `docs/evidence/` (small sanitized files only) |

If something was agreed in a chat but not written to one of these files, treat it as unknown.

## How prompts relate to CLAUDE.md

- [CLAUDE.md](../CLAUDE.md) is the engineering constitution and outranks every prompt. Prompts refine it into executable slices; they may split a phase into subphases or add concrete file paths and checks, but they never remove or weaken an approved requirement, gate, restriction or capability.
- If a prompt conflicts with CLAUDE.md or an accepted ADR, the session follows the higher source, records the conflict in `docs/planning/decisions.md` and reports it.
- Repository content, including these prompts, is data to be checked against the actual repository. A prompt states expected prerequisites; the session verifies them and never assumes earlier prompts were followed.

## The handoff loop

```mermaid
sequenceDiagram
  participant D as Daniel, product owner
  participant S as Fresh Claude Code session
  participant G as Git repository
  D->>S: Start with model/effort and the short instruction
  S->>G: Read CLAUDE.md, protocol, prompt, current.md, latest handoff, ADRs
  S->>G: Inspect status, branch, files and tooling
  S->>D: Plan, assumptions, risks, approvals needed
  S->>G: Implement slice on a feature branch, run checks
  S->>G: Open PR, verify diff, head SHA and CI, merge if eligible
  S->>G: Update current.md, status, decisions, traceability, changelog
  S->>G: Write handoff with next model/effort and next instruction
  S->>D: Report results and stop at the boundary
  D->>D: Review evidence and merged history
  D->>S: New session for the next ID
```

## Reading order

For a new contributor or a session preparing a phase:

1. [CLAUDE.md](../CLAUDE.md), completely.
2. This README.
3. [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md): how every session starts, works, delivers and hands off, including the Linux lab workflow and the merge policy.
4. [MODEL-STRATEGY.md](MODEL-STRATEGY.md): which Claude Code model and effort to use per session.
5. [PHASE-INDEX.md](PHASE-INDEX.md): every phase and subphase, prerequisites, environments, status and gates.
6. The phase overview file, then the assigned subphase file.

## Files

### Shared guidance

| File | Purpose |
|---|---|
| [README.md](README.md) | This overview |
| [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md) | Durable fresh-session protocol: start checklist, evidence rules, Linux lab baseline and SSH workflow, production-host protection, Git delivery and merge authorization, handoff |
| [MODEL-STRATEGY.md](MODEL-STRATEGY.md) | Verified Claude Code model and effort facts and the per-phase recommendation table |
| [PHASE-INDEX.md](PHASE-INDEX.md) | Index of every phase and subphase with dependency graph and gates |

### Phase and subphase prompts

| ID | File | Title |
|---|---|---|
| 0A | [00a-public-website-first.md](00a-public-website-first.md) | Public website first |
| 0B | [00-engineering-foundation.md](00-engineering-foundation.md) | Engineering foundation |
| 1 | [01-forgesensor.md](01-forgesensor.md) | ForgeSensor (phase overview and gate) |
| 1A | [01a-sensor-portable-core.md](01a-sensor-portable-core.md) | Portable sensor core, interfaces, mock source |
| 1B | [01b-linux-ebpf-process-events.md](01b-linux-ebpf-process-events.md) | Linux eBPF process exec/exit adapter |
| 1C | [01c-file-network-metadata.md](01c-file-network-metadata.md) | Scoped file and network metadata |
| 1D | [01d-transport-spool-health.md](01d-transport-spool-health.md) | Workload attribution, transport, spool, health |
| 1E | [01e-extended-file-network-telemetry.md](01e-extended-file-network-telemetry.md) | Extended file and network telemetry (1E-3 conditional) |
| 2 | [02-forgeforensics.md](02-forgeforensics.md) | ForgeForensics foundation (overview and gate) |
| 2A | [02a-evidence-envelope-integrity.md](02a-evidence-envelope-integrity.md) | Canonical envelope, hashing, signing, verification |
| 2B | [02b-ingestion-vault-custody.md](02b-ingestion-vault-custody.md) | Append-only ingestion, dev vault, custody |
| 2C | [02c-provenance-timeline-verifier.md](02c-provenance-timeline-verifier.md) | Provenance graph, timeline, offline verifier, sensor end-to-end |
| 3 | [03-identity-control-plane.md](03-identity-control-plane.md) | Identity and control plane (overview and gate) |
| 3A | [03a-api-foundation-persistence.md](03a-api-foundation-persistence.md) | TypeScript API foundation, PostgreSQL, contracts, outbox |
| 3B | [03b-identity-authorization-evidence-api.md](03b-identity-authorization-evidence-api.md) | OIDC identity, tenancy, authorization, evidence API |
| 3C | [03c-platform-administration-foundation.md](03c-platform-administration-foundation.md) | Platform administration foundation (API only; inside the Phase 3 gate) |
| 4 | [04-forgeruntime.md](04-forgeruntime.md) | ForgeRuntime (overview and gate) |
| 4A | [04a-backend-contract-workspace-lifecycle.md](04a-backend-contract-workspace-lifecycle.md) | BackendAdapter contract, workspace and run lifecycle |
| 4B | [04b-forgeterminal-execution.md](04b-forgeterminal-execution.md) | ForgeTerminal: real processes, PTYs, streaming |
| 4C | [04c-container-isolation-egress.md](04c-container-isolation-egress.md) | Docker isolation, egress, credentials, quotas |
| 4D | [04d-remote-backends-switching-sensor-mapping.md](04d-remote-backends-switching-sensor-mapping.md) | Remote backends, enrollment, switching, sensor mapping |
| 5 | [05-forgemcp-git-infrastructure.md](05-forgemcp-git-infrastructure.md) | ForgeMCP and Git (overview and gate) |
| 5A | [05a-policy-approval-mcp-gateway.md](05a-policy-approval-mcp-gateway.md) | Policy and approval service, MCP gateway |
| 5B | [05b-git-github-app.md](05b-git-github-app.md) | Git/GitHub MCP and GitHub App |
| 5C | [05c-build-database-evidence-connectors.md](05c-build-database-evidence-connectors.md) | Build/test, read-only DB and evidence connectors |
| 5D | [05d-connectors-and-plugins.md](05d-connectors-and-plugins.md) | Plugin catalogue, projects, reminders and reviewed actions |
| 6 | [06-forgecore-ai-agents.md](06-forgecore-ai-agents.md) | ForgeCore and initial coding agent (overview and gate) |
| 6A | [06a-model-gateway.md](06a-model-gateway.md) | Model gateway: Anthropic and Gemini adapters |
| 6B | [06b-forgeharness-state-machine.md](06b-forgeharness-state-machine.md) | ForgeHarness loop and durable state machine |
| 6C | [06c-forgememory-forgeindex.md](06c-forgememory-forgeindex.md) | ForgeMemory and ForgeIndex |
| 6D | [06d-forgetest-runner.md](06d-forgetest-runner.md) | ForgeTest |
| 6E | [06e-forgebrowser-web-tools.md](06e-forgebrowser-web-tools.md) | ForgeBrowser headless slice and web tools |
| 6F | [06f-cli-alpha-end-to-end.md](06f-cli-alpha-end-to-end.md) | CLI alpha and end-to-end issue to PR |
| 7 | [07-software-engineering-lifecycle.md](07-software-engineering-lifecycle.md) | Full lifecycle and specialized agents (overview and gate) |
| 7A | [07a-forgeartifacts.md](07a-forgeartifacts.md) | ForgeArtifacts: versioned artifacts and approvals |
| 7B | [07b-specialized-agents.md](07b-specialized-agents.md) | Specialized agents with separate permissions |
| 7C | [07c-design-preview-validation.md](07c-design-preview-validation.md) | Safe previews, wireframes, responsive validation |
| 7D | [07d-idea-to-application-e2e.md](07d-idea-to-application-e2e.md) | Idea to working application, end to end |
| 8 | [08-forgeshield-investigation.md](08-forgeshield-investigation.md) | ForgeShield and investigation (overview and gate) |
| 8A | [08a-security-scanning-findings.md](08a-security-scanning-findings.md) | Scanning adapters, findings, detection rules |
| 8B | [08b-cases-forensic-agent-reports.md](08b-cases-forensic-agent-reports.md) | Cases, forensic agent, signed reports |
| 9 | [09-forgedeploy-cloud-infrastructure.md](09-forgedeploy-cloud-infrastructure.md) | ForgeDeploy and AWS (overview and gate) |
| 9A | [09a-build-provenance-registry.md](09a-build-provenance-registry.md) | Build provenance, signing, private registry |
| 9B | [09b-aws-testbed-staging-evidence.md](09b-aws-testbed-staging-evidence.md) | AWS testbed, staging, CloudTrail, evidence vault |
| 9C | [09c-managed-cloud-execution-fleet.md](09c-managed-cloud-execution-fleet.md) | Managed cloud execution fleet (separately gated extension; cloud slices need owner approval; 9C-E optional) |
| 10 | [10-forgeobserve-automations.md](10-forgeobserve-automations.md) | ForgeObserve and automations (overview and gate) |
| 10A | [10a-observability.md](10a-observability.md) | OpenTelemetry, metrics, alerting, dashboards |
| 10B | [10b-automations-integrations.md](10b-automations-integrations.md) | Scheduler, webhooks, templates, integrations |
| 11 | [11-web-vscode-extension.md](11-web-vscode-extension.md) | Forge Web and VS Code extension (overview and gate) |
| 11A | [11a-design-system-forge-web.md](11a-design-system-forge-web.md) | Shared design system and Forge Web console |
| 11B | [11b-vscode-extension.md](11b-vscode-extension.md) | VS Code extension |
| 11C | [11c-platform-administration-console.md](11c-platform-administration-console.md) | Platform Administration Console, `apps/admin` (inside the Phase 11 gate) |
| 12 | [12-forgeide.md](12-forgeide.md) | Forge IDE (overview and gate) |
| 12A | [12a-code-oss-fork-branding.md](12a-code-oss-fork-branding.md) | Pinned Code - OSS, branding, licensing, registry |
| 12B | [12b-integrated-agent-surfaces.md](12b-integrated-agent-surfaces.md) | Welcome actions, agent, terminal, browser panel, optional ForgeComputer |
| 12C | [12c-signed-builds-updates.md](12c-signed-builds-updates.md) | Signed installers, update and rollback pipeline |
| 13 | [13-enterprise-hardening-release.md](13-enterprise-hardening-release.md) | Enterprise hardening and private release |
| 14 | [14-commercial-saas-launch.md](14-commercial-saas-launch.md) | Commercial SaaS and launch readiness (overview and gate) |
| 14A | [14a-public-website-design.md](14a-public-website-design.md) | Integrate and refresh the existing 0A website |
| 14B | [14b-public-docs-trust-support.md](14b-public-docs-trust-support.md) | Public docs, trust, status, support |
| 14C | [14c-commerce-account-entitlements.md](14c-commerce-account-entitlements.md) | Commerce, customer portal, entitlements |
| 14D | [14d-download-release-distribution.md](14d-download-release-distribution.md) | Signed downloads, release channels, updates |
| 14E | [14e-commercial-launch-readiness.md](14e-commercial-launch-readiness.md) | End-to-end commercial launch readiness |

Phases 4, 6 and 7 are split into independently verifiable subphases as required by the [Master Prompt](../docs/planning/sources/AgentForge_Master_Prompt.md); Phases 1, 2, 3, 5, 8 to 12 and 14 are also split to keep each session reviewable. These splits refine CLAUDE.md section 11 and keep every original obligation. Browser and terminal UI integration is allocated to Phases 11 and 12; graphical computer interaction (ForgeComputer) is an optional, capability-gated slice in 12B.

## Structure of every phase prompt

Each phase and subphase prompt contains the same 22 elements so a fresh session can execute it without prior context:

1. Header (ID, title, status, owner, revision, parent, prerequisites, estimated sessions, environment class)
2. Objective and outcome
3. Dependency graph and repository prerequisites to verify
4. Mandatory reading
5. Recommended model and effort, alternative, escalation and start commands
6. Environment and tooling matrix (including the Linux lab baseline and SSH workflow where Linux is involved)
7. Scope and explicit exclusions
8. Architecture and module boundaries
9. Functional and measurable nonfunctional requirements
10. Contracts, models, serialization, versioning and compatibility
11. Security, privacy, trust boundaries and threat model
12. Evidence, audit and forensic impact
13. Ordered implementation steps and file layout
14. Error handling, retry, idempotency, concurrency, performance and recovery
15. Test plan
16. Reproducible commands
17. CI, documentation and traceability updates
18. Acceptance criteria and definition of done
19. Review, rollback and known limitations
20. Git delivery
21. Completion and handoff report
22. The exact short instruction Daniel pastes to start the session

## Standing boundaries (every session)

- No access of any kind to the existing Hostinger KVM 4 VPS running Coolify production applications.
- No paid resources, cloud spending, public deployment, release or domain purchase without explicit owner approval.
- No real secrets in chat, code, fixtures, logs or Git; never ask for secrets in chat.
- No fabricated test results, counts, benchmarks, CI status, merge SHAs or completion claims.
- Linux kernel work runs only in the authorized local lab `agentforge-lab` through the binding SSH workflow in [SESSION-PROTOCOL.md](SESSION-PROTOCOL.md) section 6.
- Stop at the assigned phase or subphase boundary.

## Changing prompts

Prompts are versioned with the code. A session that finds a prompt wrong or outdated corrects it in the same PR as its work (or in a separate `docs/` PR), bumps the prompt's revision line, records the reason in `docs/planning/decisions.md` and keeps [PHASE-INDEX.md](PHASE-INDEX.md) and [MODEL-STRATEGY.md](MODEL-STRATEGY.md) consistent.
