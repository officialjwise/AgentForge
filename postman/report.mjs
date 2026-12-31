// Which operations really ran, and how. A run writes nothing here that changes from run to run, so
// the committed pages can be compared with what the next run finds.
import { key } from "./coverage.mjs";

const kinds = {
  live: "Succeeded against the running programs",
  person: "Succeeded there, after a sign-in on the pages of the identity provider",
  opened: "Succeeded there, about something that only this run opens",
  synthetic: "Succeeded with the synthetic evidence store only",
  refused: "Only refused, as asked",
  outside: "Not run, because something outside is missing",
  open: "Not run",
};
const shown = (why, test) => ({ why, test: `services/api-gateway/test/${test}.ts` });
const mistake = shown("Only a mistake in the program itself answers this.", "unit/foundation");
const away = (test) => shown("The database or the identity provider has to be away.", test);
const busy = shown(
  "Two requests with the same key have to arrive at the same moment.",
  "integration/control.test",
);
const many = shown("It takes hundreds of requests within a minute.", "unit/http");
const part = "A part of the deployment has to be away.";
const suspended = "The staff have to suspend the organization first.";
// Documented failures that no request of a collection asks for, each with a test that shows it.
export const unseen = {
  "Customer API": {
    "service.unavailable": shown(
      `The staff have to pause all changes first. For \`ready\`: ${part.toLowerCase()}`,
      "administration/effects.test",
    ),
    "dependency.unavailable": away("integration/failure"),
    "idempotency.in_progress": busy,
    "tenant.suspended": shown(suspended, "integration/isolation.test"),
    "quota.exceeded": shown(
      "Somebody has to own 20 organizations first, for example.",
      "integration/tenancy.test",
    ),
    "entitlement.limit_reached": shown(
      "The example data stays far below the limits of its plan.",
      "integration/entitlements.test",
    ),
    "entitlement.required": shown(
      "The plan of the organization has to end first.",
      "integration/entitlements.test",
    ),
    "internal.error": mistake,
  },
  "Administration API": {
    "service.unavailable": shown(`${part} Both programs use the same check.`, "unit/http"),
    "dependency.unavailable": away("live/outage.test"),
    "idempotency.in_progress": busy,
    "rate_limit.exceeded": many,
    "internal.error": mistake,
  },
  "Support access": {
    "auth.session_revoked": shown(
      "The ticket has to run out, or the browser session has to end in which it was issued.",
      "administration/support.test",
    ),
    "dependency.unavailable": away("integration/failure"),
    "tenant.suspended": shown(suspended, "administration/support.test"),
    "rate_limit.exceeded": many,
    "internal.error": mistake,
  },
};

// What became of one operation in all passes of a run.
function result(op, passes, { interactive, opened, companions }) {
  const place = key(op.method, op.path);
  const refusals = new Set();
  let live, synthetic, skipped;
  for (const { results, store } of passes)
    for (const r of results) {
      if (r.place !== place || r.address !== op.address) continue;
      if (r.skipped) skipped = true;
      else if (r.tests.some((t) => !t.passed)) continue;
      else if (r.status === op.success.status)
        if (store) synthetic = true;
        else live = true;
      else if (r.code) refusals.add(r.code);
    }
  const kind = live
    ? interactive.includes(op.id)
      ? "person"
      : opened.includes(op.id)
        ? "opened"
        : "live"
    : synthetic
      ? "synthetic"
      : refusals.size
        ? "refused"
        : skipped
          ? "outside"
          : "open";
  return { op, kind, refusals: [...refusals].sort(), companion: companions[op.id] };
}
const list = (values) => values.map((v) => `\`${v}\``).join(", ");
const table = (head, rows) => [
  `| ${head.join(" | ")} |`,
  `|${head.map(() => " --- |").join("")}`,
  ...rows.map((r) => `| ${r.join(" | ")} |`),
];

// `passes` holds the results of a run, and `store` says that a pass had the synthetic evidence store.
export function report(surface, contract, passes) {
  const open = [];
  const parts = surface.parts.map(({ title, address }) => {
    const operations = contract.operations.filter((op) => op.address === address);
    const rows = operations.map((op) => result(op, passes, surface));
    // An operation without a success needs a reason, and the test that shows the success instead.
    for (const { op, kind, companion } of rows) {
      const succeeded = ["live", "person", "opened", "synthetic"].includes(kind);
      if (!succeeded && !companion)
        open.push(`${title}: ${op.id} never succeeded, and nothing says why`);
      if (succeeded && companion)
        open.push(`${title}: ${op.id} succeeds, so nobody needs the reason why it does not`);
    }
    // The same holds for a documented failure that no request shows.
    const seen = new Set(rows.flatMap((r) => r.refusals));
    const hidden = new Set(
      operations.flatMap((op) => op.failures.flatMap((f) => f.codes)).filter((c) => !seen.has(c)),
    );
    for (const code of hidden)
      if (!unseen[title][code])
        open.push(`${title}: no request shows ${code}, and nothing says why`);
    for (const code of Object.keys(unseen[title]))
      if (!hidden.has(code))
        open.push(`${title}: a request shows ${code}, so nobody needs the reason why none does`);
    const count = Object.fromEntries(
      Object.keys(kinds).map((kind) => [kind, rows.filter((r) => r.kind === kind).length]),
    );
    return { title, rows, hidden, summary: { operations: rows.length, ...count } };
  });

  const lines = [
    `# What really ran: ${surface.name}`,
    "",
    "Written by `pnpm postman:test --write`. Every later run fails when its result differs from this page. The requests go to both APIs and the relay as they run outside of tests, with a database and a broker of their own. A program fills in the pages of the identity provider in place of a person.",
    "",
    ...table(
      ["Operations", ...parts.map((p) => p.title)],
      [
        ["In the contract", ...parts.map((p) => p.summary.operations)],
        ...Object.entries(kinds).map(([kind, what]) => [
          what,
          ...parts.map((p) => p.summary[kind]),
        ]),
      ],
    ),
    "",
    "## What lies outside",
    "",
    ...table(["What", "In this run"], Object.entries(surface.outside)),
  ];
  for (const { title, rows, hidden } of parts) {
    lines.push(
      "",
      `## ${title}`,
      "",
      "A refusal is a documented failure that a request asked for and got, with the exact status and code.",
      "",
      ...table(
        ["Operation", "Route", "Result", "Refusals shown"],
        rows.map(({ op, kind, refusals }) => [
          `\`${op.id}\``,
          `\`${op.method} ${op.path}\``,
          kinds[kind],
          list(refusals) || "–",
        ]),
      ),
    );
    const without = rows.filter((r) => r.companion);
    if (without.length)
      lines.push(
        "",
        `### ${title}: operations without a success`,
        "",
        ...table(
          ["Operation", "Why", "The success is tested in"],
          without.map(({ op, companion: { why, test } }) => [`\`${op.id}\``, why, `\`${test}\``]),
        ),
      );
    const reasons = Object.entries(unseen[title]).filter(([code]) => hidden.has(code));
    if (reasons.length)
      lines.push(
        "",
        `### ${title}: failures that no request shows`,
        "",
        ...table(
          ["Code", "Why", "It is tested in"],
          reasons.map(([code, { why, test }]) => [`\`${code}\``, why, `\`${test}\``]),
        ),
      );
  }
  return {
    text: lines.join("\n") + "\n",
    open,
    summary: Object.fromEntries(parts.map((p) => [p.title, p.summary])),
    line: parts.map(
      ({ title, summary: { operations, ...n } }) =>
        `${title}: ${n.live + n.person + n.opened} of ${operations} operations succeeded against the running programs (${n.person} after a sign-in, ${n.opened} about something that only this run opens), ${n.synthetic} with the synthetic store only, ${n.refused} were only refused, ${n.outside + n.open} did not run`,
    ),
  };
}
