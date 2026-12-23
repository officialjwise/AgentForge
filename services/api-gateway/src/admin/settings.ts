// What the platform's staff can change without a release. Each setting says which direction is the
// stricter one, because that decides who may move it and whether somebody else has to agree. What
// must never be switched off is no setting at all: tenant isolation, the integrity of evidence,
// mandatory approvals and the audit trail.
import type { PoolClient } from "pg";
import { published, type Setting } from "../settings/platform";
import type { Action } from "./authz/engine";
export const settings = {
  "staff.auth.step_up_window": {
    title: "Second factor for a change",
    description:
      "How long a use of the second factor covers changes by staff. After that they confirm who they are again.",
    group: "staff",
    kind: "policy",
    type: "integer",
    unit: "minutes",
    minimum: 1,
    maximum: 15,
    default_value: 5,
  },
  "staff.auth.session_idle": {
    title: "Idle staff sessions",
    description: "How long a session of a member of staff lasts without being used.",
    group: "staff",
    kind: "policy",
    type: "integer",
    unit: "minutes",
    minimum: 5,
    maximum: 15,
    default_value: 15,
  },
  "staff.auth.session_absolute": {
    title: "Longest staff session",
    description: "After this time a member of staff signs in again, however busy they were.",
    group: "staff",
    kind: "policy",
    type: "integer",
    unit: "hours",
    minimum: 1,
    maximum: 8,
    default_value: 8,
  },
  "staff.grant.elevated_longest": {
    title: "Longest elevated role",
    description:
      "The longest time for which a super administrator or a security administrator is appointed. After that the role is asked for again. An owner's role does not run out.",
    group: "staff",
    kind: "policy",
    type: "integer",
    unit: "days",
    minimum: 1,
    maximum: 365,
    default_value: 90,
  },
  "approval.expiry": {
    title: "Waiting requests",
    description: "How long a request waits for a decision before it lapses.",
    group: "approvals",
    kind: "policy",
    type: "integer",
    unit: "hours",
    minimum: 1,
    maximum: 168,
    default_value: 72,
  },
  "support.access.longest": {
    title: "Longest support access",
    description: "The longest time for which support may ask a customer for access.",
    group: "support",
    kind: "policy",
    type: "integer",
    unit: "hours",
    minimum: 1,
    maximum: 72,
    default_value: 24,
  },
  "support.ticket.lifetime": {
    title: "Support ticket",
    description:
      "How long one ticket opens what a customer consented to. Getting another one needs the second factor again.",
    group: "support",
    kind: "policy",
    type: "integer",
    unit: "minutes",
    minimum: 5,
    maximum: 60,
    default_value: 15,
  },
  ...published,
} as const satisfies Record<string, Setting>;
export type Key = keyof typeof settings;
export const keys = Object.keys(settings) as Key[];
export const isKey = (value: string): value is Key => Object.hasOwn(settings, value);
export type Value = number | boolean;
// The rules. A switch is no rule: nothing that decides about a person or a request may look at one.
export type PolicyKey = {
  [K in Key]: (typeof settings)[K] extends { kind: "policy" } ? K : never;
}[Key];
export const definition = (key: Key): Setting => settings[key];
export function fits(key: Key, value: unknown): value is Value {
  const s = definition(key);
  if (s.type === "boolean") return typeof value === "boolean";
  return Number.isInteger(value) && Number(value) >= s.minimum && Number(value) <= s.maximum;
}
export type Direction = "stricter" | "looser" | "on" | "off";
// Which way a change goes, and nothing when the value stays as it is.
export function direction(key: Key, from: Value, to: Value): Direction | undefined {
  if (from === to) return undefined;
  if (typeof to === "boolean") return to ? "on" : "off";
  return to < Number(from) ? "stricter" : "looser";
}
// Tightening a rule protects, so it happens at once. Everything that loosens one takes two people.
export function actionFor(key: Key, way: Direction): Action {
  const { kind } = definition(key);
  if (kind === "maintenance") return way === "on" ? "maintenance.start" : "maintenance.end";
  if (kind === "flag") return "flag.change";
  if (kind === "sensitive_flag") return "flag.sensitive.change";
  return way === "stricter" ? "policy.tighten" : "policy.broaden";
}
export interface Revision {
  readonly key: Key;
  readonly revision: number;
  readonly value: Value;
}
// What counts now. A setting that nobody has changed has revision 1, its built-in value. A release can
// narrow the bounds: a value that is no choice any more gives way to the built-in one, and the next
// change still follows the last revision.
export async function effective(tx: PoolClient): Promise<ReadonlyMap<Key, Revision>> {
  const { rows } = await tx.query<Revision>(
    `SELECT r.key,r.revision,r.value FROM unnest($1::text[]) k,LATERAL (
  SELECT s.key,s.revision,s.value FROM platform.setting_revisions s WHERE s.key=k
  ORDER BY s.revision DESC LIMIT 1) r`,
    [keys],
  );
  const stored = new Map(rows.map((r) => [r.key, r]));
  return new Map(
    keys.map((key) => {
      const found = stored.get(key);
      const { default_value: value } = settings[key];
      const counts = found && fits(key, found.value) ? found.value : value;
      return [key, { key, revision: found?.revision ?? 1, value: counts }];
    }),
  );
}
export async function setting(tx: PoolClient, key: PolicyKey): Promise<number> {
  const { rows } = await tx.query<{ value: unknown }>(
    "SELECT value FROM platform.setting_revisions WHERE key=$1 ORDER BY revision DESC LIMIT 1",
    [key],
  );
  const value = rows[0]?.value;
  return fits(key, value) ? Number(value) : settings[key].default_value;
}
