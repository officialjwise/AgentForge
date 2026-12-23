# Handoff: 3D-1 and 3D-2 customer web shell and fixture previews

**Records cited.** Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

| Field | Value |
|---|---|
| Date | 2026-12-21 (session end) |
| Phase or subphase | 3D-1 (shell and shared UI foundation) and 3D-2 (fixture screens, plus the settings-screen parts of 3D-3 as fixtures) (prompt: `prompts/03d-customer-web-workspace.md`) |
| Environment | macOS local (Apple M2, 8 GiB); no lab, no cloud |
| Branch | `feat/3d-customer-web` (worktree `AgentForge-worktrees/feat-3d-customer-web`) |
| Starting `main` SHA | `78e2714` (branch base `c3edd9b`) |
| Ending state | Three local commits on the branch, `c9b0a7a`, `b277755` and `101f7b6`, plus the commit that adds this handoff. Not pushed; no PR, no hosted CI, no merge (DEC-1D-116) |
| Model and effort used | `sonnet`, `high` as launched; Claude Code version not recorded. No model switch happened |

Written for: Daniel and the coordinating session.

## 1. Scope executed and scope not executed

- Executed:
  - 3D-1: the semi-dark workspace surface and the accessible React primitives in `packages/ui`; the `apps/web` shell with three responsive layouts (expanded sidebar from 1024 px, icon rail from 768 to 1023 px, drawer below 768 px); layered personal preferences; the fixture data seam; ADR-0030.
  - 3D-2: fixture screens for Home, Projects, New project, Members, Settings and a permission-denial view, each with populated, empty, loading, error and denial states where they apply.
  - From 3D-3, only the fixture parts: the settings screen with effective value, source, inheritance, scope, reset and change effect, driven by a local rule engine and a six-entry fixture registry.
  - Unit, Playwright and axe tests, and the private screenshot gallery.
- Deliberately not executed:
  - 3D-3 against the real 3A settings registry contract (3A has not produced it).
  - 3D-4 (BFF sign-in, organization selection, real project creation, server rejection of another tenant's project). It needs 3A and 3B and moves to `opus`.
  - Any CI job, push, PR or merge.
  - The website's own Playwright suite (see section 6).

## 2. Starting state and discrepancies

| Expected (prompt) | Actual (repository) | Reconciliation |
|---|---|---|
| Worktree `feat-3d-customer-web`, branch `feat/3d-customer-web`, base `c3edd9b`, clean | Exactly that | None needed |
| `packages/ui` holds only the website tokens | True; ADR-0005 rule 4 kept components out of it and asked for a successor ADR | ADR-0030 is that successor and is Proposed. It partly supersedes ADR-0005 rule 4. Acceptance is Daniel's |
| New dependency needs Daniel's approval | Only versions `apps/website` already pins were used. `packages/ui` gains dev-only React and Testing Library entries and an optional React peer dependency | Recorded in ADR-0030. The peer dependency is listed as an owner decision |

## 3. Files changed, decisions, ADRs and requirements

- Files:
  - `packages/ui/`: `src/workspace.css`, `src/components.css`, `src/react/*`, `test/workspace.test.ts`, `test/react.test.tsx`, plus `package.json` (new exports, optional React peer dependency, dev dependencies) and `tsconfig.json` (JSX, DOM lib). `tokens.css` and `tokens.ts` are unchanged.
  - `apps/web/` (new package `@agentforge/web`): routes, shell, screens, fixtures, preferences store, settings rules, unit tests, e2e and gallery specs, README and a scoped `CLAUDE.md`.
  - `pnpm-lock.yaml`: new importer entries only, all at versions already pinned.
  - `docs/adr/ADR-0030-customer-web-workspace-foundation.md`, `docs/evidence/phase-3d/README.md` and this handoff.
- Decisions and ADRs: ADR-0030 (Proposed). It records the ADR-0018 fit for the settings model but does not declare ADR-0018 accepted.
- Requirement IDs and traceability rows: none updated. I do not own the traceability matrix; see "For the coordinator".

## 4. Commands and results

All run on the macOS worktree, serialized, after `pgrep` showed none of my own heavy jobs. A different session's `ctest` was running at the same time in another worktree; I did not touch it.

| Check | Environment | Commit | Command | Exit | Result | Notes |
|---|---|---|---|---|---|---|
| UI typecheck | macOS local | `101f7b6` | `pnpm --filter @agentforge/ui typecheck` | 0 | PASS | |
| UI tests | macOS local | `101f7b6` | `pnpm --filter @agentforge/ui test` | 0 | PASS | 72 tests |
| Web lint | macOS local | `101f7b6` | `pnpm --filter @agentforge/web lint` | 0 | PASS | |
| Web typecheck | macOS local | `101f7b6` | `pnpm --filter @agentforge/web typecheck` | 0 | PASS | |
| Web unit tests | macOS local | `101f7b6` | `pnpm --filter @agentforge/web test` | 0 | PASS | 26 tests |
| Web build | macOS local | `101f7b6` | `pnpm --filter @agentforge/web build` | 0 | PASS | 7 routes |
| Web e2e | macOS local | `101f7b6` | `playwright test --project=desktop --project=mobile` against `next start` on port 3201 | 0 | PASS | 93 passed, 0 failed, 0 flaky, 7 skipped by design |
| Website lint, typecheck, test, build | macOS local | `101f7b6` | `pnpm --filter @agentforge/website <lint, typecheck, test, build>` | 0 each | PASS | 45 tests |
| Tokens unchanged | macOS local | `101f7b6` | `git diff --stat -- packages/ui/src/tokens.css packages/ui/src/tokens.ts` | 0 | PASS | empty diff |
| Website e2e | | | | | NOT RUN | The website was not edited; see section 6 |
| Manual screen-reader, WebKit, Firefox, 400 % zoom, high-contrast | | | | | NOT RUN | See the evidence README |

Evidence file: [docs/evidence/phase-3d/README.md](../../evidence/phase-3d/README.md).

The e2e suite found real defects over three full runs, and all were fixed and re-verified. Details are in the evidence README. A fixture is not an integration test: none of these results says anything about the real API.

## 5. Security, privacy and evidence impact

- Synthetic data only: organization "Northwind Labs", user "Ada Example", `example.test` addresses. No real personal data, credential or token.
- No network call to any backend; `connect-src 'self'`. The page sets `frame-ancestors 'none'`, `no-store` and noindex. Scripts still allow `'unsafe-inline'` until 3D-4 adds nonces; this is recorded in ADR-0030.
- The preview role (`?as=`) and data state (`?state=`) are URL parameters for reproducing screenshots. They are not authorization. There is no role decision in browser code that protects anything; the product server must decide and return 403.
- Personal preferences live in this browser's `localStorage` under `af-web-prefs`. This is a fixture-mode choice, listed in section 9.
- `apps/website` stays independent: no import from `apps/web`, no shared runtime.
- No new evidence artifact and no threat-model change. The 3D-4 prerequisites that do change the trust boundary (BFF, session cookies, nonces) are listed for the coordinator.

## 6. Known issues, BLOCKED and NOT RUN items

| Item | Status | Missing prerequisite | Command to run later |
|---|---|---|---|
| 3D-3 settings over the real registry | BLOCKED | 3A settings registry contract | none yet |
| 3D-4 integration | BLOCKED | 3A API and 3B identity/BFF; also needs a switch to `opus` | none yet |
| Website e2e after the `packages/ui` change | NOT RUN | none | `pnpm --filter @agentforge/website test:e2e` |
| CI job for `apps/web` | NOT RUN, none added | Daniel's call on adding a job to `.github/workflows/ci.yml`, and no hosted CI is allowed now | add a job running lint, typecheck, test, build and the e2e suite |
| Manual accessibility audit (screen reader, 400 % zoom, high-contrast) and Safari/Firefox | NOT RUN | Daniel or a manual session | see the evidence README |
| Visual acceptance | NOT DONE | Daniel | open the gallery below |

## 6A. Deferred capabilities review

Register: [docs/planning/deferred-capabilities.md](../deferred-capabilities.md). Not reconciled by this session: it is a coordinator-owned file, so I list candidate entries under "For the coordinator" instead of editing it.

| Register ID | Change in this slice | Disposition | Record |
|---|---|---|---|
| none edited | none | n/a | Candidates below |

New limitations and postponed items of this slice, and where each is recorded:

- Settings are fixtures with no 3A registry. Recorded in `apps/web/README.md`, ADR-0030 and section 6.
- Fixture preferences in `localStorage`, not synced. Recorded in ADR-0030 and the evidence README.
- CSP still has `'unsafe-inline'` for scripts. Recorded in ADR-0030.
- No CI entry for `apps/web`. Recorded here.
- No manual accessibility audit and Chromium only. Recorded in the evidence README.
- No localization beyond one message file (`src/messages/en.ts`). Recorded in `apps/web/README.md`.

## 7. Lab cleanup checklist (Linux work only)

NOT APPLICABLE. No lab, VM or Linux work.

I stopped the one server I started (`next start` on port 3201) and confirmed no process remains. I deleted four superseded gallery runs I had produced earlier in the same private folder, so only the final run remains.

## 8. Commit and PR status

| PR | Head SHA | CI on head | Merge method | Merge SHA | State |
|---|---|---|---|---|---|
| none (DEC-1D-116) | see `git log` on `feat/3d-customer-web` | none run | none | none | local commits only, not pushed |

## 9. Open owner decisions

| Decision | Recommended option | Reason |
|---|---|---|
| Visual acceptance of the workspace palette (graphite `#16181d` canvas, soft white text, violet accent) and the three layouts | Review the gallery first, then accept or send corrections | Visual acceptance is yours; I have not claimed it |
| Accept ADR-0030, including the optional React peer dependency of `@agentforge/ui/react` | Accept | It keeps one shared visual system without a second package, and the website does not import it |
| Fixture-mode personal preferences in `localStorage` | Accept for now | It makes theme and density really work in a preview. 3D-3 replaces it with the settings service |
| Add an `apps/web` CI job | Defer until the push embargo ends | No hosted CI is allowed today |

## 10. Model and effort

`sonnet`, `high`, as launched. No escalation and no model change.

## 11. Recommended next model and effort

Next tasks and their needs:

- **Visual review and corrections** (Daniel): `sonnet` `high` is enough for any palette or layout corrections.
- **3D-3 over the real registry**: `sonnet` `high`, once 3A publishes the settings registry contract.
- **3D-4 integration**: `opus`, with 3A and 3B in place, per prompt 3D and DEC-1D-118. It needs a separate Claude Code session on this branch and worktree. **I am telling you now that it needs another model. I did not start it, switch models or open any session.**

## 11A. Workstream ownership (concurrent development, DEC-1D-116)

- Workstream: 3D customer web. Branch `feat/3d-customer-web`, worktree `AgentForge-worktrees/feat-3d-customer-web`.
- Owned paths changed: `apps/web/`, `packages/ui/` (presentation primitives only), `docs/evidence/phase-3d/`, ADR-0030 and this handoff.
- Shared files I touched under the allowed rules: `pnpm-lock.yaml` (new importer entries only). The coordinator reruns `pnpm install` on the merged tree.
- Shared files not touched: `docs/planning/current.md`, `roadmap.md`, `decisions.md`, `deferred-capabilities.md`, `implementation-status.md`, `docs/traceability/matrix.md`, `CHANGELOG.md`, `prompts/PHASE-INDEX.md`, `pnpm-workspace.yaml`, `native/CMakeLists.txt`, `vcpkg.json`, `.github/workflows/ci.yml`.
- Not touched: `apps/website`, `apps/admin`, `services/`.
- Handoffs ready but not started: 3D-3 (blocked on 3A) and 3D-4 (blocked on 3A and 3B, needs `opus`).
- Conflicts found with other workstreams: none. The root `package.json` was not changed (workspace globs already cover `apps/*`), so a lockfile merge is the only expected overlap with 3A.

### Working routes

| Route | State |
|---|---|
| `/` | Fixture. Home with recent projects, one clear action, invitations and attention items only when data backs them, first-time empty state |
| `/projects` | Fixture. Search, filter, sort, pagination, long values |
| `/projects/new` | Fixture. Validation summary, live re-validation, pending state, duplicate-submit protection, unsaved-change guard. Submitting creates nothing and says so |
| `/members` | Fixture. Members, invitations, invite form, role-change dialog with impact (owner role only) |
| `/settings` | Personal preferences really persist in this browser; the organization and platform rows are fixture |
| `/organization/policy` | Fixture. Denial view for a member, read-only limits for an admin |
| unknown route | Real not-found view |

**Fixture-only screens:** every screen above. There is no sign-in, no session and no backend call anywhere.

**Missing API dependencies:**

- 3A: the typed settings registry contract (keys, scopes, layers, locks, restrictions, revisions, rejection codes), project create and list, members and invitations, the organization and platform caps. My `src/lib/settings.ts` rule engine is a local stand-in, not the authority.
- 3B: sign-in through the BFF, session handling, organization selection, 403 and error-code contracts.

**Settings coverage (fixture registry, six entries):**

| Key | Scope | What the fixture shows |
|---|---|---|
| `ui.theme` | personal | override and reset, live preview, persisted |
| `ui.density` | personal | live preview, persisted |
| `ui.sidebar.collapsed` | personal | persisted, drives the icon rail |
| `tables.defaultPageSize` | personal with an organization layer of 25 | "Inherited from organization", override, reset, a higher-priority restriction |
| `org.invitations.expiryDays` | organization | change request dialog, platform cap, simulated rejection for a member |
| `security.session.maxIdleMinutes` | platform | locked, cannot be changed |

Rule order implemented: scope not permitted, forbidden, locked, stale revision, invalid value, exceeds restriction. Only overrides are stored.

**Tested viewports:** asserted by e2e: 320, 390, 768, 1024, 1440 and 1920 px widths for overflow, plus the 1440×900 desktop and 390×844 mobile projects for everything else; dark and light for axe. Screenshots only: 2560×1440 and a 200 % CSS zoom case. Not tested: real browser zoom, other browsers, a real device.

**Private gallery (outside Git):**

- Folder: `phase-3d/web/101f7b6_2026-12-21T16-04-16Z/` inside Daniel's private review folder, outside the repository (its location is not recorded in Git).
- Open `index.html` in that folder. It has a "Best views" section first, then groups for Desktop, Tablet, Mobile, States and Edge cases. 63 PNGs in `png/`, and `manifest.json` records the commit, time, viewport, theme, state and data source of each.
- Regenerate: `pnpm --filter @agentforge/web build`, then start `next start --port 3201 --hostname 127.0.0.1`, then `PLAYWRIGHT_BASE_URL=http://127.0.0.1:3201 pnpm exec playwright test --project=gallery` from `apps/web`.
- The gallery was captured at `101f7b6`, before this handoff commit; the app code is unchanged since.

### For the coordinator

- **Proposed decision IDs** (you assign the numbers):
  - Accept ADR-0030 and its React peer dependency.
  - Fixture-mode preferences in `localStorage` until the 3D-3 settings service.
  - Fixture screens stay behind `src/data`, and only `src/data` imports `src/fixtures`.
  - Visual acceptance of the workspace palette (Daniel's).
- **Lockfile and `package.json` merge note:** `pnpm-lock.yaml` has new importer entries for `apps/web` and `packages/ui` only, at already-pinned versions. On the merged tree, rerun `pnpm install --frozen-lockfile` and, if 3A also changed the lockfile, regenerate rather than hand-merge. Root `package.json` is unchanged.
- **ADR-0030:** Proposed, finalize in 3D-3 and 3D-4. It links to `docs/evidence/phase-3d/README.md`.
- **Candidate deferred-capability entries:** the six items in section 6A.
- **Candidate traceability and roadmap updates:** 3D-1 and 3D-2 complete locally with fixture-only evidence; 3D-3 and 3D-4 blocked on 3A and 3B; no requirement is verified by this work, because a fixture is not an integration test.
- **3D-3 prerequisites:** 3A's settings registry contract. When it exists, replace `src/data/settings.ts` and `src/fixtures/settings.ts`, and treat `src/lib/settings.ts` as display logic only (the server decides).
- **3D-4 prerequisites:** 3A API, 3B BFF and session contract, CSP nonces (remove `'unsafe-inline'`), error-code mapping for 403 and 409 stale revision, and a switch to `opus`. Per DEC-1D-118 I started nothing automatically.
- **CI:** no job added; `apps/web` has no CI entry. A job would need Playwright browsers and a built server on a port.

## 12. Next-session instruction

> Read CLAUDE.md, prompts/SESSION-PROTOCOL.md, docs/planning/current.md (Workstreams), docs/planning/handoffs/2026-12-21-phase-3d-1-customer-web-shell.md and prompts/03d-customer-web-workspace.md completely. Work only in AgentForge-worktrees/feat-3d-customer-web on feat/3d-customer-web. Apply Daniel's visual-review corrections to apps/web and packages/ui, rerun the checks and the private gallery, commit locally and stop. Do not start 3D-3 until 3A's settings registry contract exists, and do not start 3D-4 without a separate `opus` session. No push.
