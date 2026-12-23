# Design review: 3B hosted sign-in theme and transactional e-mail (2026-12-22)

**Status:** the design owner's review of the identity and e-mail session's committed work, against
the approved Forge Web design and this folder's e-mail design system. It is a review, not an
acceptance: the owner's visual acceptance of both remains open. Screenshots used here are synthetic
and kept in the private review folder; none is committed.

Reviewed revision: the 3B branch at `fe08cb2` (3B is now on `main`, merge `8525a15`): the Keycloak themes under
`infrastructure/identity/themes/` and the e-mail package `packages/email/`.

## What was checked, and how

| Check | Method | Result |
|---|---|---|
| Shared tokens | byte comparison of the theme's `tokens.css` and `workspace.css` with `packages/ui/src/` on `main` | identical |
| E-mail tokens | byte comparison of `packages/email/src/tokens.ts` with `packages/notification-design/handoff/email-tokens.ts` | identical |
| Rendered e-mails | the package's own `mail:preview` output (36 messages, EM-001 to EM-032, files only), 15 static checks each: no script, no event handlers, no remote images or fonts, colours only from the tokens, a dark-mode block, `lang`, 600 px card, plain-text part, no one-click decision links, no token in a link's query, example marking, no "verified evidence" claim, no card number, `alt` on images | 534 of 540 pass; the 6 flags are in F3 and F4 |
| Delivered e-mails | Mailpit read API only: the 36 preview messages' raw MIME | all `multipart/alternative` with `text/plain` and `text/html`; no external resource; unread count unchanged |
| Sign-in and registration pages | read-only page loads against the local identity provider (GET only, no form submitted, no account created), 390 and 1440 px, dark and light, reduced motion and settled animation | HTTP 200, no horizontal overflow, axe (WCAG 2.0, 2.1, 2.2 A and AA rules) 0 violations |
| Screen inventory | the identity session's own screenshots: 141 of the base screens (14:53Z) and 60 of the provider flows (20:04Z), 390 and 1440 px, dark and light | reviewed by eye; findings below |
| Brand panel | theme copy against Forge Web's `components/workspace/gates.tsx` | same text, "Example workflow" caption present |

No e-mail client (Outlook, Gmail, Apple Mail) was tested. A rendered or delivered synthetic message
is not an end-to-end notification test.

## Conforms

- One token source: the hosted pages and the workspace share `tokens.css`; the e-mails use the
  handoff palette unchanged. Light and dark both follow the system preference.
- Severity by text and icon on every alert and error page; the critical tone is never colour alone.
- Provider order GitHub, Google, then e-mail; provider marks unmodified; no client IDs or realm
  names on the page.
- Split authentication as designed: passwords, codes and recovery codes only on the identity
  provider's pages; the brand panel states it.
- Neutral wording for used, expired and damaged links (one page, "This link no longer works").
- Customer invitation (EM-017) carries its token only in the fragment (`#token=`).
- Staff messages keep the family's colour bar (changed after the earlier review).

## Findings (for the identity and e-mail session)

| # | Severity | Finding | Suggested change |
|---|---|---|---|
| F1 | minor | The generic error page shows a technical parameter in brackets: "The application sent a request we can't accept (redirect_uri)." | Plain sentence without the parameter name; keep the detail in the server log |
| F2 | minor | Sign-up's introduction says "Enter your name and email", but the fields ask for e-mail first, then first and last name | Either order the profile attributes name first or say "Enter your email and name" |
| F3 | question | The staff invitation example (EM-025) links with `?token=` in the query. The design rule for AgentForge-issued invitation tokens is the fragment, as EM-017 does | Use the fragment when the staff console's invitation route is defined (with the staff console session) |
| F4 | accepted | Five identity-provider messages (EM-002, EM-004, EM-006, EM-007, EM-016) carry the action token in the query string, which is the identity provider's own link format | No change; recorded so the static check's flag is understood |
| F5 | note | The hosted pages follow the system light/dark preference, not the theme a person chose in Forge Web (a different origin cannot read it) | Accepted limitation; say so in the 3D-4 handoff |
| F6 | note | Some provider-flow screenshots (20:04Z) were taken during the entrance animation: workflow steps half-faded and provider button fills varying. With reduced motion and after the animation settles the panel is complete | Capture review screenshots with `reducedMotion: "reduce"` or after the animation ends |
| F7 | not verified | The running local stack has no Google or GitHub provider configured, so the provider buttons could only be reviewed from screenshots | Recheck the buttons live when simulated providers are part of the local stack |
| F8 | gap | No endpoint lists the sign-in providers already connected to an account, so Settings → Security & login can offer "Connect GitHub" but cannot say whether it is connected | Decide whether 3B adds a read, or the page offers links without state |

## Answers from the identity and e-mail session (2026-12-23)

Reported by that session for its revision `37d4c11`, which reached `main` with 3B (merge `8525a15`);
the design owner has not re-run the checks above against it.

- F1 and F2 fixed in `193f34a`: "The application sent a request we can't accept. Go back and try
  again."; "Enter your email address and your name. …", in the form's order.
- F3 fixed in the example in `37d4c11` (fragment); the real staff link comes with 3C.
- F4 accepted; F6 adopted (review pictures with reduced motion); F7 waits for provider credentials
  from the owner.
- F8: no read in Phase 3. Settings → Security & login offers "Connect Google" and "Connect GitHub"
  as stateless actions (`action=link_google`, `link_github`, only for providers the discovery
  endpoint names) and a link to the identity provider's account page for viewing and
  disconnecting; no working Disconnect in AgentForge. Recorded as an open point in 3B's coverage.

## Not reviewed

Staff pages beyond the screenshots (the staff console session reviews them), Keycloak's account
console, and any message after EM-032 (no template exists; see `domains.md` and the gallery cards).
