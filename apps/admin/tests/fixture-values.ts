import * as f from "../src/preview/fixtures";
import * as ops from "../src/preview/fixtures-ops";

/**
 * Distinctive values of the synthetic dataset: names, identifiers, titles and amounts that exist
 * only in src/preview. DEC-1D-140 (recorded in coordination records not yet published) allows them in the isolated fixture preview and nowhere else.
 * Two checks use this list: tests/unit/isolation.test.ts (no value in source outside src/preview)
 * and e2e/integrated.spec.ts (no value in the integrated build's output). Deriving it from the
 * dataset means a new fixture record is covered without editing either test.
 */
export function fixtureValues(): string[] {
  const values = [
    ...f.STAFF.flatMap((p) => [p.name, p.email]),
    ...f.ORGANIZATIONS.flatMap((o) => [o.id, o.name]),
    ...f.APPROVALS.flatMap((a) => [a.id, a.title]),
    ...f.TICKETS.flatMap((t) => [t.id, t.subject]),
    ...ops.WORKERS.map((w) => w.id),
    ...ops.SECURITY_EVENTS.flatMap((e) => [e.id, e.summary]),
    ...ops.INVOICES.flatMap((i) => [i.id, i.amount]),
    ...ops.ADJUSTMENTS.flatMap((a) => [a.id, a.amount]),
    ...ops.POOLS.map((p) => p.id),
    ...ops.MODELS.map((m) => m.id),
    ...ops.TOOLS.flatMap((t) => [t.id, t.name]),
    ...ops.PLANS.flatMap((p) => [p.id, p.name]),
    ...ops.INCIDENTS.flatMap((i) => [i.id, i.title]),
    ...ops.RELEASES.map((r) => r.id),
    ...ops.ABUSE_CASES.map((c) => c.id),
    ...ops.EVALUATIONS.map((e) => e.id),
    ...ops.ROLLOUTS.map((r) => r.id),
    // Not records but fixture-only markers: the synthetic region, digest prefix and secret reference.
    "region-synthetic-1",
    "sha256:91fb",
    "secret-ref://",
  ];
  // Short values (such as "300.00") could occur by chance in unrelated code; keep distinctive ones.
  return [...new Set(values.filter((v): v is string => typeof v === "string" && v.length >= 7))];
}
