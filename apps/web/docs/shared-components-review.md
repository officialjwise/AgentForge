# DC-WEB-002: staff console components and the shared UI package

**Records cited.** Decisions above DEC-1D-95, and register entries that the published register does not hold, are recorded in coordination records not yet published.

**Status:** review only, 2026-12-21. Nothing moves now: no change to `packages/ui`, no copy into
`apps/web`. Promotion waits for the 11A M1 library decision (register entry DC-WEB-002) and lands in
one coordinated slice: Session 4 (3D, owner of `packages/ui`) makes the `packages/ui` change, and
Session 5 (3E) switches `apps/admin` to it and re-runs its unit, e2e and integrated isolation suites.

Reviewed: `apps/admin/src/components/ui` on `feat/3e-staff-console` (read at `96fef05`; Session 5's
notes are from `c3e8285`). Session 5 agreed with every item and the order.

| Order | Component | Decision | Notes for promotion time |
|---|---|---|---|
| 1 | Tooltip | Promote first | `apps/web` uses a CSS `::after` tooltip (`.has-tip`) that Escape cannot dismiss (WCAG 1.4.13); it adopts the console's Tooltip and drops the CSS version. API: `label`, `side` (`right`, `bottom`, `top`), `disabled`, `describe`. Imports React only. Gaps to close: no `left` side, no flipping at viewport edges. Its CSS (`.tooltip`, `.tooltip-anchor`) moves from `apps/admin` globals to `components.css` on tokens |
| 2 | Tabs (ARIA tabs) | Promote for in-page tabs | API: `tabs` (id, label, count?), `value`, `onChange`, `label`, `idBase`; `TabPanel` shares `idBase`. Automatic activation; a manual-activation option is the only likely addition. CSS (`.tabs`) moves too. `apps/web`'s link-based `QueryTabs` and `RouteTabs` stay a separate pattern. Until promotion `apps/web` uses `aria-pressed` filter buttons, not a second tabs widget |
| 3 | Toaster | Promote the generic part | Split first: `toastOutcome()` depends on the console's `Outcome` type and stays in `apps/admin` as a wrapper; the action link uses `next/link`, which `packages/ui` cannot import, so it needs a `renderLink` slot or a plain anchor. `apps/web`'s own toast converges on it |
| 3 | ActionDialog / ConfirmDialog | Converge through an API review | The promotable core is a stepped confirm dialog (review with optional fields and a reason, confirm, result). Action-class and matrix-row chips stay in an `apps/admin` wrapper |
| 4 | CopyValue | Promote | Uses lucide-react icons; `packages/ui` has no dependency besides an optional React peer, so it needs inline SVG or an icon slot. `apps/web` needs it for identifiers and API keys |
| 5 | DataGrid | Consolidate in 11A M1, not promote as is | Depends on console preferences (column visibility), the shell Popover, StateGate and `next/link`; overlaps `packages/ui` DataTable and `apps/web`'s `usePaged`/`Pager` |
| 6 | Charts, Kpi | Stay in `apps/admin` | Until a second consumer exists |
| 7 | Guarded, kit (ClassChip, SourceChip, StateGate and the rest) | Stay in `apps/admin` | Console-specific |
