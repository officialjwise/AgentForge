// An export of the platform's audit trail: one document that somebody can check without the platform
// and without trusting it. Only what the schema below names can be in it. A reason or details that look
// as if they contain a secret stay behind, and their digests take their place, so the chain of digests
// can still be checked from one end to the other.
import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import {
  closed,
  flag,
  hash,
  id,
  integer,
  list,
  named,
  nullable,
  oneOf,
  record,
  time,
  type Infer,
} from "../../api/schema";
import { canonical, sha256 } from "../../common/crypto";
import { digest, firstBroken, type Checked, type Published } from "../audit";
export const longest = 10000;
export const sequence = integer(1, Number.MAX_SAFE_INTEGER);
const label = { type: "string", maxLength: 255 } as const;
const free = { type: "string", maxLength: 1000 } as const;
const count = integer(0, Number.MAX_SAFE_INTEGER);
const change = record({ field: label, from: nullable(free), to: nullable(free) });
// Everything that the details of an entry can say. Something new has to be added here on purpose;
// until then an export carries only its digest.
export const details = {
  type: "object",
  additionalProperties: false,
  properties: {
    accesses_ended: count,
    authenticator_id: label,
    authenticators: count,
    blocked_by: nullable(label),
    changes: list(change, 50),
    comment: free,
    connected_accounts: list(label, 20),
    contacts: count,
    customer_told_from: time,
    data_request_id: label,
    expires_at: time,
    former_account: label,
    grant_id: nullable(label),
    held_until: time,
    kind: label,
    minutes: count,
    mode: label,
    new_account: label,
    notice: label,
    operation: label,
    reason: label,
    replaces: label,
    request: label,
    requested_by: label,
    requests_waiting: count,
    requests_withdrawn: count,
    resource: label,
    restored_from: nullable(count),
    result: label,
    reviewed: label,
    revision: count,
    role: label,
    roles: list(label, 9),
    scope: label,
    second_factor: flag,
    sessions_ended: count,
  },
} as const;
const anchor = record({ sequence, entry_hash: hash, anchored_at: time });
export type Anchor = Infer<typeof anchor>;
const entry = named(
  "PlatformAuditExportEntry",
  record(
    {
      id: id("pae"),
      sequence,
      occurred_at: time,
      actor_type: oneOf("staff", "system", "ceremony", "unknown"),
      actor_id: label,
      role: nullable(label),
      session_ref: nullable(label),
      authenticated_at: nullable(time),
      acr: nullable(label),
      action: label,
      class: nullable(label),
      outcome: label,
      code: nullable(label),
      policy_version: nullable(label),
      target_type: label,
      target_id: label,
      tenant_id: nullable(id("tnt")),
      authority: nullable(label),
      // Either these two or their digests.
      reason: nullable(free),
      details: { type: "object", additionalProperties: true },
      reason_digest: nullable(hash),
      details_digest: hash,
      correlation_id: label,
      previous_hash: nullable(hash),
      entry_hash: hash,
    },
    ["reason", "details", "reason_digest", "details_digest"],
  ),
);
export const format = "agentforge.platform-audit-export.v1";
export const exported = named(
  "PlatformAuditExport",
  record({
    format: oneOf(format),
    export_id: id("aex"),
    created_at: time,
    with_reasons: flag,
    first_sequence: sequence,
    last_sequence: sequence,
    // The digest of the entry before the first one. Null at the beginning of the trail.
    preceding_hash: nullable(hash),
    entries: list(entry, longest),
    // Entries whose reason or details looked like a secret. Only their digests are here.
    withheld: list(sequence, longest),
    // What was written outside the database about these entries.
    anchors: list(anchor, longest),
  }),
);
export type Exported = Infer<typeof exported>;
const ajv = formats(new Ajv({ strict: false }));
const documented = ajv.compile(closed(details) as object);
const complete = ajv.compile(closed(exported) as object);
const written = ajv.compile(
  closed(
    record({ sequence, entry_hash: hash, anchored_at: time, previous_line: nullable(hash) }),
  ) as object,
);
// What a secret looks like: a key, a token, a cookie, a password next to its name, or any long run of
// characters without a gap. The platform's own digests are none.
const secrets = [
  /-----BEGIN [A-Z ]+-----/,
  /\beyJ[\w-]{8,}\.[\w-]{4,}/,
  /\b(bearer|basic)\s+[\w.~+/=-]{12,}/i,
  /\b(afs|afb)_[\w-]{12,}/,
  /\b(AKIA|ASIA)[A-Z0-9]{12,}/,
  /\b(gh[pousr]_|github_pat_|glpat-|xox[abprs]-|sk[-_]|npm_)[\w-]{10,}/,
  /__Host-\w+=/,
  /\b(pass(word|wd|phrase)?|secret|token|(api|private)[ _-]?key)\s*[:=]\s*\S{4,}/i,
  /[\w+/=-]{40,}/,
];
const texts = (value: unknown): string[] =>
  typeof value === "string"
    ? [value.replace(/\bsha256:[0-9a-f]{64}\b/g, "")]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(texts)
      : [];
export const secretive = (value: unknown) =>
  texts(value).some((text) => secrets.some((pattern) => pattern.test(text)));
const digestOf = (value: string) => "sha256:" + sha256(value).toString("hex");
const withoutText = ({ reason, details: more, ...e }: Published) => ({
  ...e,
  reason_digest: reason === null ? null : digestOf(reason),
  details_digest: digestOf(canonical(more)),
});
type Sealed = Published & { readonly entry_hash: string };
export function compose(
  about: Pick<Exported, "export_id" | "created_at" | "with_reasons">,
  entries: readonly Sealed[],
  anchors: readonly Anchor[],
): Exported {
  const withheld: number[] = [];
  const shown = entries.map((e) => {
    if (!about.with_reasons) return withoutText(e);
    if (documented(e.details) && !secretive([e.reason, e.details])) return e;
    withheld.push(e.sequence);
    return withoutText(e);
  });
  const document = {
    format,
    ...about,
    first_sequence: entries[0]!.sequence,
    last_sequence: entries.at(-1)!.sequence,
    preceding_hash: entries[0]!.previous_hash,
    entries: shown,
    withheld,
    anchors: [...anchors],
  } as Exported;
  // Nothing leaves that the schema does not name, whatever else changes in this file.
  if (!complete(document)) throw Error("Export: " + ajv.errorsText(complete.errors));
  return document;
}
export const isDocumented = (value: object) => documented(value);
// What was written outside, one line per anchor. Each line carries the digest of the line before, so
// one that was removed or changed shows.
export interface Line extends Anchor {
  readonly previous_line: string | null;
}
export const line = (a: Anchor, before: string | null) =>
  JSON.stringify({ ...a, previous_line: before === null ? null : digestOf(before) });
export function readLine(text: string): Line | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return written(value) ? (value as Line) : undefined;
  } catch {
    return undefined;
  }
}
export interface Finding {
  readonly sequence: number | null;
  readonly problem: string;
}
export interface Examined {
  readonly entries: number;
  readonly first: number | null;
  readonly last: number | null;
  readonly anchors: number;
  readonly findings: readonly Finding[];
}
// Checks an export with nothing but the document and, if there is one, the file with the anchors. The
// file says more than the anchors inside the document: nobody who can change the database can change it.
export function examine(document: unknown, anchorFile?: string): Examined {
  const findings: Finding[] = [];
  const wrong = (problem: string, at: number | null = null) =>
    findings.push({ sequence: at, problem });
  const nothing = { entries: 0, first: null, last: null, anchors: 0, findings };
  if (!complete(document)) {
    wrong("This is no complete export of the trail: " + ajv.errorsText(complete.errors));
    return nothing;
  }
  const d = document as Exported;
  const entries = d.entries as (Checked & { entry_hash: string })[];
  if (!entries.length) wrong("The export has no entries");
  const first = d.first_sequence;
  if ((first === 1) !== (d.preceding_hash === null)) wrong("The beginning is not named", first);
  const broken = firstBroken(
    entries,
    d.preceding_hash === null ? undefined : { sequence: first - 1, entry_hash: d.preceding_hash },
  );
  if (broken !== undefined) {
    const at = entries.find((e) => e.sequence === broken);
    const why =
      !at || entries[broken - first]?.sequence !== broken
        ? "is missing or not in its place"
        : digest(at) === at.entry_hash
          ? "does not follow the one before it"
          : "was changed";
    wrong("This entry " + why, broken);
  }
  if (entries.length !== d.last_sequence - first + 1) wrong("Entries are missing at the end");
  const hashes = new Map(entries.map((e) => [e.sequence, e.entry_hash]));
  const compare = (a: Anchor, where: string) => {
    const known = hashes.get(a.sequence);
    if (known !== undefined && known !== a.entry_hash)
      wrong("The anchor " + where + " has another digest", a.sequence);
    return known !== undefined;
  };
  let anchors = d.anchors.filter((a) => compare(a, "in the export")).length;
  if (anchorFile !== undefined) {
    let before: string | null = null,
      head = 0;
    anchors = 0;
    for (const [i, text] of anchorFile.split("\n").filter(Boolean).entries()) {
      const a = readLine(text);
      if (!a) {
        wrong(`Line ${i + 1} of the anchors cannot be read`);
        break;
      }
      if (a.previous_line !== (before === null ? null : digestOf(before)))
        wrong(`Line ${i + 1} of the anchors does not follow the one before it`, a.sequence);
      before = text;
      head = Math.max(head, a.sequence);
      if (compare(a, "in the file")) anchors++;
    }
    if (!anchors && entries.length)
      wrong(
        head ? "No anchor in the file is about one of these entries" : "The file has no anchor",
      );
  }
  return {
    entries: entries.length,
    first: entries[0]?.sequence ?? null,
    last: entries.at(-1)?.sequence ?? null,
    anchors,
    findings,
  };
}
