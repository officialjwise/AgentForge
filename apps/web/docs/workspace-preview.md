# Workspace preview: route inventory, decisions and checklists

**Status:** a local design preview of the customer workspace. Every screen runs on typed sample data
in the browser tab. Nothing here talks to a backend, signs anyone in, stores a credential or moves
money. The real data arrives in 3D-4 (control plane and identity) and in the later phases named in
the checklist. Visual acceptance is Daniel's.

The preview is compiled only in development or with `AF_WEB_FIXTURE_PREVIEW=1`
(`pageExtensions` picks up `*.preview.tsx`). The integrated build leaves it out, and the
`isolation` Playwright project checks that no preview text reaches that build.

## Layout

| Area | What it holds |
|---|---|
| Sidebar top | The toggle (**Collapse sidebar** / **Expand sidebar**, with a tooltip, `aria-expanded` and `aria-controls`) at the top left, then the brand, which is the **Home** link |
| Primary | Exactly five entries: **New task**, **Search** (⌘K / Ctrl K), **Projects**, **Agents**, **More** |
| More | A grouped menu: Activity (Conversations, Task History, Recent Activity), Development (Repositories, Code Changes, Reviews, Tests, Environments), Security & Forensics (Findings, Investigations, Evidence, Timeline), Operations (Deployments, Logs, Monitoring). When the current page is in More, the button says so to assistive technology |
| Pinned, Recent | Collapsible lists with pin and unpin; kept per organization in the tab |
| Account area | One button with the avatar, the name, the organization and the role. Its menu: the identity row (opens Profile), Switch organization, Create organization, Settings, Sign out. It stays at the foot of the sidebar and reachable on short screens |
| Page header | Title and breadcrumb from the same route record as the selected sidebar entry; a section's subnavigation appears only inside that section |
| Preview indicator | A small **Preview · Sample data** button in the top bar; it opens the preview controls (role, data state, session expiry, reset), closed by default |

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
| Home | "What do you want to work on?" with a focused composer; project, agent and options appear progressively; the draft is kept per organization. Continue shows **Resume** only for unfinished tasks and **View result** or **Review changes** for finished work. An organization with no projects gets one first step |
| Reviews and code changes | A wide diff with line numbers, collapsible files, a **Wrap lines** switch, **Expand all** / **Collapse all**, and its own horizontal scroll; the side pane holds the decision, the latest test run first with earlier attempts behind a disclosure, comments and the change details |
| Usage | Meter rows. An unknown value reads "Unknown, not zero: no measurement reported" and is never drawn as an empty meter |
| Billing | Plan, then payment methods, then invoices. No currency is shown and no card is collected: payment details belong to the provider's hosted page (14C) |

## Sign in and account screens

Full-page split: a brand panel (navy to graphite, violet accent, "From task to reviewed code." and
an illustrative task → changes → tests → review figure) and a 400 to 440 px form. On phones the
form comes first under a compact header.

Providers come from typed configuration (`src/preview/identity-providers.ts`): GitHub and Google
prominent, then Microsoft and Apple, in two columns on desktop. None is configured for live
authentication; every button runs the sample hand-off, which collects nothing.

**Missing approved brand assets:** the repository has no approved GitHub, Google, Microsoft or
Apple mark. The buttons show text only, and no generic glyph stands in for a brand. Adding an
approved asset under `public/brand/` and setting `mark` is all that is needed.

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
| 1 | Home | Brand link (Home) | `/<org>` | `workspace.view` | Control plane (3A) + identity (3B) | 3D-4 |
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

## Decisions

- **Settings is a dialog, not a page.** It opens over the work so the work survives; its location
  lives in the URL so it still behaves like navigation.
- **Five primary entries.** The rest is one click away in More, grouped as the brief sets out; the
  current section is announced on the More button.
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
concurrent save.
