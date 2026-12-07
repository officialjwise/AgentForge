# Website back-port and synchronization handoff

> **Imported mirror record.** Copied unchanged below this note from `officialjwise/AgentForge-Web` `docs/handoff/website-backport.md` at `6182667` during the Film V2 back-port (2026-12-07). It is the procedure this back-port followed; it was written for the mirror, so its relative links (for example `scripts/sync-guard.sh`) and `docs/handoff/` paths refer to the mirror repository. The executed back-port is recorded in [2026-12-07-website-film-v2-backport.md](../2026-12-07-website-film-v2-backport.md), and this repository's plan in the [migration handoff](../2026-12-07-repository-migration-reconciliation.md#5-website-back-port-plan) section 5.

**Status:** Ready for back-port, 2026-12-07. Film V2 and its production release are approved.
Nothing has been back-ported yet. The back-port is Daniel's call and happens in a separate session.

**Authoritative revision:** `officialjwise/AgentForge-Web` `main` at **`b89f042`**
(PR #2: corrected title animation and Modern Tech Pulse score, on top of PR #1 `eaf35b7`, Film V2).
It is live at https://agentforge-web-vert.vercel.app (noindex, default domain only).

**Mirror base:** `a97b104` imported `J-Wise-Tech-Solutions/AgentForge` at `5064fe0`. On
2026-12-07, the development repository's `origin/main` (`fed0522`) had changed no website path
since `5064fe0`. The back-port is therefore a clean overlay with no merge, unless the website
changes there first.

## 1. Why this matters

The mirror sync in the root `README.md` extracts a development-repository commit over this checkout.
Doing that today would overwrite 168 Film V2 files with older versions. It would also leave the
homepage referring to media and components that no longer match.
[`scripts/sync-guard.sh`](../../scripts/sync-guard.sh) now refuses such a sync. Running it is the
first step of the sync procedure (see section 5).

## 2. What to reconcile

`git diff --name-status a97b104 b89f042` gives the exact list: 170 paths, all additions or
modifications, with no deletions or renames. Copy them unchanged into the development repository
at the same paths. The two repositories share the same layout.

| Area | Paths | Notes |
|---|---|---|
| Film source (new app) | `apps/explainer/**` (114 files) | Remotion 4.0.548 composition, scenes, components, render scripts, audio scripts and narration. It includes the narration clips (FLAC, 6.3 MB), so the film renders without the speech model. `reference/film-v1-source.tar.gz` (88 KB) is the archived V1 source. |
| Website source | `apps/website/src/**` | New: `components/film/FilmPlayer.tsx`, `sections/FilmSection.tsx`, `sections/PlatformSections.tsx`, `demos/DeferredDemos.tsx`, `demos/DeployFlowDemo.tsx`, `demos/ToolCallDemo.tsx`, `demos/workspace/*`, `content/film.ts`, `content/story.ts`, `content/modules.ts`, and the routes `product/deploy`, `product/integrations` and `product/projects`. Changed: home page, Hero, HomeSections, product pages, content (routes, docs, blog, roadmap, FAQ, changelog, forensics demo), `lib/site.ts` and `SiteFooter`. |
| Media | `apps/website/public/media/explainer/` | `explainer-1080p.mp4` (44.7 MB), `explainer-720p.mp4` (24.5 MB), `explainer-1080p.webm` (35.6 MB), `poster.webp`, `poster-1280.webp`, `captions.en.vtt`. These are plain Git blobs, all under GitHub's 100 MB limit; Git LFS is not used. |
| Tests | `apps/website/e2e/{demos,interactions,screenshots}.spec.ts`, `apps/website/tests/unit/{components,content,platform}.test.ts(x)` | `platform.test.tsx` is new. |
| Dependencies | `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `apps/explainer/package.json` | `pnpm-workspace.yaml` adds the security override `ws@>=8.0.0 <8.23.0 → 8.23.1` (GHSA-37g9-w4hg-h9qr, pinned by `@remotion/renderer`). Regenerate the lockfile with `pnpm install` in the development repository; do not copy it if that repository's other packages have changed. `packages/ui` is unchanged. |
| Configuration | `.prettierignore`, `apps/explainer/.gitignore` | `.prettierignore` excludes the film's generated files. The root `.gitignore`, `package.json`, `.github/workflows/ci.yml`, `next.config.ts` and CSP are unchanged. |
| Licensing | `THIRD_PARTY_NOTICES.md` | New "Product film" section: Remotion License (owner confirmed a one-person company), Kokoro, ffmpeg and others. |
| Documentation | `apps/website/README.md`, `apps/explainer/README.md`, `apps/explainer/STORYBOARD.md`, `docs/handoff/film-v2-continuation.md`, `docs/handoff/pm-collaboration-requirements.md`, this file | Suggested development-repository home: `docs/handoff/` or `docs/planning/`. |

**Effects on the development repository to expect:**

- `pnpm -r typecheck` now includes `@agentforge/explainer`. It needs only Node, because the
  explainer runs `build-css.mjs` and then `tsc`.
- `pnpm install` grows by the Remotion packages, including its native compositor binaries.
- CI needs no Python, ffmpeg or browser for the film. Rendering is a local, manual step.
- Homepage JS budget: 226 KiB against the 230 KiB budget. This depends on `DeferredDemos.tsx`;
  keep it if the homepage changes.
- After the back-port, check that `pnpm audit --audit-level high` stays clean. It relies on the
  `ws` override.

## 3. Back-port procedure (development repository, separate session)

1. Wait until the ForgeSensor Phase 1A work there is committed or merged. Then branch from that
   repository's `main`, for example `feat/website-film-v2-backport`.
2. Overlay the files from this mirror without the mirror-only files:
   `git -C <AgentForge-Web> archive b89f042 apps/explainer apps/website pnpm-workspace.yaml .prettierignore THIRD_PARTY_NOTICES.md docs/handoff | tar -x -C <AgentForge>`.
   Then restore the development repository's own `apps/website/CLAUDE.md`, because the mirror's copy
   carries the mirror note.
3. Run `pnpm install`, then `pnpm check` and the Playwright suite.
4. Commit with the trailer `Mirror-Backport: AgentForge-Web@b89f042`. Open a PR and merge it under
   the repository policy.
5. Run `scripts/sync-guard.sh <AgentForge> <merge-commit>` from this mirror. It must print `OK`
   before the next sync.

## 4. Master video and generated files (not in Git)

These files exist only on Daniel's Mac, in `apps/explainer/` under this checkout. Git ignores
`out/`, `public/audio/`, `.venv/`, `.cache/` and `src/generated/`. **Back up the masters.**

| File | Size | SHA-256 | Notes |
|---|---|---|---|
| `out/master-4k.mp4` | 494.9 MB | `1bdb8462…aa66b69` | 3840 × 2160, 8,142 frames at 30 fps, H.264 CRF 16, AAC 320 kb/s. Archive master, never served. |
| `out/master-1080p.mp4` | 199.9 MB | `8ee69215…7454bf` | Source of the three web encodes. |
| `out/v1/master-v1.mp4`, `out/master.mp4` | about 23 MB each | `17e19314…f8dec8dad` (`master.mp4`) | Film V1, kept for reference. |
| `out/chunks-1080p/`, `out/chunks-4k/` | | | 600-frame resumable render chunks. Delete them to force a full re-render. |
| `out/stills/`, `out/preview/`, `out/qc/`, `out/*.log`, `*.progress.log`, `*.status` | | | Review stills, previews and render logs. |
| `public/audio/music.wav`, `sfx.wav`, `mix.wav` | 78 MB each | | Deterministic: run `pnpm audio`. |
| `.cache/kokoro`, `.cache/whisper`, `.venv/` | | | Speech model, recognition model and Python environment. Setup is in `apps/explainer/README.md`. |

The served web encodes are committed. Their SHA-256 values are `c2e4b142…a672bc9`
(1080p MP4), `027486d5…784830bff6f` (720p) and `3f0c32de…ce230a` (WebM).

**Reproduction**, from `apps/explainer` (the full details are in its README):

```bash
export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
pnpm audio                 # score.py (Modern Tech Pulse, 116 BPM) + sfx.py + mix.py (−16 LUFS, ≤ −1.5 dBTP)
pnpm render                # 1080p master, then the web encodes into ../website/public/media/explainer/
pnpm render -- --4k        # 4K master (about 67 min from scratch at concurrency 1 on the 8 GB M2)
tail -f out/render-4k.progress.log   # monitor without Claude
```

**Rendering configuration** (`scripts/render.mjs`):

- Renders in 600-frame chunks, then joins them with ffmpeg concat and muxes `mix.wav`.
- Concurrency defaults to 1 at 4K and 2 at 1080p (`--concurrency N`).
- Run one render at a time on the 8 GB Mac.
- The web encode CRFs were chosen by VMAF:
  - 1080p: H.264 CRF 28, AAC 128 kb/s;
  - 720p: CRF 27, AAC 96 kb/s;
  - WebM: VP9 CRF 40, Opus 96 kb/s.
- To re-narrate after editing `narration/script.json`, run `pnpm narrate`. It needs the
  checksum-verified Kokoro files.

**Audio assets:**

- The score is original procedural synthesis in `audio/score.py`. No samples or loops are used.
- `audio/sfx.py` generates the effects. The impacts are synced to frames 628 and 7649.
- The narration is a synthetic Kokoro voice, stored in `narration/clips/*.flac`.
- The previous score is preserved in V1 (`out/v1/score.py`) and in Git history (`eaf35b7`).
- The limiter reaches 6 dB on about 1.2% of the runtime. This existed before the new score and
  needs a human listening review.

## 5. Future synchronization (mirror side)

The root `README.md` sync procedure now starts with `scripts/sync-guard.sh`. After the back-port,
add `apps/explainer` to the archive path list. `tar -x` never deletes files, so remove files the
development repository has deleted by hand. When the mirror gains another mirror-only change,
update `MIRROR_HEAD` in the guard and the trailer it expects.

## 6. Preserved for later reconciliation

The three proposed requirements in
[`pm-collaboration-requirements.md`](pm-collaboration-requirements.md) are unchanged. They are to be
reconciled with SRS-AF-001 0.3 and are not yet accepted:

- PM-NEW-1: milestone target dates and derived at-risk state.
- PM-NEW-2: board view, gated by FR-LIF-008.
- PM-NEW-3: per-project activity feed.

OD-16 stays open.

## 7. Not done, by design

- No change to `J-Wise-Tech-Solutions/AgentForge`. It was only read: `git log` and `git diff` on
  `origin/main`.
- No further rendering, implementation or deployment.
- `docs/evidence/` in this checkout holds local screenshots and stays uncommitted.
