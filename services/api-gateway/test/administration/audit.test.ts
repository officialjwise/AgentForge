// The platform's own trail: who reads it, whether it is whole, and what leaves in an export. Changes to
// it are tried on copies.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { digest, type Checked } from "../../src/admin/audit";
import {
  examine,
  line,
  secretive,
  type Anchor,
  type Exported,
} from "../../src/admin/trail/document";
import { external, uuid } from "../../src/common/ids";
import { bureau, type Bureau, type Colleague } from "./staff";
const reason = "Requested by the external auditors";
const base = "/admin/v1/audit";
async function office(t: TestContext) {
  const f = await bureau();
  t.after(() => f.close());
  return {
    f,
    owner: await f.colleague(["platform_owner"], "Petra Owner"),
    guard: await f.colleague(["security_administrator"], "Selma Security"),
    auditor: await f.colleague(["platform_auditor"], "Pavel Auditor"),
    chief: await f.colleague(["super_administrator"], "Sam Super"),
    help: await f.colleague(["customer_support_agent"], "Sunny Support"),
  };
}
const entries = async (who: Colleague, query = "") =>
  (await who.as("GET", `${base}/entries${query}`)).json;
// An export of the last entries, decided by two people and downloaded.
async function exported(
  { f, owner, auditor }: { f: Bureau; owner: Colleague; auditor: Colleague },
  { count = 6, with_reasons = true } = {},
) {
  const last_sequence = await f.last(),
    first_sequence = Math.max(1, last_sequence - count + 1);
  const asked = await auditor.as("POST", base + "/exports", {
    body: { first_sequence, last_sequence, with_reasons, reason },
  });
  assert.equal(asked.json.outcome, "proposed", JSON.stringify(asked.json));
  const done = await owner.as("POST", `/admin/v1/approvals/${asked.json.approval_id}/approve`, {
    body: {},
  });
  assert.equal(done.json.state, "executed");
  const path = `${base}/exports/${asked.json.target.id}`;
  const file = await auditor.as("GET", path);
  assert.equal(file.status, 200, JSON.stringify(file.json));
  return { path, document: file.json as Exported, first_sequence, last_sequence };
}

test("those who oversee the platform read the whole trail, everybody else what they did", async (t) => {
  const { f, owner, guard, auditor, chief, help } = await office(t);
  await help.as("GET", "/admin/v1/me");
  const refused = await help.as("POST", "/admin/v1/configuration/approval.expiry/change", {
    body: { value: 5, reason },
    revision: 1,
  });
  assert.equal(refused.code, "auth.forbidden");
  await chief.as("GET", "/admin/v1/staff");
  for (const who of [owner, guard, auditor]) {
    const { data } = await entries(who, "?limit=100");
    assert.ok(new Set(data.map((e: any) => e.actor_id)).size > 1, who.name);
  }
  const own = (await entries(help, "?limit=100")).data;
  assert.deepEqual([...new Set(own.map((e: any) => e.actor_id))], [help.wire]);
  const denied = own.find((e: any) => e.outcome === "denied");
  assert.deepEqual(
    [denied.code, denied.actor_name, denied.role, denied.target_id],
    ["role_not_permitted", "Sunny Support", null, "approval.expiry"],
  );
  // One entry at a time follows the same rule, and so does a filter for somebody else.
  assert.equal((await help.as("GET", `${base}/entries/${denied.id}`)).json.id, denied.id);
  const [foreign] = (await entries(guard, `?actor_id=${chief.wire}`)).data;
  assert.equal(foreign.actor_name, "Sam Super");
  assert.equal((await help.as("GET", `${base}/entries/${foreign.id}`)).code, "resource.not_found");
  assert.deepEqual((await entries(help, `?actor_id=${chief.wire}`)).data, []);
  // Somebody without a role has nothing to read, not even that.
  const nobody = await f.colleague();
  assert.equal((await nobody.as("GET", base + "/entries")).code, "auth.forbidden");
});

test("the trail can be searched, page by page, and every entry can be checked", async (t) => {
  const { f, guard, help, auditor } = await office(t);
  // The entries carry the time of the database, whose clock is not exactly this one.
  const minute = 60000;
  const from = new Date(f.clock.now() - minute).toISOString();
  for (let i = 0; i < 5; i++) await help.as("GET", "/admin/v1/overview/nothing");
  for (let i = 0; i < 5; i++) await help.as("GET", "/admin/v1/users?q=nobody" + i);
  await help.as("GET", "/admin/v1/reviews");
  const seen: any[] = [];
  let cursor = "";
  do {
    const p = await entries(auditor, `?actor_id=${help.wire}&action=user&limit=2${cursor}`);
    seen.push(...p.data);
    cursor = p.page.has_more ? "&cursor=" + p.page.next_cursor : "";
  } while (cursor);
  assert.equal(seen.length, 5);
  assert.ok(seen.every((e) => e.action === "user.read" && e.outcome === "allowed"));
  const sequences = seen.map((e) => e.sequence);
  assert.deepEqual(
    sequences,
    [...sequences].sort((a, b) => b - a),
  );
  for (const { actor_name: _, entry_hash, ...e } of seen)
    assert.equal(digest(e as Checked), entry_hash);
  const refused = await entries(auditor, `?actor_id=${help.wire}&outcome=denied`);
  assert.deepEqual(
    refused.data.map((e: any) => e.action),
    ["review.read"],
  );
  const until = new Date(f.clock.now() + minute).toISOString();
  assert.equal(
    (await entries(guard, `?actor_id=${help.wire}&from=${from}&to=${until}`)).data.length,
    6,
  );
  assert.deepEqual((await entries(guard, `?actor_id=${help.wire}&to=${from}`)).data, []);
  const none = external("org", uuid());
  assert.deepEqual((await entries(guard, `?organization_id=${none}`)).data, []);
  const wrong = await guard.as("GET", `${base}/entries?from=2026-13-45T00:00:00Z`);
  assert.equal(wrong.json.errors[0].pointer, "/from");
});

test("the check finds a changed entry and the place from which the trail is no longer the same", async (t) => {
  const { f, guard, chief } = await office(t);
  for (let i = 0; i < 3; i++) await chief.as("GET", "/admin/v1/staff");
  const check = async (query = "") => (await guard.as("GET", `${base}/verification${query}`)).json;
  assert.equal((await chief.as("GET", base + "/verification")).code, "auth.forbidden");
  // From the beginning to the end, in parts.
  let at = await check("?limit=1000");
  while (!at.complete) {
    assert.equal(at.valid, true);
    at = await check(`?after=${at.last.sequence}&after_hash=${at.last.entry_hash}`);
  }
  assert.deepEqual(at.last, at.head);
  const known = at.head;
  const after = `?after=${known.sequence}&after_hash=`;
  assert.equal((await check(after + known.entry_hash)).valid, true);
  const other = await check(after + "sha256:" + "0".repeat(64));
  assert.deepEqual([other.valid, other.first_invalid_sequence], [false, known.sequence]);
  assert.equal(
    (await guard.as("GET", `${base}/verification?after=5`)).json.errors[0].pointer,
    "/after_hash",
  );
  // Whoever gets past every rule of the database still cannot make the digest fit.
  const change = async (outcome: string) => {
    const c = await f.root.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL session_replication_role=replica");
      await c.query("UPDATE platform.audit_events SET outcome=$2 WHERE seq=$1", [
        known.sequence - 1,
        outcome,
      ]);
      await c.query("COMMIT");
    } finally {
      c.release();
    }
  };
  const [{ outcome }] = (await f.beyond("SELECT outcome FROM platform.audit_events WHERE seq=$1", [
    known.sequence - 1,
  ])) as [{ outcome: string }];
  await change("denied" === outcome ? "allowed" : "denied");
  try {
    const start = (
      await f.beyond("SELECT seq,entry_hash FROM platform.audit_events WHERE seq=$1", [
        known.sequence - 3,
      ])
    )[0]!;
    const broken = await check(
      `?after=${start.seq}&after_hash=sha256:${start.entry_hash.toString("hex")}`,
    );
    assert.deepEqual(
      [broken.valid, broken.first_invalid_sequence, broken.checked, broken.complete],
      [false, known.sequence - 1, 1, false],
    );
    assert.ok(f.lines.some((l) => l.includes("security.platform_audit_chain_broken")));
  } finally {
    await change(outcome);
  }
  // Nobody can do that through the database roles of the platform.
  for (const statement of [
    "UPDATE platform.audit_events SET outcome='denied'",
    "DELETE FROM platform.audit_events",
    "TRUNCATE platform.audit_events",
  ])
    await assert.rejects(f.db.query(statement), { code: "42501" }, statement);
  await assert.rejects(f.root.query("DELETE FROM platform.audit_events"), { code: "AF003" });
});

test("an export takes a second person, a recent factor and lasts for a day", async (t) => {
  const all = await office(t);
  const { f, owner, guard, auditor, chief } = all;
  // The auditor asks and never decides, not even together with somebody else.
  const { path, document, first_sequence, last_sequence } = await exported(all);
  assert.deepEqual(
    [document.first_sequence, document.last_sequence, document.entries.length],
    [first_sequence, last_sequence, 6],
  );
  assert.deepEqual(examine(document).findings, []);
  const twice = await owner.as("POST", base + "/exports", {
    body: { first_sequence, last_sequence, with_reasons: true, reason },
  });
  assert.equal(twice.code, "auth.forbidden", "An owner decides and does not ask");
  for (const who of [owner, guard]) assert.equal((await who.as("GET", path)).status, 200);
  assert.equal((await chief.as("GET", path)).code, "auth.forbidden");
  const stale = auditor.session({ mfaAt: f.clock.seconds - 301 });
  assert.equal((await stale("GET", path)).code, "auth.step_up_required");
  assert.equal((await stale("GET", base + "/exports")).status, 200, "The list says nothing secret");
  const mine = (await f.trail()).filter((e) => e.target_id === path.split("/").at(-1));
  assert.deepEqual(
    mine.map((e) => [e.outcome, e.role]),
    [
      ["proposed", "platform_auditor"],
      ["approved", "platform_owner"],
      ["allowed", "platform_auditor"],
      ["allowed", "platform_owner"],
      ["allowed", "security_administrator"],
      ["denied", null],
      ["denied", "platform_auditor"],
    ],
  );
  f.clock.pass(86400);
  const late = await auditor.as("GET", path);
  assert.deepEqual([late.code, late.json.reason], ["approval.invalid", "grant_expired"]);
  const listed = (await auditor.as("GET", base + "/exports")).json.data;
  assert.equal(listed.find((x: any) => path.endsWith(x.id)).available, false);
  for (const [first, last] of [
    [5, 4],
    [1, 10001],
    [1, (await f.last()) + 1000],
  ]) {
    const r = await auditor.as("POST", base + "/exports", {
      body: { first_sequence: first, last_sequence: last, with_reasons: false, reason },
    });
    assert.equal(r.json.errors[0].pointer, "/last_sequence", `${first} to ${last}`);
  }
});

test("an export holds what was asked for and never a secret", async (t) => {
  const all = await office(t);
  const { f, guard } = all;
  // Somebody pastes what does not belong into a reason. The trail keeps it, because it is the record
  // of what was said, and the export leaves it out. All of this is synthetic. What the secret scan of
  // this repository looks for is put together here, so the scan finds a key only when there is one.
  const planted = [
    "Customer sent this: " +
      ["eyJhbGciOiJFUzI1NiJ9", "eyJzdWIiOiIxMjM0In0", "c2lnbmF0dXJl"].join("."),
    "Password: correct-horse-battery",
    ["-----BEGIN", "PRIVATE", "KEY-----", "MIGHAgEAMBMGByqGSM49AgEG"].join(" "),
    "Use Bearer abcdefghijklmnop1234 for the call",
    "ghp" + "_abcdefghijklmnopqrstuvwxyz012345 was in the ticket",
    "Key AKIA" + "IOSFODNN7EXAMPLE was found in a log",
    "The ticket afs_J8d2kfPq93kdfLsm29dkf was shown",
  ];
  let revision = 1;
  for (const text of planted) {
    const r = await guard.as("POST", "/admin/v1/configuration/support.ticket.lifetime/change", {
      body: { value: 15 - revision, reason: text },
      revision: revision++,
    });
    assert.equal(r.json.outcome, "executed", JSON.stringify(r.json));
  }
  await f.reset();
  const { document } = await exported(all, { count: planted.length + 1 });
  assert.equal(document.withheld.length, planted.length);
  const text = JSON.stringify(document);
  for (const secret of ["eyJ", "correct-horse", "BEGIN PRIVATE", "abcdefghijkl", "AKIA", "afs_"])
    assert.ok(!text.includes(secret), secret);
  assert.deepEqual(examine(document).findings, [], "It can be checked all the same");
  const shown = document.entries.filter((e) => !document.withheld.includes(e.sequence));
  assert.ok(shown.length > 0 && shown.every((e) => "details" in e && !("details_digest" in e)));
  // Without reasons there is not one of them, nor any detail.
  const plain = (await exported(all, { with_reasons: false })).document;
  assert.ok(plain.entries.every((e) => !("reason" in e) && !("details" in e)));
  assert.deepEqual([plain.withheld, examine(plain).findings], [[], []]);
  for (const harmless of [
    "Agreed in the weekly review of access",
    "sha256:" + "a".repeat(64),
    external("apr", uuid()),
    "See https://example.com/tickets/4711 and call back",
    "The token expired, so the customer asked again",
  ])
    assert.equal(secretive([harmless]), false, harmless);
});

test("a copy that was changed, cut or made up is noticed without the platform", async (t) => {
  const all = await office(t);
  const { chief } = all;
  for (let i = 0; i < 4; i++) await chief.as("GET", "/admin/v1/staff");
  const { document, last_sequence: last } = await exported(all, { count: 5 });
  const anchors: Anchor[] = document.entries.map((e) => ({
    sequence: e.sequence,
    entry_hash: e.entry_hash,
    anchored_at: e.occurred_at,
  }));
  const outside = (list: readonly Anchor[]) => {
    const lines: string[] = [];
    for (const a of list) lines.push(line(a, lines.at(-1) ?? null));
    return lines.join("\n") + "\n";
  };
  const file = outside(anchors);
  assert.deepEqual(examine(document, file), {
    entries: 5,
    first: last - 4,
    last,
    anchors: 5,
    findings: [],
  });
  // The same document as something that can be changed.
  type Copy = Omit<{ -readonly [K in keyof Exported]: Exported[K] }, "entries"> & {
    entries: Record<string, any>[];
  };
  const found = (change: (d: Copy) => void, anchorFile?: string) => {
    const copy = structuredClone(document) as unknown as Copy;
    change(copy);
    return examine(copy, anchorFile).findings.map((f) => f.sequence);
  };
  assert.deepEqual(
    found((d) => (d.entries[2]!.outcome = "denied")),
    [last - 2],
  );
  assert.deepEqual(
    found((d) => (d.entries[2]!.reason = "Something else")),
    [last - 2],
  );
  assert.deepEqual(
    found((d) => (d.entries[2]!.details = { kind: "x" })),
    [last - 2],
  );
  assert.deepEqual(found((d) => void d.entries.splice(2, 1))[0], last - 2);
  assert.deepEqual(found((d) => void d.entries.reverse())[0], last - 4);
  // Cut at the end: the document says how far it goes. Whoever changes that as well is found out by
  // the anchors only.
  assert.equal(found((d) => void d.entries.pop()).length, 1);
  // Everything made up anew, each digest computed again. Only what was written outside knows better.
  const rewrite = (d: Copy) => {
    let before = d.preceding_hash;
    for (const e of d.entries) {
      if (e.sequence === last - 2) e.outcome = "denied";
      e.previous_hash = before;
      const { entry_hash: _, ...rest } = e;
      before = e.entry_hash = digest(rest as unknown as Checked);
    }
    d.anchors = [];
  };
  assert.deepEqual(found(rewrite), [], "Nothing inside the document shows it");
  assert.deepEqual(found(rewrite, file), [last - 2, last - 1, last]);
  // The file outside is a chain as well.
  const lines = file.trim().split("\n");
  for (const [name, changed] of [
    ["a line removed", [...lines.slice(0, 2), ...lines.slice(3)]],
    // One digest in 16 begins with a zero already. It gets another digit, whichever stands there.
    [
      "a line changed",
      lines.map((l, i) =>
        i === 1 ? l.replace(/"sha256:(.)/, (_, d) => `"sha256:${d === "0" ? 1 : 0}`) : l,
      ),
    ],
    ["no JSON", [...lines, "{"]],
    ["nothing about these entries", []],
  ] as const)
    assert.ok(examine(document, changed.join("\n")).findings.length, name);
  assert.equal(examine({}).findings.length, 1);
  assert.equal(examine({ ...document, extra: 1 }).findings.length, 1, "Nothing else can be in it");

  // The command that does it for somebody without the platform.
  const home = mkdtempSync(join(tmpdir(), "agentforge-audit-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(join(home, "export.json"), JSON.stringify(document));
  writeFileSync(join(home, "anchors.jsonl"), file);
  const changed = structuredClone(document) as unknown as Copy;
  changed.entries[1]!.action = "nothing.special";
  writeFileSync(join(home, "changed.json"), JSON.stringify(changed));
  const run = (...args: string[]) => {
    const command = join(__dirname, "../../src/admin/verify.main.js");
    const r = spawnSync(process.execPath, [command, ...args], {
      env: { INIT_CWD: home, PATH: process.env.PATH },
      encoding: "utf8",
    });
    assert.equal(r.stderr, "");
    return [r.status, r.stdout] as const;
  };
  const good = run("export.json", "--anchors", "anchors.jsonl");
  assert.equal(good[0], 0, good[1]);
  assert.match(good[1], /^WHOLE: entries \d+ to \d+, 5 in all, 5 anchors agree\n$/);
  assert.match(run("export.json")[1], /cannot tell whether the trail was rewritten/);
  const bad = run("changed.json", "--anchors", "anchors.jsonl");
  assert.deepEqual([bad[0], bad[1].includes(`Entry ${last - 3}: `)], [1, true]);
  assert.equal(run("missing.json")[0], 2);
  assert.equal(run()[0], 2);
});

test("a finding stays open until somebody has looked into it", async (t) => {
  const { f, guard, chief, auditor } = await office(t);
  const id = uuid(),
    wire = external("fnd", id);
  await f.beyond(
    `INSERT INTO platform.findings (id,kind,target,found_at,details)
 VALUES ($1,'factor_unknown',$2,now(),'{"label":"A key nobody asked for"}')`,
    [id, chief.wire],
  );
  const open = async () =>
    (await auditor.as("GET", base + "/findings?state=open")).json.data.map((x: any) => x.id);
  assert.ok((await open()).includes(wire));
  const close = (who: Colleague) =>
    who.as("POST", `${base}/findings/${wire}/close`, {
      body: { note: "It was theirs, asked them" },
    });
  assert.equal((await close(auditor)).code, "auth.forbidden");
  const done = await close(guard);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.ok(done.json.closed_at);
  assert.ok(!(await open()).includes(wire));
  assert.equal((await close(guard)).json.reason, "already_done");
  const last = (await f.trail()).filter((e) => e.target_id === wire);
  assert.deepEqual(
    last.map((e) => [e.action, e.outcome]),
    [
      ["review.complete", "denied"],
      ["review.complete", "allowed"],
    ],
  );
});

test("nobody closes what was found about themselves", async (t) => {
  const { f, guard } = await office(t);
  const other = await f.colleague(["security_administrator"], "Simon Security");
  const note = "It is mine, I know about it";
  const from = await f.last();
  // Once they are the target, and once they stand in the details.
  for (const [target, details] of [
    [guard.wire, { kind: "passkey" }],
    [external("atr"), { kind: "passkey", staff_id: guard.wire }],
  ] as const) {
    const id = uuid(),
      wire = external("fnd", id);
    await f.beyond(
      `INSERT INTO platform.findings (id,kind,target,found_at,details)
 VALUES ($1,'factor_unknown',$2,now(),$3)`,
      [id, target, details],
    );
    const close = (who: Colleague) =>
      who.as("POST", `${base}/findings/${wire}/close`, { body: { note } });
    const own = await close(guard);
    assert.deepEqual([own.code, own.json.reason], ["policy.separation_of_duties", "own_action"]);
    const [still] = await f.beyond("SELECT resolved_at FROM platform.findings WHERE id=$1", [id]);
    assert.equal(still!.resolved_at, null);
    assert.equal((await close(other)).status, 200);
    const said = (await f.trail(from)).filter((e) => e.target_id === wire);
    assert.deepEqual(
      said.map((e) => [e.actor_id, e.action, e.outcome, e.code, e.reason]),
      [
        [guard.wire, "review.complete", "denied", "own_action", note],
        [other.wire, "review.complete", "allowed", null, note],
      ],
    );
  }
});
