# AgentForge documentation index

**Last updated:** 2026-12-29 (product overview, technology and folders, phase status, Phase 3 gate report)

This is the index of the private engineering documentation. It is not customer-facing. Reviewed customer-facing content lives only in [public/](public/README.md), and public documentation is an approved projection of that folder ([ADR-0012](adr/ADR-0012-public-documentation-boundary.md)).

The engineering constitution, [CLAUDE.md](../CLAUDE.md), is the authoritative source. Every document here must stay consistent with it; differences are resolved through an ADR.

## Document status legend

| Status | Meaning |
|---|---|
| Living | Updated in every session that changes the area it covers |
| Initial | First revision written on 2026-12-06; refined by later phases |
| Accepted | ADR decided and in force |
| Proposed | ADR drafted; decision pending (the phase or reviewer that finalizes it is noted) |
| In progress | Being produced in the current phase |
| Placeholder | Intentionally empty until its phase delivers content |

## Root documents

| Document | Description | Status |
|---|---|---|
| [CLAUDE.md](../CLAUDE.md) | Engineering constitution and implementation blueprint, Revision 2.0 | Accepted (owner-approved) |
| [README.md](../README.md) | Short introduction: what works, screenshots, roadmap, architecture, how to run it | Living |
| [ARCHITECTURE.md](../ARCHITECTURE.md) | Top-level architecture: planes, trust domains, module boundaries, dependency rules, communication, data ownership, tenancy | Initial |
| [ROADMAP.md](../ROADMAP.md) | Phases and subphases, dependency graph, exit gates and status | Living |
| [DEVELOPMENT.md](../DEVELOPMENT.md) | Local-first development guide, lab baseline and binding SSH workflow | Living |
| [CHANGELOG.md](../CHANGELOG.md) | Notable changes per merged slice | Living |
| [SECURITY.md](../SECURITY.md) | Private vulnerability reporting, supported versions, secret handling | Initial |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Internal contribution rules, branches, commits, PRs, delivery and merge policy | Initial |
| [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) | Professional conduct for authorized contributors | Initial |
| [LICENSE](../LICENSE) | Proprietary all-rights-reserved notice | Initial (owner and legal review pending) |
| [LICENSING.md](../LICENSING.md) | Product licensing, upstream obligations, dependency license policy, fonts and assets | Initial (owner and legal review pending) |
| [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) | Third-party licenses and notices, including fonts | Living |
| [.github/workflows/ci.yml](../.github/workflows/ci.yml) | Continuous integration workflow | Living |
| [.github/pull_request_template.md](../.github/pull_request_template.md) | Pull request template | Living |
| [.github/CODEOWNERS](../.github/CODEOWNERS) | Code ownership | Living |
| [.vscode/extensions.json](../.vscode/extensions.json), [.vscode/settings.json](../.vscode/settings.json) | VS Code workspace recommendations and settings | Living |

## Product

| Document | Description | Status |
|---|---|---|
| [product/overview.md](product/overview.md) | The whole product as planned: vision, problems, use cases, lifecycle, surfaces, modules, agents, backends, automations, evidence and security model | Living |

## Requirements and traceability

| Document | Description | Status |
|---|---|---|
| [srs/SRS-AF-001.md](srs/SRS-AF-001.md) | Initial product software requirements specification: functional (`FR-<AREA>-NNN`) and nonfunctional (`NFR-<AREA>-NNN`) requirements, constraints (`CON-NNN`) and separate assumptions (`ASM-NNN`) | Initial |
| [traceability/matrix.md](traceability/matrix.md) | Requirement to implementation, test and evidence mapping | Living |

## Architecture

| Document | Description | Status |
|---|---|---|
| [architecture/overview.md](architecture/overview.md) | C4-style context and container views, planes, lifecycle flow, execution contract and evidence flow | Initial |
| [architecture/trust-domains.md](architecture/trust-domains.md) | Production, execution, development and evidence trust domains; identities; boundary crossings; residual risks | Initial |
| [architecture/module-map.md](architecture/module-map.md) | Every module and logical sub-module with language, planned path, phase, status and owning prompt | Living |
| [architecture/stack-and-layout.md](architecture/stack-and-layout.md) | Approved technology for each layer, and what is in each folder | Living |
| [architecture/identity-federation.md](architecture/identity-federation.md) | Signing in through Google, GitHub and, later, a company's own provider | Living |

## Architecture decision records

The [index](adr/README.md) lists every record with its status. The table below stops at the first twelve.

| Document | Description | Status |
|---|---|---|
| [adr/README.md](adr/README.md) | ADR index, template and process | Living |
| [ADR-0001](adr/ADR-0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [ADR-0002](adr/ADR-0002-website-first-sequencing.md) | Website-first sequencing (Phase 0A before 0B) | Accepted (owner-approved) |
| [ADR-0003](adr/ADR-0003-monorepo-and-package-management.md) | Monorepo and package management (pnpm workspaces) | Accepted |
| [ADR-0004](adr/ADR-0004-public-website-stack.md) | Public website stack | Accepted |
| [ADR-0005](adr/ADR-0005-shared-design-tokens.md) | Shared, framework-neutral design tokens | Accepted |
| [ADR-0006](adr/ADR-0006-polyglot-stack.md) | Polyglot stack (C++, C/eBPF, TypeScript, Python, Go, SQL) | Proposed (finalize in 0B) |
| [ADR-0007](adr/ADR-0007-evidence-semantics-and-integrity.md) | Evidence semantics and integrity | Proposed (finalize in 0B and 2) |
| [ADR-0008](adr/ADR-0008-native-linux-target-and-validation-lab.md) | Native Linux target and validation lab | Proposed (finalize in 0B) |
| [ADR-0009](adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | Proprietary licensing and Code - OSS upstream | Proposed (owner and legal review) |
| [ADR-0010](adr/ADR-0010-commerce-entitlements-and-billing-boundary.md) | Commerce, entitlements and billing boundary | Proposed (owner decisions pending) |
| [ADR-0011](adr/ADR-0011-release-distribution-and-signing.md) | Release distribution and signing | Proposed |
| [ADR-0012](adr/ADR-0012-public-documentation-boundary.md) | Public documentation boundary | Proposed |

## API and security

| Document | Description | Status |
|---|---|---|
| [api/conventions.md](api/conventions.md) | REST, error, event schema and versioning conventions | Initial |
| [api/customer-api.md](api/customer-api.md) | Guide to the customer API for whoever builds a client | Living |
| [api/customer-web-integration.md](api/customer-web-integration.md) | Connecting Forge Web to the customer API, screen by screen | Living |
| [api/staff-console-integration.md](api/staff-console-integration.md) | Connecting the staff console to the administration API, screen by screen | Living |
| [postman/README.md](../postman/README.md) | Every HTTP operation as a ready request, with workflows for customers and for staff, and one command that runs them all | Living |
| [services/api-gateway/README.md](../services/api-gateway/README.md) | How the backend is built, and how to add an operation | Living |
| [security/threat-model.md](security/threat-model.md) | Threat model: assets, actors, trust boundaries, threats and mitigations | Initial (extended each phase) |

## Setup

| Document | Description | Status |
|---|---|---|
| [setup/local-development.md](setup/local-development.md) | Run and test the backend on your own machine, with example accounts, Keycloak and a local inbox | Living |
| [setup/environment-variables.md](setup/environment-variables.md) | Every setting, where its value comes from and which process needs it. Partly generated from the code | Living |
| [setup/external-integrations.md](setup/external-integrations.md) | What AgentForge uses outside your machine, how far each part is and what switches it on | Living |
| [setup/oauth-google.md](setup/oauth-google.md) | Google sign-in: create the credentials, switch it on, try it | Living |
| [setup/oauth-github.md](setup/oauth-github.md) | GitHub sign-in: create the credentials, switch it on, try it | Living |
| [setup/email-configuration.md](setup/email-configuration.md) | Who sends which message, the local inbox, and what a real mail provider needs | Living |
| [setup/staging-configuration.md](setup/staging-configuration.md) | Addresses, callbacks, settings, email and credentials for a staging environment. Prepared, nothing is running | Living |
| [setup/owner-credentials-checklist.md](setup/owner-credentials-checklist.md) | Everything around credentials and accounts that only the owner can do | Living |

## Operations

| Document | Description | Status |
|---|---|---|
| [operations/control-plane-operations.md](operations/control-plane-operations.md) | Making the first owner, recovering a lost one, the anchors of the audit trail, what each finding means, and work, events and emails that were given up | Living |
| [operations/control-plane-restore.md](operations/control-plane-restore.md) | Saving and restoring the database of the control plane, what a restore brings back, and what is tested | Living |
| [operations/linux-validation.md](operations/linux-validation.md) | Local Linux lab baseline, binding SSH workflow, planned verification script, BTF rules, privilege minimization, evidence reporting, reference smoke tests, cleanup and production-host protection | Living |
| [operations/environment-matrix.md](operations/environment-matrix.md) | Environments against capabilities (build, compile, eBPF attach, privileged tests, deployments, secrets) with evidence labels | Living |

## Planning and handoffs

| Document | Description | Status |
|---|---|---|
| [planning/current.md](planning/current.md) | Current phase, active session state, blockers and next action | Living |
| [planning/phase-status.json](planning/phase-status.json) | The one source for the status of each phase. The README's roadmap is written from it | Living |
| [planning/handoffs/2026-12-29-phase-3-gate.md](planning/handoffs/2026-12-29-phase-3-gate.md) | Report on the Phase 3 exit gate, with the owner's answers | Accepted |
| [planning/roadmap.md](planning/roadmap.md) | Detailed planning roadmap with acceptance criteria and blocked items | Living |
| [planning/implementation-status.md](planning/implementation-status.md) | Status of every capability (Planned, In progress, Implemented, Verified, Blocked) | Living |
| [planning/decisions.md](planning/decisions.md) | Decision log and open owner decisions | Living |
| [planning/handoffs/README.md](planning/handoffs/README.md) | Handoff index | Living |
| [planning/handoffs/TEMPLATE.md](planning/handoffs/TEMPLATE.md) | Template for session handoffs | Initial |
| [planning/handoffs/2026-12-06-phase-0a-cloud-session.md](planning/handoffs/2026-12-06-phase-0a-cloud-session.md) | Handoff from the Phase 0A cloud initialization session | In progress |

## Commerce planning

| Document | Description | Status |
|---|---|---|
| [commerce/site-map.md](commerce/site-map.md) | Public website site map and route status | Initial |
| [commerce/customer-journey.md](commerce/customer-journey.md) | Visitor to customer journey and conversion paths | Initial |
| [commerce/entitlements-and-billing.md](commerce/entitlements-and-billing.md) | Plans as working hypotheses, entitlements, billing boundary and open decisions | Initial (owner decisions pending) |
| [commerce/release-distribution.md](commerce/release-distribution.md) | Download, release channel, signing and update planning | Initial |
| [commerce/public-docs-boundary.md](commerce/public-docs-boundary.md) | What may become public documentation and how it is reviewed | Initial |

## Design (public website and shared design system)

| Document | Description | Status |
|---|---|---|
| [design/design-brief.md](design/design-brief.md) | Positioning, visual direction and design rationale | Initial |
| [design/reference-study.md](design/reference-study.md) | Principles drawn from public reference sites, with the copying boundary | Initial |
| [design/brand-guidelines.md](design/brand-guidelines.md) | Provisional wordmark, mark, color, type and usage rules | Initial (owner approval pending) |
| [design/wireframes.md](design/wireframes.md) | Desktop, tablet and mobile wireframes | Initial |
| [design/component-inventory.md](design/component-inventory.md) | Website components and their states | Initial |
| [design/accessibility-plan.md](design/accessibility-plan.md) | Accessibility plan targeting WCAG 2.2 AA, with automated and manual checks | Initial |
| [design/performance-budget.md](design/performance-budget.md) | Performance budgets and how they are measured | Initial |

## Evidence and public content

| Document | Description | Status |
|---|---|---|
| [evidence/phase-0a/README.md](evidence/phase-0a/README.md) | Phase 0A validation evidence: commands, results and screenshots | In progress |
| [evidence/phase-3b/README.md](evidence/phase-3b/README.md) | Phase 3B: identity, organizations, authorization, cases, evidence access and email | In progress |
| [evidence/phase-3c/README.md](evidence/phase-3c/README.md) | Phase 3C: administration for staff, approvals, audit trail, support access and the first owner | In progress |
| [public/README.md](public/README.md) | Reviewed customer-facing content only; empty projection for now | Placeholder |

## Implementation prompts

Prompts live outside `docs/`, in the root `prompts/` folder:

| Document | Description |
|---|---|
| [prompts/README.md](../prompts/README.md) | How the prompts are organized and used |
| [prompts/PHASE-INDEX.md](../prompts/PHASE-INDEX.md) | Every phase and subphase prompt with prerequisites and gates |
| [prompts/SESSION-PROTOCOL.md](../prompts/SESSION-PROTOCOL.md) | Session start, delivery and handoff protocol |
| [prompts/MODEL-STRATEGY.md](../prompts/MODEL-STRATEGY.md) | Claude Code model and effort recommendations |

## Conventions for documents in this folder

- Plain, precise English. No invented metrics, results, customers, certifications, URLs or dates.
- Status words for features and gates: Planned, In progress, Implemented, Verified, Blocked. Validation results: PASS, FAIL, BLOCKED, NOT RUN, NOT APPLICABLE.
- Relative links between repository files. Mermaid diagrams that render on GitHub.
- Update the relevant document in the same pull request as the code it describes ([CONTRIBUTING.md](../CONTRIBUTING.md#9-documentation-and-traceability-in-the-same-change)).
- No `research/` or thesis material.
