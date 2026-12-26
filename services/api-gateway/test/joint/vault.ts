// The evidence vault itself, for tests that ask it and not a made-up one. Whoever starts these tests starts
// the vault as well, with made-up evidence only, and removes it afterwards. The environment says where
// it is. Nothing here reaches the vault in another way than the product, apart from two things: a second
// service registers the scopes of the cases, and the custody records are read from its files.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { external, internal, uuid } from "../../src/common/ids";
import { scoped } from "../../src/db/transaction";
import { EvidenceVault, type Connection } from "../../src/vault/client";
import { scopeDigest } from "../../src/vault/document";
import { openKey } from "../../src/vault/keys";
import { run } from "../../src/vault/program";
import type { Question } from "../../src/vault/request";
import { caseScope, type Terms } from "../../src/vault/scope";
import { cfg, quiet, setup, waitFor, type Person, type Setup } from "../integration/setup";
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
// digit in a stored line of an organization, behind the back of the process, and mend puts it back.
type Control =
  readonly ["crash" | "stop" | "freeze" | "thaw" | "start"] | readonly ["damage" | "mend", string];
export const control = (...what: Control) => execute(controller, what);
// What it says about itself. 0: ready. 4: it still verifies, or refuses an organization.
export const status = () =>
  run(api.program, ["status", "--socket", api.socket], undefined, 5000).then((r) => r.exit);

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
  };
}
export function ledger(tenant_id: string): Recorded[] {
  const folder = join(facts.root, "tenants", tenant_id, "custody");
  return readdirSync(folder)
    .filter((name) => /^segment-\d+\.jsonl$/.test(name))
    .sort()
    .flatMap((name) => {
      const text = readFileSync(join(folder, name), "utf8");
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
  const f = await setup({ evidence: api });
  t.after(() => f.close());
  const vault = f.app.get(EvidenceVault),
    // The process that will do this in the product does not exist yet.
    second = new EvidenceVault(relay, quiet);
  const told = new Map<string, number>();
  // Tells the vault every revision of the scope of a case that it does not know, and confirms the last.
  async function register(w: World, case_id: string) {
    const { rows } = await scoped(f.db, cfg, { tenant: w.tenant }, (tx) =>
      tx.query<Terms & { readonly decision_id: string; readonly policy_version: string }>(
        `SELECT revision,status,purpose,source_ids,ingested_from,ingested_until,evidence_ranges,
 decision_id,policy_version FROM control.case_scopes WHERE case_id=$1 AND revision>$2 ORDER BY revision`,
        [internal("case", case_id), told.get(case_id) ?? 0],
      ),
    );
    await second.look();
    for (const scope of rows) {
      const document = caseScope(w.tenant_id, case_id, scope);
      const { decision_id, policy_version } = scope;
      const answer = await second.ask({
        ...question(w, case_id, scope, relay.signer.service),
        operation: "case_scope.register",
        // The decision that allowed the change.
        decision: { decision_id, policy_version, approval_id: null },
        query: { case_scope: document, resolution: null },
      });
      assert.ok(answer.served, JSON.stringify(answer));
      told.set(case_id, scope.revision);
    }
    await f.confirm(case_id);
  }
  // Opens another case as people do, puts the owner into it and tells the vault.
  async function inquiry(w: Place, more: object = {}, tell = true) {
    const scope = { purpose: "exercise", source_ids: [w.held.collector_id], ...more },
      made = await w.owner.as("POST", w.url + "/cases", { body: { title: "Another", scope } });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const case_id = made.json.id as string;
    await role(w, case_id, w.owner, "case_lead");
    if (tell) await register(w, case_id);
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
  await vault.look();
  // Until every organization is verified and this service knows it.
  const ready = async () => {
    await waitFor(async () => (await status()) === 0);
    await vault.look();
    assert.equal(vault.report().unverified, 0);
  };
  return { f, vault, places, register, inquiry, role, ready };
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
// Questions that a test asked without the API. They have no record on our side.
export const tried = new Set<string>();
// Compares the two histories of an organization, record by record and in both directions. Returns how often
// each pair was there.
export async function compared(f: Setup, w: Place) {
  const ours = await accesses(f, w),
    theirs = ledger(w.tenant_id).filter((e) => e.access?.service_id === api.signer.service),
    known = new Map(ours.map((a) => [a.access_id, a])),
    pairs: Record<string, number> = {};
  // Nothing was released, refused or stated for this service that it does not know of.
  for (const { access, details } of theirs) {
    if (access!.operation === "custody.record_outcome")
      assert.ok(known.has(details.target_access_id!), "stated " + access!.access_id);
    else if (!tried.has(access!.access_id))
      assert.ok(known.has(access!.access_id), "unknown here " + access!.access_id);
  }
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
