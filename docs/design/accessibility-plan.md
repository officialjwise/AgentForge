# Accessibility plan: AgentForge public website

Status: Phase 0A, provisional, pending owner design review. Last updated 2026-12-06.

This plan states the accessibility target for [`apps/website`](../../apps/website/), how it is checked, what was measured in this review on 2026-12-06, and which gaps remain open. It answers NFR-WEB-001 to NFR-WEB-004, FR-WEB-021, FR-WEB-023 to FR-WEB-025 and NFR-BRD-001 in [SRS-AF-001](../srs/SRS-AF-001.md). Component-level notes are in the [component inventory](component-inventory.md); color values and measured contrast are in the [brand guidelines](brand-guidelines.md#5-color).

## 1. Target

- **WCAG 2.2 Level AA** on every route, in both themes (NFR-WEB-001). There are 35 public routes, all listed in [`src/content/routes.ts`](../../apps/website/src/content/routes.ts).
- Contrast: 4.5:1 for normal text, 3:1 for large text, 3:1 for non-text UI and focus indicators (NFR-WEB-002).
- Pointer targets of at least 24 by 24 CSS px, focus not hidden by the sticky header, reflow at 320 CSS px and 200% text zoom (NFR-WEB-003).
- Semantic structure: `lang`, one `h1` per page, landmarks, meaningful names, copy in typed content modules (NFR-WEB-004).
- Full keyboard operation with a skip link, visible focus, no traps and Escape closing menus (FR-WEB-025).
- Reduced motion honored, and a pause control for any motion that starts on its own and lasts more than five seconds (FR-WEB-024).

Automated checks catch only part of WCAG. Conformance is not claimed until the manual checks in Section 8 are done.

## 2. Automated checks

### 2.1 The axe suite in the repository

[`e2e/accessibility.spec.ts`](../../apps/website/e2e/accessibility.spec.ts) runs `@axe-core/playwright` 4.14.1 (axe-core 4.14.1) on every route in the dark and the light theme, with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa`. It asserts that the violation list is empty, which is stricter than NFR-WEB-001's "zero serious or critical". The `wcag22aa` tag adds the `target-size` rule (SC 2.5.8).

Scope limits of the suite as configured in [`playwright.config.ts`](../../apps/website/playwright.config.ts):

- It runs only in the `desktop` project, at 1440 by 900 px. NFR-WEB-001 also asks for about 390 px; the suite does not cover it (see Section 2.2).
- The whole Playwright config sets `reducedMotion: "reduce"`, so pages are scanned in their static state. Mid-animation states are not scanned by the suite.
- Pages are scanned after `networkidle`, so content that appears only after an interaction (open menus, other tabs, selected records) is not scanned.

Result in this review. The suite was run against a separate server on port 3200 serving the existing production build (build ID `QYIpBNWJ2RrJokU_hqntG`), with output written outside the repository:

```bash
cd apps/website
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3200 pnpm exec playwright test e2e/accessibility.spec.ts \
  --project=desktop --reporter=list --output=<scratch dir> --workers=2
```

| Run | Scans | Result | Exit code |
| --- | --- | --- | --- |
| Repository suite, 1440 px, reduced motion, both themes | 70 (35 routes x 2 themes) | 70 passed, 0 violations, 54.5 s | 0 |

### 2.2 Extra scans run in this review (not part of the repository suite)

To check the 390 px requirement and states with motion allowed, a scratch script ran the same axe tags with Playwright 1.63.0 and Chromium 158.0.8127.88 against the same server. Each route was loaded with `waitUntil: "networkidle"` and scanned once per theme.

| Viewport | Motion | Scans | Violations | Exit code |
| --- | --- | --- | --- | --- |
| 390 x 844, touch | reduce | 70 | 8 (one rule, 4 routes x 2 themes) | 0 |
| 390 x 844, touch | no-preference | 70 | 8 (the same 8) | 0 |
| 1440 x 900 | no-preference | 70 | 0 | 0 |

All 8 violations are `scrollable-region-focusable` (impact: serious, WCAG 2.1.1 Keyboard). At 390 px four tables scroll horizontally inside a wrapper that cannot receive keyboard focus:

| Route | Element | Content width / visible width |
| --- | --- | --- |
| `/` | `SensorConsole` event table wrapper | 640 / 348 px |
| `/product/forensics` | `SensorConsole` event table wrapper | 640 / 348 px |
| `/product/agents` | Agent roles table wrapper | 560 / 348 px |
| `/pricing` | Plan comparison table wrapper | 720 / 348 px |

This is issue A-01 in Section 7. Under NFR-WEB-001 it is a serious violation at 390 px, so **the 390 px accessibility gate does not pass today**.

### 2.3 Token contrast tests

[`packages/ui/test/tokens.test.ts`](../../packages/ui/test/tokens.test.ts) computes WCAG contrast from the token values. Run in this review against the working tree at the time of writing:

```bash
pnpm --filter @agentforge/ui test
```

Result: 38 tests passed, exit code 0 (Vitest 5.1.2). The tests assert primary text at least 7:1, muted and subtle text at least 4.5:1, accent and status colors at least 4.5:1 on `bg`, `bg-raised`, `surface-1` and `surface-2`, and the focus ring at least 3:1 against all five surfaces, in both themes. Text on `surface-3` is not tested because `surface-3` is used as a fill, not a text surface; the [brand guidelines](brand-guidelines.md#5-color) list the two light-theme pairs that would fail if it were.

### 2.4 Other checks in the suites (not run in this review)

These tests exist and are relevant to accessibility. They were not run in this review because port 3100 and the shared build were reserved for the main session; their results belong in the [Phase 0A evidence](../evidence/phase-0a/README.md).

| Test | File | What it checks |
| --- | --- | --- |
| Every route renders cleanly (desktop and 390 px mobile projects) | `e2e/navigation.spec.ts` | HTTP 200, exactly one `h1`, title, no horizontal overflow, no console errors or warnings, no external requests |
| Skip link | `e2e/interactions.spec.ts` | The skip link moves focus to `main` |
| Theme persistence | `e2e/interactions.spec.ts` | The stored theme survives a reload |
| Navigation menus | `e2e/interactions.spec.ts` | Menus open, close and navigate at 1440 and 390 px |
| Lifecycle demo keyboard | `e2e/interactions.spec.ts`, `tests/unit/components.test.tsx` | Arrow, Home and End keys and roving tabindex |
| Pause controls | `e2e/demos.spec.ts` | Long-running demos pause and resume with motion allowed |
| Reduced motion | `e2e/demos.spec.ts` | Demos show a complete static state; scroll reveals end visible |
| Labels | `tests/unit/components.test.tsx` | Availability and preview labels render as visible text |

## 3. Keyboard

| Pattern | Where | Behavior |
| --- | --- | --- |
| Skip link | Root layout | First focusable element; "Skip to content" moves to `main` (`id="main"`, `tabIndex={-1}`) |
| Disclosure navigation | Header, 1024 px and up | Product and Developers buttons with `aria-expanded` and `aria-controls`; Escape or an outside click closes them |
| Mobile menu | Header, below 1024 px | Menu button with `aria-expanded`; Escape or the close button closes it; page scroll locked while open |
| Tabs | `useTabs` (`PipelineTerminal`, `ForensicsShowcase`), `LifecycleDemo` (vertical), `BackendSwitcher` | Automatic activation, roving tabindex, arrow keys, Home, End; the panel is focusable |
| Toggle buttons | Theme selector, agent roles, source filters, record selection, timeline events | Native buttons with `aria-pressed` |
| Step and chapter buttons | `ForgeIdeDemo`, `DesignStudioDemo`, `DeviceShowcase` | Native buttons; the current one has `aria-current="step"` |
| Pause, Play, Replay | Every auto-playing demo | `MotionToggle`, a native button whose name starts with the visible verb |
| FAQ | Home, `/pricing` | Native `details` and `summary` |
| Form controls without a form | Docs search, download selector, design studio slider | Labelled `input type="search"`, radio groups in `fieldset` with `legend`, labelled `input type="range"`; nothing submits |

Focus is shown by a 2 px `--af-color-border-focus` outline with a 2 px offset on `:focus-visible` (measured contrast in the [brand guidelines](brand-guidelines.md#10-focus)). `html` has `scroll-padding-top: 5rem` (80 px) against a 64 px sticky header, so in-page jumps land below it; whether focus is ever obscured while tabbing (SC 2.4.11) has not been checked by hand.

## 4. Reduced motion

The site treats `prefers-reduced-motion: reduce` as "show the finished state, move nothing".

| Layer | Mechanism |
| --- | --- |
| Global CSS | Under reduced motion every animation and transition runs for 0.001 ms, once, and `scroll-behavior` is `auto` ([`globals.css`](../../apps/website/src/app/globals.css)) |
| Tokens | `tokens.css` sets every duration token to 0 ms and both easing tokens to `linear` under reduced motion; `tokens.ts` exports the same values as `reducedMotionTokens` (FR-BRD-004) |
| Scripted demos | `useReducedMotion` reports the preference; its server snapshot is `true`, so the server HTML and the first client render are the static state. `useStoryClock` and the local timers do not tick under reduced motion. Each demo shows a complete moment (by default the end of the story), and step or chapter buttons still seek |
| Scroll reveals | Content is hidden for a reveal only when JavaScript is running (`data-js`) and motion is allowed; otherwise it is simply visible |
| Pointer effects | `InteractionLayer` ignores pointer movement under reduced motion and for non-mouse pointers |
| Off screen | `data-offscreen` pauses CSS animations in demos that are not visible; timers stop through `useInView` |
| With motion allowed | Every demo that starts on its own and runs longer than five seconds has a Pause control (WCAG 2.2.2, FR-WEB-024) |

The design review found decorative loops without their own pause control (issue A-08): the pulsing dot in the "In development" badge and the footer, caret blinks and the text shimmer on "running" lines inside demos, flowing dashed lines in the design studio and sensor console, the 80 s orbit rotation in `AgentOrbit`, and the `AgentCore` blink, glow and 6 s float in the closing band. The main session resolved them (Section 7.1): a demo's Pause control now pauses every CSS animation inside that demo, and loops outside demos end within five seconds. One limit remains: because the axe suite runs under reduced motion, mid-animation states have only been scanned at their first frames (Section 2.2).

## 5. Color and contrast

- All token pairs used for text meet AA in both themes; measured values are in the [brand guidelines](brand-guidelines.md#5-color).
- Meaning never relies on color alone: availability, preview, simulated-data and evidence link-status badges all carry text.
- The forensic evidence-source colors (agent, sensor, Git, CI, cloud) are hard-coded and measure 1.56 to 2.77:1 against the light surfaces (6.07 to 10.25:1 in dark). They are supplementary there, because each record also names its source in text and the histogram is hidden from assistive technology and summarized in text, but they fall short of the 3:1 non-text target where a sighted user compares bars by color (issue A-06).

## 6. Structure and semantics

- `<html lang="en">`, header, `nav` landmarks labelled "Primary", "Mobile" and "Footer", `main` and `footer`.
- One `h1` per route (asserted by the navigation test); sections are labelled by their `h2` through `aria-labelledby`.
- Tables in demos have `caption` elements (visually hidden where the visual title is elsewhere).
- Demos that are mostly visual carry a visually hidden summary paragraph or a labelled `role="img"` diagram; purely decorative SVG and icons are `aria-hidden`.
- Live regions are `aria-live="polite"` and limited to detail panes and result counts that change on user action.
- No forms submit, no input collects personal data (FR-WEB-013).

## 7. Known issues found in this review

Severity uses the axe impact scale where axe reported the issue, and reviewer judgment otherwise. The design review recorded these without fixing them; Section 7.1 records how the main session resolved each one.

| ID | Issue | WCAG SC | Requirement | Severity | Recommended fix |
| --- | --- | --- | --- | --- | --- |
| A-01 | Four horizontally scrolling table wrappers are not keyboard focusable at 390 px (Section 2.2) | 2.1.1 | NFR-WEB-001, FR-WEB-025 | Serious (axe) | Give each wrapper `tabIndex={0}`, `role="region"` and an `aria-label` naming the table, and add the axe suite at 390 px to the `mobile` project so this cannot regress |
| A-02 | `DownloadSelector` uses `var(--af-color-focus)` for its focus outline (lines 49, 88, 124); the token is `--af-color-border-focus`, so the declared color is invalid and the browser default is used | 2.4.7, 1.4.11 | FR-BRD-004, FR-WEB-025 | Moderate | Replace with `--af-color-border-focus` |
| A-03 | `ThemeScript` applies dark on a first visit with no saved choice, instead of following `prefers-color-scheme` | Not a WCAG failure | FR-WEB-023 | Moderate (requirement gap) | Default the preference to `system`, or record an owner decision that dark-first overrides FR-WEB-023 |
| A-04 | Escape closes header menus but focus does not return to the button that opened them; the mobile panel is not modal, so Tab can move to content behind it while it covers the page | 2.4.3 | FR-WEB-003, FR-WEB-025 | Moderate | On Escape, focus the controlling button. For the mobile panel, make the rest of the page `inert` while it is open |
| A-05 | `PreviewLabel` is visible but is not part of the preview region's accessible name or description, except in `DesignStudioDemo` (`figure` and `figcaption`). On `/product/ide` the wrapping section is named "Forge IDE concept preview" while the demo's own label says "Illustrative demo" | 1.3.1 | FR-WEB-007 | Moderate | Give each demo root an `aria-describedby` pointing at its label, and align the `/product/ide` section name with the label |
| A-06 | Evidence-source colors are below 3:1 on light surfaces (Section 5) | 1.4.11 | NFR-WEB-002 | Minor (color is supplementary) | Add per-theme source tokens to `packages/ui` with a darker light-theme set, tested at 3:1 |
| A-07 | Link-status colors differ between views: `EvidenceTimeline` shows observed in green and corroborated in blue; `InvestigationWorkbench` shows observed in blue and corroborated in green | 1.3.1 (consistency), 3.2.4 spirit | FR-WEB-009 | Minor | Choose one mapping and share it (see the [design direction](forgesensor-forgeforensics-design-direction.md#4-visual-language)) |
| A-08 | Small decorative loops have no pause control (Section 4) | 2.2.2 | FR-WEB-024 | Minor, needs manual review | Confirm each is under five seconds or not "moving information"; otherwise stop the loop after a few cycles |
| A-09 | `DocsSidebar` is hidden below 1024 px and there is no in-page table of contents below 1280 px; docs pages are reachable from the docs index, the header and the footer | 2.4.5 is met (multiple ways), usability only | FR-WEB-016 | Minor | Add a compact "In this section" disclosure at the top of docs pages on small screens |

### 7.1 Resolution in the main session (2026-12-06)

The main Phase 0A session fixed every issue above before the Phase 0A merge. The issue rows are kept as found; this table records what changed and which automated check now guards it. Results of the final runs are in the [Phase 0A evidence](../evidence/phase-0a/README.md).

| ID | Fix | Guarded by |
| --- | --- | --- |
| A-01 | New `ScrollRegion` component (`role="region"`, `aria-label`, `tabIndex={0}`) wraps the sensor event table, the investigation records table, the agent roles table and the plan comparison table | `e2e/accessibility.spec.ts` now also runs in the `mobile` project (390 px), both themes |
| A-02 | `DownloadSelector` uses `--af-color-border-focus` | Visual check in screenshots; the token's 3:1 contrast is tested in `packages/ui` |
| A-03 | With no saved choice, `ThemeScript` follows `prefers-color-scheme` (light only when the browser reports light, otherwise dark) and stores nothing until a theme control is used | `e2e/interactions.spec.ts` emulates both schemes and checks that no storage entry or cookie is created |
| A-04 | Escape returns focus to the menu button or the desktop dropdown trigger. While the mobile menu is open, everything outside the header is `inert`, and the menu closes if the viewport widens past 1024 px | `e2e/interactions.spec.ts` checks focus return and the `inert` attribute |
| A-05 | `previewRegionProps` gives every preview root `role="group"`, a name and `aria-describedby` pointing at its visible `PreviewLabel`. `/product/ide` section renamed "Forge IDE illustrative demo" | `e2e/demos.spec.ts` walks every route and checks each preview region's label text, visibility and containment |
| A-06 | Evidence-source colors are per-theme tokens (`--af-color-source-*`) in `packages/ui`, with the darker light set from the [design direction](forgesensor-forgeforensics-design-direction.md#43-evidence-source-colors) | `packages/ui/test/tokens.test.ts` checks each at 3:1 or more on every surface in both themes |
| A-07 | One mapping everywhere: corroborated green, observed blue, inferred amber, unknown neutral | Review; both components now use the same success, info, warning and neutral roles |
| A-08 | A preview's `MotionToggle` now pauses every CSS animation inside its region (carets, spinners, dash flows, the agent orbit). Choosing an agent role pauses the tour instead of hiding the toggle. Loops outside preview regions finish within five seconds: status pulse dots run twice (3.6 s), and the closing-band agent and the brand-page agent gallery run each animation once, at most 4.5 s | `globals.css` rules `[data-motion-state]` and `.motion-settle`; manual review still recommended (Section 8) |
| A-09 | Below 1024 px the docs pages show a "Documentation pages" disclosure with the full sidebar | Screenshots at 768 and 390 px |

## 8. Manual checks: status and open gaps

| Check | Status | Notes |
| --- | --- | --- |
| Screen reader pass (VoiceOver on macOS and iOS, NVDA on Windows) | Not run | No screen reader is available in this cloud session. Owner or tester to run on the home page, `/pricing`, `/download`, `/product/forensics` and one docs page |
| Zoom to 200% and 400% (SC 1.4.4, 1.4.10) and reflow at 320 CSS px | Not run | Overflow is tested at 390 px only (NFR-WEB-003 asks for 320 px and 200% zoom) |
| Target size (SC 2.5.8) | Partly automated | axe `target-size` passed at 1440 px in both themes; at 390 px no target-size violation was reported. No manual check of dense demo controls |
| Focus not obscured by the sticky header (SC 2.4.11) | Not run | `scroll-padding-top` is set; tabbing through long pages has not been checked |
| Full keyboard walkthrough of every route template | Partly automated | Skip link, menus, tabs and demos have tests; a complete tab-order walkthrough has not been recorded |
| Forced colors (Windows High Contrast) | Not run | Badges rely on borders and text, which should survive, but this is unverified |
| Mid-animation states with motion allowed | Partly automated | Only first frames were scanned (Section 2.2) |
| Firefox and WebKit | Not run | Only Chromium was used (NFR-WEB-010) |
| Testing with disabled users | Not run | Not planned for Phase 0A; recommended before Phase 14 launch |

## 9. Plan to close

1. Done in the main session: A-01 to A-09 fixed and the axe suite extended to the `mobile` project (Section 7.1).
2. Add one scan per demo after advancing it with motion allowed.
3. Run the screen reader, zoom and forced-colors checks in Daniel's local session on macOS, and record the results and dates in the [Phase 0A evidence](../evidence/phase-0a/README.md).
4. Carry the shared link-status chip and the source tokens into the Phase 11A component library, together with FR-BRD-006 and NFR-BRD-002.
