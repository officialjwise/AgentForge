# Notification design by domain (draft, revision 0.1)

**Status:** design preparation only. No message below is sent by anything except the 36 that the
e-mail package already renders (EM-001 to EM-032, owned by the identity and e-mail session); every
other entry is a catalogue design awaiting its owning phase. Nothing here is approved: the owner's
visual review is pending. Counts come from `packages/notification-design/catalogue.v1.json`.

This file says, for each domain, which layout family and tones a message uses, how it appears in
the app's inbox, what the owning service must supply, and what may never appear. The tokens,
families and tones themselves are in `packages/notification-design/handoff/email-tokens.ts` and
this folder's README.

## Shared presentation rules

- **Inbox row (in-app).** Status chip (glyph and word, from the tone), title (the e-mail subject
  without the product name), one line (the preview), relative time with the exact time on hover and
  focus, and at most one action that opens the app page named by the entry's route hint. A row
  never carries a decision button: approving, rejecting, rolling back or paying happens on the
  page, after the page has loaded the current state.
- **Tone is never the only signal.** Every chip has a word; the glyph repeats it. Colour-blind and
  forced-colours users read the same thing.
- **Mandatory messages** (account security, platform access, critical incidents, failed payments)
  have no switch in Settings → Notifications; the page says why ("They can't be turned off")
  instead of showing a disabled toggle.
- **Unknown is not zero.** A usage, cost, test or evidence count that the service did not report is
  shown as "not reported", never as 0 (the owner's usage rule).
- **Synthetic values only** in any preview, gallery or test.

## Domains

| Domain | Entries | Mandatory | Families | Owner, phase |
|---|---|---|---|---|
| Sign-up, verification, sign-in links | EM-001 to EM-008 (9) | 7 | welcome, authentication, security_alert | identity and e-mail, 3B |
| Account security | EM-009 to EM-016 (10) | 10 | security_alert, authentication | identity and e-mail, 3B |
| Organizations and people | EM-017 to EM-024 (9) | 6 | welcome, activity, security_alert | identity and e-mail, 3B; platform administration |
| Platform administration (staff) | EM-025 to EM-032 (8) | 8 | authentication, approval_forensic, security_alert | platform administration, 3C |
| Billing and subscriptions | EM-033 to EM-050 (18) | 2 | billing, security_alert, activity | undecided (a billing module or service, by ADR), 14C |
| Agent execution | EM-051 to EM-065 (15) | 0 | activity, approval_forensic, security_alert | agent orchestrator, 6 |
| Development and Git | EM-066 to EM-077 (12) | 0 | activity, security_alert | MCP gateway, 5 |
| Deployments and operations | EM-078 to EM-088 (11) | 0 | activity, security_alert, approval_forensic | deployment, 4, 9, 10 |
| Security and forensics | EM-089 to EM-098 (10) | 3 | security_alert, approval_forensic | investigation, 8 |
| Summaries | EM-099 to EM-100 (2) | 0 | activity | undecided, 10 |

### Authentication and account security (EM-001 to EM-016)

- **Families.** A message that carries a one-time link uses *authentication*: one sentence, the
  button, the expiry the identity provider sets, and a plain address under the button. A message
  that reports a change uses *security_alert*: what changed, when, from which kind of device or
  app (never an IP address or a location), then what to do if it wasn't you.
- **Tones.** security for changes, danger only for a lock-out or a suspicious sign-in, success for
  "your address is verified".
- **Never shown.** Passwords, codes, recovery codes, tokens in text, IP addresses, locations.
  One-time links go only to the address, never into the app inbox.
- **In the app.** Changes appear in the inbox as security rows; links never do. Settings → Security
  & login offers each change as a link to the identity provider (`action=update_email`,
  `update_password`, `add_authenticator`, `add_passkey`, `replace_recovery_codes`, `link_google`,
  `link_github`) and shows the returned `action_status` (completed, cancelled, failed). No working
  "Disconnect" for sign-in providers in AgentForge; a link to the provider's page is fine.

### Billing and subscriptions (EM-033 to EM-050)

- **Family.** *billing*: an amount block, then facts (plan, period, invoice number, due date), then
  one action that opens the billing page. *security_alert* is used for payment failed (EM-042),
  payment method updated (EM-045), usage limit exceeded (EM-048) and billing details updated
  (EM-050); EM-042 and EM-048 are the two mandatory entries. Usage thresholds and additional usage
  (EM-047, EM-049) use *activity*.
- **Tones.** financial (neutral: an amount carries no colour meaning), warning for "payment due" and
  "approaching a limit", danger only for "payment failed" and "service limited".
- **Amounts.** Always typed money values from the billing service (amount, currency, the service's
  own formatting); never a number beside a currency code assembled by the template, never a price
  written into a design. No card numbers: brand, last four digits and expiry only, as the billing
  service sends them.
- **Usage alerts.** Sent only from a measured reading; an unknown or unavailable reading sends
  nothing (catalogue test "usage alerts are never sent from an unknown reading").
- **Needs from 14C.** Subscription, invoice and payment-method reads; the plan-change schedule;
  invoice links hosted by the payment provider. None exists in 3B.

### Deployments and operations (EM-078 to EM-088)

- **Family.** *activity* with a status chip, the environment class (development, test, staging,
  production, as 3B names them), the artifact digest shortened with the full value on the page,
  and facts. A deployment awaiting approval (EM-083) uses *approval_forensic*: what is waiting and
  who decides; the decision is made in the app. Failures and outages (EM-080, EM-085, EM-086) use
  *security_alert*.
- **Tones.** info (running), success (healthy), warning (degraded, needs attention), danger
  (failed), pending (awaiting approval).
- **Never.** One-click approve, rollback or promote links. No log excerpts or secrets in messages.
- **Needs.** Deployment, environment health and rollback events (Phases 4, 9, 10). 3B's
  environment has only name and class; health, URL and region have no source yet.

### Agent execution (EM-051 to EM-065)

- **States and tones** (`agentStates` in the tokens): queued (neutral), planning (info), awaiting
  approval (pending), running (info), verifying (info), completed (success), paused (neutral),
  failed (danger), cancelled (neutral), needs attention (warning). The word is always shown.
- **Family.** *activity*: task title, project, state, duration or time limit, tests and cost only
  when measured. An approval request (EM-059) uses *approval_forensic*; a run blocked by policy
  (EM-064) uses *security_alert*.
- **Never.** Model reasoning, prompts, source code, diffs or terminal output in a message; the
  message links to the task page, which applies permissions.
- **Needs.** Run, step and approval events from the orchestrator (Phase 6).

### Security and forensics (EM-089 to EM-098)

- **Family.** *security_alert* for findings and incidents; *approval_forensic* for case access,
  evidence export requests and their decisions.
- **Tones.** security, danger, critical (solid banner, label only, for critical incidents),
  pending for requests.
- **Restricted.** Case messages name no case subject: only the case reference, counts, kinds and
  times (catalogue test). No evidence content, file names, hashes presented as proof, or the word
  "verified" unless a verification result says so; the 3B evidence store reports
  `completeness: not_reported` and the page must never show that as complete.
- **Mandatory.** Three entries: critical security incident (EM-090), evidence verification failed
  (EM-094) and evidence export approval requested (EM-098).
- **Needs.** Findings and incidents (Phase 8); 3B already provides cases, verification and export
  request states, which these messages would report.

## Open design questions for the owner

1. Do billing amount blocks show tax lines, or only the total the provider reports? (14C)
2. Should "needs attention" for agent runs be mandatory for the task's requester? It is
   configurable in this draft.
3. Do summaries (EM-099, EM-100) go to e-mail only, as drafted, or also to the inbox?
