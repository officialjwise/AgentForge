# Current state

| Field | Value |
|---|---|
| Last updated | 2026-12-06 (initial cloud session) |
| Owner | Daniel Amoako Kodua (product owner), J-Wise Tech Solutions |
| Current phase | **0A, public website first** ([prompt](../../prompts/00a-public-website-first.md)) |
| Phase status | **Implemented**: [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1) was merged into `main` by Daniel on 2026-12-06 at 21:04 UTC (merge commit `8f61f43`). Hosted CI never ran (REC-0A-11). Close-out records in [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2). Next: owner design review, then Verified |
| Next phase | 0B, engineering foundation ([prompt](../../prompts/00-engineering-foundation.md)), only after Daniel reviews 0A and explicitly authorizes 0B |
| Latest handoff | [2026-12-06-phase-0a-cloud-session.md](handoffs/2026-12-06-phase-0a-cloud-session.md) |
| Related | [roadmap.md](roadmap.md), [implementation-status.md](implementation-status.md), [decisions.md](decisions.md), [PHASE-INDEX.md](../../prompts/PHASE-INDEX.md), [SESSION-PROTOCOL.md](../../prompts/SESSION-PROTOCOL.md) |

Status vocabulary follows [SESSION-PROTOCOL.md section 9.1](../../prompts/SESSION-PROTOCOL.md#91-update-planning-and-project-records): Planned, In progress, Implemented, Verified, Blocked.

## 1. What exists now

- A private pnpm monorepo with root standards (README, CONTRIBUTING, SECURITY, LICENSE, LICENSING, THIRD_PARTY_NOTICES, DEVELOPMENT, ARCHITECTURE, ROADMAP, CHANGELOG), formatting and editor configuration, and one GitHub Actions workflow (`.github/workflows/ci.yml`: website and tokens job, lightweight secret scan job).
- `packages/ui` (`@agentforge/ui`): framework-neutral design tokens, a typed mirror, contrast tests and the provisional mark.
- `apps/website` (`@agentforge/website`): the Phase 0A public website. 35 registered public routes (including 8 docs pages, 2 blog posts and 3 legal drafts), all prerendered as static output (the build reports 41 static outputs, which adds the not-found page, icon, social image, `robots.txt` and `sitemap.xml`), interactive concept previews that use local UI state only, Vitest unit tests and Playwright navigation, interaction, demo, accessibility and screenshot suites. Details and real results: [docs/evidence/phase-0a/README.md](../evidence/phase-0a/README.md).
- Engineering documentation: SRS, architecture, ADR-0001 to ADR-0012, threat model, API conventions, traceability matrix, operations (Linux lab, environment matrix), commerce boundaries, design docs.
- Independently executable prompts for every phase and subphase in [prompts/](../../prompts/README.md).

Nothing else is implemented. There is no native code, service, database, model call, MCP server, infrastructure, billing, identity or deployment. Every product capability on the website is labeled planned.

## 2. Phase 0A gate checklist

| Gate item (from [CLAUDE.md](../../CLAUDE.md) and [00a prompt](../../prompts/00a-public-website-first.md)) | Status | Evidence |
|---|---|---|
| Original multipage site with navigation, design tokens and concept demos | Implemented | `apps/website`, `packages/ui` |
| Honest availability labels, no fake downloads, forms, accounts, prices, status or social accounts | Implemented, tested | `tests/unit/content.test.ts`, `e2e/interactions.spec.ts`, `e2e/demos.spec.ts` |
| Lint, typecheck, production build, unit tests | PASS (cloud container) | [evidence](../evidence/phase-0a/README.md) |
| Playwright navigation, interaction and demo checks (desktop 1440 and mobile 390) | PASS (cloud container) | [evidence](../evidence/phase-0a/README.md) |
| Automated accessibility (axe, WCAG 2.2 AA tags, every route, dark and light) | PASS (cloud container) | [evidence](../evidence/phase-0a/README.md); manual gaps in [accessibility-plan.md](../design/accessibility-plan.md) |
| Screenshots at 1440, 1024, 768 and 390, dark and light, inspected and refined | Done in cloud container | [screenshots](../evidence/phase-0a/screenshots/) |
| Reduced motion, no horizontal overflow, no third-party requests, no cookies, no hydration or console errors | PASS (automated) | [evidence](../evidence/phase-0a/README.md) |
| Measured performance | Recorded (local, unthrottled, single run) | [performance-budget.md](../design/performance-budget.md) |
| CI green on the pull request head | **Blocked**: GitHub Actions ends every run in `startup_failure` before any job starts, on `main` as well as on branches; an organization or billing setting is the likely cause. Every CI step passes locally | [handoff section 6](handoffs/2026-12-06-phase-0a-cloud-session.md#6-known-issues-blocked-and-not-run-items) |
| PR merged into `main` | Done by Daniel: [PR #1](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/1), merge commit `8f61f43` (a merge commit, not a squash). Close-out records: [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) | [handoff section 8](handoffs/2026-12-06-phase-0a-cloud-session.md#8-commit-and-pr-status) |
| Live review of reference sites (Linear, Cursor, sensor and forensics references) | **Blocked in cloud** (DNS lookups for those hosts failed); deferred to the local session | [reference-study.md](../design/reference-study.md) |
| Owner design review on the Mac | **Open** (Daniel) | Local preview commands below |

## 3. What happens next

1. Daniel fixes the GitHub Actions setting that stops CI from starting ([handoff section 6](handoffs/2026-12-06-phase-0a-cloud-session.md#6-known-issues-blocked-and-not-run-items)). A session then confirms a green run on `main` and on [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2), and merges [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) if it is still open.
2. Daniel runs the site locally on the Mac and reviews it (commands below), including the live reference comparison described in the [handoff](handoffs/2026-12-06-phase-0a-cloud-session.md#12-next-session-instruction).
3. Any design changes Daniel asks for are made in a short 0A follow-up session using the same prompt.
4. Daniel records the design review outcome here (or asks the session to) and explicitly authorizes Phase 0B.
5. Phase 0B starts with [prompts/00-engineering-foundation.md](../../prompts/00-engineering-foundation.md). It is not started automatically.

Local preview on the Mac:

```bash
git clone https://github.com/J-Wise-Tech-Solutions/AgentForge.git
cd AgentForge
corepack enable
pnpm install
pnpm dev
```

Then open http://localhost:3000. For the production build: `pnpm build && pnpm --filter @agentforge/website start`.

## 4. Active blockers and constraints

| Item | Status | Next action |
|---|---|---|
| Hosted CI (GitHub Actions) cannot start | Blocked (owner setting) | Daniel checks the organization's Actions and billing settings; the next session confirms a green run and merges [PR #2](https://github.com/J-Wise-Tech-Solutions/AgentForge/pull/2) if still open |
| Reference sites unreachable from the cloud container | Blocked in cloud | Review live in the local session; record results in [reference-study.md](../design/reference-study.md) |
| Local Linux lab (`agentforge-lab`) | Not reachable from cloud sessions by design; not needed for 0A | Used from 0B onward through the binding SSH workflow in [linux-validation.md](../operations/linux-validation.md) |
| Live kernel validation of any AgentForge code | Not applicable yet (no native code exists) | Phase 1B in the lab |
| Existing Coolify production VPS | Public website only approved by DEC-OPS-01; platform/backend, lab and privileged work remain excluded. Not accessed in this session. | Prepare isolated website deployment only; no deployment performed here |

## 5. Open owner decisions

Tracked with recommendations in [decisions.md](decisions.md#open-owner-decisions). The ones that affect the next step: brand approval, production domain and indexing, legal review of draft policies, contact or early-access channel, and the 0B start.
