# ADR-0002: Website-first sequencing

| Field | Value |
|---|---|
| Status | Accepted (owner-approved, CLAUDE.md Rev 2.0, 2026-12-06) |
| Date | 2026-12-06 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); recorded by the Claude Code Phase 0A session |
| Approval basis | Owner decision written into [`CLAUDE.md`](../../CLAUDE.md) Revision 2.0 (2026-12-06): section 0 ("Start with Phase 0A"), section 1 ("Phase 0A, public website first", "Binding priority") and the section 11 phase table. This ADR records that decision; it does not make it. |
| Related | [ROADMAP.md](../../ROADMAP.md); [`docs/planning/roadmap.md`](../planning/roadmap.md); [`docs/planning/current.md`](../planning/current.md); [ADR-0004](ADR-0004-public-website-stack.md); [ADR-0005](ADR-0005-shared-design-tokens.md); [site map](../commerce/site-map.md); [customer journey](../commerce/customer-journey.md); prompts [00a](../../prompts/00a-public-website-first.md), [00](../../prompts/00-engineering-foundation.md), [14a](../../prompts/14a-public-website-design.md); [SRS-AF-001](../srs/SRS-AF-001.md) FR-WEB-*, FR-BRD-*, FR-WEB-038 |

## Context

The earlier build order placed the public commercial website in Phase 14A, after the engineering foundation (0B), ForgeSensor (1) and every later product phase. Revision 2.0 of `CLAUDE.md` changes that order. The owner explicitly authorized the website as the first implemented product surface.

Facts from `CLAUDE.md` Revision 2.0:

- Section 0: start with Phase 0A (public website), then Phase 0B (engineering foundation), then ForgeSensor (Phase 1). Minimal safe repository setup precedes website coding, and no native module is a prerequisite for 0A.
- Section 1, "Binding priority": after minimal safe repository setup, implement and visually validate the real public website in `apps/website` before Phase 0B and Phase 1. This is a sequencing change only: every approved product capability, the native architecture, the security and evidence requirements and the Phase 1 to 14 identifiers are preserved.
- Section 1: the old Phase 14A website work moves forward as 0A. Phase 14A remains a final integration and content refresh gate, not a second competing website.
- Section 1: Phase 0A is not a product launch and grants no permission to provision infrastructure. The public website and the authenticated Forge Web application (`apps/web`) are distinct.
- Section 11: the phase table lists 0A first, with the exit gate "Actual build, browser and visual evidence, accessibility checks, honest availability labels, local preview and owner design review before 0B."

## Decision

1. **Order.** Phase 0A (public website) is the first implemented phase. Phase 0B (engineering foundation) starts only after the owner's design review of 0A and his explicit authorization. Phase 1 (ForgeSensor) follows 0B. Nothing advances automatically.
2. **Minimal setup only before 0A.** Before website coding, only the repository setup that 0A needs is created: root workspace configuration, ignore and editor settings, governance and planning documents, phase prompts and a CI workflow for the website and tokens. Native toolchains (CMake, vcpkg, eBPF tooling) and services are not scaffolded in 0A.
3. **No native prerequisite.** 0A depends on no native module, Linux lab, database, model API, payment provider or identity provider.
4. **One website, refreshed later.** The site built in 0A is the website. Phase 14A integrates it with real identity, plan catalog, signed downloads, public docs, status and support (FR-WEB-038) and refreshes content with verified product assets. 14A does not build a second site.
5. **Phase identifiers unchanged.** Phases 1 to 14 keep their numbers, scope and gates. Only the website's position moves.
6. **Not a launch.** 0A produces a local preview for owner review. No public deployment, domain purchase, indexing, analytics, live forms, accounts, checkout or downloads are part of 0A.
7. **Honest availability.** Because the website now precedes the product, every capability on it carries an availability status, every mock UI is labeled "Concept preview" or "Illustrative demo", and actions that need a backend explain that it does not exist yet ([ADR-0004](ADR-0004-public-website-stack.md), [customer journey](../commerce/customer-journey.md)).

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Keep the website in Phase 14A | Superseded by the owner's Revision 2.0 decision. The owner wants a real, reviewable product surface first. |
| Build the website in parallel with Phase 0B | Splits a small team's attention and the 8 GiB workstation's resources; the owner chose a strict order with a review gate between them. |
| Ship only a wireframe or concept in 0A | `CLAUDE.md` asks for "a real professional website, not just a wireframe", with browser, accessibility and visual evidence. |
| Build two sites (a 0A teaser and a 14A product site) | `CLAUDE.md` states 14A is "not a second competing website"; two sites would duplicate content, design and tests. |

## Consequences

### Positive

- The owner gets an early, concrete surface to review positioning, brand and design.
- Design tokens in `packages/ui` exist before Forge Web, the extension and Forge IDE need them ([ADR-0005](ADR-0005-shared-design-tokens.md)).
- The commercial journey and its honesty rules are defined early, so later phases build towards a known destination.

### Negative and risks

- **Marketing ahead of product.** The website describes capabilities that do not exist yet. Mitigation: a typed availability model (`planned`, `in-development`, `available`) with nothing marked available until verified and approved; prominent preview labels; no prices, downloads, accounts, testimonials, certifications or invented metrics; unit and end-to-end tests that enforce part of this; draft legal pages marked as not in effect.
- **Content drift.** Product decisions made in later phases can make website copy stale. Mitigation: 14A refreshes all content from implementation status; changelog entries are added only for delivered work.
- **Delay to the native foundation.** ForgeSensor work starts later than in the earlier order. Mitigation: 0A is bounded, and the owner review gate prevents scope creep into 0B.
- **Premature commitments.** Pricing tiers and planned features shown publicly could read as promises. Mitigation: tiers are labeled as working plans, without prices or guarantees; the site is not indexed or deployed without owner approval.

## Follow-ups

- Phase 0A: record build, browser, accessibility and screenshot evidence in [`docs/evidence/phase-0a/README.md`](../evidence/phase-0a/README.md); merge eligible pull requests; stop for owner design review.
- Phase 0B: start only after owner authorization, per [prompt 00](../../prompts/00-engineering-foundation.md).
- Phase 14A: integrate the existing site with real destinations ([prompt 14a](../../prompts/14a-public-website-design.md)).

## Owner decisions pending

- Outcome of the Phase 0A design review, including final brand approval (OD-02 in [SRS-AF-001](../srs/SRS-AF-001.md)).
- Authorization to start Phase 0B.

## References

- [`CLAUDE.md`](../../CLAUDE.md) Revision 2.0, sections 0, 1 ("Phase 0A, public website first", "Architecture and sequencing", "Later integration") and 11
