# Notification design system (draft, revision 0.1)

**Status:** design draft. Nothing here is implemented, integrated or verified end to end. Brand
values are provisional pending owner brand approval.

**Ownership.** The visual design, design tokens, catalogue entries and preview gallery belong to
the Forge Web design owner. The e-mail renderer, delivery, the hosted sign-in and e-mail themes,
authentication security and the backend triggers belong to the identity and e-mail owner. The
design side never sends a message and never builds a second renderer: the gallery shows the
renderer's real output wherever a template exists, and clearly labelled presentation examples for
capabilities that have no backend yet.

## What is where

| Piece | Location | State |
|---|---|---|
| Catalogue, EM-001 to EM-100 (104 messages) | `packages/notification-design/catalogue.v1.json`, the design fields in the registry's shape. The registry (`packages/email/src/catalogue.v1.json`, version 1.1.0) holds every entry: EM-001 to EM-032 and EM-101 to EM-105 as the e-mail package sends or prepares them, EM-033 to EM-100 as `design_only`, which nothing sends. A test keeps EM-033 to EM-100 equal in both files | design draft |
| Catalogue rules | `packages/notification-design/test/catalogue.test.ts` | 19 tests |
| E-mail tokens | `packages/notification-design/handoff/email-tokens.ts`, committed by the e-mail package as its `tokens.ts` | design draft |
| Token drift and contrast | `packages/notification-design/test/email-tokens.test.ts` | 11 tests |
| Block specs (progress, metrics, amount) | `packages/notification-design/handoff/email-blocks.md` | design draft |
| Preview gallery | `packages/notification-design/gallery/` (`build.ts`, `serve.ts`): a static page from the catalogue, the e-mail package's own `mail:preview` output and private screenshot folders, served on 127.0.0.1:3301; output never committed, not part of any app build | built for review on synthetic data; 10 tests; browser checks 19/19 (2026-12-22, private) |
| Gallery tests | `packages/notification-design/test/gallery.test.ts` | 10 tests |
| Design by domain | `domains.md` | design draft |
| Review of the 3B sign-in theme and e-mails | `review-3b-sign-in-and-email.md` | review, not acceptance |
| In-app notifications (Inbox Updates, preferences by category) | `apps/web` on the design branch only: `components/workspace/Inbox.tsx`, Settings → Notifications | design draft on synthetic preview data; 10 unit tests; browser checks 85/85 at 320, 390, 768, 1024 and 1440 px (private, 2026-12-22); not accepted |

## Four words that are never interchangeable

- **Rendered:** a template produced HTML and text from synthetic input. Says nothing about delivery.
- **Implemented:** the owning service has code that builds the message from real data.
- **Integrated:** the trigger fires in a running system and the message reaches the local mail catcher.
- **End-to-end verified:** a test drove the real trigger and checked the delivered message.

A rendered synthetic template is not a successful notification test. The catalogue records
`design.template_status` and `design.backend_status` separately, and its test refuses anything
past "planned" until the evidence exists.

## Layout families

| Family | Used for | Top rule | Shape |
|---|---|---|---|
| authentication | verification, password reset, sign-in links | brand | one sentence, one action, its expiry |
| welcome | first sign-in, account ready | brand | short paragraph, up to three steps |
| security_alert | account and organization security, access grants | security | what happened and when, then what to do if it wasn't you |
| activity | agent runs, code review, tests, deployments | neutral | status chip, one sentence, facts |
| billing | subscriptions, payments, invoices, usage | neutral | amount block, then facts |
| approval_forensic | approvals, cases, evidence | pending | what is waiting and who decides; the decision is made in the app |

## Semantic tones

neutral, brand, info, success, warning, danger, security, critical, pending, financial. Each has a
text colour, a fill and a rule in both themes, and a plain Unicode glyph. A tone is never the only
signal: there is always a text label, and the glyph repeats it. Agent states (queued, planning,
awaiting approval, running, verifying, completed, paused, failed, cancelled, needs attention) map
to a tone and a label.

## Rules every message follows

- **Mandatory versus configurable.** Account security, platform access grants and critical
  incidents are mandatory (36 of 104) and have no optional channel. Everything else can be turned
  off or reduced to a digest.
- **Links.** Destinations come from the owning service (`link`); the catalogue gives only a route
  hint, and every hint names a route Forge Web really has (the test reads its route table). One-time
  tokens travel only in e-mail, never in the app, and invitation tokens only in a URL fragment.
- **Subjects and previews** carry no link, token, address or formatting marker, and use only
  required variables.
- **E-mail never decides.** Approval, rollback, deployment and export messages open the app; no
  button approves or rolls back from the inbox.
- **Billing.** Amounts are typed money values formatted by the renderer: no hardcoded prices, no
  card data, no computed totals.
- **Usage.** No usage alert is sent from an unknown or unavailable reading; unknown is never zero.
- **Forensics.** Case messages carry the case reference, counts, kinds and times only: no evidence
  content, case subject or source code. No message says evidence is verified unless a verification
  result says so.
- **Technical.** No scripts, tracking pixels or remote fonts; every value escaped; a plain-text part
  for every message.

## In the app

- **One place.** The top bar's Inbox is the notification center; there is no second bell. Its
  third view, Updates, lists what happened and needs no decision: review decisions by others, test
  runs, deployments for roles that can see them and new members. Decisions stay in "Needs your
  attention". Nothing a person did themselves appears.
- **Unread** is a dot and screen-reader text, never colour alone; the Inbox button's label counts
  unread updates. "Mark all as read" is a plain text button. In the preview, read state lives in
  memory and items under a day old start unread.
- **Preferences.** Settings → Notifications → By category: Organization and members, Agent
  runs, Code, tests and reviews, Deployments, Security findings and cases, Billing and usage; each is "Email and
  in app", "In app only" or "Off". The billing category is shown and found by search only for
  people who can open Billing. A locked "Always sent" row states what can't be turned off.
- **Links** open organization routes only; no token, fragment or query ever reaches the inbox.
- **Not built:** server-side read state, digests, agent-run and security categories in Updates
  (the preview has no such events), push or desktop notifications. Nonfunctional controls stay out
  of shipping builds.

## Not claimed

No message has been delivered by a real trigger, and no e-mail client (Outlook, Gmail, Apple Mail)
has been tested. Prices, providers, retention and expiry periods are open and are never invented
here.
