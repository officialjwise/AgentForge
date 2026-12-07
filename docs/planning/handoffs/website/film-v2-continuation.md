# Film V2 and website enhancement: continuation handoff

> **Imported mirror record.** Copied unchanged below this note from `officialjwise/AgentForge-Web` `docs/handoff/film-v2-continuation.md` at `6182667` during the Film V2 back-port (2026-12-07). It is Film V2 status, production history and reproduction notes. Paths such as `docs/handoff/` and `out/` refer to the mirror checkout on Daniel's Mac; the masters and render outputs are not in this repository.

> **Superseded for back-port and sync:** see [website-backport.md](website-backport.md) (2026-12-07).

Paused 2026-12-07 at the owner's request, mid-implementation; resumed and completed the same day (section 0). Branch `feat/explainer-video`.
Nothing is merged or deployed; production still serves `main` (a97b104, film V1 absent).
This file says where the work stopped and what to do next. It points to the files that hold the
detail instead of repeating them.

## 0. Status after the continuation session (2026-12-07)

Sections 3 to 8 below describe the pause point and are kept as history. Since then:

- All 14 scenes are written and registered. Each was checked in motion with `pnpm preview`
  (low-scale video, contact sheet, motion report). The only flagged jump is frame 7649, the
  intended closing impact.
- `audio/sfx.json` is re-cued to the picture. The mix measures −16.0 LUFS; the closing impact
  lands on frame 7649.
- The poster and `scripts/render.mjs` are updated for V2: resumable 600-frame chunks, `--4k`,
  `--web-only`, `--bench`, `--concurrency`, and a progress log.
- 1080p master: 8,142 frames in 32 minutes. Web encodes, with CRFs chosen by VMAF on a sample:
  1080p MP4 44.6 MB, 720p MP4 24.5 MB, WebM 35.6 MB. These, the posters and the captions are
  committed, which fixes the clean-checkout media test.
- 4K master: rendering locally (one Chrome tab, about 3 to 4 hours). Follow it with
  `tail -f apps/explainer/out/render-4k.progress.log`. The website never serves it.
- Homepage JavaScript, the 230 KiB budget method (gzip of the scripts in the home HTML): `main`
  234 KiB, this branch 226 KiB. The three platform demos and the forensics showcase load on
  approach or idle (`DeferredDemos.tsx`). Placeholders use measured heights, so nothing jumps.
- Project-management proposal: `docs/handoff/pm-collaboration-requirements.md`. Three
  genuinely new requirements; the rest is already in SRS 0.3.
- Follow-up the same day, at the owner's request:
  - The title wordmark rendered as a solid white box. A text-clipped gradient inside a 3D plane
    is dropped by the renderer; `Title.tsx` now uses a per-letter shine instead.
  - The score changed to a "modern tech pulse": 116 BPM in E minor / G major, with a
    synthesized kick, clap and hats, a pulsing synth bass and pads side-chained to the kick
    (`BEATS` in `audio/score.py`). Sync points and loudness targets are unchanged.
  - The limiter takes up to 6 dB on 1.2% of the runtime (a peak at 251 s). The previous score
    did the same, so it comes from the effects and narration, not the music.
- Still owed: the back-port of the film to the development repository, which is the owner's
  call. Also a human listening review of the audio.

## 1. Read these first

| What | Where |
|---|---|
| Creative direction, honesty rules, per-scene picture and sound | `apps/explainer/STORYBOARD.md` |
| Final narration (do not reword without re-running `pnpm narrate`) | `apps/explainer/narration/script.json` |
| Authoritative timing: 8,142 frames, 4:31.4, 14 scenes | `apps/explainer/narration/timeline.json` |
| The synthetic story every demo and scene shares | `apps/website/src/content/story.ts` |
| Finished scenes to copy patterns from | `apps/explainer/src/scenes/Plan.tsx`, `Build.tsx`, `Lifecycle.tsx` |
| Film V1 source (scenes worth porting) | `apps/explainer/reference/film-v1-source.tar.gz`; unpacked, git-ignored copy in `apps/explainer/out/v1/` on the owner's Mac |

The governing request is the owner's brief "AgentForge — Cinematic Product Film V2 and Website
Enhancement". The owner holds the original text; section 2 is the checklist to work from.

## 2. Requirements that still bind

- Work only in `officialjwise/AgentForge-Web`. Do not touch `J-Wise-Tech-Solutions/AgentForge`.
- Narration, captions and all public copy use capability language. No implementation
  technologies (programming languages, kernel instrumentation, frameworks). A unit test in
  `apps/website/tests/unit/platform.test.tsx` enforces this for the website.
- Every mock interface is labelled a concept preview; project management and collaboration are a
  planned capability for a later phase. No invented customers, certifications, prices or uptime.
  Do not imply live production infrastructure. Forensics: no claims of guilt, attribution or
  absolute truth; the investigator stays responsible; observed, inferred and unknown stay distinct.
- People: original illustrations only (silhouettes, avatars, cursors, comments). No stock or
  generated footage without owner approval. No purchases or new paid services.
- All 20 modules must appear by name doing their job (see section 4 for where each lands).
- "Developed by J-Wise Tech Solutions" in the title and closing. Closing lines: "AgentForge",
  "Build intelligently. Deliver securely. Investigate confidently.", "Developed by J-Wise Tech
  Solutions.", with honest in-development messaging.
- Deliverables: native 4K master (render scale 2, 30 fps), 1080p and 720p web encodes, captions
  and transcript in sync. The website serves the web encodes, never the 4K master.
- Website autoplay is muted, with an obvious sound control; never bypass browser autoplay rules;
  respect reduced motion and data saving.
- The website has no external requests (CSP `connect-src 'self'`).
- Authorized, after checks pass: commit, push, open a PR, merge, redeploy the public website to
  Vercel production (project `agentforge-web`, team `j-wise`) and verify production. Not
  authorized: platform deployment, purchases, new infrastructure.
- Write a proposed product-requirements handoff for project management and collaboration. It
  must not change the main repository's phase structure. **Not started.**

## 3. State of the film

`apps/explainer/src/scenes/index.ts` registers finished scenes; an unregistered scene renders a
placeholder.

| # | Scene | File | State |
|---|---|---|---|
| 1 | open | `Open.tsx` | Done, reviewed in stills |
| 2 | title | `Title.tsx` | Done, reviewed in stills |
| 3 | lifecycle | `Lifecycle.tsx` | Done; last framing change (reveal shot) not re-rendered |
| 4 | plan | `Plan.tsx` | Done; brightness and milestone-label fixes reviewed once |
| 5 | design | `Design.tsx` | Done; final wide-shot framing change not re-rendered |
| 6 | build | `Build.tsx` | Done; last fix (dock angles, camera yaw, earlier typing) **not re-rendered** |
| 7 | surfaces | `SurfaceParts.tsx` only | **Next task.** Windows extracted from V1; the scene is not written |
| 8–14 | mcp, deploy, sensor, shield, forensics, governance, closing | none | Not started |

Narration, captions and audio are final for this timeline:

- 49 narration clips in `narration/clips/`, 68 caption cues in `narration/captions.en.vtt`.
  Speech check: mean word error rate 3.1%; one flagged line (`design-1`) is a recognizer artefact.
- `audio/score.py`, `audio/sfx.py`, `audio/sfx.json` (161 cues), `audio/mix.py`, `audio/meter.py`.
  `pnpm audio` writes `public/audio/mix.wav` (git-ignored): −16.0 LUFS, −1.7 dBTP. Nobody has
  listened to it. Cues outside `open` are keyed to narration phrases, not yet to the picture.

Toolkit in `apps/explainer/src/components/` (read the header comment of each):
`Stage.tsx` (camera, `Plane`, `Group`, `camPath`, `dof`, `nearFade`), `Light.tsx`, `Devices.tsx`,
`People.tsx`, `Kinetic.tsx`, `Mini.tsx`, `Mark.tsx`, `IdeMock.tsx`, `Chrome.tsx`, `SceneShell.tsx`.

Things that cost time once already:

- Positive `cam.rx` looks down. A `Plane` with `rx={cam.rx}` faces the lens.
- A camera travelling through depth sets `cam.tz` (look-at depth), as `Open.tsx` does.
- Never put opacity, filter or overflow on a `Group`; they flatten its children. Devices take
  `opacity` and `blur` props for that reason.
- `camPath` keyframes must be strictly increasing in `f`. Narration cues can be closer together
  than expected; check them against `timeline.json`.
- `Chrome.tsx` already shows the chapter name and the "Concept preview" label per scene
  (`previewLabels`). Do not add a second tag inside a scene.
- Scripts need Node 22.22 or later: `export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"`.
- The Mac has 8 GB of memory. One render at a time (the stills script holds a lock).

## 4. Exact next task, then the rest in order

**Next: write `apps/explainer/src/scenes/Surfaces.tsx` and register it.** 431 frames; enters
`pull`, exits `left` (`flow` in `Explainer.tsx`).

- `surfaces-1` (local frames 12–204): four surfaces on one desk, each switching on as it is
  named (`cue("surfaces", "surfaces-1", "Forge IDE")`, `"the Forge Extension"`,
  `"the Forge CLI"`, `"Forge Web"`). Use `Laptop` with `IdeMock` for Forge IDE, `Monitor` with
  `VsCode` (1290 × 540) for the extension, a floating window with `Terminal` (860 × 330) for the
  CLI, and a second device with `Browser` for Forge Web; the last three come from
  `SurfaceParts.tsx`. The camera trucks along the desk, then pulls back to hold all four.
- `surfaces-2` (215–410): ForgeIdentity above the desk, with a `Beam` to each device. Two
  identity cards, Marco Ruiz (person) and the Engineer agent (service identity), each with scope
  chips: allowed (read repository, run tests, open pull request) and withheld (promote to
  production, read evidence).

Then, one scene at a time, each checked with one contact sheet:

| Scene | Frames | Modules | Build it from |
|---|---|---|---|
| mcp | 675 | ForgeMCP | `toolFamilies`, `toolCall` in `story.ts`: request → four checks → approval `apr_0912` → execution → result → record `ev_7a05`, plus the denied production promotion. Connectors are named families with generic icons, not vendor logos |
| deploy | 622 | ForgeDeploy, ForgeObserve (with Runtime, MCP, Shield, Sensor credited per stage) | `pipeline`, `release`, `environments`, `rolloutHealth`, `releaseHistory`: nine stages as a track, build once, verify and sign, staging, Kofi's approval, gradual rollout with health, rollback ready |
| sensor | 440 | ForgeSensor | Processes, files, connections and runtime events streaming from a running workload; `sensor-3` shows what is not observed as explicit gaps. V1 `Sensor.tsx` has reusable console pieces |
| shield | 412 | ForgeShield | `incident`: dependency risk, exposed secret, runtime anomaly, then `FINDING-0042` raised to Priya |
| forensics | 1,301 | ForgeForensics | Six beats, one per narration line: evidence preserved from the start; Sam opens `CASE-0207` and the timeline assembles from `caseEvents` and `evidenceSources`; seal, verify, `custody`; the `assistant` separating observed, inferred and unknown; the investigator signs `caseReport`; business value. This is the film's main differentiator: give it the most care. V1 `Forensics.tsx` is a starting point |
| governance | 299 | policy, roles, record | Policy decision, role matrix, audit trail. V1 `Governance.tsx` |
| closing | 733 | all 20 by name | The ecosystem gathers around the mark (echo the lifecycle wheel); impact at local frame 240; the three closing lines; hold 5.6 s. V1 `Closing.tsx` |

Module coverage so far: Build names ForgeCore, ForgeHarness, ForgeRuntime, ForgeTerminal,
ForgeIndex, ForgeMemory, ForgeTest, ForgeBrowser and ForgeArtifacts. Surfaces must name Forge IDE,
Forge Extension, Forge CLI, Forge Web and ForgeIdentity.

## 5. After the last scene

1. Watch the whole film once at low scale; refine `audio/sfx.json` cues to the picture; run
   `pnpm audio:sfx`.
2. Update `src/Poster.tsx` (still the V1 layout) and `scripts/render.mjs` (still V1: 1080p only).
   Render the 1080p web version first, then the 4K master at scale 2 in resumable chunks to
   `out/master-4k.mp4`. Benchmark a few hundred frames before committing to the full run.
3. Encode into `apps/website/public/media/explainer/`: `explainer-1080p.mp4`,
   `explainer-720p.mp4`, `explainer-1080p.webm`, poster WebP, `captions.en.vtt`. Delete the three
   `agentforge-film-*` V1 files there (never committed). Check file sizes against GitHub's 100 MB
   limit and Vercel's limits.
4. Update `apps/website/src/content/film.ts` (sources, 4:31 duration, sizes, 14-chapter
   transcript), remove the `film.ts` entry from `ALLOWED` in `tests/unit/platform.test.tsx`, and
   fix the opening-titles note in `sections/FilmSection.tsx` and the sizes in the website README.
5. Decide the homepage JavaScript budget: the route is about 248 KiB compressed against a 230 KiB
   hard budget. Recommended: hydrate the three new below-the-fold demos when they approach the
   viewport, then re-measure.
6. Write the project-management product-requirements proposal (section 2, last bullet).
7. Update `apps/explainer/README.md` and `THIRD_PARTY_NOTICES.md`.
8. Full check: `pnpm check`, `pnpm audit --audit-level high`, Playwright desktop and mobile,
   film playback in Chromium, Firefox and WebKit, autoplay and reduced-motion behaviour,
   screenshots at 1440, 1024, 768 and 390 px in both themes, performance against the `main`
   baseline.
9. Open the PR, wait for CI, merge, deploy to Vercel production, verify the live site and film.
10. Remove the leftover worktree: `git worktree remove
    /private/tmp/claude-501/s/358288974906/scratchpad/before` (or `git worktree prune` if the
    directory is gone).
11. Back-port the film to the development repository before its next mirror sync (owner's call).

## 6. Commands

```bash
export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
cd apps/explainer
pnpm typecheck
pnpm stills --scene surfaces 12        # contact sheet in out/stills/
pnpm stills --sheet name 3300,3400     # chosen whole-film frames
pnpm stills --scale 2 3400             # one frame at 3840 x 2160
pnpm audio                             # score, effects, mix
cd ../.. && pnpm check                 # format, lint, typecheck, unit tests, build
```

## 7. Not verified

- No scene has been watched in motion; all review so far is from still frames.
- The audio has been measured, not heard.
- 4K render time is an estimate (1.5 to 3 hours); 3D text sharpness at scale 2 is unchecked.
- The website's Playwright suite (273 passed) ran before the final small rebuild; two specs were
  re-run afterwards. The screenshots spec was not run.
- The V1 film files in `apps/website/public/media/explainer/` are local only. On a clean
  checkout the unit tests that require them fail until the V2 encodes are added.

## 8. Remaining effort (estimates)

- Assisted implementation: 8 scenes at 20 to 30 minutes each, plus about 2 hours for cue
  refinement, render scripts, website integration, the budget fix, the proposal, verification,
  PR and deployment. Roughly 5 to 6 hours.
- Local machine time: 1080p render about 1 hour, 4K master 1.5 to 3 hours, encodes about 20
  minutes. These need supervision only at the start and end.
