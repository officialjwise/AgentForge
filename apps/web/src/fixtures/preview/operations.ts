import type {
  ApiKey,
  Deployment,
  Entitlement,
  Evidence,
  Finding,
  Invoice,
  Investigation,
  LogLine,
  MetricPanel,
  PaymentMethod,
  Plan,
  Subscription,
  TimelineEvent,
  UsageRecord,
} from "@/preview/types";
import { D, H, ago, inDays } from "./time";

/* Security and forensics ------------------------------------------------------------------- */

export const findings: Finding[] = [
  { id: "f-17", orgId: "org-northwind", projectId: "p-inv", title: "Token-like string in a test fixture", severity: "high", status: "open", source: "secret scan", location: "test/fixtures/warehouse.json:12", detectedAt: ago(6 * H), assigneeId: null,
    description: "A 40-character string shaped like an access token appears in a committed fixture. The scanner cannot tell whether it is real.", remediation: "Replace it with an obviously fake value, then rotate the credential if it was ever real.", investigationId: "inv-4",
    history: [{ at: ago(6 * H), by: "Secret scanner (sample)", action: "opened", note: "Pattern match on push to feat/sync-retry." }] },
  { id: "f-15", orgId: "org-northwind", projectId: "p-pipeline", title: "Unexpected outbound connection from a build step", severity: "critical", status: "triaged", source: "runtime rule", location: "Build job #5521 · step \"install\"", detectedAt: ago(3 * H), assigneeId: "u-priya",
    description: "A build step connected to an address outside the approved egress list. The connection was blocked by policy; the attempt is recorded.", remediation: "Identify the package that made the call, pin or replace it, and review the build's egress allow list.", investigationId: "inv-4",
    history: [{ at: ago(3 * H), by: "Runtime rule (sample)", action: "opened", note: "Egress policy denied a connection." }, { at: ago(2 * H), by: "Priya Raman", action: "triaged", note: "Linked to INV-4; assigned to myself." }] },
  { id: "f-16", orgId: "org-northwind", projectId: "p-billing", title: "HTTP client version with a known advisory", severity: "medium", status: "triaged", source: "dependency scan", location: "package.json · http-lib 2.3.1 (SAMPLE-ADV-0001)", detectedAt: ago(2 * D), assigneeId: "u-kwame",
    description: "The installed HTTP client version is listed in a sample advisory for response header injection.", remediation: "Upgrade to 2.3.4 or later.", investigationId: null,
    history: [{ at: ago(2 * D), by: "Dependency scanner (sample)", action: "opened", note: "" }, { at: ago(1 * D), by: "Kwame Mensah", action: "triaged", note: "Fix in the next dependency batch." }] },
  { id: "f-14", orgId: "org-northwind", projectId: "p-billing", title: "No rate limit on the invoice export endpoint", severity: "low", status: "accepted_risk", source: "static analysis", location: "src/routes/export.ts:18", detectedAt: ago(20 * D), assigneeId: "u-kwame",
    description: "The export route has no per-user rate limit.", remediation: "Add a rate limit before the endpoint is public.", investigationId: null,
    history: [{ at: ago(20 * D), by: "Static analysis (sample)", action: "opened", note: "" }, { at: ago(18 * D), by: "Kwame Mensah", action: "accepted risk", note: "Internal-only until Q2; review on 2027-03-01." }] },
  { id: "f-12", orgId: "org-northwind", projectId: "p-inv", title: "Verbose error page in staging", severity: "low", status: "fixed", source: "static analysis", location: "src/server/errors.ts:40", detectedAt: ago(30 * D), assigneeId: "u-chidi",
    description: "Stack traces were shown on error pages.", remediation: "Hide stack traces outside development.", investigationId: null,
    history: [{ at: ago(30 * D), by: "Static analysis (sample)", action: "opened", note: "" }, { at: ago(25 * D), by: "Chidi Okafor", action: "fixed", note: "Fixed in 1.7.0." }] },
  { id: "f-h1", orgId: "org-harbor", projectId: "p-h-site", title: "Missing Content-Security-Policy header", severity: "medium", status: "open", source: "static analysis", location: "next.config.js", detectedAt: ago(5 * D), assigneeId: null, description: "The site sends no CSP header.", remediation: "Add a restrictive CSP.", investigationId: null, history: [{ at: ago(5 * D), by: "Static analysis (sample)", action: "opened", note: "" }] },
];

export const investigations: Investigation[] = [
  {
    id: "inv-4", orgId: "org-northwind", title: "Outbound connection during a pipeline build", status: "open", restricted: false, caseMemberIds: ["u-ada", "u-priya", "u-kwame"], openedAt: ago(2 * H), openedBy: "u-priya",
    summary: "A build step for data-pipeline attempted a connection outside the egress allow list. The case links the runtime finding, the token-like fixture string and the build records.",
    findingIds: ["f-15", "f-17"], evidenceIds: ["ev-1005", "ev-1006", "ev-1007", "ev-1008"],
    hypotheses: [
      { text: "A transitive dependency's install script tried to fetch a telemetry endpoint.", confidence: "medium", evidenceIds: ["ev-1006", "ev-1008"] },
      { text: "The token-like string in the fixture was used in the call.", confidence: "low", evidenceIds: ["ev-1007"] },
    ],
    notes: [{ at: ago(90), by: "Priya Raman", body: "The runtime sensor record is missing for this build: no sensor runs in the preview. Treat the timing between the install step and the denial as uncertain." }],
  },
  {
    id: "inv-5", orgId: "org-northwind", title: "Access review: former contractor account", status: "open", restricted: true, caseMemberIds: ["u-priya"], openedAt: ago(1 * D), openedBy: "u-priya",
    summary: "Restricted case.", findingIds: [], evidenceIds: ["ev-1009"], hypotheses: [], notes: [],
  },
  {
    id: "inv-3", orgId: "org-northwind", title: "Verbose staging error page", status: "closed", restricted: false, caseMemberIds: ["u-ada", "u-chidi"], openedAt: ago(30 * D), openedBy: "u-ada",
    summary: "Closed after the fix in 1.7.0. No sign of misuse in the sample request logs.", findingIds: ["f-12"], evidenceIds: [], hypotheses: [], notes: [{ at: ago(25 * D), by: "Ada Example", body: "Closed: fixed, no misuse found." }],
  },
];

const digest = (seed: string) => `sha256:${seed.repeat(8).slice(0, 64)}`;

export const evidence: Evidence[] = [
  { id: "ev-1001", orgId: "org-northwind", investigationId: null, title: "Tool invocation record: edit src/sync/retry.ts", source: "agent tool log", collectedAt: ago(44), timeUncertaintyMs: 50, digest: digest("a1f3"), verification: "unavailable", taskId: "t-142", available: true, redaction: "File contents excluded; path and diff hash only.",
    custody: [{ at: ago(44), actor: "Agent runtime (sample)", action: "recorded", note: "Tool boundary record." }], gaps: [] },
  { id: "ev-1002", orgId: "org-northwind", investigationId: null, title: "Test result: TR-302 (48 passed)", source: "ci system", collectedAt: ago(22), timeUncertaintyMs: 1_000, digest: digest("b7c2"), verification: "unavailable", taskId: "t-142", available: true, redaction: "None needed.",
    custody: [{ at: ago(22), actor: "Test runner (sample)", action: "recorded", note: "" }], gaps: [] },
  { id: "ev-1003", orgId: "org-northwind", investigationId: null, title: "Branch push: feat/sync-retry at 9a7e310", source: "git provider", collectedAt: ago(19), timeUncertaintyMs: 2_000, digest: digest("c9d4"), verification: "unavailable", taskId: "t-142", available: true, redaction: "Author email masked.",
    custody: [{ at: ago(19), actor: "Git provider webhook (sample)", action: "received", note: "Delivery ID recorded." }], gaps: [] },
  { id: "ev-1004", orgId: "org-northwind", investigationId: null, title: "Process record for the test command", source: "runtime sensor", collectedAt: null, timeUncertaintyMs: null, digest: "not collected", verification: "unavailable", taskId: "t-142", available: false, redaction: "Not applicable.",
    custody: [], gaps: ["No runtime sensor runs in the preview, so there is no independent record that the test command executed."] },
  { id: "ev-1005", orgId: "org-northwind", investigationId: "inv-4", title: "Egress policy denial for build job #5521", source: "runtime sensor", collectedAt: null, timeUncertaintyMs: null, digest: "not collected", verification: "unavailable", taskId: null, available: false, redaction: "Not applicable.",
    custody: [], gaps: ["Sensor coverage unavailable in the preview: the denial is known only from the rule engine's finding (F-15)."] },
  { id: "ev-1006", orgId: "org-northwind", investigationId: "inv-4", title: "Build log excerpt: install step", source: "ci system", collectedAt: ago(3 * H + 2), timeUncertaintyMs: 5_000, digest: digest("d2e8"), verification: "unavailable", taskId: null, available: true, redaction: "Two token-like values replaced with [REDACTED].",
    custody: [{ at: ago(3 * H), actor: "CI system (sample)", action: "recorded", note: "" }, { at: ago(2 * H), actor: "Priya Raman", action: "associated with case", note: "INV-4" }, { at: ago(80), actor: "Ada Example", action: "viewed", note: "Case review" }], gaps: [] },
  { id: "ev-1007", orgId: "org-northwind", investigationId: "inv-4", title: "Commit that added test/fixtures/warehouse.json", source: "git provider", collectedAt: ago(6 * H), timeUncertaintyMs: 300_000, digest: digest("e5f1"), verification: "unavailable", taskId: null, available: true, redaction: "The token-like value is excluded.",
    custody: [{ at: ago(6 * H), actor: "Git provider webhook (sample)", action: "received", note: "" }, { at: ago(2 * H), actor: "Priya Raman", action: "associated with case", note: "INV-4" }], gaps: ["The provider reported only the push time; the commit's author time may differ by several minutes."] },
  { id: "ev-1008", orgId: "org-northwind", investigationId: "inv-4", title: "Cloud audit record for the build runner", source: "cloud audit", collectedAt: null, timeUncertaintyMs: null, digest: "not collected", verification: "unavailable", taskId: null, available: false, redaction: "Not applicable.",
    custody: [], gaps: ["No cloud account is connected in the preview, so no cloud audit record exists."] },
  { id: "ev-1009", orgId: "org-northwind", investigationId: "inv-5", title: "Restricted evidence", source: "git provider", collectedAt: ago(1 * D), timeUncertaintyMs: 2_000, digest: digest("f0a9"), verification: "unavailable", taskId: null, available: true, redaction: "Restricted.", custody: [], gaps: [] },
];

export const timeline: TimelineEvent[] = [
  { id: "tl-1", orgId: "org-northwind", investigationId: "inv-4", at: ago(6 * H), uncertaintyMs: 300_000, ordering: "observed", source: "git provider", actor: "Chidi Okafor", summary: "Push adds test/fixtures/warehouse.json with a token-like string", evidenceId: "ev-1007", relation: "observed" },
  { id: "tl-2", orgId: "org-northwind", investigationId: "inv-4", at: ago(6 * H - 1), uncertaintyMs: 60_000, ordering: "observed", source: "ci system", actor: "Secret scanner (sample)", summary: "Finding F-17 opened", evidenceId: null, relation: "observed" },
  { id: "tl-3", orgId: "org-northwind", investigationId: "inv-4", at: ago(3 * H + 2), uncertaintyMs: 5_000, ordering: "observed", source: "ci system", actor: "Build job #5521", summary: "Install step starts", evidenceId: "ev-1006", relation: "observed" },
  { id: "tl-4", orgId: "org-northwind", investigationId: "inv-4", at: ago(3 * H), uncertaintyMs: 5_000, ordering: "inferred", source: "runtime sensor", actor: "Build job #5521", summary: "Outbound connection denied by egress policy (no sensor record; inferred from finding F-15)", evidenceId: "ev-1005", relation: "inferred" },
  { id: "tl-5", orgId: "org-northwind", investigationId: "inv-4", at: null, uncertaintyMs: null, ordering: "unknown", source: "cloud audit", actor: "Unknown", summary: "Runner credentials used? No cloud audit record is available, so this cannot be placed in time", evidenceId: "ev-1008", relation: "unknown" },
  { id: "tl-6", orgId: "org-northwind", investigationId: "inv-4", at: ago(2 * H), uncertaintyMs: 1_000, ordering: "observed", source: "agent tool log", actor: "Priya Raman", summary: "Investigation INV-4 opened and linked to F-15 and F-17", evidenceId: null, relation: "observed" },
  { id: "tl-7", orgId: "org-northwind", investigationId: null, at: ago(44), uncertaintyMs: 50, ordering: "observed", source: "agent tool log", actor: "Software engineer agent", summary: "T-142 edits src/sync/retry.ts", evidenceId: "ev-1001", relation: "observed" },
  { id: "tl-8", orgId: "org-northwind", investigationId: null, at: ago(22), uncertaintyMs: 1_000, ordering: "observed", source: "ci system", actor: "Test runner (sample)", summary: "TR-302 passes: 48 tests", evidenceId: "ev-1002", relation: "corroborated" },
  { id: "tl-9", orgId: "org-northwind", investigationId: null, at: ago(19), uncertaintyMs: 2_000, ordering: "observed", source: "git provider", actor: "Software engineer agent", summary: "Push feat/sync-retry at 9a7e310", evidenceId: "ev-1003", relation: "observed" },
];

/* Operations ------------------------------------------------------------------------------- */

export const deployments: Deployment[] = [
  { id: "d-77", orgId: "org-northwind", projectId: "p-inv", environmentId: "env-inv-staging", version: "1.8.0-rc.2", commit: "b2d94e1", status: "succeeded", startedAt: ago(5 * H + 6), finishedAt: ago(5 * H), triggeredBy: "Deploy pipeline (sample)", changeId: null, notes: "Release candidate 2 for 1.8." },
  { id: "d-76", orgId: "org-northwind", projectId: "p-inv", environmentId: "env-inv-prod", version: "1.7.3", commit: "4f1c2ab", status: "succeeded", startedAt: ago(4 * D - 30), finishedAt: ago(4 * D - 22), triggeredBy: "Kwame Mensah", changeId: null, notes: "Hotfix after the 1.7.2 rollback." },
  { id: "d-75", orgId: "org-northwind", projectId: "p-inv", environmentId: "env-inv-staging", version: "1.8.0-rc.1", commit: "a9e0f13", status: "failed", startedAt: ago(1 * D), finishedAt: ago(1 * D - 4), triggeredBy: "Deploy pipeline (sample)", changeId: null, notes: "Health check failed: sync worker did not become ready in 120 s." },
  { id: "d-74", orgId: "org-northwind", projectId: "p-inv", environmentId: "env-inv-prod", version: "1.7.2", commit: "88aa1c0", status: "rolled_back", startedAt: ago(4 * D + 60), finishedAt: ago(4 * D + 20), triggeredBy: "Kwame Mensah", changeId: null, notes: "Rolled back to 1.7.1 after the error rate rose above 2 %." },
  { id: "d-73", orgId: "org-northwind", projectId: "p-inv", environmentId: "env-inv-dev", version: "1.8.0-dev.14", commit: "9a7e310", status: "in_progress", startedAt: ago(2), finishedAt: null, triggeredBy: "Deploy pipeline (sample)", changeId: "ch-88", notes: "Preview deployment of feat/sync-retry." },
  { id: "d-120", orgId: "org-harbor", projectId: "p-h-booking", environmentId: "env-h-booking", version: "2.4.0", commit: "0badc0f", status: "succeeded", startedAt: ago(1 * D), finishedAt: ago(1 * D - 5), triggeredBy: "Jonas Berg", changeId: null, notes: "" },
];

const svc = ["sync-worker", "api", "scheduler"];
const msgs: [LogLine["level"], string][] = [
  ["info", "sync cycle started for 3 warehouses"],
  ["info", "fetched 1 204 stock levels from warehouse A in 812 ms"],
  ["warn", "warehouse B responded 503; retry 1 of 5 in 742 ms"],
  ["info", "fetched 982 stock levels from warehouse B in 1 930 ms"],
  ["error", "warehouse C timeout after 10 000 ms (request id req_7f3a)"],
  ["warn", "auth header rejected: Authorization: [REDACTED]"],
  ["info", "health check ok"],
  ["debug", "cache hit ratio 0.91"],
  ["error", "failed to publish adjustment batch 4410: connection reset"],
  ["info", "user [REDACTED_EMAIL] exported stock report"],
  ["warn", "slow query 1 420 ms: select … from reorder_points where …"],
  ["info", "sync cycle finished: 2 of 3 warehouses up to date"],
];
export const logs: LogLine[] = Array.from({ length: 48 }, (_, i) => {
  const [level, message] = msgs[i % msgs.length]!;
  return { id: `log-${i}`, orgId: "org-northwind", environmentId: i % 4 === 3 ? "env-inv-prod" : "env-inv-staging", at: ago(i * 3 + 1), level, service: svc[i % svc.length]!, message };
});

const wave = (n: number, base: number, amp: number, phase = 0) => Array.from({ length: n }, (_, i) => Math.max(0, Math.round((base + amp * Math.sin(i / 2 + phase)) * 10) / 10));
export const metrics: MetricPanel[] = [
  { id: "m-rate", orgId: "org-northwind", environmentId: "env-inv-staging", title: "Request rate", unit: "requests/min", state: "ok", series: { "1h": wave(12, 140, 30), "24h": wave(24, 120, 50, 1), "7d": wave(14, 110, 40, 2) } },
  { id: "m-errors", orgId: "org-northwind", environmentId: "env-inv-staging", title: "Error rate", unit: "%", state: "ok", series: { "1h": wave(12, 1.6, 0.9, 1), "24h": wave(24, 1.2, 0.8), "7d": wave(14, 0.9, 0.6, 3) } },
  { id: "m-latency", orgId: "org-northwind", environmentId: "env-inv-staging", title: "p95 latency", unit: "ms", state: "stale", staleSince: ago(45), reason: "No new samples for 45 minutes; the values shown are the last ones received.", series: { "1h": wave(12, 820, 160), "24h": wave(24, 780, 200, 2), "7d": wave(14, 760, 120, 1) } },
  { id: "m-queue", orgId: "org-northwind", environmentId: "env-inv-staging", title: "Retry queue depth", unit: "jobs", state: "zero", reason: "Measured: the queue was empty for the whole range.", series: { "1h": Array(12).fill(0), "24h": Array(24).fill(0), "7d": Array(14).fill(0) } },
  { id: "m-lag", orgId: "org-northwind", environmentId: "env-inv-staging", title: "Sync lag", unit: "s", state: "unavailable", reason: "No collector reports this metric. Nothing is measured, so no value is shown.", series: { "1h": [], "24h": [], "7d": [] } },
  { id: "m-rate-p", orgId: "org-northwind", environmentId: "env-inv-prod", title: "Request rate", unit: "requests/min", state: "ok", series: { "1h": wave(12, 410, 60, 2), "24h": wave(24, 380, 90), "7d": wave(14, 360, 70, 1) } },
  { id: "m-errors-p", orgId: "org-northwind", environmentId: "env-inv-prod", title: "Error rate", unit: "%", state: "ok", series: { "1h": wave(12, 0.4, 0.2), "24h": wave(24, 0.5, 0.3, 1), "7d": wave(14, 0.6, 0.4, 2) } },
];

/* Usage and billing (synthetic amounts only) ----------------------------------------------- */

export const plans: Plan[] = [
  { id: "free", name: "Free", samplePrice: "Sample price: 0", summary: "Try AgentForge on personal projects.", seats: "1 seat", seatLimit: 1, features: ["Local execution", "1 project", "Community support"] },
  { id: "pro", name: "Pro", samplePrice: "Sample price: 20 per seat / month", summary: "For individual engineers.", seats: "Up to 3 seats", seatLimit: 3, features: ["Unlimited projects", "Managed model gateway", "Task history 90 days"] },
  { id: "teams", name: "Teams", samplePrice: "Sample price: 40 per seat / month", summary: "For engineering teams.", seats: "Up to 50 seats", seatLimit: 50, features: ["Everything in Pro", "Organization roles and teams", "Security findings and investigations", "Audit export"] },
  { id: "enterprise", name: "Enterprise", samplePrice: "Sample price: by agreement", summary: "For regulated organizations.", seats: "Unlimited seats", seatLimit: null, features: ["Everything in Teams", "SSO and SCIM", "Evidence vault with retention controls", "Dedicated support"] },
];

export const subscriptions: Subscription[] = [
  { orgId: "org-northwind", planId: "teams", status: "active", seatsIncluded: 8, renewsAt: inDays(10), pendingChange: null },
  { orgId: "org-harbor", planId: "pro", status: "active", seatsIncluded: 3, renewsAt: inDays(22), pendingChange: null },
  { orgId: "org-mine", planId: "free", status: "active", seatsIncluded: 1, renewsAt: inDays(30), pendingChange: null },
  { orgId: "org-orbit", planId: "teams", status: "past_due", seatsIncluded: 5, renewsAt: ago(2 * D), pendingChange: null },
];

/** Metered limits reset on the first of the month; the sample "now" is 21 December, so in 10 days. */
const RESET_DAYS = 10;

export const entitlements: Entitlement[] = [
  { orgId: "org-northwind", key: "agent.runs.monthly", label: "Agent runs this month", unit: "runs", limit: 2000, limitKind: "limited", used: 1640, reading: "measured", state: "near_limit", kind: "metered", resetsAt: inDays(RESET_DAYS) },
  { orgId: "org-northwind", key: "model.tokens.monthly", label: "Model tokens this month", unit: "million tokens", limit: 50, limitKind: "limited", used: 31.2, reading: "measured", state: "ok", kind: "metered", resetsAt: inDays(RESET_DAYS) },
  { orgId: "org-northwind", key: "compute.minutes.monthly", label: "Managed compute this month", unit: "minutes", limit: 6000, limitKind: "limited", used: 6120, reading: "measured", state: "exceeded", kind: "metered", resetsAt: inDays(RESET_DAYS) },
  { orgId: "org-northwind", key: "seats", label: "Seats", unit: "seats", limit: 8, limitKind: "limited", used: 6, reading: "measured", state: "ok", kind: "allowance", resetsAt: null },
  { orgId: "org-northwind", key: "sso", label: "Single sign-on", unit: "", limit: null, limitKind: "not_included", used: null, reading: "not_metered", state: "not_included", kind: "feature", resetsAt: null },
  // An allowance whose value the plan does not report: shown as Unknown, never as none or unlimited.
  { orgId: "org-northwind", key: "evidence.retention", label: "Evidence retention", unit: "days", limit: null, limitKind: "unknown", used: null, reading: "not_metered", state: "unknown", kind: "allowance", resetsAt: null },
  { orgId: "org-harbor", key: "agent.runs.monthly", label: "Agent runs this month", unit: "runs", limit: 500, limitKind: "limited", used: 120, reading: "measured", state: "ok", kind: "metered", resetsAt: inDays(RESET_DAYS) },
  // Harbor's other readings, so every case can be seen: usage not reported (unknown, not zero), a
  // measurement that can't be read (unavailable), an unlimited allowance and one not configured.
  { orgId: "org-harbor", key: "model.tokens.monthly", label: "Model tokens this month", unit: "million tokens", limit: 20, limitKind: "limited", used: null, reading: "unknown", state: "unknown", kind: "metered", resetsAt: inDays(RESET_DAYS) },
  { orgId: "org-harbor", key: "compute.minutes.monthly", label: "Managed compute this month", unit: "minutes", limit: 1000, limitKind: "limited", used: null, reading: "unavailable", state: "unavailable", kind: "metered", resetsAt: inDays(RESET_DAYS) },
  { orgId: "org-harbor", key: "seats", label: "Seats", unit: "seats", limit: 3, limitKind: "limited", used: 3, reading: "measured", state: "near_limit", kind: "allowance", resetsAt: null },
  { orgId: "org-harbor", key: "repositories", label: "Connected repositories", unit: "repositories", limit: null, limitKind: "unlimited", used: null, reading: "not_metered", state: "ok", kind: "allowance", resetsAt: null },
  { orgId: "org-harbor", key: "spending.cap.monthly", label: "Monthly spending cap", unit: "", limit: null, limitKind: "not_configured", used: null, reading: "not_metered", state: "not_configured", kind: "allowance", resetsAt: null },
  // A measured zero: nothing has run yet.
  { orgId: "org-mine", key: "agent.runs.monthly", label: "Agent runs this month", unit: "runs", limit: 50, limitKind: "limited", used: 0, reading: "measured", state: "ok", kind: "metered", resetsAt: inDays(RESET_DAYS) },
];

const usageRow = (period: string, projectId: string, model: string, k: number): UsageRecord => ({
  orgId: "org-northwind", period, projectId, model,
  inputTokens: 1_000_000 * k, outputTokens: 80_000 * k, computeMinutes: 120 * k, sampleAmount: Math.round(k * 6.4 * 100) / 100,
});
export const usage: UsageRecord[] = [
  ...["2026-10", "2026-11", "2026-12"].flatMap((period, pi) => [
    usageRow(period, "p-inv", "anthropic-balanced", 4 + pi * 2),
    usageRow(period, "p-inv", "anthropic-deep", 1 + pi),
    usageRow(period, "p-billing", "anthropic-balanced", 2 + pi),
    usageRow(period, "p-pipeline", "google-balanced", 1),
    usageRow(period, "p-mobile", "google-balanced", pi === 1 ? 2 : 0.5),
    usageRow(period, "p-design", "anthropic-balanced", 0.5),
  ]),
  { orgId: "org-harbor", period: "2026-12", projectId: "p-h-booking", model: "anthropic-balanced", inputTokens: 900_000, outputTokens: 70_000, computeMinutes: 60, sampleAmount: 4.1 },
];

export const invoices: Invoice[] = [
  { id: "in-2026-12", orgId: "org-northwind", number: "SAMPLE-2026-012", issuedAt: inDays(10), periodStart: ago(20 * D), periodEnd: inDays(10), status: "open",
    lines: [{ description: "Teams plan seats", quantity: 6, unit: "seats", sampleAmount: 240 }, { description: "Model usage above the included amount", quantity: 4.2, unit: "million tokens", sampleAmount: 26.88 }, { description: "Managed compute above the included amount", quantity: 120, unit: "minutes", sampleAmount: 7.2 }], paymentMethodId: "pm-1" },
  { id: "in-2026-11", orgId: "org-northwind", number: "SAMPLE-2026-011", issuedAt: ago(20 * D), periodStart: ago(50 * D), periodEnd: ago(20 * D), status: "paid",
    lines: [{ description: "Teams plan seats", quantity: 6, unit: "seats", sampleAmount: 240 }, { description: "Model usage above the included amount", quantity: 1.1, unit: "million tokens", sampleAmount: 7.04 }], paymentMethodId: "pm-1" },
  { id: "in-2026-10", orgId: "org-northwind", number: "SAMPLE-2026-010", issuedAt: ago(50 * D), periodStart: ago(81 * D), periodEnd: ago(50 * D), status: "paid", lines: [{ description: "Teams plan seats", quantity: 5, unit: "seats", sampleAmount: 200 }], paymentMethodId: "pm-1" },
  { id: "in-2026-09", orgId: "org-northwind", number: "SAMPLE-2026-009", issuedAt: ago(81 * D), periodStart: ago(111 * D), periodEnd: ago(81 * D), status: "void", lines: [{ description: "Duplicate draft, voided", quantity: 1, unit: "item", sampleAmount: 0 }], paymentMethodId: null },
  { id: "in-h-11", orgId: "org-harbor", number: "SAMPLE-2026-H11", issuedAt: ago(8 * D), periodStart: ago(38 * D), periodEnd: ago(8 * D), status: "paid", lines: [{ description: "Pro plan seats", quantity: 3, unit: "seats", sampleAmount: 60 }], paymentMethodId: "pm-h1" },
];

export const paymentMethods: PaymentMethod[] = [
  { id: "pm-1", orgId: "org-northwind", label: "Sample card", last4: "0000", expires: "08/2028", isDefault: true },
  { id: "pm-2", orgId: "org-northwind", label: "Sample card", last4: "1111", expires: "02/2027", isDefault: false },
  { id: "pm-h1", orgId: "org-harbor", label: "Sample card", last4: "2222", expires: "11/2027", isDefault: true },
];

/* API access ------------------------------------------------------------------------------- */

export const apiKeys: ApiKey[] = [
  { id: "key-ci", orgId: "org-northwind", name: "CI pipeline", prefix: "afk_sample_9f2c", scopes: ["projects:read", "tasks:create"], createdBy: "u-kwame", createdAt: ago(30 * D), expiresAt: inDays(60), lastUsedAt: ago(2 * H), status: "active" },
  { id: "key-docs", orgId: "org-northwind", name: "Docs build", prefix: "afk_sample_31aa", scopes: ["projects:read"], createdBy: "u-chidi", createdAt: ago(120 * D), expiresAt: ago(30 * D), lastUsedAt: ago(31 * D), status: "expired" },
  { id: "key-old", orgId: "org-northwind", name: "Old integration", prefix: "afk_sample_77d0", scopes: ["projects:read", "tasks:read"], createdBy: "u-ada", createdAt: ago(200 * D), expiresAt: null, lastUsedAt: ago(150 * D), status: "revoked" },
  { id: "key-h", orgId: "org-harbor", name: "Studio deploy", prefix: "afk_sample_h001", scopes: ["projects:read"], createdBy: "u-mei", createdAt: ago(40 * D), expiresAt: inDays(50), lastUsedAt: ago(1 * D), status: "active" },
];
