// A stand-in for the client program of the vault, for tests only. It is started like the real one, once
// for each call, and keeps what it holds in the directory of its socket. It checks a request with the
// reference rules of the contract and not with the code of this service, so both cannot be wrong in
// the same way. It verifies no evidence and proves nothing about the real vault.
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  afterAppend,
  canonicalize,
  checkReadScope,
  decideRegistration,
  instant,
  queryHash,
  queryRulesHold,
  requestRulesHold,
  scopeDigest,
  signatureValid,
} from "../../../packages/contracts/test/support/evidence-access.ts";

const contracts = createRequire(import.meta.url);
const load = (name) => contracts("@agentforge/contracts/schemas/evidence-access/" + name + ".json");
const Ajv = contracts("ajv/dist/2020").default;
const requests = load("access-request.v1.schema"),
  { operations } = load("operations"),
  { error_codes: codes } = load("error-codes");
const ajv = new Ajv({ allowUnionTypes: true }).addSchema(requests);

const [command, ...options] = process.argv.slice(2);
const option = (name) => options[options.indexOf(name) + 1];
const home = dirname(option("--socket"));
const file = (name) => join(home, name);
const held = (name, otherwise) =>
  existsSync(file(name)) ? JSON.parse(readFileSync(file(name), "utf8")) : otherwise;
const vault = held("vault.json");
// Nobody listens.
if (!vault || vault.absent) process.exit(2);

// All of it or nothing, before the program ends.
const print = (text) => {
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length;) at += writeSync(1, bytes, at);
};
const id = (prefix) => {
  const digits = "0123456789abcdefghjkmnpqrstvwxyz";
  let n = BigInt("0x" + randomUUID().replaceAll("-", "")),
    text = "";
  for (let i = 0; i < 26; i++) {
    text = digits[Number(n & 31n)] + text;
    n >>= 5n;
  }
  return prefix + "_" + text;
};
const utc = (at = Date.now()) => new Date(at).toISOString().replace(/\.?0+Z$/, "Z");

// Its word for one organization. A test can name another one, or null for none. Like the real one it
// keeps the time of the last verification when it has closed an organization.
const word = (tenant_id, at) => {
  const wanted = vault.words?.[tenant_id];
  if (wanted !== undefined) return wanted;
  if (existsSync(file("closed-" + tenant_id))) return "refusing";
  return at === null ? "verifying" : "ready";
};
if (command === "status") {
  if (vault.status === "hangs") await delay(60_000);
  if (vault.status === "nonsense") print('{"state":"verifying"}\n');
  else
    print(
      canonicalize({
        service: "forge-accessd",
        vault_id: vault.vault_id,
        state: vault.state ?? "ready",
        problem: null,
        started_at_utc: utc(vault.started),
        ready_at_utc: utc(vault.started),
        last_finished_at_utc: utc(),
        time_limit_seconds: vault.limit ?? 6,
        serves: vault.serves ?? "reads_and_statements",
        served: "0",
        refused: "0",
        turned_away: "0",
        tenants: Object.entries(vault.verified).map(([tenant_id, at]) => ({
          tenant_id,
          ...(word(tenant_id, at) === null ? {} : { state: word(tenant_id, at) }),
          verified_at_utc: at === null ? null : utc(at),
          verification_custody_id: null,
          verifying_again_since_utc: vault.again?.[tenant_id] ? utc(vault.again[tenant_id]) : null,
          ledger_entries: null,
          ledger_entries_since_verification: null,
          problem: null,
        })),
      }) + "\n",
    );
  process.exit((vault.state ?? "ready") === "ready" ? 0 : 4);
}
if (command !== "call") process.exit(2);

const text = readFileSync(0, "utf8");
const received = Date.now();
appendFileSync(file("received.jsonl"), text + "\n");
// What a test wants to go wrong, for each request that contains the words named with it.
const wanted = held("behaviour.json", {});
const behaviour = text.includes(wanted.about ?? "") ? wanted : {};

// What is written down, in the order in which it happened.
const ledger = () =>
  existsSync(file("custody.jsonl"))
    ? readFileSync(file("custody.jsonl"), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
function record(phase, r, more = {}) {
  const entry = {
    custody_id: id("cus"),
    recorded_at_utc: utc(),
    phase,
    service_id: r.service_id,
    tenant_id: r.tenant_id,
    case_id: r.case_id,
    principal: r.principal,
    access_id: r.access_id,
    attempt: r.attempt,
    operation: r.operation,
    decision_id: r.decision.decision_id,
    purpose: r.purpose,
    outcome_code: null,
    evidence_ids: null,
    ...more,
  };
  appendFileSync(file("custody.jsonl"), JSON.stringify(entry) + "\n");
  return entry.custody_id;
}
const answer = (r, more) =>
  canonicalize({
    access_response_version: "1",
    access_id: r?.access_id ?? null,
    attempt: r?.attempt ?? null,
    operation: r?.operation ?? null,
    status: "served",
    custody_id: null,
    error: null,
    result: null,
    ...more,
  }) + "\n";
// An authenticated request leaves a record of its refusal, unless nothing could be written. A test can
// ask for that with any code.
function refuse(code, r, registered = null) {
  // After one of these the real one serves this organization nothing until it is started again.
  if (r && ["vault_unverified", "internal_error"].includes(code))
    writeFileSync(file("closed-" + r.tenant_id), "");
  const known = codes[code],
    custody_id =
      r && !behaviour.unrecorded && (known?.recorded_as ?? "none") === "release_refused"
        ? record("release_refused", r, { outcome_code: code })
        : null;
  print(
    answer(r, {
      status: "refused",
      custody_id,
      error: { code, registered_scope_version: registered === null ? null : String(registered) },
    }),
  );
  process.exit(known?.exit_code ?? behaviour.exit ?? 3);
}

// What can go wrong before the store has looked at anything.
if (behaviour.hangs) {
  // Something it started holds the output open as well.
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], {
    stdio: ["ignore", "inherit", "ignore"],
  });
  writeFileSync(file("pids.json"), JSON.stringify([process.pid, child.pid]));
  await delay(60_000);
}
if (behaviour.dies) process.kill(process.pid, "SIGKILL");
if (behaviour.exits !== undefined) {
  print(behaviour.says ?? "");
  process.exit(behaviour.exits);
}

// Section 4 of the contract, in its order.
let document;
try {
  document = JSON.parse(text);
} catch {
  refuse("request_invalid");
}
if (!ajv.getSchema(requests.$id)(document) || !requestRulesHold(document))
  refuse("request_invalid");
const { request: r, signature } = document;
const service = vault.services.find((s) => s.service_id === r.service_id && s.key_id === r.key_id);
if (!service || !signatureValid(r, signature.value, service.public_key))
  refuse("caller_not_authenticated");
const [issued, expires] = [r.issued_at_utc, r.expires_at_utc].map((t) => Number(instant(t)) / 1e6);
if (r.audience !== vault.vault_id || expires - issued > 10_000 || issued > received + 1)
  refuse("request_invalid", r);
if (received >= expires) refuse("request_expired", r);
if (r.query_hash !== queryHash(r.query)) refuse("request_invalid", r);
const operation = Object.hasOwn(operations, r.operation) && operations[r.operation];
// An older one does not know every operation.
if (!operation || vault.lacks?.includes(r.operation)) refuse("operation_unsupported", r);
if (!ajv.getSchema(requests.$id + "#/$defs/" + operation.query)(r.query) || !queryRulesHold(r))
  refuse("request_invalid", r);
mkdirSync(file("nonces"), { recursive: true });
try {
  writeFileSync(join(file("nonces"), r.service_id + r.nonce), "", { flag: "wx" });
} catch {
  refuse("request_replayed", r);
}
if (existsSync(file("closed-" + r.tenant_id))) refuse("vault_unverified", r);
if (behaviour.waits) await delay(behaviour.waits);
if (behaviour.refuses) refuse(behaviour.refuses, r);

// Whoever registers a scope is alone with them, as under the lock of the real one.
const unlock = () => rmdirSync(file("lock"));
for (let i = 0; r.operation === "case_scope.register"; i++)
  try {
    mkdirSync(file("lock"));
    process.on("exit", unlock);
    break;
  } catch {
    if (i === 200) refuse("lock_timeout", r);
    await delay(10);
  }
const scopes = held("scopes.json", {});
// All of it or nothing, also for somebody who reads at the same time.
function keep() {
  const text = JSON.stringify(scopes, (_, v) => (typeof v === "bigint" ? String(v) : v));
  writeFileSync(file("scopes.new"), text);
  renameSync(file("scopes.new"), file("scopes.json"));
}
function conflict(version, offered) {
  const known = scopes[r.case_id];
  known.conflict = id("cfl");
  known.about = {
    conflict_id: known.conflict,
    scope_version: String(version),
    registered_digest: known.versions.at(-1).digest,
    offered_digest: offered,
    recorded_at_utc: utc(),
  };
  keep();
}
const registered = (last) => ({
  scope_version: String(last.version),
  scope_digest: last.digest,
  status: last.status,
  registered_at_utc: utc(),
});
if (r.operation === "case_scope.register") {
  const said = decideRegistration(
    revive(scopes[r.case_id]),
    r.query.case_scope,
    r.query.resolution,
  );
  if (said.action === "record_conflict") conflict(r.scope_version, r.scope_digest);
  if (said.action === "refuse" || said.action === "record_conflict")
    refuse(said.code, r, said.registered);
  if (said.action === "append") {
    scopes[r.case_id] = {
      ...afterAppend(revive(scopes[r.case_id]), r.query.case_scope, r.query.resolution),
      terms: r.query.case_scope.scope,
    };
    keep();
  }
  print(
    answer(r, {
      custody_id: said.action === "append" ? record("scope_registered", r) : null,
      result: {
        appended: said.action === "append",
        registered: registered(scopes[r.case_id].versions.at(-1)),
      },
      ...behaviour.instead,
    }),
  );
  if (behaviour.breaks === "dies") {
    unlock();
    process.kill(process.pid, "SIGKILL");
  }
  process.exit(behaviour.ends ?? 0);
}
if (r.operation === "case_scope.get") {
  const known = scopes[r.case_id];
  if (!known || known.tenant !== r.tenant_id) refuse("case_not_registered", r);
  const open_conflict = known.conflict === null ? null : known.about,
    last = registered(known.versions.at(-1));
  print(answer(r, { result: { registered: last, superseded: [], open_conflict } }));
  process.exit(0);
}
function revive(state) {
  return (
    state && {
      ...state,
      versions: state.versions.map((v) => ({ ...v, version: BigInt(v.version) })),
    }
  );
}
const outcomes = ["release_completed", "release_failed", "outcome_indeterminate"];
if (r.operation === "custody.record_outcome") {
  const { target_access_id, target_attempt, phase, outcome_code } = r.query;
  const mine = ledger().filter(
    (e) =>
      e.access_id === target_access_id &&
      e.attempt === target_attempt &&
      e.service_id === r.service_id &&
      e.tenant_id === r.tenant_id &&
      e.case_id === r.case_id,
  );
  if (!mine.some((e) => e.phase === "release_attempted")) refuse("not_found", r);
  const stands = mine.find((e) => outcomes.includes(e.phase));
  const recorded_custody_id =
    stands?.custody_id ??
    record(phase, r, { access_id: target_access_id, attempt: target_attempt, outcome_code });
  print(answer(r, { result: { recorded_custody_id, appended: !stands } }));
  process.exit(0);
}

// Reading. The scope is checked here again, whatever the caller believes.
const state = scopes[r.case_id];
const scope = checkReadScope(
  revive(state),
  r.tenant_id,
  BigInt(r.scope_version),
  r.scope_digest,
  r.purpose,
);
if (scope.recordConflict) conflict(r.scope_version, r.scope_digest);
if (scope.code) refuse(scope.code, r, scope.registered);
if (r.operation === "case_scope.confirm_sources") {
  // Unless a test says which sources an organization has, it has all of them. It leaves no record.
  const theirs = vault.enrolled?.[r.tenant_id];
  const sources = state.terms.source_ids.map((source_id) => ({
    source_id,
    enrolled: !theirs || theirs.includes(source_id),
  }));
  const last = registered(revive(state).versions.at(-1));
  print(answer(r, { result: { registered: last, sources, ...behaviour.sources } }));
  process.exit(0);
}
if (ledger().some((e) => e.access_id === r.access_id && e.attempt === r.attempt))
  refuse("request_replayed", r);
const { source_ids, ingest_from_utc, ingest_until_utc, evidence_ranges } = state.terms;
const time = (t) => (t === null ? null : instant(t));
const between = (at, from, until) =>
  (from === null || at >= time(from)) && (until === null || at < time(until));
const visible = (held("evidence.json", {})[r.tenant_id] ?? []).filter(
  (e) =>
    source_ids.includes(e.source_id) &&
    between(instant(e.ingest_time_utc), ingest_from_utc, ingest_until_utc) &&
    (evidence_ranges === null ||
      evidence_ranges.some(
        (x) => x.first_evidence_id <= e.evidence_id && e.evidence_id <= x.last_evidence_id,
      )),
);
const page = (all) => {
  const { limit, cursor, ...filters } = r.query,
    bound = scopeDigest([r.tenant_id, r.case_id, r.scope_version, r.operation, filters]).slice(
      7,
      39,
    );
  const [from, of] = cursor ? Buffer.from(cursor, "base64url").toString().split(".") : ["0", bound];
  if (of !== bound || !/^\d+$/.test(from)) refuse("cursor_invalid", r);
  const next = Number(from) + limit;
  return {
    items: all.slice(Number(from), next),
    next_cursor: next < all.length ? Buffer.from(next + "." + bound).toString("base64url") : null,
  };
};
const item = (envelope) => ({
  ledger_position: "1",
  envelope,
  verification_policy_version: "1",
  retention: { state: "retained", policy_version: "1", hold_custody_ids: [] },
});
let result,
  evidence_ids = null;
if (r.operation === "evidence.list") {
  const q = r.query;
  const some = visible.filter(
    (e) =>
      (q.source_ids === null || q.source_ids.includes(e.source_id)) &&
      (q.event_types === null || q.event_types.includes(e.event_type)) &&
      between(instant(e.ingest_time_utc), q.ingest_from_utc, q.ingest_until_utc),
  );
  if (q.source_ids?.some((s) => !source_ids.includes(s))) refuse("scope_outside_case", r);
  const { items, next_cursor } = page(some);
  result = { items: items.map(item), next_cursor };
  evidence_ids = items.map((e) => e.evidence_id).sort();
} else if (r.operation === "evidence.get") {
  const found = visible.find((e) => e.evidence_id === r.query.evidence_id);
  if (!found) refuse("not_found", r);
  result = { item: item(found) };
  evidence_ids = [found.evidence_id];
} else {
  const { items, next_cursor } = page(
    ledger().filter((e) => e.case_id === r.case_id || e.case_id === behaviour.mixes),
  );
  const entries = items.map((e, i) => ({
    custody_id: e.custody_id,
    ledger_position: String(i + 1),
    entry_hash: scopeDigest(e),
    recorded_at_utc: e.recorded_at_utc,
    action: "access",
    phase: e.phase,
    actor: { type: e.principal.type, id: e.principal.id, authentication: "attested_by_service" },
    access_id: e.access_id,
    attempt: e.attempt,
    operation: e.operation,
    decision_id: e.decision_id,
    approval_id: null,
    purpose: e.purpose,
    reason: null,
    outcome_code: e.outcome_code,
    evidence_count: e.evidence_ids?.length ?? null,
    evidence_ids: e.evidence_ids,
  }));
  result = { entries, next_cursor };
}
// Written down before the first byte leaves, and once more after the last one.
const custody_id = record("release_attempted", r, { evidence_ids });
const whole = answer(r, { custody_id, result, ...behaviour.instead });
if (behaviour.breaks === "half") print(whole.slice(0, whole.length / 2));
else if (behaviour.breaks === "twice") print(whole + whole);
else if (behaviour.breaks === "too_much")
  print(whole.trimEnd() + " ".repeat(4 * 1024 * 1024) + "\n");
else print(whole);
if (behaviour.breaks === "dies") process.kill(process.pid, "SIGKILL");
if (behaviour.breaks === "late") {
  record("release_failed", r, { outcome_code: "response_sent_after_deadline" });
  process.exit(1);
}
record("release_completed", r);
if (behaviour.breaks === "dies_after") process.kill(process.pid, "SIGKILL");
process.exit(behaviour.ends ?? 0);
