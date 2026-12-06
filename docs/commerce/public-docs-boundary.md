# Public documentation boundary

| Field | Value |
|---|---|
| Status | Draft. `docs/public/` holds only its README; no public documentation is published. |
| Date | 2026-12-06 |
| Owner | Daniel Amoako Kodua (product owner) |
| Implementation phases | Phase 0B (rule and deny-list draft), Phase 14A (website link-up), Phase 14B (documentation site, pipeline and first content) |
| Decision record | [ADR-0012](../adr/ADR-0012-public-documentation-boundary.md) |
| Requirements | [SRS-AF-001](../srs/SRS-AF-001.md) FR-DOC-001 to FR-DOC-004, NFR-DOC-001, FR-WEB-016, CON-001 |
| Related | [`docs/public/README.md`](../public/README.md), [release distribution](release-distribution.md), [entitlements and billing](entitlements-and-billing.md), [implementation status](../planning/implementation-status.md), [threat model](../security/threat-model.md) |

## 1. The rule

Public documentation is an approved projection of `docs/public/`. Nothing outside `docs/public/` is published to customers. Private engineering documentation (everything else under `docs/`, plus `prompts/`, `CLAUDE.md`, source comments and planning records) stays private.

```mermaid
flowchart LR
    subgraph PRIVATE["Private repository (never published)"]
        SRS["docs/srs, docs/adr, docs/architecture"]
        SEC["docs/security, docs/operations"]
        PLAN["docs/planning, docs/commerce, prompts"]
    end
    subgraph PUBLIC_SRC["docs/public (approved pages only)"]
        PAGES["Reviewed pages with front matter"]
    end
    SRS -.->|"a reviewer writes a public version"| PAGES
    SEC -.->|"a reviewer writes a public version"| PAGES
    PAGES --> CI["CI checks: links, examples, secrets, deny-list, accessibility"]
    CI --> SITE["apps/docs-site build (Phase 14B)"]
    SITE --> HOST["Approved hosting (owner decision)"]
```

Dotted arrows are human authoring steps, not automated copies. Public pages never include, import or transclude private files.

## 2. Content scope (Phase 14B onward)

| Area | Examples | Publish when |
|---|---|---|
| Getting started | Quickstarts, account and organization setup | The described flow works in a released version |
| Product setup | Forge IDE, CLI and extension installation and configuration | Signed artifacts are available for the documented targets |
| References | REST API, SDKs, MCP tools, CLI commands and exit codes | Generated from released contracts; versioned |
| Models and backends | Supported providers, models and execution backends | Verified against provider configuration at release time, not from assumptions |
| Cloud setup | Supported deployment templates and prerequisites | The template is released and tested |
| Security and privacy | Data handling, redaction, retention options, shared responsibility | Owner and legal review complete |
| Forensic coverage | What is observed, by which hooks, on which kernels; known gaps; non-claims | Coverage is verified for the stated targets |
| Troubleshooting | Error codes, common failures, diagnostics | The errors exist in a released version |
| Release notes | Per-version notes | The release is approved |
| Examples | Sample projects and snippets | Executed in CI |

Planned capabilities may be described only on a clearly labeled roadmap page, never mixed into how-to content, and only if the owner approves (ADR-0012 pending decision).

## 3. Review workflow

1. **Draft.** The author creates or changes a page under `docs/public/` in a pull request, with front matter `status: draft`.
2. **Technical review.** A reviewer who knows the component checks accuracy against the released version and the [implementation status](../planning/implementation-status.md). Any statement about a capability must match a status of Implemented or Verified for that release.
3. **Redaction review.** The reviewer checks the never-publish list (section 5) and the automated deny-list results.
4. **Claim review.** Statements about pricing, plans, legal terms, compliance, certifications, security commitments, uptime, support response times or availability require owner approval, and legal review where applicable.
5. **Approval.** The owner or a delegated approver sets `status: approved`, records their name and date, and the pull request merges.
6. **Publication.** The docs build publishes only `approved` pages for the targeted version. Publication to the public host is a separate, owner-approved release step.
7. **Maintenance.** Pages carry a last verified date. Pages not re-verified within the agreed interval (to be decided, owner) are flagged for review before the next release.

### 3.1 Page front matter (draft)

```yaml
---
title: "<page title>"
status: draft            # draft | in_review | approved | superseded | withdrawn
product_versions: "<semver range>"
capability_status: "<Implemented | Verified>"   # the status this page relies on
owner: "<team or role>"
reviewed_by: []          # names or roles of reviewers
approved_by: null
approved_on: null        # YYYY-MM-DD
last_verified: null      # YYYY-MM-DD
private_sources: []      # internal paths used as basis; stripped from the build output
---
```

`private_sources` helps reviewers trace drift. The build removes it from published output so no private path is exposed.

## 4. Automated checks (Phase 14B)

| Check | Purpose | Failure behavior |
|---|---|---|
| Source path guard | The build reads only `docs/public/` | Build fails |
| Status filter | Only `approved` pages are emitted | Non-approved pages excluded; listed in the build report |
| Link checker | No broken internal or external links (NFR-DOC-001) | Build fails |
| Example runner | Code examples execute or validate against released contracts (FR-DOC-003) | Build fails |
| Secret scan | No keys, tokens or credentials | Build fails |
| Private identifier deny-list | No lab, host, user, port or private path identifiers (section 5) | Build fails |
| Claim keyword scan | Flags words such as "certified", "compliant", "guaranteed", "uptime", prices and currency symbols for manual claim review | Review required |
| Accessibility scan | WCAG 2.2 AA target on the built site | Build fails on serious violations |

The deny-list itself lives in private CI configuration, not in `docs/public/`, so the list of private identifiers is not published.

## 5. Never publish

- Lab and development environment details: VM names, hostnames, SSH aliases, user names, forwarded ports, snapshot names and UUIDs, local paths, owner workstation details.
- Anything about the existing production server that runs Coolify, including its existence, provider, plan, addresses or applications.
- Credentials of any kind, secret names that reveal infrastructure layout, internal URLs, private registry addresses, cloud account IDs.
- Unfixed vulnerabilities, threat model residual-risk detail beyond what a security advisory states, penetration test reports.
- Unapproved prices, currencies, quotas, trial terms, discounts, payment provider names before selection, and draft legal text presented as final.
- Customer names, customer data, support tickets, usage figures, revenue or user counts.
- Phase prompts, session handoffs, planning records, internal ADR debate, owner decisions pending.
- Owner-reported lab transcripts and smoke-test values; these are internal reference evidence only.
- Claims of compliance, certification, legal admissibility, complete capture or guaranteed correctness.
- Benchmarks or performance numbers not measured on a documented, reproducible setup and approved for publication.

## 6. Redaction guidance

- Rewrite rather than censor: a public page should read naturally, without visible black boxes or "redacted" markers, unless quoting a published advisory.
- Replace environment-specific values with placeholders such as `<your-org>`, `<region>` or `example.com` style reserved names.
- Describe forensic coverage in terms of documented hooks, kernels and limits, never by referring to internal test runs.
- Keep error messages and codes aligned with the stable `code` values from the [API conventions](../api/conventions.md); do not document internal error text.

## 7. Versioning

- Documentation is versioned by product release. Each released version keeps its own documentation set; the default view is the latest stable release.
- Pre-release documentation for the `preview` channel is labeled as such.
- Removed features keep their documentation in older versions with a deprecation note.
- API references are generated from the released OpenAPI and schema files for that version.

## 8. Phase 14B acceptance checks

| ID | Check | Requirements | Result |
|---|---|---|---|
| DOC-T01 | Docs build fails when pointed at a path outside `docs/public/` | FR-DOC-001 | NOT RUN |
| DOC-T02 | Non-approved pages are excluded from output | FR-DOC-001 | NOT RUN |
| DOC-T03 | Link check passes with zero broken links | NFR-DOC-001 | NOT RUN |
| DOC-T04 | All examples execute or validate in CI | FR-DOC-003, NFR-DOC-001 | NOT RUN |
| DOC-T05 | Seeded private identifier and seeded fake secret are caught | FR-DOC-003 | NOT RUN |
| DOC-T06 | `private_sources` metadata absent from built output | FR-DOC-001 | NOT RUN |
| DOC-T07 | Accessibility scan meets the WCAG 2.2 AA target | NFR-DOC-001 | NOT RUN |
| DOC-T08 | Search and navigation work across versions | FR-DOC-002 | NOT RUN |
| DOC-T09 | Status page shows only real monitored health and dated incidents | FR-DOC-004 | NOT RUN |

## 9. Open owner decisions

| ID | Decision | Recommendation |
|---|---|---|
| PD-01 | Documentation hosting and origin (OD-03, OD-14) | Static site built from `docs/public/` and served from the same approved CDN as downloads |
| PD-02 | Named reviewers for technical, security and legal review | Name at least one technical reviewer and one legal contact before Phase 14B |
| PD-03 | License for public docs and for code samples (OD-14) | Docs proprietary; code samples under a permissive license so customers can reuse them |
| PD-04 | Whether a public roadmap page is allowed | Allow a short, dated roadmap page with explicit "Planned" labels and no dates promised |
| PD-05 | Re-verification interval for pages | Re-verify every page at each minor release |
