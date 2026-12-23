# Workspace preview: route inventory, decisions and checklists

**Status:** a local design preview of the customer workspace. Every screen runs on typed sample data
in the browser tab. Nothing here talks to a backend, signs anyone in, stores a credential or moves
money. The real data arrives in 3D-4 (control plane and identity) and in the later phases named in
the checklist. Visual acceptance is Daniel's.

**Data:** the preview opens as a brand-new account: one organization of your own (`/my-org`, "My
organization", Free plan) with no projects, tasks, history, members or invoices, so every screen
shows its real empty state. **Preview → Sample data** loads the sample organizations (Northwind
Labs, Harbor & Pine Studio, Orbit Freight) for review and tests; the choice is kept on the device in
`af-web-preview-sample` and is applied after the first render, so the server and client agree. The
root `/` always opens `/my-org`.

The preview is compiled only in development or with `AF_WEB_FIXTURE_PREVIEW=1`
(`pageExtensions` picks up `*.preview.tsx`). The integrated build leaves it out, and the
`isolation` Playwright project checks that no preview text reaches that build.

## Layout

| Area | What it holds |
|---|---|
| Sidebar top | The toggle (**Collapse sidebar** / **Expand sidebar**, with a tooltip, `aria-expanded` and `aria-controls`) at the top left, then the brand, which is the **Home** link |
| Primary | Exactly five entries: **New task**, **Search** (⌘K / Ctrl K), **Projects**, **Agents**, **More**. 20 px icons, 15 px medium labels, 40 px rows (44 px on the rail); the sidebar width is unchanged (15.5 rem; rail 4.5 rem) |
| More | A modal overlay beside the sidebar over a blurred backdrop (a bottom sheet on phones): Activity (Conversations, Task History, Recent Activity), Development (Repositories, Code Changes, Reviews, Tests, Environments), Security & Forensics (Findings, Investigations, Evidence, Timeline), Operations (Deployments, Logs, Monitoring), each group a column of tiles with an icon, the label and a one-line description (the accessible description). Arrow keys move (Up and Down in reading order, Left and Right to the neighbouring group, Home and End); Escape, a click outside and Close shut it and return focus to More. When the current page is in More, the button says so to assistive technology |
| Projects | Up to six active projects with a coloured initial, or "Create a project" when there are none |
| Pinned, Recent | Collapsible lists with pin and unpin; kept per organization in the tab |
| Account area | One button with the avatar, the name, the organization and the role. Its menu: the identity row (opens Profile), Switch organization, Create organization, Settings, Sign out. It stays at the foot of the sidebar and reachable on short screens |
| Page header | Title and breadcrumb from the same route record as the selected sidebar entry; a section's subnavigation appears only inside that section |
| Inbox | A button in the top bar with a count; it opens a drawer from the right with **Needs your attention** (reviews awaiting a decision, plans to approve, high and critical findings the role may see, repositories in error, your invitations) and **Recent tasks** (Resume, Review changes or View result), and a link to Task History |
| Preview indicator | A small **Preview · New account** or **Preview · Sample data** button in the top bar; it opens the preview controls (Sample data switch, role, data state, session expiry, reset), closed by default |

Layout modes, written to `html[data-layout]`:

| Width | Mode |
|---|---|
| ≤ 767 px | `phone`: the sidebar is a drawer (Escape closes it, focus returns to the menu button, a navigation closes it) |
| 768 to 1023 px | `rail`: an icon rail; the toggle opens the drawer and leaves the desktop choice alone |
| ≥ 1024 px | `full`, or `rail` when the person collapsed it. The choice is kept in `af-web-prefs` (`ui.sidebar.collapsed`) and survives reloads and viewport changes |

Collapsed icons show their label on hover and on keyboard focus, and keep their accessible names.

## Settings dialog

Settings is one centered dialog over the current page, opened from Avatar → Settings, from search,
or from a link. The page behind it is inert and keeps its draft, scroll position and expanded files.

- Location in the URL: `?settings=<section>[.<anchor>][/<item>]`, written with `history.pushState`,
  so Back, Forward, refresh and direct links work. Legacy routes (`/<org>/members`,
  `/<org>/billing/invoices`, `/account/profile` and the others in the checklist) redirect to it.
- Size: about 1000 to 1120 px wide and 80 to 85 % of the viewport high; a 220 to 250 px left
  navigation with a sticky search; the navigation and the pane scroll independently.
- Panels: **Personal** (Account, Security & login, Appearance, Notifications), **Workspace**
  (General, People, Integrations), **Plan** (Usage, Billing), **Engineering** (Models, API Access).
- Search matches section names, labels, synonyms and setting keys, then jumps to the control and
  highlights it. Escape clears the search first, then closes.
- Focus is trapped while it is open and returns to the control that opened it.
- Unsaved edits ask **Save**, **Discard** or **Keep editing** in the same dialog (no stacked
  dialogs). Drafts are kept per organization and never carry into another organization.
- Phones show the list, then the section with **Back to all settings** and **Close settings**.
- Each organization setting says in plain words whether it is inherited, overridden or locked, and
  by whom. Limits come from the sample policy, never from constants in the screen.
- Sections a role cannot open say so plainly ("You can't open Usage as Member").

## Work screens

| Screen | Behaviour |
|---|---|
| Home | "What do you want to work on?" over the composer, nothing else competing with it: a one-line notice ("3 items need your attention · …", **Open inbox**, hide) when something waits, four suggestions that fill the text box, and a **Recent tasks** link to the inbox. The lists live in the inbox drawer, not on the page. An organization with no projects gets three first steps |
| Composer | A card with the text box (it grows with the text), the permission-mode chip, **Dictate**, **Talk to AgentForge** and **Start task**. Under it, menu pickers: project (with New project), repository and base branch (once a project is chosen; repositories in error link to their page), **Runs on** (the sample cloud sandbox; This computer and Your own machines are marked planned) and model · effort · agent. Validation moves focus to the first problem. The draft is kept per organization. ⌘ Enter starts; search's ⌘ Enter hands its text to New task |
| Reviews and code changes | A wide diff with line numbers, collapsible files, a **Wrap lines** switch, **Expand all** / **Collapse all**, and its own horizontal scroll; the side pane holds the decision, the latest test run first with earlier attempts behind a disclosure, comments and the change details |
| Usage | Meter rows. Six cases stay distinct (`entitlement-display.ts`): a measured zero ("0 of 50 runs", with a meter), unknown usage ("Unknown, not zero", no meter, no number), unavailable usage ("Unavailable, not zero"), an unlimited allowance, one not configured, and one not in the plan. An allowance the plan does not report, such as Northwind's evidence retention, reads "Unknown" with a note that it is neither none nor unlimited. Harbor's sample usage holds the unknown, unavailable, unlimited and not-configured cases (Daniel's decision, 2026-12-22) |
| Billing | Plan, then payment methods, then invoices. No currency is shown and no card is collected: payment details belong to the provider's hosted page (14C) |

## Sign in and account screens

Full-page split: a brand panel (navy to graphite, violet accent, "From task to reviewed code." and
an illustrative task → changes → tests → review figure) and a 400 to 440 px form. On phones the
form comes first under a compact header.

Providers come from typed configuration (`src/preview/identity-providers.ts`): **GitHub** and
**Google** only, side by side on desktop. GitHub's button shows GitHub's own Invertocat, white on the
dark theme and black on the light theme. Google's button shows a neutral placeholder: Google's rules
allow its "G" only in a button drawn to Google's specification, and these buttons use AgentForge's
style (rules, links and checksums in [brand-assets.md](brand-assets.md)). Neither provider is
configured for live authentication: every button runs the sample
hand-off, which collects nothing, contacts no provider and says so ("Not a real GitHub page").

### Auth states

| Route | Title | Reached from | Actions | Where it leads |
|---|---|---|---|---|
| `/auth/sign-in` | Sign in | Signed out, session expired, a protected link | Continue with a provider, company SSO, "Ask for a second step (sample)" | Choose an organization, or the `return` destination |
| `/auth/sign-up` | Create your account | Sign in → Create an account | Sign up with a provider | Verify your email |
| `/auth/verify-email` | Verify your email | Sign up | "I opened the link (sample)" | Choose an organization (keeps `return`) |
| `/auth/recover` | Recover your account | Sign in → Can't sign in? | Back to sign in | Sign in |
| `/auth/mfa` | Second sign-in step | Sign in (sample) | Security key or authenticator app (sample), Simulate success, Simulate failure, Try again, lost factor, Cancel | The `return` destination or Choose an organization |
| `/auth/mfa-recovery` | Lost your second factor | MFA | Back | MFA |
| `/auth/invitation/<token>` | Invitation | An invitation link | Sign in to accept, or join when signed in; accepted, expired, withdrawn and unknown tokens each get their own screen | The organization |
| `/auth/select-organization` | Choose an organization | After sign-in, Account menu | Organization rows; invitations in their own section; Create an organization | The organization, or the `return` destination inside it |
| `/auth/create-organization` | Create an organization | Choose an organization, Account menu | Name and address with validation, Create organization, Back, Cancel | The new sample organization, kept in the tab only |
| `/auth/access-denied` | Access denied | A page the role cannot open | Choose another organization | Choose an organization |
| `/auth/session-expired` | Session expired | Preview controls → Session expiry | Sign in again | Sign in, then back to the same page |
| `/auth/signed-out` | Signed out | Account menu → Sign out | Sign in | Sign in |

Provider hand-off states: **pending** ("Opening GitHub to sign in…"), **at provider** (a sample
page labelled "Not a real GitHub page" with Approve, Cancel at the provider and Simulate a provider
error), **cancelled** (Try again or Choose another method), **failed** (Retry or Choose another
method) and **returning**. The `return` parameter is accepted only for a same-origin workspace path;
an external, protocol-relative or `/auth` address is ignored, and the flow falls back to Choose an organization.

## The 37 destinations and actions

Every entry is reachable from the expanded sidebar, from the collapsed rail, from the phone drawer
and from search. `e2e/navigation.spec.ts` asserts each one. Generated from `src/preview/routes.ts`.

| # | Entry | Reached from | Opens | Capability | Real data from | Integrates in |
|---|---|---|---|---|---|---|
| 1 | Home | Brand link ("AgentForge home") | `/<org>` | `workspace.view` | Control plane (3A) + identity (3B) | 3D-4 |
| 2 | Projects | Sidebar | `/<org>/projects` | `workspace.view` | Control plane (3A) | 3D-4 |
| 3 | Repositories | More → Development | `/<org>/repositories` | `workspace.view` | Git / MCP (Phase 5) | Phase 11A |
| 4 | Recent Activity | More → Activity | `/<org>/activity` | `workspace.view` | Control plane audit (3A) + automation (Phase 10) | Phase 11A |
| 5 | New Task | Sidebar | `/<org>/tasks/new` | `tasks.create` | Agent runtime (Phase 6) | Phase 11A |
| 6 | Conversations | More → Activity | `/<org>/conversations` | `workspace.view` | Agent runtime (Phase 6) | Phase 11A |
| 7 | Agents | Sidebar | `/<org>/agents` | `workspace.view` | Agent runtime (Phases 6 to 7) | Phase 11A |
| 8 | Task History | More → Activity | `/<org>/tasks` | `workspace.view` | Agent runtime (Phase 6) | Phase 11A |
| 9 | Code Changes | More → Development | `/<org>/changes` | `workspace.view` | Git / MCP (Phase 5) | Phase 11A |
| 10 | Reviews | More → Development | `/<org>/reviews` | `workspace.view` | Git / MCP (Phase 5) + approvals (5A) | Phase 11A |
| 11 | Tests | More → Development | `/<org>/tests` | `workspace.view` | ForgeTest (Phase 6) | Phase 11A |
| 12 | Environments | More → Development | `/<org>/environments` | `environments.view` | Runtime (Phase 4) + deploy (Phase 9) | Phase 11A |
| 13 | Findings | More → Security & Forensics | `/<org>/findings` | `findings.view` | ForgeShield (Phase 8) | Phase 11A |
| 14 | Investigations | More → Security & Forensics | `/<org>/investigations` | `investigations.view` | Evidence API (3B) + investigation (Phase 8) | Phase 11A |
| 15 | Evidence | More → Security & Forensics | `/<org>/evidence` | `evidence.view` | Evidence API (3B) + forensics (Phase 2) | Phase 11A |
| 16 | Timeline | More → Security & Forensics | `/<org>/timeline` | `investigations.view` | Forensic correlation (Phase 2) + investigation (Phase 8) | Phase 11A |
| 17 | Deployments | More → Operations | `/<org>/deployments` | `deployments.view` | ForgeDeploy (Phase 9) | Phase 11A |
| 18 | Logs | More → Operations | `/<org>/logs` | `operations.view` | ForgeObserve (Phase 10) | Phase 11A |
| 19 | Monitoring | More → Operations | `/<org>/monitoring` | `operations.view` | ForgeObserve (Phase 10) | Phase 11A |
| 20 | Members | Settings dialog | `?settings=people.members` | `members.view` | Identity and tenancy (3B) | 3D-4 |
| 21 | Teams | Settings dialog | `?settings=people.teams` | `members.view` | Identity and tenancy (3B) | 3D-4 |
| 22 | Invitations | Settings dialog | `?settings=people.invitations` | `members.view` | Identity and tenancy (3B) | 3D-4 |
| 23 | Integrations | Settings dialog | `?settings=integrations` | `integrations.view` | MCP gateway (Phase 5) + automation (Phase 10) | Phase 11A |
| 24 | Usage | Settings dialog | `?settings=usage` | `billing.view` | Metering (14C, Phase 10A) | Phase 14C |
| 25 | Subscription | Settings dialog | `?settings=billing.subscription` | `billing.view` | Billing and entitlements (14C) | Phase 14C |
| 26 | Invoices | Settings dialog | `?settings=billing.invoices` | `billing.view` | Billing (14C, provider-hosted) | Phase 14C |
| 27 | Payment Methods | Settings dialog | `?settings=billing.payment-methods` | `billing.view` | Payment provider (14C, hosted) | Phase 14C |
| 28 | General | Settings dialog | `?settings=general` | `settings.view` | Settings registry (3A) | 3D-3 |
| 29 | Models | Settings dialog | `?settings=models` | `settings.view` | Model gateway (Phase 6) + registry (3A) | 3D-3 / Phase 6 |
| 30 | Notifications | Settings dialog | `?settings=notifications` | `settings.view` | Notifications (Phase 10) + registry (3A) | 3D-3 / Phase 10 |
| 31 | Security policy | Settings dialog | `?settings=general.security` | `settings.view` | Identity (3B) + registry (3A) | 3D-3 |
| 32 | API Access | Settings dialog | `?settings=api` | `apikeys.view` | Identity service identities (3B) | 3D-4 |
| 33 | Profile | Account menu identity row | `?settings=account.profile` | `none (personal)` | Identity (3B) + identity provider | 3D-4 |
| 34 | Appearance | Settings dialog | `?settings=appearance` | `none (personal)` | Settings registry (3A); browser storage today | 3D-3 |
| 35 | Sessions | Settings dialog | `?settings=login.sessions` | `none (personal)` | Identity sessions (3B) | 3D-4 |
| 36 | Organizations | Settings dialog | `?settings=account.organizations` | `none (personal)` | Identity and tenancy (3B) | 3D-4 |
| 37 | Sign out | Account menu | action → `/auth/signed-out` | `none (personal)` | BFF session (11A) + identity provider | 3D-4 |

## Voice

Two ways to speak, both on the device only; the decision record is
[ADR-0039](../../../docs/adr/ADR-0039-voice-interaction-customer-workspace.md) (Proposed; the number is allocated to 3D).

- **Dictate** (microphone in the composer): speech becomes text in the task box as each phrase is
  recognised; the phrase in progress shows in a strip with a level meter, a timer, **Cancel** and
  **Done**. The text stays editable and nothing starts until you send. Stops by itself after two minutes.
- **Talk to AgentForge**: a full-screen conversation (listening, thinking, speaking, muted) with a
  transcript, **Mute**, **Use as task draft** and **End**. The replies are scripted samples, labelled
  "AgentForge (sample)"; no model is called. A reply is spoken only with an on-device voice, and
  shown as text when there is none.
- **Privacy:** recognition uses the browser's on-device mode (`processLocally`, or the older
  `ondevice-only`). A browser that cannot promise on-device recognition gets "not available"
  rather than a cloud fallback. No audio is recorded, uploaded or stored; the level meter reads the
  stream in the tab. A missing language pack is fetched by the browser only when you choose
  **Download speech pack**.
- **States shown:** checking, unsupported, speech pack needed, downloading, asking for the
  microphone, listening, finishing, microphone blocked, no microphone and error (with Try again).
- **Microphone lifetime:** the microphone opens only when you press Dictate or open Talk to
  AgentForge, never on page load. **Mute** closes the microphone itself (the browser's recording
  indicator goes off) and **Unmute** reopens it; muting does not cut off a reply being spoken.
  Cancel, Done, End, Escape, a recognition failure and leaving the page all release it. A start that
  is cancelled or ended while it still waits for the availability check, the speech pack download or
  the microphone prompt gives up and releases anything it opened afterwards.
- **Tests:** unit tests with fake recognisers and microphones (`tests/unit/voice-session.test.tsx`)
  cover those races and the cleanup; browser tests replace recognition and the microphone with
  stand-ins. Real-browser behaviour, real speech and on-device accuracy are not verified.

## Search

A dialog titled **Search** with Close; the box searches pages, projects, tasks, settings and actions;
type filters **All, Pages, Projects, Tasks, Settings, Actions** (← and → while the box is empty);
**Recent** first when the box is empty; each row has its icon, name, where it lives and an Enter
badge; the footer lists the keys (Esc, ←→, ↵, ⌘↵ "New task with this text"). Phones get it full screen.

## Design checklist (beyond the 37 entries)

Status words: **Built** (code in this branch), **Simulated** (works on sample data in the tab only),
**Tested** (an automated check exists; it is verified only when the final run passes; see the
handoff). Visual acceptance of every item is Daniel's.

| # | Item | Status | Check |
|---|---|---|---|
| D1 | More opens as a modal overlay with a blurred backdrop, grouped in a grid | Built | `voice.spec` More overlay, gallery "More and search" |
| D2 | More: arrow keys, Home/End, Escape, outside click, focus return | Built | `voice.spec` More overlay |
| D3 | More tiles named by label, described by a summary | Built | `voice.spec` (`toHaveAccessibleDescription`) |
| D4 | Larger sidebar icons, labels and rows, width unchanged; rail and expanded both deliberate | Built | gallery sidebar pair, `navigation.spec` rail tests |
| D5 | Sidebar Projects list with an empty-state link | Built | gallery |
| D6 | Home keeps the composer as the focus; no lists under it | Built | `responsive.spec` Home at five widths, `interactions.spec` inbox |
| D7 | Attention notice with Open inbox and hide | Built | `interactions.spec` inbox |
| D8 | Inbox drawer: two views, Escape, outside click, focus return, fits a phone | Built | `interactions.spec`, `responsive.spec` |
| D9 | Recent tasks offer Resume only for unfinished work | Built | `interactions.spec` (regression kept) |
| D10 | Composer pickers: project, repository and branch, runs on, model · effort · agent, mode | Built; Runs on other than the sample sandbox is Planned | `interactions.spec` composer |
| D11 | Suggestions fill the box and start nothing | Built | `interactions.spec` |
| D12 | Search: title, close, type filters, Recent, Enter badges, key hints | Built | `voice.spec` search, gallery |
| D13 | Search ⌘ Enter hands the text to New task | Built | `voice.spec` search |
| D14 | Only GitHub and Google, with their official marks, theme-aware | Built | `auth.spec` marks |
| D15 | Simulated OAuth never presented as working | Simulated | `auth.spec`, isolation needles |
| D16 | Dictation into editable text; nothing sent | Built (on-device API) | `voice.spec` dictation, stand-in recognition |
| D17 | Dictation states: blocked, unsupported, speech pack, cancel | Built | `voice.spec`, gallery "Voice" |
| D18 | Talk to AgentForge: listening, sample reply, mute, use as draft, Escape | Built; replies Simulated | `voice.spec`, gallery |
| D19 | Talk: blocked and unsupported explained | Built | `voice.spec` |
| D20 | Voice makes no request beyond the origin | Built | `voice.spec` (`watchPage`) |
| D21 | New account by default; every list empty; no sample names | Built | `navigation.spec` new account, unit tests |
| D22 | Sample data switch, kept on the device, no flash of "not found" | Built | `navigation.spec`, unit tests |
| D23 | Light and dark for every new surface | Built | gallery light/dark pairs |
| D24 | Reduced motion: overlays, recording dot, level bars, orb | Built | CSS `prefers-reduced-motion`; Playwright runs with reduced motion |
| D25 | axe on More, inbox, picker, dictation, conversation and blocked states | Built | `accessibility.spec` |
| D26 | No horizontal overflow on Home at 1440, 1024, 768, 390, 320 | Built | `responsive.spec` |
| D27 | Microphone opens only on Dictate or Talk; Mute closes it; Cancel, Done, End, failure and leaving release it, also mid-prompt | Built; Tested (unit tests pass) | `voice-session.test.tsx` |
| D28 | Voice keyboard use: native buttons, Escape ends Talk and returns focus, Mute keeps focus while unmuting | Built | `voice.spec`, `accessibility.spec` |
| D29 | Focus is visible at 3:1 where a control hides its outline (search field, composer, More tiles, talk control) | Built; Tested (unit test passes) | `focus-indicators.test.ts`; keyboard walk below |

### Verification record (local, 2026-12-22)

Full window on the published head `de54162`, one machine, Chromium, Playwright with one worker:
lint, typecheck, unit tests (177), `packages/ui` typecheck and tests (81), preview and integrated
builds, isolation (3), bundle scan and the website's lint, typecheck, tests (45), build and
Playwright (273) passed. Playwright desktop and mobile: 369 passed, 1 failed, 4 skipped. The
failure was a test that pressed ⌘K before the page was ready; with the wait every other search test
uses, `voice.spec` passed 33 of 33 over three repeats. The bundle scan's only hit was the default
fixture label inside server source maps, which the integrated server does not serve (requests for
`.map` paths return 404).

Keyboard walk (Playwright driving the keyboard, screenshots inspected; not a screen-reader or
assistive-technology test by a person): the workspace shell, Settings, the command palette and
sign-in are fully reachable with no trap, and Escape returns focus. With reduced motion nothing
animates; at 200 % zoom on a 1280 px window six screens have no horizontal scroll. It found the
search field and composer focus borders at 1.75:1 to 1.94:1, fixed in D29. Not covered: screen
readers, forced colours, Firefox and WebKit, touch and speech input. The command palette lets Tab
pass to the browser at the end of its cycle and come back, where the Settings dialog wraps; both
keep focus off the page behind.

The final run at the merge with main is the one that counts for the pull request.

## Decisions

- **Settings is a dialog, not a page.** It opens over the work so the work survives; its location
  lives in the URL so it still behaves like navigation.
- **Five primary entries.** The rest is one click away in More, grouped as the brief sets out; the
  current section is announced on the More button.
- **The composer owns Home.** What waits for you is one notice and one drawer away, never a column
  beside the text box.
- **Voice never leaves the device in the preview.** Production voice is an open decision (ADR-0039).
- **A new account by default.** Sample records are opt-in, so empty states are what a first visit sees.
- **Preview controls are closed by default.** The indicator stays visible, so no screenshot can be
  mistaken for real data.
- **No phase numbers or fixture wording in the screens.** Planned capabilities say "Planned" and
  what will provide them; the owning phase lives in this document and in the route records.
- **Sample identity only.** No password, recovery code or OAuth token is collected, and no
  provider is contacted.
- **Prefs, not policy, in the browser.** Theme, density, sidebar and rows-per-page are kept in
  `af-web-prefs`; organization policy is sample data and is never decided in the browser.

## Simulated actions

Every one of these says on screen that nothing happened outside the tab: creating a project, a
task or an organization; inviting, changing roles, removing members; review decisions and comments;
creating and revoking API keys; changing plan, cancelling, adding a payment method; provider sign-in,
MFA, email verification and recovery; sign out and session expiry; another administrator's
concurrent save; the voice conversation's replies; choosing where a task runs.
