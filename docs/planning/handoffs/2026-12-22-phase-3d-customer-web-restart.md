# Handoff: Forge Web customer workspace, second design revision (restart point)

**Records cited.** Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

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

## 1A. Publication branch (amendment A5)

- **Authorization:** Daniel authorized amendment A5 for Phase 3D in Session 4 at
  2026-12-22T00:15:58Z (session transcript timestamp): build a clean `publish/3d-customer-web`,
  replay each commit individually in order, remove the private home-path references from `b277755`
  and `ce32d4a`, use the DEC-1D-151 identity for author and committer, verify the outgoing history,
  and push the branch as a remote backup by explicit refspec. Not authorized: a PR, a merge, a force
  push, a deployment or additional paid CI. Session 1 raised no objection.
- **Branch:** `publish/3d-customer-web`, on `origin/main` `ca951cc`, no upstream tracking. The 20
  commits `c9b0a7a` to `57831ac` replayed one by one in their order, each with its original message,
  trailer and author date, plus the commit that adds this section. Rebuilt SHAs, in order: `c086588`
  `50dd065` `0afa045` `439c2b2` `b6b7919` `c0bdb96` `d90c0c9` `ab9fddc` `a457c09` `e26d627` `c949f8a`
  `a9e4455` `ce1d29c` `0567b17` `c250775` `50717fa` `7091607` `562b7ac` (the validation-pending
  browser tests) `f5e8494` `89b72ff`. The 16 private coordination commits under `c3edd9b` are not
  included.
- **Differences from `feat/3d-customer-web`:** only the removed references, 7 lines in 3 files at the
  tip. `apps/web/README.md` names `$GALLERY_ROOT` instead of a folder in the home directory;
  `apps/web/e2e/gallery-lib.ts` requires `GALLERY_ROOT` (no default under the home directory), so the
  gallery now needs it set; the 3D-1/3D-2 handoff names the worktree relative to the checkout and its
  gallery line has no path. Every other file of every commit is identical to the original (checked
  commit by commit). Patch IDs are identical for 15 of the 20; the other five are the two cleaned
  commits, two whose context lines touch a cleaned line (`e7d108c`, `e6a81b2`), and `57831ac`, whose
  handoff fix was already applied by the cleaned `ce32d4a`. The messages of the two cleaned commits
  carry a publication note.
- **Checks before the push (SESSION-PROTOCOL 8.4A):** repository `officialjwise/AgentForge`
  (public), new branch `publish/3d-customer-web`; gitleaks 8.30.1 over `origin/main..` (values
  redacted): no leaks; every added line and message searched for home and scratch paths, the private
  review folder, personal e-mail and private key blocks: none; no binary files; author and committer
  of every commit Daniel Amoako Kodua with the no-reply address; no commit reachable from a private
  ref, the private base or the original branch; no change under `.github`, and `ci.yml` runs only on
  pull requests and pushes to `main`, so the push starts no workflow. The visibility exception's log
  row is written by the coordinator.
- **Not run on the rebuilt branch:** typecheck, lint and tests (memory pressure; Session 1 asked to
  skip them). The code is identical to `feat/3d-customer-web` apart from the gallery root, where
  typecheck, lint and 109 unit tests passed at `7721d7d`.
- `feat/3d-customer-web` stays local and unchanged at `57831ac`; never push it. Proposed, for
  Daniel to confirm: continue new work on `publish/3d-customer-web`, because the original can never be
  pushed.
- A push is a backup, not acceptance: the browser tests stay "[validation pending]", and visual and
  functional acceptance are Daniel's.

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
6. Private gallery: `GALLERY_ROOT` set to Daniel's private review folder (required on
   `publish/3d-customer-web`) and `GALLERY_BEFORE` set to the absolute path of the
   `phase-3d/web/6cb6c37_2026-12-21T20-03-44Z_before` folder in Daniel's private review folder
   (outside Git; never write that path into the repository). Report failed captures.
7. Evidence in `docs/evidence/phase-3d/`, checklist statuses updated from the real runs, final report.

Nothing in the browser has been verified for this revision. Visual acceptance is Daniel's.

## 4. Standing holds

- No PR, hosted CI or merge unless Daniel authorizes it in the session (DEC-1D-116). Pushes: only
  `publish/3d-customer-web`, by explicit refspec, after the section 8.4A checks (section 1A). Never
  push `feat/3d-customer-web`: `b277755` and `ce32d4a` carry home-directory paths in its history.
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
