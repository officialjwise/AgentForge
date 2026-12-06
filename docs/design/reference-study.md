# Reference study

Status: Phase 0A, provisional, pending owner design review. Last updated 2026-12-06.

This document records which references were named for the AgentForge website and the ForgeSensor and ForgeForensics concept previews, which of them could actually be reviewed in this session, what general principles were applied, and the limits of the study. It supports the originality requirement in FR-BRD-001 and the design-before-code step in the root [`CLAUDE.md`](../../CLAUDE.md) Phase 0A brief.

## 1. Rule

References were used for general principles only. **No layout, branding, assets, copy or code was copied from any reference.** The AgentForge wordmark, mark, app icon, agent character, color tokens, illustrations and all site copy are original work for this project (see [brand guidelines](brand-guidelines.md) and [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md)). The only third-party design assets in the site are the Inter and JetBrains Mono typefaces (SIL OFL 1.1) and Lucide icons (ISC), all self-hosted.

## 2. References named

| Reference | Named by | Purpose |
| --- | --- | --- |
| https://linear.app/ | Root `CLAUDE.md` | Typography, grid, hierarchy, restraint, product UI compositions |
| https://cursor.com/home | Root `CLAUDE.md` | Developer-first messaging, product-led demos, editorial pacing, conversion paths |
| Google Antigravity and "other leading developer-tool and AI startup websites" | Daniel, in this session | Interaction quality |
| Four reference screenshots | Daniel, attached in this session | General visual inspiration (see Section 4) |
| https://tetragon.io/ | Daniel (URL and screenshots) | ForgeSensor: eBPF runtime observability |
| https://isovalent.com/blog/post/top-tetragon-use-cases/ | Daniel (URL and screenshots) | ForgeSensor: runtime security use cases |
| https://isovalent.com/blog/post/cilium-hubble-with-grafana/ | Daniel (URL and screenshots) | ForgeSensor: network flow dashboards |
| https://grafana.com/blog/how-to-monitor-kubernetes-network-and-security-events-with-hubble-and-grafana/ | Daniel (URL and screenshots) | ForgeSensor: network and security event dashboards |
| https://www.sleuthkit.org/autopsy/ | Daniel (URL and screenshots) | ForgeForensics: case-based examination |
| https://timesketch.org/ | Daniel (URL and screenshots) | ForgeForensics: collaborative timeline analysis |
| https://docs.velociraptor.app/ | Daniel (URL and screenshots) | ForgeForensics: endpoint collection and hunting |
| https://trace.gadzhovski.com/ | Daniel (URL and screenshots) | ForgeForensics: investigation workflow |
| https://www.magnetforensics.com/ | Daniel (URL and screenshots) | ForgeForensics: commercial forensic suites |

## 3. Reachability record (2026-12-06)

This cloud session could not load any reference page. Two kinds of result were observed:

- The main session reported that DNS lookups failed (`ENOTFOUND`) for linear.app, cursor.com, tetragon.io, timesketch.org, docs.velociraptor.app and sleuthkit.org. Those hosts were not retried in this review, as instructed.
- For the remaining five URLs this review ran one request each with `curl -sS -m 10 -o /dev/null -w "%{http_code}" <url>`. Every request was refused by the session's outbound proxy before reaching the site: curl exit 56, "CONNECT tunnel failed, response 403", HTTP code `000`.

| URL | Check | Result | Review status |
| --- | --- | --- | --- |
| https://linear.app/ | Main session fetch | DNS lookup failed (ENOTFOUND) | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://cursor.com/home | Main session fetch | DNS lookup failed (ENOTFOUND) | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://tetragon.io/ | Main session fetch | DNS lookup failed (ENOTFOUND) | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://timesketch.org/ | Main session fetch | DNS lookup failed (ENOTFOUND) | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://docs.velociraptor.app/ | Main session fetch | DNS lookup failed (ENOTFOUND) | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://www.sleuthkit.org/autopsy/ | Main session fetch | DNS lookup failed (ENOTFOUND) | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://isovalent.com/blog/post/top-tetragon-use-cases/ | One `curl` in this review | Proxy refused CONNECT (403), curl exit 56 | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://isovalent.com/blog/post/cilium-hubble-with-grafana/ | One `curl` in this review | Proxy refused CONNECT (403), curl exit 56 | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://grafana.com/blog/how-to-monitor-kubernetes-network-and-security-events-with-hubble-and-grafana/ | One `curl` in this review | Proxy refused CONNECT (403), curl exit 56 | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://trace.gadzhovski.com/ | One `curl` in this review | Proxy refused CONNECT (403), curl exit 56 | Not reviewed live in this session; live review deferred to Daniel's local session |
| https://www.magnetforensics.com/ | One `curl` in this review | Proxy refused CONNECT (403), curl exit 56 | Not reviewed live in this session; live review deferred to Daniel's local session |
| Google Antigravity | No URL supplied | Not fetched | Not reviewed live in this session; live review deferred to Daniel's local session |

Because no page was loaded, **this document does not describe the current content, layout or wording of any reference page.** Everything in Section 5 is a general, widely known design principle for the category, stated as a principle and not as a claim about a specific page.

## 4. Owner-supplied screenshots

Daniel attached four general reference screenshots in this session. The author of this document could not see them; they are described only at the level Daniel gave:

| Screenshot (as described) | Closest implemented AgentForge surface, inferred from subject matter |
| --- | --- |
| A monitor-and-devices product composition | `DeviceShowcase` on the home page and `DashboardDevices` on `/product/cloud` |
| A wireframe-to-interface generator | `DesignStudioDemo` (Specify, Architect, Model data, Wireframe, Refine UI with a comparison slider) |
| A "Command Code" bento-style collage | The mixed panel layout of the home "Surfaces" section (a large CLI panel beside stacked surface cards) |
| A rounded-cube robot character | `AgentCore`, an original SVG robot head (a rounded cube with a dark visor and two state-colored eyes) |

Daniel also supplied screenshots alongside the ForgeSensor and ForgeForensics URLs. Those were not visible to this author either.

The mapping above is inferred from what the code depicts, not from a visual comparison. Daniel should confirm in the local review that each AgentForge surface, and the `AgentCore` character in particular, is clearly distinct from the corresponding reference.

## 5. Principles applied

These are general patterns common to well-regarded developer-tool, observability and forensic products. They informed decisions; they are not descriptions of the referenced pages.

| Principle | Where it shows up in AgentForge |
| --- | --- |
| Disciplined typography: one sans family, tight display tracking, a small number of weights, a clear scale | Inter Variable with optical sizing, `text-display`, `text-headline`, `text-title`, weights 400, 510 and 590 |
| Restraint: one accent color, quiet surfaces, hairline dividers | Single violet accent; ember used only for preview and evidence markers; divided lists and tables |
| Product-led storytelling: show the product doing the work | Scripted IDE, CLI, lifecycle, design studio, pipeline and approval demos, each labeled |
| Editorial pacing: alternate heading-led sections with full-width product views | Home sections alternate split layouts (sticky heading beside content) and wide demo panels |
| Clear conversion paths | One primary action ("Early access") in the header and closing band, with honest destination pages |
| Interaction quality without noise | Pointer spotlight, magnetic buttons, hero dot field, scroll reveals; fine pointer only, off under reduced motion |
| Runtime observability UIs (category pattern) | Sensor console: KPI strip with sparkline, process ancestry tree, connection verdicts, hook and map health, event table |
| Forensic and timeline tools (category pattern) | Investigation workbench: case header, source filters, time histogram, record table, starring and tags, detail pane with hashes, hypotheses, report export note |

## 6. Where AgentForge departs from the category

These choices are AgentForge's own and should be kept regardless of what the live review finds:

- **Honesty labels on everything.** Availability badges, preview labels and simulated-data badges are part of the visual language, not footnotes.
- **Explicit link status.** Every evidence link is labeled `observed`, `corroborated`, `inferred` or `unknown` (ADR-0007), and the label is shown as text.
- **Gaps are drawn, not hidden.** Sequence gaps and missing heartbeats appear as hatched bars and warning rows in the timeline and event stream.
- **Hypotheses are separate from evidence.** Each hypothesis states its support, what does not support it and a confidence level.
- **Own mark and character.** A two-stroke "A" with an evidence node, and a geometric agent head whose eye color carries its state.

## 7. Follow-up for the local session

1. Open each reference on Daniel's Mac and record the date and what was reviewed in this file, replacing the "deferred" status per row.
2. Compare the screenshots in [`docs/evidence/phase-0a/screenshots/`](../evidence/phase-0a/screenshots/) against the references and flag any layout, composition or character that is too close. Prefer changing the AgentForge design over defending a resemblance.
3. Update [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) only if a reference asset is ever licensed and used (none is today).
