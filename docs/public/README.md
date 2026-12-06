# docs/public: reviewed customer-facing documentation

| Field | Value |
|---|---|
| Status | Empty projection. No public documentation has been written, reviewed or published. This README is the only file in the folder. |
| Date | 2026-12-06 |
| Owner | Daniel Amoako Kodua (product owner) |
| Implementation phases | Phase 0B (folder rule and review workflow), Phase 14B (documentation site, publishing pipeline and first approved pages), Phase 14D (installation and verification pages) |
| Decision record | [ADR-0012](../adr/ADR-0012-public-documentation-boundary.md) |
| Requirements | [SRS-AF-001](../srs/SRS-AF-001.md) FR-DOC-001 to FR-DOC-004, NFR-DOC-001, FR-WEB-016 |
| Related | [Public docs boundary](../commerce/public-docs-boundary.md), [site map](../commerce/site-map.md), [release distribution](../commerce/release-distribution.md), [prompt 14b](../../prompts/14b-public-docs-trust-support.md), [prompt 14d](../../prompts/14d-download-release-distribution.md) |

## 1. What this folder is

`docs/public/` is the only source of customer-facing AgentForge documentation. The future documentation site (`apps/docs-site`, Phase 14B) will build exclusively from this folder and will fail its build if pointed at any other path ([ADR-0012](../adr/ADR-0012-public-documentation-boundary.md), FR-DOC-001). Everything else in this repository, including the rest of `docs/`, `prompts/`, `CLAUDE.md` and source comments, is private engineering material and is never published.

Being in this folder does not make a page public. The repository is private. A page is published only when it has passed the review workflow below, carries `status: approved` in its front matter, and the owner has approved the separate release step that publishes the docs site.

**This README is a contributor guide, not a public page.** It has no publishing front matter, so the docs build will not emit it. It links to private documents; the Phase 14B build must exclude it explicitly, or its boundary check (which rejects links outside `docs/public/`) will flag it.

## 2. What it contains today

Nothing publishable. No quickstart, reference, installation guide, release note or trust statement exists yet, because nothing has been released. Do not add placeholder pages.

## 3. Rules before anything lands here

The full workflow is in [`docs/commerce/public-docs-boundary.md`](../commerce/public-docs-boundary.md), sections 3 to 6. In short:

1. **Accuracy.** Every statement about a capability matches a status of Implemented or Verified for the documented release in [`docs/planning/implementation-status.md`](../planning/implementation-status.md). Planned capabilities are not documented as available; if the owner allows them at all, they appear only on a clearly labeled roadmap page.
2. **Redaction.** No lab or development environment details, host or user names, ports, internal URLs, credentials, private registry addresses, cloud account identifiers, unfixed vulnerabilities, internal planning records or owner-reported test transcripts. Rewrite with placeholders rather than visibly censoring. The list of private identifiers that CI rejects lives in private CI configuration, not here.
3. **Owner approval for claims.** Any statement about pricing, plans, legal terms, compliance, certifications, security commitments, uptime, support response times or availability needs the owner's approval, and legal review where applicable.
4. **Validated examples.** Code examples execute or validate in CI against released contracts. Links are checked. A page with a failing example or broken link does not build.
5. **Front matter.** Each page records its review status, product version range, the capability status it relies on, reviewers, approver, approval date, last verified date and any private source paths (stripped from published output). The draft schema is in [section 3.1 of the boundary document](../commerce/public-docs-boundary.md#31-page-front-matter-draft).
6. **No transclusion.** A public page never includes or imports a private file. When private material is the basis, a reviewer writes a public version here.

The automated checks (source path guard, status filter, link checker, example runner, secret scan, private identifier deny-list, claim keyword scan, accessibility scan) are introduced in Phase 14B. Until then, review is manual and nothing is published.

## 4. Planned subfolders (not created yet)

Phase prompts refer to subfolders that will be created only when they have approved content:

| Planned path | Purpose | Referenced by |
|---|---|---|
| `docs/public/trust/` | Public trust statements, including a claims registry (`trust/claims.yaml`) that holds only verified, approved claims | [Prompt 14b](../../prompts/14b-public-docs-trust-support.md) (target layout and claims registry) |
| `docs/public/install/` | Approved installation and verification pages for released artifacts | [Prompt 14d](../../prompts/14d-download-release-distribution.md) (target layout) |
| `getting-started/`, `quickstarts/`, `concepts/`, `reference/`, `security/`, `troubleshooting/`, `release-notes/`, `assets/` | Other documentation areas in the Phase 14B target layout | [Prompt 14b](../../prompts/14b-public-docs-trust-support.md) |

The final layout is decided in Phase 14B. Do not create empty folders ahead of content.

## 5. Relationship to the website's `/docs` pages

The public website ([`apps/website`](../../apps/website/README.md), Phase 0A) has a documentation section at `/docs` with eight concept pages. That content lives in [`apps/website/src/content/docs.tsx`](../../apps/website/src/content/docs.tsx) as typed preview content. It is labeled "Concepts only", explains the planned design, and contains no install commands, API keys or usage examples for unreleased software (FR-WEB-016). It is not sourced from this folder, and the website never reads `docs/` ([ADR-0012](../adr/ADR-0012-public-documentation-boundary.md), decision 7).

When the docs site exists, the website's `/docs` entry points link to it (requirement 14A-F07 in [prompt 14a](../../prompts/14a-public-website-design.md)). Website concept text can become a documentation page only by going through the review workflow above and being written here.
