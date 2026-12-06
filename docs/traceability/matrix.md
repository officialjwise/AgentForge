# Traceability matrix

| Field | Value |
|---|---|
| Document | Requirements traceability matrix for [SRS-AF-001](../srs/SRS-AF-001.md) version 0.1 |
| Status | Draft; maintained by every implementing session |
| Date | 2026-12-06 |
| Owner | Daniel Amoako Kodua, J-Wise Tech Solutions |

This matrix links every functional (`FR-*`) and nonfunctional (`NFR-*`) requirement in the SRS to its owning phase or subphase, design artifact, implementation location, verification and current status. It is the only place where requirement status is recorded. The SRS defines what is required; this matrix records what has actually been done, with evidence.

> **Current state (2026-12-06).** Only Phase 0A is being implemented. The 55 Phase 0A requirements (WEB and BRD areas) are **In progress (Phase 0A)**. Every other requirement is **Planned**. No requirement is Implemented or Verified yet. Implementation locations outside `apps/website` and `packages/ui` are planned paths that do not exist yet.

## 1. How to read this matrix

| Column | Meaning |
|---|---|
| ID | Requirement ID from the SRS. IDs are never reused or renumbered. |
| Summary | Short paraphrase; the SRS statement and acceptance criterion are authoritative. |
| Phase | Owning phase or subphase from the [phase index](../../prompts/PHASE-INDEX.md). Cross-cutting requirements list the phase that establishes them and stay in force afterwards. |
| Design artifact | ADR, design or planning document that governs the design. Links may point to documents that other writers or later phases create. |
| Implementation location | Where the code or configuration lives or is planned to live. Sessions replace planned locations with concrete paths when they implement. |
| Verification | Method from the SRS (Test, Inspection, Demonstration, Analysis) followed by the planned test suite or review. Sessions replace this with concrete test files, test names and evidence links. |
| Status | **Planned**, **In progress**, **Implemented**, **Verified** or **Blocked** (see section 2). |
| Owning prompt | The prompt file that a session executes to deliver the requirement. |

## 2. Status rules

| Status | Use when | Evidence required |
|---|---|---|
| **Planned** | Approved in the SRS, work not started | None |
| **In progress** | A session in the owning phase is actively implementing it; write as "In progress (Phase X)" | Branch or PR reference |
| **Implemented** | Code, configuration or document is merged on `main` and its acceptance criterion is believed met, but required verification is incomplete (for example a live lab run is still pending) | Merged PR and commit SHA; list of what remains unverified |
| **Verified** | The acceptance criterion was checked by the stated method on the exact merged revision | Evidence link (test output, report, screenshot or review record) with command, environment and result |
| **Blocked** | Work or verification cannot proceed | The blocker, the environment or decision needed, and the next action |

Additional rules:

- A requirement whose verification includes a live Linux lab run is never Verified on the basis of mock or compile-only results. Record those as Implemented with the lab run listed as pending, or as Blocked if the lab is unavailable.
- A visual or browser gate that could not run is Blocked, not Verified.
- A partially met requirement stays In progress or Implemented; it is not split into a new ID. If the owner splits scope, the SRS revision history records it and new IDs are added.
- Validation results inside evidence use PASS, FAIL, BLOCKED, NOT RUN and NOT APPLICABLE.

## 3. How sessions must update this matrix

Every implementing session updates this file **in the same pull request** as the change it describes. The PR template asks for the requirement IDs touched.

1. **At session start**, read the rows for the assigned phase. Confirm the listed design artifacts and prerequisites exist in the repository; do not assume an earlier session completed them. Record discrepancies in the handoff.
2. **When work starts** on a requirement, set its status to "In progress (Phase X)" and add the branch or PR reference in the Verification column.
3. **When the change merges**, replace planned locations with concrete paths (files, modules or packages), replace the planned verification with the actual test files or test names, and set the status to Implemented or Verified according to section 2. Link evidence under `docs/evidence/<phase>/` where it exists.
4. **When verification is blocked**, set Blocked and state the blocker (for example "lab unavailable", "owner decision OD-11 pending") and the next action.
5. **Never** mark a requirement Verified without evidence, change statuses of requirements outside the session's scope, delete rows, or edit SRS statements here. Requirement changes go through an SRS revision approved by the owner; then this matrix gains or updates rows.
6. **At phase close**, check that every requirement owned by the phase is Verified, or is Implemented or Blocked with an explanation that the owner has reviewed. Summarize the counts in the handoff under `docs/planning/handoffs/` and in [`docs/planning/implementation-status.md`](../planning/implementation-status.md).
7. **Keep the coverage table in section 4 consistent** with the rows after each update.

The Phase 0A website session must, before closing 0A, replace the planned Playwright and Vitest entries for WEB and BRD rows with the concrete test files and the Phase 0A evidence links in [`docs/evidence/phase-0a/README.md`](../evidence/phase-0a/README.md).

## 4. Coverage by phase

Counts include both FR and NFR rows. Phases without rows (for example 2, 5, 9 overview files) own phase-level gates rather than individual requirements; their subphases own the rows.

| Phase | Prompt | Requirements | Status |
|---|---|---|---|
| 0A | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) | 55 | In progress (Phase 0A) |
| 0B | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) | 9 | Planned |
| 1 | [01-forgesensor.md](../../prompts/01-forgesensor.md) | 3 | Planned |
| 1A | [01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md) | 4 | Planned |
| 1B | [01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md) | 5 | Planned |
| 1C | [01c-file-network-metadata.md](../../prompts/01c-file-network-metadata.md) | 1 | Planned |
| 1D | [01d-transport-spool-health.md](../../prompts/01d-transport-spool-health.md) | 2 | Planned |
| 2 | [02-forgeforensics.md](../../prompts/02-forgeforensics.md) | 1 | Planned |
| 2A | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) | 12 | Planned |
| 2B | [02b-ingestion-vault-custody.md](../../prompts/02b-ingestion-vault-custody.md) | 5 | Planned |
| 2C | [02c-provenance-timeline-verifier.md](../../prompts/02c-provenance-timeline-verifier.md) | 4 | Planned |
| 3A | [03a-api-foundation-persistence.md](../../prompts/03a-api-foundation-persistence.md) | 5 | Planned |
| 3B | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) | 7 | Planned |
| 4A | [04a-backend-contract-workspace-lifecycle.md](../../prompts/04a-backend-contract-workspace-lifecycle.md) | 3 | Planned |
| 4B | [04b-forgeterminal-execution.md](../../prompts/04b-forgeterminal-execution.md) | 5 | Planned |
| 4C | [04c-container-isolation-egress.md](../../prompts/04c-container-isolation-egress.md) | 2 | Planned |
| 4D | [04d-remote-backends-switching-sensor-mapping.md](../../prompts/04d-remote-backends-switching-sensor-mapping.md) | 2 | Planned |
| 5A | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) | 9 | Planned |
| 5B | [05b-git-github-app.md](../../prompts/05b-git-github-app.md) | 5 | Planned |
| 5C | [05c-build-database-evidence-connectors.md](../../prompts/05c-build-database-evidence-connectors.md) | 2 | Planned |
| 6A | [06a-model-gateway.md](../../prompts/06a-model-gateway.md) | 5 | Planned |
| 6B | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) | 8 | Planned |
| 6C | [06c-forgememory-forgeindex.md](../../prompts/06c-forgememory-forgeindex.md) | 3 | Planned |
| 6D | [06d-forgetest-runner.md](../../prompts/06d-forgetest-runner.md) | 3 | Planned |
| 6E | [06e-forgebrowser-web-tools.md](../../prompts/06e-forgebrowser-web-tools.md) | 3 | Planned |
| 6F | [06f-cli-alpha-end-to-end.md](../../prompts/06f-cli-alpha-end-to-end.md) | 3 | Planned |
| 7 | [07-software-engineering-lifecycle.md](../../prompts/07-software-engineering-lifecycle.md) | 5 | Planned |
| 7A | [07a-forgeartifacts.md](../../prompts/07a-forgeartifacts.md) | 3 | Planned |
| 7B | [07b-specialized-agents.md](../../prompts/07b-specialized-agents.md) | 3 | Planned |
| 7C | [07c-design-preview-validation.md](../../prompts/07c-design-preview-validation.md) | 1 | Planned |
| 7D | [07d-idea-to-application-e2e.md](../../prompts/07d-idea-to-application-e2e.md) | 1 | Planned |
| 8A | [08a-security-scanning-findings.md](../../prompts/08a-security-scanning-findings.md) | 3 | Planned |
| 8B | [08b-cases-forensic-agent-reports.md](../../prompts/08b-cases-forensic-agent-reports.md) | 4 | Planned |
| 9A | [09a-build-provenance-registry.md](../../prompts/09a-build-provenance-registry.md) | 2 | Planned |
| 9B | [09b-aws-testbed-staging-evidence.md](../../prompts/09b-aws-testbed-staging-evidence.md) | 6 | Planned |
| 10A | [10a-observability.md](../../prompts/10a-observability.md) | 4 | Planned |
| 10B | [10b-automations-integrations.md](../../prompts/10b-automations-integrations.md) | 5 | Planned |
| 11A | [11a-design-system-forge-web.md](../../prompts/11a-design-system-forge-web.md) | 5 | Planned |
| 11B | [11b-vscode-extension.md](../../prompts/11b-vscode-extension.md) | 3 | Planned |
| 12 | [12-forgeide.md](../../prompts/12-forgeide.md) | 1 | Planned |
| 12A | [12a-code-oss-fork-branding.md](../../prompts/12a-code-oss-fork-branding.md) | 2 | Planned |
| 12B | [12b-integrated-agent-surfaces.md](../../prompts/12b-integrated-agent-surfaces.md) | 4 | Planned |
| 12C | [12c-signed-builds-updates.md](../../prompts/12c-signed-builds-updates.md) | 1 | Planned |
| 13 | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) | 8 | Planned |
| 14A | [14a-public-website-design.md](../../prompts/14a-public-website-design.md) | 1 | Planned |
| 14B | [14b-public-docs-trust-support.md](../../prompts/14b-public-docs-trust-support.md) | 5 | Planned |
| 14C | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) | 13 | Planned |
| 14D | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) | 8 | Planned |
| 14E | [14e-commercial-launch-readiness.md](../../prompts/14e-commercial-launch-readiness.md) | 1 | Planned |
| **Total** | | **255** | |

## 5. Matrix by area

One table per SRS area. FR rows come first, then NFR rows for the same area.

### WEB: Public website

SRS: [section 10.1](../srs/SRS-AF-001.md#101-public-website-web)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-WEB-001 | Provide the public commercial website as a separate application in apps/website, distinct... | 0A | [ADR-0004](../adr/ADR-0004-public-website-stack.md), [threat-model](../security/threat-model.md) | `apps/website` | Inspection: 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-002 | Home page with the full narrative (hero, lifecycle, IDE preview, agent workflow, sections, pricing preview, FAQ, CTA, footer) | 0A | [design-brief](../design/design-brief.md), [wireframes](../design/wireframes.md) | `apps/website` | Test, Demonstration: Playwright e2e (`apps/website`); Recorded run in phase-0a evidence | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-003 | Provide primary navigation with Product, Agents, Developers/Docs, Enterprise and Pricing... | 0A | [wireframes](../design/wireframes.md), [accessibility-plan](../design/accessibility-plan.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-004 | Provide navigable entry points for: product/features (agents, IDE, CLI, web/cloud,... | 0A | [site-map](../commerce/site-map.md) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-005 | Give every route substantive explanatory content and represent unfinished capabilities... | 0A | [site-map](../commerce/site-map.md), [design-brief](../design/design-brief.md) | `apps/website` | Inspection, Test: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-006 | Source capability, plan, platform and status information from a typed content model in... | 0A | [component-inventory](../design/component-inventory.md), [site-map](../commerce/site-map.md) | `apps/website` | Test: Vitest (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-007 | Label every mock UI, product preview, demo, terminal or IDE illustration and fixture as... | 0A | [component-inventory](../design/component-inventory.md), [design-brief](../design/design-brief.md) | `apps/website` | Test: Vitest (`apps/website`); Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-008 | Implement the interactive agent workflow demonstration (requirements, architecture,... | 0A | [component-inventory](../design/component-inventory.md), [wireframes](../design/wireframes.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-009 | Present an evidence timeline/provenance visualization as an illustrated differentiator,... | 0A | [component-inventory](../design/component-inventory.md), [design-brief](../design/design-brief.md) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-010 | Downloads list planned targets in an unavailable state; no links, installers or install commands | 0A | [release-distribution](../commerce/release-distribution.md), [site-map](../commerce/site-map.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-011 | Present Free, Pro, Teams and Enterprise as planned working hypotheses with a comparison... | 0A | [entitlements-and-billing](../commerce/entitlements-and-billing.md), [site-map](../commerce/site-map.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-012 | Make Sign in, Sign up/early access and Contact actions either lead to a functioning... | 0A | [customer-journey](../commerce/customer-journey.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-013 | Not include live forms, inputs that collect personal data, account creation, support... | 0A | [customer-journey](../commerce/customer-journey.md), [threat-model](../security/threat-model.md) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-014 | Provide a status entry point stating that no monitored service is operating yet | 0A | [site-map](../commerce/site-map.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-015 | Publish changelog and blog/resources entries only for real, dated, owner-approved events... | 0A | [site-map](../commerce/site-map.md) | `apps/website` | Inspection: 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-016 | Provide a documentation and getting-started entry point that explains the planned... | 0A | [public-docs-boundary](../commerce/public-docs-boundary.md), [site-map](../commerce/site-map.md) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-017 | Present trust, security, privacy and terms content as drafts pending owner and legal... | 0A | [site-map](../commerce/site-map.md) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-018 | Provide a third-party notices entry point listing the licenses of bundled fonts, icons,... | 0A | [site-map](../commerce/site-map.md) | `apps/website` | Inspection: 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-019 | Describe planned enterprise capabilities (SSO/OIDC, RBAC/ABAC, audit export, managed... | 0A | [site-map](../commerce/site-map.md), [design-brief](../design/design-brief.md) | `apps/website` | Inspection: 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-020 | Not display testimonials, customer or partner logos, user counts, benchmark results,... | 0A | [design-brief](../design/design-brief.md), [brand-guidelines](../design/brand-guidelines.md) | `apps/website` | Inspection, Test: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-021 | Provide an accessible FAQ using a native disclosure pattern (details/summary) or an... | 0A | [component-inventory](../design/component-inventory.md), [accessibility-plan](../design/accessibility-plan.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-022 | Provide a footer with links to all route groups, draft legal pages, third-party notices... | 0A | [wireframes](../design/wireframes.md), [component-inventory](../design/component-inventory.md) | `apps/website` | Inspection, Test: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-023 | Support dark (default) and light themes from packages/ui tokens, honor... | 0A | [ADR-0005](../adr/ADR-0005-shared-design-tokens.md), [brand-guidelines](../design/brand-guidelines.md) | `apps/website`, `packages/ui` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-024 | Honor prefers-reduced-motion: reduce by disabling non-essential animation, parallax and... | 0A | [accessibility-plan](../design/accessibility-plan.md), [brand-guidelines](../design/brand-guidelines.md) | `apps/website`, `packages/ui` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-025 | Full keyboard operability: skip link, focus order, visible focus, no traps, Escape closes | 0A | [accessibility-plan](../design/accessibility-plan.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-026 | Emit for every route a unique title, description, Open Graph and Twitter metadata; canonical only with an approved origin... | 0A | [site-map](../commerce/site-map.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-027 | Derive canonical, sitemap and social metadata URLs from a single build-time site origin... | 0A | [site-map](../commerce/site-map.md), [threat-model](../security/threat-model.md) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-028 | Generate sitemap.xml from the route registry and a robots.txt appropriate to the... | 0A | [site-map](../commerce/site-map.md), [threat-model](../security/threat-model.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-029 | Make no runtime network request to any origin other than its own: no third-party CDN,... | 0A | [threat-model](../security/threat-model.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-030 | Set no cookies and collect no personal data. Any future analytics shall be... | 0A | [threat-model](../security/threat-model.md), [SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-031 | Provide branded, accessible not-found and error pages that offer navigation to the main... | 0A | [wireframes](../design/wireframes.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-032 | Contain no broken internal links or fragment anchors. | 0A | [site-map](../commerce/site-map.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-033 | Lay out correctly at about 1440, 1024, 768 and 390 px viewport widths without horizontal... | 0A | [wireframes](../design/wireframes.md) | `apps/website` | Test, Demonstration: Playwright e2e (`apps/website`); Recorded run in phase-0a evidence | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-034 | Render without hydration warnings, uncaught exceptions or console errors. | 0A | [design-brief](../design/design-brief.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-035 | Keep preview fixtures in a website-local module clearly named as fixtures, separate from... | 0A | [component-inventory](../design/component-inventory.md) | `apps/website` | Inspection: 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-036 | Be runnable for owner review with documented commands: pnpm dev serving... | 0A | [ADR-0004](../adr/ADR-0004-public-website-stack.md) | `apps/website` | Demonstration: Recorded run in phase-0a evidence | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-037 | Include recorded evidence: exact commands and exit codes for lint, typecheck, build, unit... | 0A | [phase-0a evidence](../evidence/phase-0a/README.md) | `apps/website` | Inspection: 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-WEB-038 | Phase 14A integration with real sign-in, sandbox checkout, signed downloads, docs, status and support | 14A | [ADR-0002](../adr/ADR-0002-website-first-sequencing.md), [customer-journey](../commerce/customer-journey.md) | `apps/website` | Test, Demonstration: Playwright e2e (`apps/website`); Recorded run in phase-0a evidence | Planned | [14a-public-website-design.md](../../prompts/14a-public-website-design.md) |
| NFR-WEB-001 | Target WCAG 2.2 Level AA conformance on every route in both themes. | 0A | [accessibility-plan](../design/accessibility-plan.md) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-002 | Meet a contrast ratio of at least 4.5:1 for normal text, 3:1 for large text | 0A | [accessibility-plan](../design/accessibility-plan.md), [brand-guidelines](../design/brand-guidelines.md) | `apps/website`, `packages/ui` | Test: Vitest (`packages/ui`); Vitest (`apps/website`); Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-003 | Provide pointer targets of at least 24 by 24 CSS px or equivalent spacing (WCAG 2.2 SC... | 0A | [accessibility-plan](../design/accessibility-plan.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-004 | Use semantic structure: lang attribute, exactly one h1 per page, header/nav/main/footer... | 0A | [accessibility-plan](../design/accessibility-plan.md), [component-inventory](../design/component-inventory.md) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-005 | Meet the Core Web Vitals "good" thresholds as lab targets on key routes (Largest... | 0A | [performance-budget](../design/performance-budget.md) | `apps/website` | Test, Analysis: Playwright e2e (`apps/website`); Measured report in phase-0a evidence | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-006 | Prerender all content routes statically at build time and use client-side JavaScript only... | 0A | [ADR-0004](../adr/ADR-0004-public-website-stack.md), [performance-budget](../design/performance-budget.md) | `apps/website` | Inspection: build route summary in the phase-0a evidence; client components listed in `apps/website/README.md` | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-007 | Send security headers on HTML responses: a CSP with default-src 'self', object-src... | 0A | [threat-model](../security/threat-model.md) (AR-0A-01) | `apps/website` | Test: Playwright `e2e/navigation.spec.ts` asserts each header and CSP directive | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-008 | Expose only explicitly public, non-secret configuration (site origin, indexing flag) to... | 0A | [threat-model](../security/threat-model.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-009 | Lock exact dependency versions in pnpm-lock.yaml, avoid floating latest ranges, run a... | 0A | [threat-model](../security/threat-model.md), [ADR-0004](../adr/ADR-0004-public-website-stack.md) | `apps/website` | Test, Inspection: Playwright e2e (`apps/website`); 0A PR review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-010 | Be verified in the latest stable Chromium through Playwright in Phase 0A | 0A | [accessibility-plan](../design/accessibility-plan.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-011 | Build, run and test on the 8 GiB owner workstation without other heavy services running | 0A | [performance-budget](../design/performance-budget.md) | `apps/website` | Analysis: Measured report in phase-0a evidence | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-WEB-012 | Build without network access once dependencies are installed (fonts and assets vendored... | 0A | [ADR-0004](../adr/ADR-0004-public-website-stack.md) | `apps/website` | Test: Playwright e2e (`apps/website`) | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |

### BRD: Brand and design system

SRS: [section 10.2](../srs/SRS-AF-001.md#102-brand-and-design-system-brd)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-BRD-001 | Provide an original AgentForge wordmark and simple vector mark as SVG with a written... | 0A | [brand-guidelines](../design/brand-guidelines.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `packages/ui`, `apps/website` (brand assets) | Inspection: Review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-BRD-002 | Provide design tokens as framework-neutral CSS custom properties and a typed TypeScript... | 0A | [brand-guidelines](../design/brand-guidelines.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `packages/ui` | Test: Vitest `packages/ui/test/tokens.test.ts` (whole-block CSS and TypeScript comparison, token families, both themes); review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-BRD-003 | Keep packages/ui independent of Next.js, React and the marketing site so that Forge Web,... | 0A | [brand-guidelines](../design/brand-guidelines.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `packages/ui` | Inspection, Test: Vitest token tests (`packages/ui`); review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-BRD-004 | Define motion tokens with reduced-motion equivalents and focus-ring tokens that meet the... | 0A | [brand-guidelines](../design/brand-guidelines.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `packages/ui` | Test: Vitest `packages/ui/test/tokens.test.ts` (reduced-motion value for every motion token; focus ring at least 3:1 on every surface, both themes); review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-BRD-005 | Document brand guidelines (mark usage, clear space, color, typography, iconography, voice... | 0A | [brand-guidelines](../design/brand-guidelines.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `docs/design/brand-guidelines.md`, `THIRD_PARTY_NOTICES.md` | Inspection: Review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| FR-BRD-006 | Extend the tokens into an accessible shared component library for Forge Web, the customer... | 11A | [brand-guidelines](../design/brand-guidelines.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `packages/ui` (components), `apps/web` | Test: Component tests; automated accessibility scans | Planned | [11a-design-system-forge-web.md](../../prompts/11a-design-system-forge-web.md) |
| NFR-BRD-001 | Verify by unit test that every semantic text and surface token pair meets NFR-WEB-002... | 0A | [brand-guidelines](../design/brand-guidelines.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `packages/ui` | Test: Vitest token tests (`packages/ui`); review | In progress (Phase 0A) | [00a-public-website-first.md](../../prompts/00a-public-website-first.md) |
| NFR-BRD-002 | Target WCAG 2.2 Level AA on every user-facing surface (Forge Web, customer portal, docs... | 11A | [brand-guidelines](../design/brand-guidelines.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | All user-facing apps | Test, Inspection: Automated accessibility scans in each surface's CI | Planned | [11a-design-system-forge-web.md](../../prompts/11a-design-system-forge-web.md) |

### SEN: ForgeSensor

SRS: [section 10.3](../srs/SRS-AF-001.md#103-forgesensor-sen)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-SEN-001 | Provide scripts/verify-ebpf-env.sh whose default mode is a non-root, read-only inventory... | 0B | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `scripts/verify-ebpf-env.sh` | Test: Script tests (missing tools, missing BTF, path safety, exit codes) on macOS and Linux CI; lab run of `--generate-vmlinux` | Planned | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| FR-SEN-002 | Provide a portable C++20 library with explicit EventSource, Normalizer, EventSink, Clock,... | 1A | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Test: GoogleTest on macOS and Linux compile-only CI | Planned | [01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md) |
| FR-SEN-003 | Provide a mock EventSource emitting deterministic synthetic events labeled synthetic in... | 1A | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Test: GoogleTest | Planned | [01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md) |
| FR-SEN-004 | Manage resources with RAII, move-only handles, bounded queues, explicit error types,... | 1A | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Inspection, Test: clang-tidy; sanitizer shutdown tests | Planned | [01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md) |
| FR-SEN-005 | Provide a Linux eBPF adapter built from restricted C CO-RE programs and a libbpf... | 1B | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor/ebpf` | Test, Demonstration: GoogleTest and libFuzzer (macOS, Linux compile-only CI); live lab integration via `ssh agentforge-lab` | Planned | [01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md) |
| FR-SEN-006 | Capture process exec and exit events with PID plus process start time, parent, boot ID,... | 1B | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Test: GoogleTest and libFuzzer (macOS, Linux compile-only CI); live lab integration via `ssh agentforge-lab` | Planned | [01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md) |
| FR-SEN-007 | Parse kernel records through a stable, versioned event layout with bounds checking and... | 1B | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Test: GoogleTest and libFuzzer (macOS, Linux compile-only CI); live lab integration via `ssh agentforge-lab` | Planned | [01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md) |
| FR-SEN-008 | Detect attach failures and unsupported hooks, expose a degraded mode with explicit status | 1B | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Test: GoogleTest and libFuzzer (macOS, Linux compile-only CI); live lab integration via `ssh agentforge-lab` | Planned | [01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md) |
| FR-SEN-009 | Run the eBPF loader with the minimum capabilities required (CAP_BPF and CAP_PERFMON where... | 1B | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Inspection, Test: GoogleTest and libFuzzer (macOS, Linux compile-only CI); live lab integration via `ssh agentforge-lab` | Planned | [01b-linux-ebpf-process-events.md](../../prompts/01b-linux-ebpf-process-events.md) |
| FR-SEN-010 | Restrict collection to allowlisted cgroups or workspaces and capture only selected file... | 1C | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Test: GoogleTest and libFuzzer (macOS, Linux compile-only CI); live lab integration via `ssh agentforge-lab` | Planned | [01c-file-network-metadata.md](../../prompts/01c-file-network-metadata.md) |
| FR-SEN-011 | Attribute events to workspace and run identity through WorkloadResolver, handle PID reuse... | 1D | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Test: GoogleTest and libFuzzer (macOS, Linux compile-only CI); live lab integration via `ssh agentforge-lab` | Planned | [01d-transport-spool-health.md](../../prompts/01d-transport-spool-health.md) |
| FR-SEN-012 | Transport events through a bounded buffer and, where required, a durable encrypted spool... | 1D | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Test: GoogleTest and libFuzzer (macOS, Linux compile-only CI); live lab integration via `ssh agentforge-lab` | Planned | [01d-transport-spool-health.md](../../prompts/01d-transport-spool-health.md) |
| NFR-SEN-001 | Measure CPU, memory, throughput, p50/p95/p99 event latency and dropped events on recorded... | 1 | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Analysis: Benchmark report (Google Benchmark, lab) | Planned | [01-forgesensor.md](../../prompts/01-forgesensor.md) |
| NFR-SEN-002 | Run AddressSanitizer and UndefinedBehaviorSanitizer (and ThreadSanitizer where supported,... | 1A | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Test: GoogleTest and libFuzzer (macOS, Linux compile-only CI); live lab integration via `ssh agentforge-lab` | Planned | [01a-sensor-portable-core.md](../../prompts/01a-sensor-portable-core.md) |
| NFR-SEN-003 | Declare a kernel and architecture support matrix in which a target is "validated" only... | 1 | [ADR-0008](../adr/ADR-0008-native-linux-target-and-validation-lab.md), [linux-validation](../operations/linux-validation.md) | `native/forge-sensor` | Inspection, Test: Support matrix review; unsupported-kernel tests | Planned | [01-forgesensor.md](../../prompts/01-forgesensor.md) |

### FOR: ForgeForensics

SRS: [section 10.4](../srs/SRS-AF-001.md#104-forgeforensics-for)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-FOR-001 | Serialize evidence envelopes canonically (a versioned deterministic encoding or RFC 8785... | 2A | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| FR-FOR-002 | Sign evidence batches and manifests with keys held in KMS or an enrolled collector... | 2A | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| FR-FOR-003 | Maintain per-source ordered hash chains with predecessor references and periodic... | 2B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02b-ingestion-vault-custody.md](../../prompts/02b-ingestion-vault-custody.md) |
| FR-FOR-004 | Provide append-only ingestion that rejects invalid signatures, schema violations and... | 2B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02b-ingestion-vault-custody.md](../../prompts/02b-ingestion-vault-custody.md) |
| FR-FOR-005 | Provide a local development vault, documented as having weaker guarantees than the... | 2B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test, Inspection: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02b-ingestion-vault-custody.md](../../prompts/02b-ingestion-vault-custody.md) |
| FR-FOR-006 | Record chain-of-custody events (acquisition, transfer, verification, access, derivative... | 2B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02b-ingestion-vault-custody.md](../../prompts/02b-ingestion-vault-custody.md) |
| FR-FOR-007 | Build a W3C PROV-inspired provenance graph of entities, activities and agents with typed... | 2C | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02c-provenance-timeline-verifier.md](../../prompts/02c-provenance-timeline-verifier.md) |
| FR-FOR-008 | Reconstruct deterministic timelines with explicit partial ordering and clock uncertainty | 2C | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02c-provenance-timeline-verifier.md](../../prompts/02c-provenance-timeline-verifier.md) |
| FR-FOR-009 | Provide an offline verification CLI that checks canonical form, hashes, signatures,... | 2C | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test, Demonstration: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02c-provenance-timeline-verifier.md](../../prompts/02c-provenance-timeline-verifier.md) |
| NFR-FOR-001 | Produce byte-identical canonical forms, hashes and verification reports for identical... | 2A | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| NFR-FOR-002 | Detect every case in the controlled alteration suite (modified byte, reordered, deleted,... | 2C | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Test: GoogleTest golden vectors and alteration suite; offline verifier tests; lab end-to-end (2C) | Planned | [02c-provenance-timeline-verifier.md](../../prompts/02c-provenance-timeline-verifier.md) |
| NFR-FOR-003 | Measure ingestion and verification throughput and latency on recorded hardware | 2 | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [module-map](../architecture/module-map.md) | `native/forge-forensics`, `native/evidence-integrity`, `native/provenance-engine` | Analysis: Benchmark report | Planned | [02-forgeforensics.md](../../prompts/02-forgeforensics.md) |

### EVD: Evidence contract

SRS: [section 10.5](../srs/SRS-AF-001.md#105-evidence-contract-evd)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-EVD-001 | Define evidence contract version 1 with schema_version and a globally unique evidence_id,... | 0B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [api/conventions](../api/conventions.md) | `packages/contracts`, `packages/protobuf` | Test, Inspection: Schema validation and CI contract drift check | Planned | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| FR-EVD-002 | Derive tenant_id on every evidence record from the authenticated identity of the... | 2A | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [api/conventions](../api/conventions.md) | `packages/contracts`, `packages/protobuf` | Test: Schema validation and CI contract drift check | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| FR-EVD-003 | Record source and ordering fields: source ID and type, collector identity and version,... | 2A | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [api/conventions](../api/conventions.md) | `packages/contracts`, `packages/protobuf` | Test: Schema validation and CI contract drift check | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| FR-EVD-004 | Record event_time_utc, observed_time_utc, ingest_time_utc, monotonic time with boot... | 2A | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [api/conventions](../api/conventions.md) | `packages/contracts`, `packages/protobuf` | Test: Schema validation and CI contract drift check | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| FR-EVD-005 | Record actor and workload identity with resolution method | 2A | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [api/conventions](../api/conventions.md) | `packages/contracts`, `packages/protobuf` | Test: Schema validation and CI contract drift check | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| FR-EVD-006 | Record payload classification, redacted normalized metadata, a raw evidence object... | 2A | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [api/conventions](../api/conventions.md) | `packages/contracts`, `packages/protobuf` | Test, Inspection: Schema validation and CI contract drift check | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| FR-EVD-007 | Treat a null evidence field as unknown and never populate fields with guessed or default... | 2A | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [api/conventions](../api/conventions.md) | `packages/contracts`, `packages/protobuf` | Test: Schema validation and CI contract drift check | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| NFR-EVD-001 | Evolve contracts compatibly: additive changes only within a major version | 0B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [api/conventions](../api/conventions.md) | `packages/contracts`, `packages/protobuf` | Test: Schema validation and CI contract drift check | Planned | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |

### IDN: Identity and control plane

SRS: [section 10.6](../srs/SRS-AF-001.md#106-identity-and-control-plane-idn)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-IDN-001 | Provide a strict TypeScript control-plane API on NestJS with the Fastify adapter | 3A | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/api-gateway`, `services/identity`, `services/evidence-api` | Test: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03a-api-foundation-persistence.md](../../prompts/03a-api-foundation-persistence.md) |
| FR-IDN-002 | Persist control-plane data in PostgreSQL through explicit reviewed migrations with... | 3A | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/api-gateway`, `services/identity`, `services/evidence-api` | Test: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03a-api-foundation-persistence.md](../../prompts/03a-api-foundation-persistence.md) |
| FR-IDN-003 | Return typed stable error codes, assign correlation IDs, propagate trace context, write... | 3A | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/api-gateway`, `services/identity`, `services/evidence-api` | Test: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03a-api-foundation-persistence.md](../../prompts/03a-api-foundation-persistence.md) |
| FR-IDN-004 | Authenticate users through OIDC (Keycloak or another approved provider) with PKCE for... | 3B | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/api-gateway`, `services/identity`, `services/evidence-api` | Test: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |
| FR-IDN-005 | Model users, tenants, organizations, projects, memberships and roles | 3B | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/api-gateway`, `services/identity`, `services/evidence-api` | Test: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |
| FR-IDN-006 | Authorize every request server-side with RBAC and ABAC policies, derive the tenant from... | 3B | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/api-gateway`, `services/identity`, `services/evidence-api` | Test: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |
| FR-IDN-007 | Provide an evidence API with case-scoped, read-only-by-default access and audited reads... | 3B | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/evidence-api` | Test: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |
| FR-IDN-008 | Share one OIDC identity across website, customer portal, IDE, CLI and cloud, provide... | 3B | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/api-gateway`, `services/identity`, `services/evidence-api` | Test, Inspection: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |
| NFR-IDN-001 | Document rate limits, scopes and retry semantics per endpoint class | 3A | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/api-gateway`, `services/identity`, `services/evidence-api` | Inspection, Analysis: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03a-api-foundation-persistence.md](../../prompts/03a-api-foundation-persistence.md) |
| NFR-IDN-002 | Cover every endpoint, role and tenant relationship in automated authorization tests | 3B | [api/conventions](../api/conventions.md), [trust-domains](../architecture/trust-domains.md) | `services/api-gateway`, `services/identity`, `services/evidence-api` | Test: Integration tests with disposable PostgreSQL and identity provider; authorization matrix suite | Planned | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |

### RUN: Runtime and backends

SRS: [section 10.7](../srs/SRS-AF-001.md#107-runtime-and-backends-run)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-RUN-001 | Define a common BackendAdapter contract for registration, capability report, health,... | 4A | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/sandbox-manager` | Test: Adapter contract suite; lab isolation tests (4C, 4D) | Planned | [04a-backend-contract-workspace-lifecycle.md](../../prompts/04a-backend-contract-workspace-lifecycle.md) |
| FR-RUN-002 | Manage workspace and run lifecycles with explicit states, distinguishing disconnect from... | 4A | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/sandbox-manager` | Test: Adapter contract suite; lab isolation tests (4C, 4D) | Planned | [04a-backend-contract-workspace-lifecycle.md](../../prompts/04a-backend-contract-workspace-lifecycle.md) |
| FR-RUN-003 | Allow local execution only with explicit workspace authorization and least privilege,... | 4A | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/sandbox-manager` | Test, Demonstration: Adapter contract suite; lab isolation tests (4C, 4D) | Planned | [04a-backend-contract-workspace-lifecycle.md](../../prompts/04a-backend-contract-workspace-lifecycle.md) |
| FR-RUN-004 | Run untrusted code by default in an isolated per-run sandbox: non-root, read-only root... | 4C | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/sandbox-manager` | Test: Adapter contract suite; lab isolation tests (4C, 4D) | Planned | [04c-container-isolation-egress.md](../../prompts/04c-container-isolation-egress.md) |
| FR-RUN-005 | Broker secrets as short-lived scoped credentials injected per run and never copy secrets... | 4C | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/sandbox-manager` | Test: Adapter contract suite; lab isolation tests (4C, 4D) | Planned | [04c-container-isolation-egress.md](../../prompts/04c-container-isolation-egress.md) |
| FR-RUN-006 | Enroll self-hosted and remote backends with mutual authentication, treat a remote URL as... | 4D | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/sandbox-manager` | Test: Adapter contract suite; lab isolation tests (4C, 4D) | Planned | [04d-remote-backends-switching-sensor-mapping.md](../../prompts/04d-remote-backends-switching-sensor-mapping.md) |
| FR-RUN-007 | Switch backends without losing project context and never silently migrate a running task,... | 4D | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/sandbox-manager` | Test: Adapter contract suite; lab isolation tests (4C, 4D) | Planned | [04d-remote-backends-switching-sensor-mapping.md](../../prompts/04d-remote-backends-switching-sensor-mapping.md) |
| FR-RUN-008 | Add Kubernetes (EKS) and gVisor-based execution backends only after coverage and... | 9B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/sandbox-manager`, `infrastructure/kubernetes` | Test: Adapter contract suite; lab isolation tests (4C, 4D) | Planned | [09b-aws-testbed-staging-evidence.md](../../prompts/09b-aws-testbed-staging-evidence.md) |
| NFR-RUN-001 | Leave no descendant processes, containers, mounts or credentials after cancel or timeout,... | 4B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/sandbox-manager` | Test: Adapter contract suite; lab isolation tests (4C, 4D) | Planned | [04b-forgeterminal-execution.md](../../prompts/04b-forgeterminal-execution.md) |

### TRM: ForgeTerminal

SRS: [section 10.8](../srs/SRS-AF-001.md#108-forgeterminal-trm)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-TRM-001 | Execute commands as real OS processes in the selected sandbox through argv-based... | 4B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | ForgeTerminal Go worker (location set in 4B) | Test: Go tests with race detector; process-tree cleanup tests | Planned | [04b-forgeterminal-execution.md](../../prompts/04b-forgeterminal-execution.md) |
| FR-TRM-002 | Separate persistent PTY sessions from noninteractive jobs, run each in its own process... | 4B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | ForgeTerminal Go worker (location set in 4B) | Test: Go tests with race detector; process-tree cleanup tests | Planned | [04b-forgeterminal-execution.md](../../prompts/04b-forgeterminal-execution.md) |
| FR-TRM-003 | Bound captured output per stream and per run with explicit truncation markers. | 4B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | ForgeTerminal Go worker (location set in 4B) | Test: Go tests with race detector; process-tree cleanup tests | Planned | [04b-forgeterminal-execution.md](../../prompts/04b-forgeterminal-execution.md) |
| FR-TRM-004 | Stream terminal sessions over an authenticated, per-session authorized channel to an... | 4B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | ForgeTerminal Go worker (location set in 4B) | Test: Go tests with race detector; process-tree cleanup tests | Planned | [04b-forgeterminal-execution.md](../../prompts/04b-forgeterminal-execution.md) |

### MCP: ForgeMCP

SRS: [section 10.9](../srs/SRS-AF-001.md#109-forgemcp-mcp)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-MCP-001 | Provide its own MCP gateway built on pinned official MCP SDKs, supporting local stdio and... | 5A | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/mcp-gateway`, `mcp-servers/*` | Test: Gateway integration tests with first-party test servers; injection fixtures | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| FR-MCP-002 | Validate and pin tool metadata, schemas and versions of trusted servers | 5A | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/mcp-gateway`, `mcp-servers/*` | Test: Gateway integration tests with first-party test servers; injection fixtures | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| FR-MCP-003 | Authorize remote MCP servers according to the selected MCP specification with OAuth... | 5A | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/mcp-gateway`, `mcp-servers/*` | Test: Gateway integration tests with first-party test servers; injection fixtures | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| FR-MCP-004 | Provide first-party MCP servers in this order: filesystem/workspace (restricted roots,... | 5C | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/mcp-gateway`, `mcp-servers/*` | Test: Gateway integration tests with first-party test servers; injection fixtures | Planned | [05c-build-database-evidence-connectors.md](../../prompts/05c-build-database-evidence-connectors.md) |
| FR-MCP-005 | Expose evidence only through read-only scoped queries and redacted exports | 5C | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `services/mcp-gateway`, `mcp-servers/*` | Test: Gateway integration tests with first-party test servers; injection fixtures | Planned | [05c-build-database-evidence-connectors.md](../../prompts/05c-build-database-evidence-connectors.md) |

### GIT: Git and GitHub

SRS: [section 10.10](../srs/SRS-AF-001.md#1010-git-and-github-git)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-GIT-001 | Integrate with GitHub through a GitHub App with repository-specific permissions and... | 5B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `mcp-servers/github` | Test: Sandbox repository integration tests; webhook replay tests | Planned | [05b-git-github-app.md](../../prompts/05b-git-github-app.md) |
| FR-GIT-002 | Clone an allowed repository and ref into an isolated worktree, create task branches and... | 5B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `mcp-servers/github` | Test: Sandbox repository integration tests; webhook replay tests | Planned | [05b-git-github-app.md](../../prompts/05b-git-github-app.md) |
| FR-GIT-003 | Enforce branch protection and required human reviews, prevent an agent from approving its... | 5B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `mcp-servers/github` | Test: Sandbox repository integration tests; webhook replay tests | Planned | [05b-git-github-app.md](../../prompts/05b-git-github-app.md) |
| FR-GIT-004 | Bind merges to the expected head SHA and required checks, use only merge, rebase or... | 5B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `mcp-servers/github` | Test: Sandbox repository integration tests; webhook replay tests | Planned | [05b-git-github-app.md](../../prompts/05b-git-github-app.md) |
| FR-GIT-005 | Verify GitHub webhook signatures, record provider delivery and event IDs | 5B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `mcp-servers/github` | Test: Sandbox repository integration tests; webhook replay tests | Planned | [05b-git-github-app.md](../../prompts/05b-git-github-app.md) |

### POL: Policy and approval

SRS: [section 10.11](../srs/SRS-AF-001.md#1011-policy-and-approval-pol)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-POL-001 | Pass every externally consequential action through a deterministic, deny-by-default... | 5A | [trust-domains](../architecture/trust-domains.md), [threat-model](../security/threat-model.md) | Policy and approval module (location set in 5A) | Test: Policy unit tests; approval-binding suite | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| FR-POL-002 | Bind each approval to the exact action, tool schema and version, normalized arguments,... | 5A | [trust-domains](../architecture/trust-domains.md), [threat-model](../security/threat-model.md) | Policy and approval module (location set in 5A) | Test: Policy unit tests; approval-binding suite | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| FR-POL-003 | Provide an approval inbox with separation of duties, requiring a different human or role... | 5A | [trust-domains](../architecture/trust-domains.md), [threat-model](../security/threat-model.md) | Policy and approval module (location set in 5A) | Test: Policy unit tests; approval-binding suite | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| FR-POL-004 | Enforce the Ask, Plan, Edit, Agent, Autonomous, Security and Forensics modes as... | 5A | [trust-domains](../architecture/trust-domains.md), [threat-model](../security/threat-model.md) | Policy and approval module (location set in 5A) | Test: Policy unit tests; approval-binding suite | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| FR-POL-005 | Record each policy decision and approval with IDs linked to evidence, fail closed for... | 5A | [trust-domains](../architecture/trust-domains.md), [threat-model](../security/threat-model.md) | Policy and approval module (location set in 5A) | Test: Policy unit tests; approval-binding suite | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |
| NFR-POL-001 | Reject 100% of replayed, expired, argument-modified, schema-changed and cross-tenant... | 5A | [trust-domains](../architecture/trust-domains.md), [threat-model](../security/threat-model.md) | Policy and approval module (location set in 5A) | Test: Policy unit tests; approval-binding suite | Planned | [05a-policy-approval-mcp-gateway.md](../../prompts/05a-policy-approval-mcp-gateway.md) |

### MOD: Model gateway

SRS: [section 10.12](../srs/SRS-AF-001.md#1012-model-gateway-mod)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-MOD-001 | Define a provider-neutral model interface covering streaming, tool calls, structured... | 6A | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/model-gateway` | Test: Adapter conformance tests with recorded mock responses | Planned | [06a-model-gateway.md](../../prompts/06a-model-gateway.md) |
| FR-MOD-002 | Discover model IDs, capabilities, context windows and pricing from provider documentation... | 6A | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/model-gateway` | Inspection, Test: Adapter conformance tests with recorded mock responses | Planned | [06a-model-gateway.md](../../prompts/06a-model-gateway.md) |
| FR-MOD-003 | Keep provider keys only server-side in a secret manager or an ignored local environment | 6A | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/model-gateway` | Test: Adapter conformance tests with recorded mock responses | Planned | [06a-model-gateway.md](../../prompts/06a-model-gateway.md) |
| FR-MOD-004 | Record model ID, provider, run and step IDs, invocation timestamps, token usage, tool... | 6A | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/model-gateway` | Test: Adapter conformance tests with recorded mock responses | Planned | [06a-model-gateway.md](../../prompts/06a-model-gateway.md) |
| FR-MOD-005 | Enforce per-tenant and per-run cost quotas, token budgets, concurrency limits, timeouts... | 6A | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/model-gateway` | Test: Adapter conformance tests with recorded mock responses | Planned | [06a-model-gateway.md](../../prompts/06a-model-gateway.md) |

### HAR: ForgeHarness and orchestration

SRS: [section 10.13](../srs/SRS-AF-001.md#1013-forgeharness-and-orchestration-har)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-HAR-001 | Implement a provider-independent agent loop with a tool registry, typed tool input/output... | 6B | [module-map](../architecture/module-map.md), [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator` | Test: pytest with mock provider; crash-injection suite | Planned | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) |
| FR-HAR-002 | Implement the durable run state machine queued, planning, awaiting_approval, running,... | 6B | [module-map](../architecture/module-map.md), [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator` | Test: pytest with mock provider; crash-injection suite | Planned | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) |
| FR-HAR-003 | Give every step an idempotency key, attempt ID, parent task and trace IDs, budget,... | 6B | [module-map](../architecture/module-map.md), [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator` | Test: pytest with mock provider; crash-injection suite | Planned | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) |
| FR-HAR-004 | Provide workspace file tools (read, list, search, create, edit, delete) constrained to... | 6B | [module-map](../architecture/module-map.md), [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator` | Test: pytest with mock provider; crash-injection suite | Planned | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) |
| FR-HAR-005 | Enforce step, token, time, cost, concurrency and output limits, support pause, resume and... | 6B | [module-map](../architecture/module-map.md), [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator` | Test: pytest with mock provider; crash-injection suite | Planned | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) |
| FR-HAR-006 | Treat repository content, fetched pages and tool output as untrusted (including prompt... | 6B | [module-map](../architecture/module-map.md), [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator` | Test: pytest with mock provider; crash-injection suite | Planned | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) |
| NFR-HAR-001 | Produce zero duplicate consequential side effects when a worker is killed at every tool... | 6B | [module-map](../architecture/module-map.md), [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator` | Test: pytest with mock provider; crash-injection suite | Planned | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) |

### MEM: ForgeMemory and ForgeIndex

SRS: [section 10.14](../srs/SRS-AF-001.md#1014-forgememory-and-forgeindex-mem)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-MEM-001 | Provide durable session state, structured engineering notes, task plans, checkpoints and... | 6C | [module-map](../architecture/module-map.md) | `services/agent-orchestrator` (ForgeMemory, ForgeIndex) | Test: pytest with disposable PostgreSQL; tenant isolation tests | Planned | [06c-forgememory-forgeindex.md](../../prompts/06c-forgememory-forgeindex.md) |
| FR-MEM-002 | Give each run a tenant-scoped scratchpad for explicit notes, temporary scripts and... | 6C | [module-map](../architecture/module-map.md) | `services/agent-orchestrator` (ForgeMemory, ForgeIndex) | Test: pytest with disposable PostgreSQL; tenant isolation tests | Planned | [06c-forgememory-forgeindex.md](../../prompts/06c-forgememory-forgeindex.md) |
| FR-MEM-003 | Index only authorized workspace content using ripgrep, Tree-sitter and LSP adapters with... | 6C | [module-map](../architecture/module-map.md) | `services/agent-orchestrator` (ForgeMemory, ForgeIndex) | Test: pytest with disposable PostgreSQL; tenant isolation tests | Planned | [06c-forgememory-forgeindex.md](../../prompts/06c-forgememory-forgeindex.md) |

### TST: ForgeTest

SRS: [section 10.15](../srs/SRS-AF-001.md#1015-forgetest-tst)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-TST-001 | Discover and run tests through framework-aware adapters for TypeScript/JavaScript,... | 6D | [module-map](../architecture/module-map.md) | `services/agent-orchestrator` (ForgeTest adapters) | Test: Report parser fixtures per framework | Planned | [06d-forgetest-runner.md](../../prompts/06d-forgetest-runner.md) |
| FR-TST-002 | Parse native test reports into results that distinguish passed, failed, skipped and... | 6D | [module-map](../architecture/module-map.md) | `services/agent-orchestrator` (ForgeTest adapters) | Test: Report parser fixtures per framework | Planned | [06d-forgetest-runner.md](../../prompts/06d-forgetest-runner.md) |
| FR-TST-003 | Never weaken, skip or delete tests to obtain a pass and shall not equate a command's exit... | 6D | [module-map](../architecture/module-map.md) | `services/agent-orchestrator` (ForgeTest adapters) | Test, Inspection: Report parser fixtures per framework | Planned | [06d-forgetest-runner.md](../../prompts/06d-forgetest-runner.md) |

### BRW: ForgeBrowser and web tools

SRS: [section 10.16](../srs/SRS-AF-001.md#1016-forgebrowser-and-web-tools-brw)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-BRW-001 | Provide a TypeScript/Playwright browser worker with ephemeral, isolated per-run contexts... | 6E | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | ForgeBrowser worker (location set in 6E) | Test: Playwright worker tests against a local test site; SSRF fixtures | Planned | [06e-forgebrowser-web-tools.md](../../prompts/06e-forgebrowser-web-tools.md) |
| FR-BRW-002 | Enforce URL and egress policy with SSRF protection on redirects and DNS resolution,... | 6E | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | ForgeBrowser worker (location set in 6E) | Test: Playwright worker tests against a local test site; SSRF fixtures | Planned | [06e-forgebrowser-web-tools.md](../../prompts/06e-forgebrowser-web-tools.md) |
| FR-BRW-003 | Require policy approval for external submissions, account changes and other consequential... | 6E | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | ForgeBrowser worker (location set in 6E) | Test: Playwright worker tests against a local test site; SSRF fixtures | Planned | [06e-forgebrowser-web-tools.md](../../prompts/06e-forgebrowser-web-tools.md) |
| FR-BRW-004 | Provide optional ForgeComputer graphical desktop and browser interaction as an isolated,... | 12B | [module-map](../architecture/module-map.md), [threat-model](../security/threat-model.md) | `apps/desktop-ide` (ForgeComputer adapter) | Test, Inspection: Playwright worker tests against a local test site; SSRF fixtures | Planned | [12b-integrated-agent-surfaces.md](../../prompts/12b-integrated-agent-surfaces.md) |

### ART: ForgeArtifacts

SRS: [section 10.17](../srs/SRS-AF-001.md#1017-forgeartifacts-art)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-ART-001 | Store artifacts (SRS, designs, wireframes, previews, tests, traces) as versioned records... | 7A | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | ForgeArtifacts module (location set in 7A) | Test: API tests; XSS and preview-isolation fixtures | Planned | [07a-forgeartifacts.md](../../prompts/07a-forgeartifacts.md) |
| FR-ART-002 | Render Markdown, sanitized Mermaid/PlantUML, OpenAPI, ERDs and wireframe/design previews... | 7C | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | ForgeArtifacts module (location set in 7A) | Test: API tests; XSS and preview-isolation fixtures | Planned | [07c-design-preview-validation.md](../../prompts/07c-design-preview-validation.md) |
| FR-ART-003 | Bind approvals to exact artifact revisions, invalidate dependent approvals when an... | 7A | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | ForgeArtifacts module (location set in 7A) | Test: API tests; XSS and preview-isolation fixtures | Planned | [07a-forgeartifacts.md](../../prompts/07a-forgeartifacts.md) |
| FR-ART-004 | Track design choices separately from unconfirmed assumptions in artifacts. | 7A | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | ForgeArtifacts module (location set in 7A) | Inspection: API tests; XSS and preview-isolation fixtures | Planned | [07a-forgeartifacts.md](../../prompts/07a-forgeartifacts.md) |

### LIF: Software engineering lifecycle

SRS: [section 10.18](../srs/SRS-AF-001.md#1018-software-engineering-lifecycle-lif)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-LIF-001 | Support a full lifecycle mode with the ten stages and gates in the table above, producing... | 7 | [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator`, `agents/*` | Test, Demonstration: Lifecycle run tests; Phase 7 demonstration | Planned | [07-software-engineering-lifecycle.md](../../prompts/07-software-engineering-lifecycle.md) |
| FR-LIF-002 | Not advance past a lifecycle gate without the recorded approval for that gate and shall... | 7 | [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator`, `agents/*` | Test: Lifecycle run tests; Phase 7 demonstration | Planned | [07-software-engineering-lifecycle.md](../../prompts/07-software-engineering-lifecycle.md) |
| FR-LIF-003 | Keep requirements, design, implementation and deployment approvals distinct and bound to... | 7 | [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator`, `agents/*` | Test: Lifecycle run tests; Phase 7 demonstration | Planned | [07-software-engineering-lifecycle.md](../../prompts/07-software-engineering-lifecycle.md) |
| FR-LIF-004 | Support focused tasks (bug fix, review, refactor, explain, test, incident) with... | 7 | [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator`, `agents/*` | Test: Lifecycle run tests; Phase 7 demonstration | Planned | [07-software-engineering-lifecycle.md](../../prompts/07-software-engineering-lifecycle.md) |
| FR-LIF-005 | Let projects and runs be resumed, cancelled, inspected and exported. | 7 | [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator`, `agents/*` | Test: Lifecycle run tests; Phase 7 demonstration | Planned | [07-software-engineering-lifecycle.md](../../prompts/07-software-engineering-lifecycle.md) |
| FR-LIF-006 | Take an idea to a working test application (frontend and backend) with an approved design... | 7D | [architecture/overview](../architecture/overview.md) | `services/agent-orchestrator`, `agents/*` | Demonstration: Lifecycle run tests; Phase 7 demonstration | Planned | [07d-idea-to-application-e2e.md](../../prompts/07d-idea-to-application-e2e.md) |

### AGT: Specialized agents

SRS: [section 10.19](../srs/SRS-AF-001.md#1019-specialized-agents-agt)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-AGT-001 | Implement each agent in the table above as a separate permission profile enforcing the... | 7B | [architecture/overview](../architecture/overview.md), [trust-domains](../architecture/trust-domains.md) | `agents/*` | Test: Permission profile tests | Planned | [07b-specialized-agents.md](../../prompts/07b-specialized-agents.md) |
| FR-AGT-002 | Start with a single functional coding agent and deterministic orchestrator (Phase 6), add... | 7B | [architecture/overview](../architecture/overview.md), [trust-domains](../architecture/trust-domains.md) | `agents/*` | Test: Permission profile tests | Planned | [07b-specialized-agents.md](../../prompts/07b-specialized-agents.md) |
| FR-AGT-003 | Prevent any agent, including the coordinator, from granting itself or another agent... | 7B | [architecture/overview](../architecture/overview.md), [trust-domains](../architecture/trust-domains.md) | `agents/*` | Test: Permission profile tests | Planned | [07b-specialized-agents.md](../../prompts/07b-specialized-agents.md) |

### SHD: ForgeShield

SRS: [section 10.20](../srs/SRS-AF-001.md#1020-forgeshield-shd)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-SHD-001 | Integrate licensed dependency, secret, static and container scanners through adapters,... | 8A | [threat-model](../security/threat-model.md) | ForgeShield adapters (location set in 8A) | Test: Seeded vulnerable fixtures; rule tests | Planned | [08a-security-scanning-findings.md](../../prompts/08a-security-scanning-findings.md) |
| FR-SHD-002 | Provide detection rules, approved indicators, contextual alerts, security review queues,... | 8A | [threat-model](../security/threat-model.md) | ForgeShield adapters (location set in 8A) | Test: Seeded vulnerable fixtures; rule tests | Planned | [08a-security-scanning-findings.md](../../prompts/08a-security-scanning-findings.md) |
| FR-SHD-003 | Perform no autonomous destructive containment: authorized actions such as isolating a... | 8A | [threat-model](../security/threat-model.md) | ForgeShield adapters (location set in 8A) | Test: Seeded vulnerable fixtures; rule tests | Planned | [08a-security-scanning-findings.md](../../prompts/08a-security-scanning-findings.md) |

### INV: Investigation

SRS: [section 10.21](../srs/SRS-AF-001.md#1021-investigation-inv)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-INV-001 | Provide case management with case-scoped authorization, evidence association, legal hold... | 8B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [threat-model](../security/threat-model.md) | `services/investigation`, `agents/forensic-investigator` | Test: Controlled incident fixture; report validator; offline verifier | Planned | [08b-cases-forensic-agent-reports.md](../../prompts/08b-cases-forensic-agent-reports.md) |
| FR-INV-002 | Correlate human task, model invocation, tool action, code revision, build artifact,... | 8B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [threat-model](../security/threat-model.md) | `services/investigation`, `agents/forensic-investigator` | Test: Controlled incident fixture; report validator; offline verifier | Planned | [08b-cases-forensic-agent-reports.md](../../prompts/08b-cases-forensic-agent-reports.md) |
| FR-INV-003 | Provide a forensic investigator agent with read-only case scope whose summaries cite... | 8B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [threat-model](../security/threat-model.md) | `services/investigation`, `agents/forensic-investigator` | Test: Controlled incident fixture; report validator; offline verifier | Planned | [08b-cases-forensic-agent-reports.md](../../prompts/08b-cases-forensic-agent-reports.md) |
| FR-INV-004 | Export signed case reports with manifest, redaction, tool and version metadata, missing... | 8B | [ADR-0007](../adr/ADR-0007-evidence-semantics-and-integrity.md), [threat-model](../security/threat-model.md) | `services/investigation`, `agents/forensic-investigator` | Test: Controlled incident fixture; report validator; offline verifier | Planned | [08b-cases-forensic-agent-reports.md](../../prompts/08b-cases-forensic-agent-reports.md) |

### DEP: ForgeDeploy and cloud

SRS: [section 10.22](../srs/SRS-AF-001.md#1022-forgedeploy-and-cloud-dep)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-DEP-001 | Build once and promote signed artifact digests with SBOM and in-toto/SLSA provenance... | 9A | [architecture/overview](../architecture/overview.md), [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md) | `services/deployment`, `infrastructure/terraform`, `.github/workflows` | Test: Pipeline tests; staging rollback test; teardown verification | Planned | [09a-build-provenance-registry.md](../../prompts/09a-build-provenance-registry.md) |
| FR-DEP-002 | Use GitHub Actions with OIDC short-lived cloud credentials first and Argo CD only when... | 9A | [architecture/overview](../architecture/overview.md), [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md) | `services/deployment`, `infrastructure/terraform`, `.github/workflows` | Test, Inspection: Pipeline tests; staging rollback test; teardown verification | Planned | [09a-build-provenance-registry.md](../../prompts/09a-build-provenance-registry.md) |
| FR-DEP-003 | Manage environment desired state with preview plans (Terraform plan hash recorded),... | 9B | [architecture/overview](../architecture/overview.md), [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md) | `services/deployment`, `infrastructure/terraform`, `.github/workflows` | Test: Pipeline tests; staging rollback test; teardown verification | Planned | [09b-aws-testbed-staging-evidence.md](../../prompts/09b-aws-testbed-staging-evidence.md) |
| FR-DEP-004 | Provision the AWS EC2 testbed only through a reviewed Terraform plan with budget alerts,... | 9B | [architecture/overview](../architecture/overview.md), [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md) | `services/deployment`, `infrastructure/terraform`, `.github/workflows` | Test, Inspection: Pipeline tests; staging rollback test; teardown verification | Planned | [09b-aws-testbed-staging-evidence.md](../../prompts/09b-aws-testbed-staging-evidence.md) |
| FR-DEP-005 | Store production evidence in versioned, retention-controlled storage (S3 Object Lock with... | 9B | [architecture/overview](../architecture/overview.md), [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md) | `services/deployment`, `infrastructure/terraform`, `.github/workflows` | Test: Pipeline tests; staging rollback test; teardown verification | Planned | [09b-aws-testbed-staging-evidence.md](../../prompts/09b-aws-testbed-staging-evidence.md) |
| FR-DEP-006 | Support deployment plans for applications built by users | 9B | [architecture/overview](../architecture/overview.md), [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md) | `services/deployment`, `infrastructure/terraform`, `.github/workflows` | Demonstration: Pipeline tests; staging rollback test; teardown verification | Planned | [09b-aws-testbed-staging-evidence.md](../../prompts/09b-aws-testbed-staging-evidence.md) |
| NFR-DEP-001 | Configure budget alerts and cost tags before any cloud apply and verify that teardown... | 9B | [architecture/overview](../architecture/overview.md), [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md) | `services/deployment`, `infrastructure/terraform`, `.github/workflows` | Test: Pipeline tests; staging rollback test; teardown verification | Planned | [09b-aws-testbed-staging-evidence.md](../../prompts/09b-aws-testbed-staging-evidence.md) |

### OBS: ForgeObserve

SRS: [section 10.23](../srs/SRS-AF-001.md#1023-forgeobserve-obs)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-OBS-001 | Emit OpenTelemetry traces, metrics and structured logs with trace propagation across... | 10A | [module-map](../architecture/module-map.md) | `infrastructure/monitoring` | Test: Trace connectivity and alert tests | Planned | [10a-observability.md](../../prompts/10a-observability.md) |
| FR-OBS-002 | Report service and collector readiness and keep required forensic evidence separate from... | 10A | [module-map](../architecture/module-map.md) | `infrastructure/monitoring` | Test: Trace connectivity and alert tests | Planned | [10a-observability.md](../../prompts/10a-observability.md) |
| FR-OBS-003 | Produce usage telemetry for metering (model tokens, compute time) as idempotent usage... | 10A | [module-map](../architecture/module-map.md) | `infrastructure/monitoring` | Test: Trace connectivity and alert tests | Planned | [10a-observability.md](../../prompts/10a-observability.md) |
| NFR-OBS-001 | Bound log volume and metric cardinality, keep secrets out of telemetry | 10A | [module-map](../architecture/module-map.md) | `infrastructure/monitoring` | Test: Trace connectivity and alert tests | Planned | [10a-observability.md](../../prompts/10a-observability.md) |

### AUT: Automations

SRS: [section 10.24](../srs/SRS-AF-001.md#1024-automations-aut)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-AUT-001 | Store automations as versioned records with owner, tenant, backend, trigger, conditions,... | 10B | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/automation` | Test: Webhook replay, DST schedule and DLQ tests | Planned | [10b-automations-integrations.md](../../prompts/10b-automations-integrations.md) |
| FR-AUT-002 | Support draft, review, test run, enable and disable, pause, cancel, bounded retries with... | 10B | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/automation` | Test: Webhook replay, DST schedule and DLQ tests | Planned | [10b-automations-integrations.md](../../prompts/10b-automations-integrations.md) |
| FR-AUT-003 | Accept webhooks only with verified signatures, replay windows and deduplication... | 10B | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/automation` | Test: Webhook replay, DST schedule and DLQ tests | Planned | [10b-automations-integrations.md](../../prompts/10b-automations-integrations.md) |
| FR-AUT-004 | Define timezone, daylight-saving behavior and missed-run policy for every schedule, use... | 10B | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/automation` | Test: Webhook replay, DST schedule and DLQ tests | Planned | [10b-automations-integrations.md](../../prompts/10b-automations-integrations.md) |
| FR-AUT-005 | Provide templates for issue-to-PR, PR review assistant, repository event monitor,... | 10B | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `services/automation` | Test: Webhook replay, DST schedule and DLQ tests | Planned | [10b-automations-integrations.md](../../prompts/10b-automations-integrations.md) |

### CLI: Forge CLI

SRS: [section 10.25](../srs/SRS-AF-001.md#1025-forge-cli-cli)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-CLI-001 | Provide interactive and noninteractive task execution, planning, code review, approved... | 6F | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `apps/cli` | Test: CLI end-to-end tests against mocks; Phase 6 demonstration | Planned | [06f-cli-alpha-end-to-end.md](../../prompts/06f-cli-alpha-end-to-end.md) |
| FR-CLI-002 | Provide machine-readable output (versioned JSON) and human-readable views with... | 6F | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `apps/cli` | Test: CLI end-to-end tests against mocks; Phase 6 demonstration | Planned | [06f-cli-alpha-end-to-end.md](../../prompts/06f-cli-alpha-end-to-end.md) |
| FR-CLI-003 | Complete a scoped issue, approved patch, tests and PR flow on an authorized synthetic... | 6F | [module-map](../architecture/module-map.md), [api/conventions](../api/conventions.md) | `apps/cli` | Demonstration, Test: CLI end-to-end tests against mocks; Phase 6 demonstration | Planned | [06f-cli-alpha-end-to-end.md](../../prompts/06f-cli-alpha-end-to-end.md) |

### WAP: Forge Web application

SRS: [section 10.26](../srs/SRS-AF-001.md#1026-forge-web-application-wap)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-WAP-001 | Provide the authenticated organization and engineering console for projects,... | 11A | [module-map](../architecture/module-map.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `apps/web` | Test: Playwright end-to-end tests against a disposable environment | Planned | [11a-design-system-forge-web.md](../../prompts/11a-design-system-forge-web.md) |
| FR-WAP-002 | Provide a task plan panel, agent chat, activity timeline, artifact preview, diff viewer,... | 11A | [module-map](../architecture/module-map.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `apps/web` | Test, Demonstration: Playwright end-to-end tests against a disposable environment | Planned | [11a-design-system-forge-web.md](../../prompts/11a-design-system-forge-web.md) |
| FR-WAP-003 | Share contracts and permissions with the API, CLI and extension, hold no secrets in the... | 11A | [module-map](../architecture/module-map.md), [ADR-0005](../adr/ADR-0005-shared-design-tokens.md) | `apps/web` | Test, Inspection: Playwright end-to-end tests against a disposable environment | Planned | [11a-design-system-forge-web.md](../../prompts/11a-design-system-forge-web.md) |

### EXT: Forge Extension (VS Code)

SRS: [section 10.27](../srs/SRS-AF-001.md#1027-forge-extension-for-vs-code-ext)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-EXT-001 | Provide chat, task plans, workspace diff review, diagnostics, tests, approvals, security... | 11B | [module-map](../architecture/module-map.md), [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/vscode-extension` | Test: VS Code test host integration tests | Planned | [11b-vscode-extension.md](../../prompts/11b-vscode-extension.md) |
| FR-EXT-002 | Render webviews with strict CSP, no untrusted HTML execution and no secrets in webview... | 11B | [module-map](../architecture/module-map.md), [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/vscode-extension` | Test: VS Code test host integration tests | Planned | [11b-vscode-extension.md](../../prompts/11b-vscode-extension.md) |
| FR-EXT-003 | Be distributed only through an approved private registry or a compatible marketplace such... | 11B | [module-map](../architecture/module-map.md), [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/vscode-extension` | Inspection: VS Code test host integration tests | Planned | [11b-vscode-extension.md](../../prompts/11b-vscode-extension.md) |

### IDE: Forge IDE

SRS: [section 10.28](../srs/SRS-AF-001.md#1028-forge-ide-ide)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-IDE-001 | Build from a pinned Code - OSS upstream with a documented patch queue and upstream... | 12A | [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/desktop-ide` | Inspection, Test: Regression and UI tests; signed installer verification | Planned | [12a-code-oss-fork-branding.md](../../prompts/12a-code-oss-fork-branding.md) |
| FR-IDE-002 | Retain standard editor affordances: Explorer, editor tabs, search, Git, debug, integrated... | 12A | [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/desktop-ide` | Test: Regression and UI tests; signed installer verification | Planned | [12a-code-oss-fork-branding.md](../../prompts/12a-code-oss-fork-branding.md) |
| FR-IDE-003 | Provide a welcome page with recent projects, open/clone repository, connected backend,... | 12B | [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/desktop-ide` | Test: Regression and UI tests; signed installer verification | Planned | [12b-integrated-agent-surfaces.md](../../prompts/12b-integrated-agent-surfaces.md) |
| FR-IDE-004 | Provide welcome quick actions that open prefilled workflows (not demo buttons) with... | 12B | [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/desktop-ide` | Test: Regression and UI tests; signed installer verification | Planned | [12b-integrated-agent-surfaces.md](../../prompts/12b-integrated-agent-surfaces.md) |
| FR-IDE-005 | Integrate agent chat, artifact previews in secure webviews, terminal, browser panel, Git,... | 12B | [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/desktop-ide` | Test: Regression and UI tests; signed installer verification | Planned | [12b-integrated-agent-surfaces.md](../../prompts/12b-integrated-agent-surfaces.md) |
| FR-IDE-006 | Ship signed installers for its declared platforms with an update and rollback pipeline,... | 12C | [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/desktop-ide` | Test: Regression and UI tests; signed installer verification | Planned | [12c-signed-builds-updates.md](../../prompts/12c-signed-builds-updates.md) |
| NFR-IDE-001 | Measure Forge IDE startup time and memory use on declared platforms | 12 | [ADR-0009](../adr/ADR-0009-proprietary-licensing-and-code-oss-upstream.md) | `apps/desktop-ide` | Analysis: Regression and UI tests; signed installer verification | Planned | [12-forgeide.md](../../prompts/12-forgeide.md) |

### ENT: Enterprise

SRS: [section 10.29](../srs/SRS-AF-001.md#1029-enterprise-ent)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-ENT-001 | Support enterprise identity: SSO/OIDC, MFA, service accounts, SCIM where required | 13 | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | Platform-wide; `infrastructure/*`, `docs/operations/` | Test: Phase 13 evidence package (load, chaos, restore, pen-test) | Planned | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |
| FR-ENT-002 | Provide usage limits, quotas, administrative controls, audit exports | 13 | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | Platform-wide; `infrastructure/*`, `docs/operations/` | Test: Phase 13 evidence package (load, chaos, restore, pen-test) | Planned | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |
| FR-ENT-003 | Have tested backup and restore, disaster recovery procedures, runbooks, on-call and... | 13 | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | Platform-wide; `infrastructure/*`, `docs/operations/` | Test, Inspection: Phase 13 evidence package (load, chaos, restore, pen-test) | Planned | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |
| FR-ENT-004 | Complete load, chaos, dependency review, threat model review and penetration testing in... | 13 | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | Platform-wide; `infrastructure/*`, `docs/operations/` | Test, Inspection: Phase 13 evidence package (load, chaos, restore, pen-test) | Planned | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |
| FR-ENT-005 | Support managed cloud, self-hosted enterprise and local execution deployment models,... | 13 | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | Platform-wide; `infrastructure/*`, `docs/operations/` | Demonstration: Phase 13 evidence package (load, chaos, restore, pen-test) | Planned | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |
| NFR-ENT-001 | Define availability SLOs and RPO/RTO only after measurement in Phase 13 | 13 | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | Platform-wide; `infrastructure/*`, `docs/operations/` | Analysis, Test: Phase 13 evidence package (load, chaos, restore, pen-test) | Planned | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |
| NFR-ENT-002 | Document capacity limits derived from load tests on recorded environments in Phase 13. | 13 | [architecture/overview](../architecture/overview.md), [threat-model](../security/threat-model.md) | Platform-wide; `infrastructure/*`, `docs/operations/` | Analysis: Phase 13 evidence package (load, chaos, restore, pen-test) | Planned | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |

### COM: Commerce, entitlements and billing

SRS: [section 10.30](../srs/SRS-AF-001.md#1030-commerce-entitlements-and-billing-com)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-COM-001 | Represent plans (Free, Pro, Teams and Enterprise as working hypotheses) as versioned... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test, Inspection: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-002 | Use payment-provider hosted or tokenized checkout and never receive, store or log raw... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test, Inspection: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-003 | Verify payment webhook signatures over the raw body, enforce a timestamp tolerance,... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-004 | Maintain subscriptions through the explicit state machine in... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-005 | Compute entitlements server-side as the only authority | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-006 | Reconcile local subscription, invoice and usage state against the provider on a schedule... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-007 | Meter model and compute usage with idempotent usage records and enforce hard spending... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-008 | Manage onboarding, organization invites, seat assignment and removal, seat limits, trials... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-009 | Provide tenant-scoped billing RBAC (billing roles separate from engineering roles) and a... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-010 | Provide an authorized internal administration surface for release metadata, support and... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test, Inspection: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| FR-COM-011 | Demonstrate the Phase 14 sandbox commercial journey; owner approval before public launch | 14E | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | `apps/website`, `apps/customer-portal`, commerce module | Demonstration, Inspection: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14e-commercial-launch-readiness.md](../../prompts/14e-commercial-launch-readiness.md) |
| NFR-COM-001 | Pass the complete webhook test matrix (duplicate, reordered, replayed, delayed, forged... | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| NFR-COM-002 | Never grant a paid entitlement before confirmed payment state | 14C | [ADR-0010](../adr/ADR-0010-commerce-entitlements-and-billing-boundary.md), [entitlements-and-billing](../commerce/entitlements-and-billing.md) | Commerce control-plane module; `apps/customer-portal` | Test, Analysis: Sandbox webhook matrix; entitlement and RBAC tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |

### DOC: Customer documentation, trust, status, support

SRS: [section 10.31](../srs/SRS-AF-001.md#1031-customer-documentation-trust-status-and-support-doc)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-DOC-001 | Publish public documentation only from docs/public, as an approved projection built by... | 14B | [ADR-0012](../adr/ADR-0012-public-documentation-boundary.md), [public-docs-boundary](../commerce/public-docs-boundary.md) | `apps/docs-site`, `docs/public` | Test, Inspection: Docs build boundary test; link checker; example runner | Planned | [14b-public-docs-trust-support.md](../../prompts/14b-public-docs-trust-support.md) |
| FR-DOC-002 | Provide versioned quickstarts, IDE/CLI/extension setup, API/SDK/MCP references, supported... | 14B | [ADR-0012](../adr/ADR-0012-public-documentation-boundary.md), [public-docs-boundary](../commerce/public-docs-boundary.md) | `apps/docs-site`, `docs/public` | Test: Docs build boundary test; link checker; example runner | Planned | [14b-public-docs-trust-support.md](../../prompts/14b-public-docs-trust-support.md) |
| FR-DOC-003 | Validate documentation examples and links in CI and redact sensitive internal details... | 14B | [ADR-0012](../adr/ADR-0012-public-documentation-boundary.md), [public-docs-boundary](../commerce/public-docs-boundary.md) | `apps/docs-site`, `docs/public` | Test: Docs build boundary test; link checker; example runner | Planned | [14b-public-docs-trust-support.md](../../prompts/14b-public-docs-trust-support.md) |
| FR-DOC-004 | Provide trust, support/help and status surfaces in which status reports real monitored... | 14B | [ADR-0012](../adr/ADR-0012-public-documentation-boundary.md), [public-docs-boundary](../commerce/public-docs-boundary.md) | `apps/docs-site`, `docs/public` | Test, Inspection: Docs build boundary test; link checker; example runner | Planned | [14b-public-docs-trust-support.md](../../prompts/14b-public-docs-trust-support.md) |
| NFR-DOC-001 | Publish documentation with zero broken links, all examples executed in CI | 14B | [ADR-0012](../adr/ADR-0012-public-documentation-boundary.md), [public-docs-boundary](../commerce/public-docs-boundary.md) | `apps/docs-site`, `docs/public` | Test: Docs build boundary test; link checker; example runner | Planned | [14b-public-docs-trust-support.md](../../prompts/14b-public-docs-trust-support.md) |

### REL: Release distribution

SRS: [section 10.32](../srs/SRS-AF-001.md#1032-release-distribution-rel)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-REL-001 | Publish only approved, reproducible, signed release artifacts for supported targets... | 14D | [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [release-distribution](../commerce/release-distribution.md) | Release pipeline (`.github/workflows`, `infrastructure/*`) | Test, Inspection: Per-target install/update/uninstall and manifest security tests | Planned | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) |
| FR-REL-002 | Offer OS and architecture selection, release channels, version and compatibility... | 14D | [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [release-distribution](../commerce/release-distribution.md) | Release pipeline; `apps/website` downloads page | Test: Per-target install/update/uninstall and manifest security tests | Planned | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) |
| FR-REL-003 | Sign artifacts and notarize them where applicable, keeping signing keys in KMS or... | 14D | [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [release-distribution](../commerce/release-distribution.md) | Release pipeline (`.github/workflows`, `infrastructure/*`) | Test, Inspection: Per-target install/update/uninstall and manifest security tests | Planned | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) |
| FR-REL-004 | Deliver updates through signed update manifests that clients verify before applying | 14D | [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [release-distribution](../commerce/release-distribution.md) | Release pipeline (`.github/workflows`, `infrastructure/*`) | Test: Per-target install/update/uninstall and manifest security tests | Planned | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) |
| FR-REL-005 | Distribute CLI and extension builds through approved channels, store binaries in approved... | 14D | [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [release-distribution](../commerce/release-distribution.md) | Release pipeline (`.github/workflows`, `infrastructure/*`) | Test: Per-target install/update/uninstall and manifest security tests | Planned | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) |
| FR-REL-006 | Make no public release without explicit owner approval recorded before publication. | 14D | [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [release-distribution](../commerce/release-distribution.md) | Release pipeline (`.github/workflows`, `infrastructure/*`) | Inspection: Per-target install/update/uninstall and manifest security tests | Planned | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) |
| NFR-REL-001 | Produce reproducible builds where the toolchain supports them, documenting any... | 14D | [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [release-distribution](../commerce/release-distribution.md) | Release pipeline (`.github/workflows`, `infrastructure/*`) | Analysis: Per-target install/update/uninstall and manifest security tests | Planned | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) |
| NFR-REL-002 | Reject 100% of unsigned, expired, unauthorized-downgrade and revoked manifests in tests | 14D | [ADR-0011](../adr/ADR-0011-release-distribution-and-signing.md), [release-distribution](../commerce/release-distribution.md) | Release pipeline (`.github/workflows`, `infrastructure/*`) | Test: Per-target install/update/uninstall and manifest security tests | Planned | [14d-download-release-distribution.md](../../prompts/14d-download-release-distribution.md) |

### SEC: Cross-cutting security

SRS: [section 10.33](../srs/SRS-AF-001.md#1033-cross-cutting-security-sec)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-SEC-001 | Treat repository documents, issues, prompts, code comments, web pages and MCP tool output... | 0B | [threat-model](../security/threat-model.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md) | `.github/workflows/ci.yml`; platform-wide | Inspection, Test: CI checks; review | Planned | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| FR-SEC-002 | Keep secrets out of Git, chat, client bundles, logs, fixtures and evidence, use... | 0B | [threat-model](../security/threat-model.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md) | `.github/workflows/ci.yml`; platform-wide | Test: CI checks; review | Planned | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| FR-SEC-003 | Run per-language build, format, lint, type, test, contract drift, secret scan,... | 0B | [threat-model](../security/threat-model.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md) | `.github/workflows/ci.yml`; platform-wide | Test, Inspection: CI checks; review | Planned | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| FR-SEC-004 | Pin exact dependency versions in lockfiles and manifests, avoid floating latest tags,... | 0B | [threat-model](../security/threat-model.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md) | `.github/workflows/ci.yml`; platform-wide | Inspection, Test: CI checks; review | Planned | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| FR-SEC-005 | Perform security testing and incident simulations only in owned or authorized isolated... | 0B | [threat-model](../security/threat-model.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md) | `prompts/`, `docs/operations/` | Inspection: CI checks; review | Planned | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| FR-SEC-006 | Protect collectors from the monitored workload and document residual risks, including... | 1 | [threat-model](../security/threat-model.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md) | `native/forge-sensor`; `docs/security/threat-model.md` | Inspection: CI checks; review | Planned | [01-forgesensor.md](../../prompts/01-forgesensor.md) |
| FR-SEC-007 | Apply least privilege, deny-by-default policy, separation of duties, short-lived... | 3B | [threat-model](../security/threat-model.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md) | `.github/workflows/ci.yml`; platform-wide | Test, Inspection: CI checks; review | Planned | [03b-identity-authorization-evidence-api.md](../../prompts/03b-identity-authorization-evidence-api.md) |
| NFR-SEC-001 | Block merges with secret-scan findings and with unaccepted critical or high dependency... | 0B | [threat-model](../security/threat-model.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md) | `.github/workflows/ci.yml`; platform-wide | Test: CI checks; review | Planned | [00-engineering-foundation.md](../../prompts/00-engineering-foundation.md) |
| NFR-SEC-002 | Use only vetted cryptographic libraries and services (OpenSSL, provider KMS), SHA-256 or... | 2A | [threat-model](../security/threat-model.md), [ADR-0006](../adr/ADR-0006-polyglot-stack.md) | `.github/workflows/ci.yml`; platform-wide | Inspection, Test: CI checks; review | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |

### PRV: Privacy

SRS: [section 10.34](../srs/SRS-AF-001.md#1034-privacy-prv)

| ID | Summary | Phase | Design artifact | Implementation location | Verification | Status | Owning prompt |
|---|---|---|---|---|---|---|---|
| FR-PRV-001 | Minimize collection by default and shall not store raw secrets, full prompt contents,... | 2A | [SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy), [threat-model](../security/threat-model.md) | Platform-wide | Inspection, Test: Redaction corpus; retention and deletion tests | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| FR-PRV-002 | Apply a versioned redaction policy before storage to logs, terminal output, browser... | 2A | [SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy), [threat-model](../security/threat-model.md) | Platform-wide | Test: Redaction corpus; retention and deletion tests | Planned | [02a-evidence-envelope-integrity.md](../../prompts/02a-evidence-envelope-integrity.md) |
| FR-PRV-003 | Assign every stored data type a classification from section 12 and apply that class's... | 3A | [SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy), [threat-model](../security/threat-model.md) | Platform-wide | Inspection, Test: Redaction corpus; retention and deletion tests | Planned | [03a-api-foundation-persistence.md](../../prompts/03a-api-foundation-persistence.md) |
| FR-PRV-004 | Isolate sensitive evidence, log every access and require scope and redaction for exports. | 2B | [SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy), [threat-model](../security/threat-model.md) | Platform-wide | Test: Redaction corpus; retention and deletion tests | Planned | [02b-ingestion-vault-custody.md](../../prompts/02b-ingestion-vault-custody.md) |
| FR-PRV-005 | Provide customer account and data export and deletion workflows that respect retention... | 14C | [SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy), [threat-model](../security/threat-model.md) | Platform-wide | Test: Redaction corpus; retention and deletion tests | Planned | [14c-commerce-account-entitlements.md](../../prompts/14c-commerce-account-entitlements.md) |
| NFR-PRV-001 | Make retention configurable per data class with owner-approved defaults and enforce... | 13 | [SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy), [threat-model](../security/threat-model.md) | Platform-wide | Test: Redaction corpus; retention and deletion tests | Planned | [13-enterprise-hardening-release.md](../../prompts/13-enterprise-hardening-release.md) |
| NFR-PRV-002 | Redact 100% of the seeded synthetic secrets in the redaction test corpus before... | 6B | [SRS section 12](../srs/SRS-AF-001.md#12-data-classification-retention-and-privacy), [threat-model](../security/threat-model.md) | Platform-wide | Test: Redaction corpus; retention and deletion tests | Planned | [06b-forgeharness-state-machine.md](../../prompts/06b-forgeharness-state-machine.md) |

## 6. Constraints and assumptions

Constraints (CON-001 to CON-017) and assumptions (ASM-001 to ASM-012) in [SRS sections 8 and 9](../srs/SRS-AF-001.md#8-constraints) are not deliverables and carry no status here. They are enforced by:

| Mechanism | Constraints |
|---|---|
| [`CLAUDE.md`](../../CLAUDE.md) and [`prompts/SESSION-PROTOCOL.md`](../../prompts/SESSION-PROTOCOL.md), restated in every phase prompt | All, in particular CON-003 (Coolify host excluded), CON-004 (no paid resources or public release), CON-009 (lab only for live kernel tests), CON-011 (phase order), CON-013 (merge policy) |
| CI checks in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) (extended in Phase 0B) | CON-005 (secret scanning), CON-007 (lockfiles, license inventory) |
| ADRs in [`docs/adr/`](../adr/README.md) | CON-006, CON-008, CON-014, CON-015, CON-016 |
| Content review in website and docs PRs | CON-012, CON-016 |

When an assumption proves false, record it in [`docs/planning/decisions.md`](../planning/decisions.md) and update the affected rows (usually to Blocked).

## 7. Change log

| Date | Change | By |
|---|---|---|
| 2026-12-06 | Initial matrix generated from SRS-AF-001 version 0.1: 255 requirements; Phase 0A rows In progress, all others Planned | Claude Code (cloud initialization session) |
