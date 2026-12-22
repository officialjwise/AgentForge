# Handoff: Forge Web customer workspace, second design revision (restart point)

**Written for:** a fresh session resuming Session 4's Forge Web work after a coordinated restart.
**Date:** 2026-12-22. **Session:** 4 (Forge Web customer experience). **Coordinator:** Session 1.

## 1. Where the work is

- Worktree: `AgentForge-worktrees/feat-3d-customer-web`, a sibling of the main `AgentForge` checkout.
- Branch: `feat/3d-customer-web`, based on `c3edd9b`. Not pushed; no upstream.
- Head: the commit that adds this handoff (`git log -1`); the code head before it is `7721d7d`.
- Working tree: clean at the time of writing. No stash of this session's.
- Identity: plain `git commit` (the repository config carries Daniel's no-reply identity, DEC-1D-151)
  with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never rewrite existing
  commits.

## 2. Commits of the second design revision (oldest first)

| Commit | What |
|---|---|
| `f72957c` `612f2f7` `e7d108c` | Navigation, Settings and sign-in redesign; their tests and docs (first revision) |
| `dde28df` | GitHub and Google only, with their official marks (`apps/web/docs/brand-assets.md`) |
| `fa3036d` | New account by default; opt-in Sample data switch |
| `249815c` | On-device dictation and Talk to AgentForge; proposed ADR-0039 (number provisional) |
| `77dc60f` | Sidebar, More overlay, search, Home, composer and inbox redesign |
| `dd62711` | Unit tests for the new account, sample switch, providers, search and voice helpers |
| `d75b7be` | Docs: workspace preview guide, README, `apps/web/CLAUDE.md`, DC-WEB-002 review, ADR-0030 note |
| `d99e4f1` | Voice races: cancel during the microphone prompt, mute during a reply |
| `9a73bdc` | Microphone closes on mute and after abandoned starts; 15 voice regression unit tests |
| `e6a81b2` | **[validation pending]** Playwright specs for the revision, committed unrun |
| `7721d7d` | Docs: microphone lifetime, checklist D27 and D28 |

## 3. Verified and pending

Verified on the Mac, at `7721d7d`'s code:

- `npx tsc --noEmit -p .` in `apps/web`: clean.
- `npx eslint --max-warnings=0` on `src`, `e2e`, `tests` and `playwright.config.ts`: clean.
- `npx vitest run`: 5 files, 109 of 109 passed. The 15 voice regression tests fail against the code
  before the fixes (11 of 15 against `d75b7be`, 7 against `d99e4f1`), so they detect the bugs.

Pending, all in Session 4's verification window and only on Session 1's go:

1. Dev server for Daniel's own review (separate go, first after the 2A lab run; see section 4).
2. Playwright e2e, **one worker** to start (`pnpm --filter @agentforge/web test:e2e`), against
   `build:preview` or an already-running server through `PLAYWRIGHT_BASE_URL`. Fix and rerun; the
   fixes go in follow-up commits after `e6a81b2`.
3. `build:preview`.
4. `build:integrated` and `test:isolation` (consider isolation needles for new preview-only strings).
5. Website checks for `@agentforge/website` (lint, typecheck, test, build).
6. Private gallery: `GALLERY_BEFORE` set to the absolute path of the
   `phase-3d/web/6cb6c37_2026-12-21T20-03-44Z_before` folder in Daniel's private review folder
   (outside Git; never write that path into the repository). Report failed captures.
7. Evidence in `docs/evidence/phase-3d/`, checklist statuses updated from the real runs, final report.

Nothing in the browser has been verified for this revision. Visual acceptance is Daniel's.

## 4. Standing holds

- No push, PR, hosted CI or merge unless Daniel authorizes it in the session (DEC-1D-116). The
  branch cannot be pushed as it is: `b277755` and `ce32d4a` carry a home-directory path in the
  3D-1/3D-2 handoff (since replaced in the tree, still in history). Session 1 proposed amendment A5:
  build a clean `publish/3d-customer-web` from `origin/main` without that path, keep this branch,
  push only the clean branch by explicit refspec. Awaiting Daniel's answer.
- No new commit may add an absolute home-directory path, a scratch path or the private review
  folder's name. Scan each staged diff before committing.
- Heavy work (dev server, Playwright, builds, gallery, Docker) only on Session 1's go, one heavy step
  at a time. Queue: the 2A lab run, then Session 4's dev server (Daniel's priority), then Session 2's
  Docker run, then Session 4's verification window, then Session 5's.
- Dev server, once allowed: `pnpm --filter @agentforge/web exec next dev --hostname 127.0.0.1
  --port 3100` from the worktree, left running for Daniel; check that it responds, then send him the
  links to `/` (opens Home at `/my-org`), `/auth/sign-in` and `/auth/sign-up`. Daniel approved the start once Session 1 confirms memory. Stop it when
  Session 1 asks. Leave Session 5's server on :3300 alone.
- No subagents, new sessions or model changes (DEC-1D-118). No package installs, cloud, sudo, real
  payments, live identity or external calls. Do not touch `apps/website`, `apps/admin`,
  `services/` or the coordinator-owned planning files.
- ADR-0030 and ADR-0039 stay Proposed; ADR-0039's number is for the coordinator to assign.

## 5. Next step

Wait for Session 1's go. On it, start the dev server (section 4) and report the links to Daniel, then
continue with section 3 in order when the verification window opens.
