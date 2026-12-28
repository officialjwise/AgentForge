// The evidence vault itself, for tests that ask it and not a made-up one. Whoever starts these tests starts
// the vault as well, with made-up evidence only, and removes it afterwards. The environment says where
// it is. Nothing here reaches the vault in another way than the product, apart from one thing: the custody
// records are read from its files.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { external, internal, uuid } from "../../src/common/ids";
import { pool, scoped } from "../../src/db/transaction";
import { EvidenceVault, own, type Connection } from "../../src/vault/client";
import { read, scopeDigest, type Json } from "../../src/vault/document";
import { openKey } from "../../src/vault/keys";
import { run } from "../../src/vault/program";
import { Registrations } from "../../src/vault/registrations";
import type { Question } from "../../src/vault/request";
import { caseScope, type Terms } from "../../src/vault/scope";
import { cfg, quiet, setup, waitFor, worker, type Person, type Setup } from "../integration/setup";
import { world, type World } from "../integration/world";
const need = (value: string | undefined) => {
  if (!value) throw Error("docs/setup/local-development.md says what this suite needs");
  return value;
};
const { env } = process,
  program = need(env.VAULT_ACCESSD),
  socket = need(env.VAULT_SOCKET),
  name = need(env.VAULT_ID),
  keys = need(env.VAULT_KEYS),
  controller = need(env.VAULT_CONTROL);
// What was put into the vault for one organization.
export interface Held {
  readonly tenant_id: string;
  readonly collector_id: string;
  readonly records: number;
  readonly an_evidence_id: string;
  // Stored a few seconds after everything else.
  readonly later_records?: number;
  readonly a_later_evidence_id?: string;
}
export const facts = JSON.parse(readFileSync(need(env.VAULT_FACTS), "utf8")) as {
  readonly root: string;
  readonly tenants: readonly Held[];
  readonly split_at_utc?: string;
  // One stored line of this organization was changed by hand.
  readonly damaged_tenant?: string;
};
// Two test keys, as `pnpm evidence:keys --directory` makes them. The vault knows both services.
function connection(service: "api" | "relay"): Connection {
  const about = JSON.parse(readFileSync(join(keys, service + ".public.json"), "utf8")) as {
    readonly service_id: string;
  };
  const signer = openKey(about.service_id, join(keys, service + ".pem"));
  return { program, socket, vault: name, signer };
}
export const api = connection("api"),
  relay = connection("relay");
const execute = promisify(execFile);
// Stops and starts the vault's process: crash is SIGKILL, freeze and thaw are SIGSTOP and SIGCONT.
// `start` comes back when it listens, which is before it has verified what it holds. damage changes one
// digit in a stored line of an organization, behind the back of the process, and mend puts it back. lock
// takes the lock of an organization, as another program at the vault does, and keeps it until unlock.
type Control =
  | readonly ["crash" | "stop" | "freeze" | "thaw" | "start"]
  | readonly ["damage" | "mend" | "lock" | "unlock", string];
export const control = (...what: Control) => execute(controller, what);
// What it says about itself. The exit code speaks about the vault as a whole: 0 when it is ready, also while
// it refuses one organization, and 4 while it verifies or refuses all of them. So what counts for one
// organization stands in the document only.
export async function status() {
  const { exit, output } = await run(
    api.program,
    ["status", "--socket", api.socket],
    undefined,
    5000,
  );
  const about = exit === 0 || exit === 4 ? (read(output) as { readonly [name: string]: Json }) : {},
    all = (about.tenants ?? []) as readonly { readonly [name: string]: Json }[];
  return { exit, state: about.state, tenant: (id: string) => all.find((t) => t.tenant_id === id) };
}

// One line of the custody ledger of an organization.
export interface Recorded {
  readonly custody_id: string;
  readonly action: string;
  readonly phase: string | null;
  readonly outcome_code: string | null;
  readonly case_id: string | null;
  readonly actor: { readonly type: string; readonly id: string };
  readonly access: {
    readonly access_id: string;
    readonly attempt: number;
    readonly operation: string;
    readonly service_id: string | null;
    readonly decision_id: string;
  } | null;
  readonly details: {
    readonly target_access_id?: string | null;
    readonly target_attempt?: number | null;
    readonly stated_by?: string;
    readonly evidence_ids?: readonly string[] | null;
    // The scope of a case, as it was registered.
    readonly scope_digest?: string;
    readonly case_scope?: { readonly scope_version: string };
  };
}
const files = (tenant_id: string) => {
  const folder = join(facts.root, "tenants", tenant_id, "custody");
  return readdirSync(folder)
    .filter((name) => /^segment-\d+\.jsonl$/.test(name))
    .sort()
    .map((name) => join(folder, name));
};
// The size of the newest file of that ledger, in bytes.
export const logSize = (tenant_id: string) => statSync(files(tenant_id).at(-1)!).size;
export function ledger(tenant_id: string): Recorded[] {
  return files(tenant_id)
    .flatMap((file) => {
      const text = readFileSync(file, "utf8");
      // The vault may be writing the last line just now.
      return text.slice(0, text.lastIndexOf("\n") + 1).split("\n");
    })
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { readonly body: Recorded }).body);
}
// Everything it recorded about one access, also what was stated about it later.
export const about = (entries: readonly Recorded[], access_id: string, attempt = 1) =>
  entries.filter(
    ({ access, details: d }) =>
      (d.target_access_id === access_id && d.target_attempt === attempt) ||
      (!d.target_access_id && access?.access_id === access_id && access.attempt === attempt),
  );

// An organization with a case, and what the vault holds of it.
export type Place = World & {
  readonly held: Held;
  readonly case_id: string;
  // Where the API has the case.
  readonly home: string;
};
export async function started(t: TestContext) {
  const f = await setup({ evidence: api }),
    db = pool(worker);
  t.after(async () => {
    await db.end();
    await f.close();
  });
  const vault = f.app.get(EvidenceVault),
    keeper = new EvidenceVault(relay, quiet);
  // The part of the relay process that tells the vault about the cases, with its own key and its own
  // rights in the database. A new one is what a restart of that process gives.
  const relayed = () => new Registrations(db, worker, keeper, relay.signer.service, quiet);
  const telling = relayed();
  // Everything that is due now. Gives the number of requests.
  async function settle(r = telling) {
    await keeper.look();
    let n = 0;
    while (await r.step()) assert.ok(++n < 200, "It does not come to an end");
    return n;
  }
  // How a case stands with the vault.
  async function standing(case_id: string) {
    const [row] = await f.beyond(
      `SELECT v.tries,v.stopped_code,c.registered_revision AS confirmed,c.scope_revision AS newest
 FROM control.vault_cases v JOIN control.cases c ON c.id=v.case_id WHERE c.id=$1`,
      [internal("case", case_id)],
    );
    return row as {
      readonly tries: number;
      readonly stopped_code: string | null;
      readonly confirmed: number | null;
      readonly newest: number;
    };
  }
  // Tells the vault every revision of the scope that it does not know, until it has confirmed the last one.
  async function register(case_id: string) {
    await settle();
    const { confirmed, newest, stopped_code } = await standing(case_id);
    assert.deepEqual([confirmed, stopped_code], [newest, null], case_id);
  }
  // Ends the pause after a try that failed.
  const due = (case_id: string) =>
    f.beyond("UPDATE control.vault_cases SET due_at=now()-interval '1 second' WHERE case_id=$1", [
      internal("case", case_id),
    ]);
  // Opens another case as people do, puts the owner into it and tells the vault.
  async function inquiry(w: Place, more: object = {}, tell = true) {
    const scope = { purpose: "exercise", source_ids: [w.held.collector_id], ...more },
      made = await w.owner.as("POST", w.url + "/cases", { body: { title: "Another", scope } });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const case_id = made.json.id as string;
    await role(w, case_id, w.owner, "case_lead");
    if (tell) await register(case_id);
    return { ...w, case_id, home: `${w.url}/cases/${case_id}` };
  }
  const role = (w: World, case_id: string, who: Person, name: string) =>
    scoped(f.db, cfg, { tenant: w.tenant }, (tx) =>
      tx.query(
        `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by)
 VALUES ($1,$2,$3,$4,$5,'case',$6,$7)`,
        [uuid(), w.tenant, w.uuid, who.id, name, internal("case", case_id), w.owner.id],
      ),
    );
  const places: Place[] = [];
  for (const held of facts.tenants) {
    const w = await world(f, {
        tenant: internal("tnt", held.tenant_id)!,
        sources: [held.collector_id],
      }),
      case_id = w.ids.case_id!;
    places.push({ ...w, held, case_id, home: `${w.url}/cases/${case_id}` });
  }
  // These two were not opened by the application, so nothing says yet that the vault has to hear of them.
  await f.beyond(
    `INSERT INTO control.vault_cases (case_id,tenant_id) SELECT id,tenant_id FROM control.cases
 ON CONFLICT DO NOTHING`,
  );
  await vault.look();
  // Until every organization is verified and this service knows it.
  const ready = async () => {
    await waitFor(async () => (await status()).exit === 0);
    await vault.look();
    const { usable, unverified } = vault.report();
    assert.deepEqual([usable, unverified], [true, 0]);
  };
  return {
    ...{ f, vault, places, inquiry, role, ready },
    ...{ keeper, relayed, settle, standing, register, due },
  };
}
// A question of this service for itself, so that a test can change one thing about it.
export function question(
  { tenant_id }: Pick<World, "tenant_id">,
  case_id: string,
  scope: Terms,
  service = api.signer.service,
): Question {
  const access_id = external("acc");
  return {
    operation: "evidence.list",
    tenant_id,
    case_id,
    scope_version: String(scope.revision),
    scope_digest: scopeDigest(caseScope(tenant_id, case_id, scope)),
    principal: {
      type: "service",
      id: service,
      session_ref: null,
      client_id: "agentforge-joint-test",
      auth_time_utc: null,
      mfa: null,
    },
    decision: { decision_id: external("pdc"), policy_version: "authz-fixture", approval_id: null },
    purpose: scope.purpose,
    reason: null,
    correlation_id: external("req"),
    access_id,
    idempotency_key: access_id,
    attempt: 1,
    query: {
      limit: 5,
      cursor: null,
      source_ids: null,
      event_types: null,
      ingest_from_utc: null,
      ingest_until_utc: null,
    },
  };
}

// How this service recorded an access.
export interface Ours {
  readonly access_id: string;
  readonly operation: string;
  readonly actor_id: string;
  readonly decision_id: string;
  readonly case_id: string;
  readonly vault_id: string | null;
  readonly outcome: "completed" | "refused" | "failed" | "unknown" | null;
  readonly code: string | null;
  readonly custody_id: string | null;
  readonly refusal_custody_id: string | null;
  readonly process_end: string | null;
  readonly process_exit: number | null;
  readonly duration_ms: number | null;
  readonly evidence_ids: readonly string[] | null;
  readonly open: boolean;
  readonly due: boolean;
}
export const accesses = (f: Setup, w: Pick<World, "tenant">) =>
  scoped(f.db, cfg, { tenant: w.tenant }, async (tx) => {
    const { rows } = await tx.query<Ours>(
      `SELECT r.access_id,r.operation,r.actor_id,r.decision_id,r.case_id,r.vault_id,o.outcome,o.code,
 o.custody_id,o.refusal_custody_id,o.process_end,o.process_exit,o.duration_ms,o.evidence_ids,
 p.access_id IS NOT NULL AS open,d.access_id IS NOT NULL AS due
 FROM control.evidence_access_records r
 LEFT JOIN control.evidence_access_outcomes o USING (access_id,attempt)
 LEFT JOIN control.evidence_access_open p USING (access_id,attempt)
 LEFT JOIN control.vault_statements_due d USING (access_id,attempt)
 WHERE r.vault_id=$1 ORDER BY r.requested_at,r.access_id`,
      [api.vault],
    );
    return rows.map((r) => ({ ...r, access_id: external("acc", r.access_id) }));
  });
export const ending = (a: Ours) => `${a.outcome} ${a.code} ${a.process_end} ${a.process_exit}`;

const nothing = "",
  refused = "release_refused",
  shown = "release_attempted release_completed",
  failed = "release_attempted release_failed",
  unsure = "release_attempted outcome_indeterminate";
// Which record of the vault fits to one of ours. Whoever had a whole answer keeps the vault's ID of it, also
// when nothing was shown in the end.
function fitting({ outcome, custody_id }: Ours): readonly string[] {
  if (custody_id !== null) return [shown];
  if (outcome === "refused" || outcome === "failed") return [nothing, refused, failed];
  if (outcome === "unknown") return [nothing, refused, failed, unsure, shown];
  // Shown without a record, or never ended.
  return [];
}
// Each try to tell the vault that nobody knows how an access ended. Without a result nobody knows what came
// of the try either.
interface Stated {
  readonly access_id: string;
  readonly attempt: number;
  readonly try: number;
  readonly statement_id: string;
  readonly result: "recorded" | "stood" | "absent" | "failed" | "unsent" | null;
  readonly code: string | null;
  readonly custody_id: string | null;
}
async function stated(f: Setup, { tenant }: Pick<World, "tenant">) {
  const [row] = await f.beyond(
    `SELECT coalesce(json_agg(t),'[]') AS all FROM (
 SELECT r.access_id,r.attempt,r.try,r.statement_id,s.result,s.code,s.custody_id
 FROM control.vault_statement_requests r LEFT JOIN control.vault_statements s USING (request_id)
 WHERE r.tenant_id=$1) t`,
    [tenant],
  );
  return (row!.all as Stated[]).map((s) => ({
    ...s,
    access_id: external("acc", s.access_id),
    statement_id: external("acc", s.statement_id),
  }));
}
// Compares the statements, one to one. The vault knows a try by the ID of the statement and its number, and
// a refused one names no access.
function statementsFit(theirs: readonly Recorded[], ours: readonly Stated[]) {
  const entries = theirs.filter((e) => e.access!.operation === "custody.record_outcome"),
    name = (id: string, n: number) => `${id} ${n}`,
    found = new Map(entries.map((e) => [name(e.access!.access_id, e.access!.attempt), e]));
  assert.equal(found.size, entries.length, "The vault has recorded one try twice");
  // One that was never sent gives its number to the next try.
  const sent = ours.filter((s) => s.result !== "unsent"),
    tries = new Map(sent.map((s) => [name(s.statement_id, s.try), s]));
  assert.equal(tries.size, sent.length);
  for (const [key, { phase, outcome_code: code, custody_id, details: d }] of found) {
    const mine = tries.get(key);
    assert.ok(mine, "not on record here: statement " + key);
    // Nobody here knows what came of it, so whatever the vault has is right.
    const { result } = mine,
      unheard = result === null || (result === "failed" && lost.includes(mine.code!));
    if (phase === "release_refused") {
      assert.equal(d.target_access_id, null, key);
      const expected = code === "not_found" ? ["absent", null] : ["failed", code];
      if (!unheard) assert.deepEqual([result, mine.code], expected, key);
    } else {
      assert.deepEqual(
        [phase, d.target_access_id, d.target_attempt],
        ["outcome_indeterminate", mine.access_id, mine.attempt],
      );
      if (!unheard) assert.deepEqual([result, mine.custody_id], ["recorded", custody_id], key);
    }
  }
  // And the other way round.
  for (const [key, { result }] of tries)
    if (result === "absent" || result === "recorded")
      assert.ok(found.has(key), "only here: " + key);
}
const lost: readonly string[] = [own.ended, own.stopped, own.unusable];
// Questions that a test asked without the API. They have no record on our side.
export const tried = new Set<string>();
// Every entry of the vault is known to one of our two sides: whatever its custody log says about an access,
// also what it wrote there by itself later, belongs to a question that the API or the relay has on record.
// The only others are those that a test asked with the key of the API. Entries without an access are about
// what the vault was given and how it was set up. Returns how many name an access.
export async function everyEntryKnown(f: Setup, w: Place) {
  // Its log first: whatever is in it was on our record before.
  const entries = ledger(w.tenant_id).filter((e) => e.access !== null),
    asked = (await accesses(f, w)).map((a) => a.access_id),
    statements = (await stated(f, w)).map((s) => s.statement_id),
    requests = (await told(f, w)).map((a) => a.request_id),
    known = new Map<string | null, ReadonlySet<string>>([
      [api.signer.service, new Set([...asked, ...statements, ...tried])],
      [relay.signer.service, new Set(requests)],
    ]);
  // Another service, or none, has nothing on record at all.
  const strange = entries.filter(({ access: a }) => !known.get(a!.service_id)?.has(a!.access_id)),
    names = strange.map(({ phase, access: a }) => `${a!.service_id} ${a!.access_id} ${phase}`);
  assert.equal(strange.length, 0, "on record with neither the API nor the relay: " + names.join());
  return entries.length;
}
// Compares the two histories of an organization, record by record and in both directions. Returns how often
// each pair was there.
export async function compared(f: Setup, w: Place) {
  const ours = await accesses(f, w),
    theirs = ledger(w.tenant_id).filter((e) => e.access?.service_id === api.signer.service),
    known = new Map(ours.map((a) => [a.access_id, a])),
    pairs: Record<string, number> = {};
  await everyEntryKnown(f, w);
  statementsFit(theirs, await stated(f, w));
  for (const a of ours) {
    const entries = about(theirs, a.access_id),
      phases = entries.map((e) => e.phase).join(" "),
      pair = `${a.outcome}${a.custody_id ? " with a whole answer" : ""} | ${phases || "nothing"}`;
    pairs[pair] = (pairs[pair] ?? 0) + 1;
    assert.ok(!a.open && !a.due, "not settled " + a.access_id);
    assert.ok(fitting(a).includes(phases), `${pair}: ${ending(a)} ${a.access_id}`);
    const [first] = entries;
    if (!first) continue;
    // Both name the same person, the same decision and the same case.
    assert.deepEqual(
      [first.actor.id, first.access!.decision_id, first.case_id],
      [external("usr", a.actor_id), a.decision_id, external("case", a.case_id)],
    );
    if (a.custody_id) assert.equal(first.custody_id, a.custody_id);
    if (a.refusal_custody_id) assert.equal(first.custody_id, a.refusal_custody_id);
    if (a.outcome === "completed" && a.operation !== "custody.history")
      assert.deepEqual(first.details.evidence_ids, [...a.evidence_ids!].sort());
  }
  return pairs;
}

// What the relay asked about the scopes of an organization, and what came back. Without a result nobody knows.
interface Told {
  readonly request_id: string;
  readonly case_id: string;
  readonly operation: string;
  readonly try: number;
  readonly revision: number;
  readonly digest: string;
  readonly result: "confirmed" | "differs" | "failed" | null;
  readonly code: string | null;
  readonly held_version: string | null;
  readonly held_digest: string | null;
  readonly custody_id: string | null;
  // Which sources belong to the organization, if it was asked that and has answered.
  readonly sources_enrolled: readonly string[] | null;
  readonly sources_missing: readonly string[] | null;
}
export async function told(f: Setup, { tenant }: Pick<World, "tenant">) {
  const [row] = await f.beyond(
    `SELECT coalesce(json_agg(t ORDER BY t.asked_at),'[]') AS all FROM (
 SELECT r.request_id,r.case_id,r.operation,r.try,r.revision,r.digest,r.asked_at,
 a.result,a.code,a.held_version,a.held_digest,a.custody_id,a.sources_enrolled,a.sources_missing
 FROM control.vault_case_requests r LEFT JOIN control.vault_case_answers a USING (request_id)
 WHERE r.tenant_id=$1) t`,
    [tenant],
  );
  return (row!.all as Told[]).map((a) => ({
    ...a,
    request_id: external("acc", a.request_id),
    case_id: external("case", a.case_id),
  }));
}
// The vault's records of the scopes that it registered for a case.
export const registrations = (tenant_id: string, case_id?: string) =>
  ledger(tenant_id).filter(
    (e) => e.action === "case_scope_registered" && (!case_id || e.case_id === case_id),
  );
// Compares what both sides know about the scopes: every revision of every case is there once, in order,
// with the same content and the decision that had allowed it, and the relay registered it.
export async function scopesCompared(f: Setup, w: Place) {
  const ours = await f.beyond("SELECT * FROM control.case_scopes WHERE tenant_id=$1", [w.tenant]),
    theirs = registrations(w.tenant_id),
    answers = await told(f, w),
    line = (case_id: string, ...rest: unknown[]) => [case_id, ...rest].join(" ");
  const expected = ours.map((row) => {
    const case_id = external("case", row.case_id),
      digest = scopeDigest(caseScope(w.tenant_id, case_id, row as Terms));
    return line(case_id, row.revision, digest, row.decision_id);
  });
  const found = theirs.map((e) =>
    line(
      e.case_id!,
      e.details.case_scope!.scope_version,
      e.details.scope_digest,
      e.access!.decision_id,
    ),
  );
  assert.deepEqual([...found].sort(), expected.sort());
  // Whatever the vault registered was on our record before, also when the relay was killed meanwhile.
  const asked = new Set(answers.map((a) => a.request_id));
  for (const { access } of theirs) assert.ok(asked.has(access!.access_id), access!.access_id);
  // In order within each case.
  const last = new Map<string, number>();
  for (const { case_id, details, access, actor } of theirs) {
    const version = Number(details.case_scope!.scope_version);
    assert.equal(version, (last.get(case_id!) ?? 0) + 1, case_id!);
    last.set(case_id!, version);
    const by = relay.signer.service;
    assert.deepEqual([access!.service_id, actor.type, actor.id], [by, "service", by]);
  }
  const known = new Map(ledger(w.tenant_id).map((e) => [e.custody_id, e]));
  const named = new Map(ours.map((r) => [`${external("case", r.case_id)} ${r.revision}`, r]));
  let again = 0,
    sources = 0;
  for (const a of answers) {
    assert.notEqual(a.result, "differs", JSON.stringify(a));
    // The record that an answer names is there, about the same request.
    if (a.custody_id) assert.equal(known.get(a.custody_id)?.access?.access_id, a.request_id);
    if (a.sources_enrolled) {
      // Each source of exactly that revision, and only the one of this organization belongs to it.
      const { source_ids } = named.get(`${a.case_id} ${a.held_version}`)!,
        mine = (id: string) => id === w.held.collector_id;
      assert.deepEqual(
        [a.held_version, a.sources_enrolled, a.sources_missing],
        [String(a.revision), source_ids.filter(mine), source_ids.filter((id: string) => !mine(id))],
      );
      sources++;
    } else if (a.result === "confirmed" && !a.custody_id) {
      // Without a new record the vault had that revision already.
      again++;
    }
  }
  const unanswered = answers.filter((a) => a.result === null).length;
  return { registered: theirs.length, requests: answers.length, unanswered, again, sources };
}
