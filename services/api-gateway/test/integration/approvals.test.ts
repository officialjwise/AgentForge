// Asking for a step through the customer API, agreeing to it there, and what the program that waits is told.
// The policy process and the API are two processes with one database, as they are when they run.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import type { PoolClient } from "pg";
import type { Question } from "@agentforge/contracts/policy/v1";
import { asking, prepare, actions } from "@agentforge/policy-engine";
import { external, internal, uuid } from "../../src/common/ids";
import { forget } from "../../src/outbox/housekeeping";
import { endProgram } from "../../src/policy/owner.main";
import { holdAttempt } from "../../src/policy/requests";
import { launch } from "./relay-process";
import { again, early, now, requests, why, type Request } from "./requests";
import { meanwhile, waitFor, type Answer, type Person } from "./setup";
import { steps, text, thing, type Change, type Scene } from "./steps";
import { quiet } from "../fixtures";

test("somebody asks for a step and somebody else agrees", async (t) => {
  const records = { writable: true };
  const s = await steps({ evidence: { writable: async () => records.writable } });
  t.after(() => s.close());
  const { f } = s;
  const { run, ask, request, vote, contents, state } = requests(s);
  // Waits until the API or the policy process stops at a lock of this connection, with this statement if one is
  // named, and says which session it is. Another test file that ends can wait there as well (plans.ts). It does so
  // as the administrator, and does not count.
  const stops = async (by: number, user: "af_app" | "af_policy", statement = "", max = 5000) => {
    let pid: number | undefined;
    await waitFor(async () => {
      const sql = `SELECT pid FROM pg_stat_activity
 WHERE usename=$2 AND starts_with(query,$3) AND $1=ANY(pg_blocking_pids(pid))`;
      pid = (await run(sql, [by, user, statement]))[0]?.pid;
      return pid !== undefined;
    }, max);
    return pid!;
  };
  const voting = "INSERT INTO policy.votes ";
  const pidOf = async (held: PoolClient) =>
    (await held.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
  // Nobody can write a vote until this transaction is over. Every test file locks all tables for a moment when it
  // ends (plans.ts), and two files run at a time. So this connection takes their turn first, for as long as it is
  // open. Whoever calls this does it before a request whose time counts.
  const undisturbed = async (held: PoolClient) => {
    await held.query("SET statement_timeout=0");
    await held.query("SELECT pg_advisory_lock(hashtext('explain'))");
    return pidOf(held);
  };
  const noVotes = "BEGIN; LOCK TABLE policy.votes IN SHARE MODE";
  // Until the time of this request is over, or almost, by the clock of the database.
  const passed = (r: Request, sooner = 0) =>
    waitFor(async () => {
      const sql = "SELECT clock_timestamp()>$1::timestamptz+$2*interval '1 millisecond' AS over";
      return (await run(sql, [r.expires_at, 2 - sooner]))[0]!.over;
    }, 10_000);

  await t.test("from asking to an agreement, and everything is on record", async () => {
    const place = await s.scene(),
      maintainer = await place.member("project_maintainer", "Efua Owusu");
    const secretive = "do not repeat " + uuid();
    const r = await request(place, {
      content: { command: { argv: ["make", "deploy"], env: { NOTE: secretive } } },
    });
    const seen = await place.as(maintainer)("GET", r.url);
    assert.equal(seen.status, 200, JSON.stringify(seen.json));
    const { json } = seen;
    assert.deepEqual(
      [json.id, json.status, json.action, json.content_status, json.run_id, json.attempt_id],
      [r.id, "open", "run.create", "available", r.q.run_id, r.q.attempt_id],
    );
    assert.deepEqual(json.asked_by, [{ user_id: place.person.wire, name: "Kofi Boateng" }]);
    assert.deepEqual(json.content, r.q.content);
    assert.equal(json.call.action, "run.create");
    assert.ok(json.reasons.length > 0 && json.reasons[0].reason);
    assert.deepEqual(json.votes, []);
    assert.deepEqual(json.you_can, ["agree", "refuse"]);
    assert.deepEqual((await place.as(place.person)("GET", r.url)).json.you_can, ["withdraw"]);
    // It ends with the record that the person asked, although the rule would give it an hour.
    const [record] = await run("SELECT expires_at FROM policy.asked WHERE id=$1", [
      internal("ask", r.q.asked_id!),
    ]);
    assert.equal(Date.parse(json.expires_at), Math.floor(record!.expires_at.getTime()));
    assert.equal(await s.look(r.q, r.id), "open");
    assert.equal(await s.told(now(r.q)), "approval_open");

    const key = "vote-" + uuid();
    const body = { request_hash: r.hash };
    const agreed = await place.as(maintainer)("POST", r.url + "/agree", { body, key });
    assert.equal(agreed.status, 200, JSON.stringify(agreed.json));
    assert.deepEqual(agreed.json, {
      id: r.id,
      status: "agreed",
      action: "run.create",
      project_id: r.q.project_id,
      asked_by: [{ user_id: place.person.wire, name: "Kofi Boateng" }],
      expires_at: json.expires_at,
    });
    // The same vote sent again is the same vote. What is kept for that does not hold the content.
    const repeated = await place.as(maintainer)("POST", r.url + "/agree", { body, key });
    assert.deepEqual([repeated.status, repeated.json], [200, agreed.json]);
    const kept = await run("SELECT to_jsonb(k)::text AS row FROM control.idempotency_keys k");
    assert.ok(kept.some(({ row }) => row.includes(r.id)));
    assert.ok(!kept.some(({ row }) => row.includes(secretive)));
    assert.equal(await s.look(r.q, r.id), "agreed");
    // The same question gives the same request, and an agreement alone is no permission yet.
    const answer = await s.send(again(r.q));
    assert.equal(answer.outcome === "needs_approval" && answer.approval?.approval_id, r.id);
    assert.equal(answer.outcome === "needs_approval" && answer.approval?.state, "agreed");
    assert.equal(await s.told(now(r.q)), "approval_missing");
    assert.deepEqual(
      await run("SELECT id FROM policy.permissions WHERE tenant_id=$1", [place.org.tenant]),
      [],
    );

    const trail = await f.trail(place.org);
    const of = (action: string) => trail.filter((e) => e.action === action);
    assert.equal(of("step.asked").length, 1);
    assert.equal(of("step.asked")[0]!.actor_id, place.person.wire);
    assert.equal(of("step.asked")[0]!.details.asked_id, r.q.asked_id);
    assert.equal(of("approval.read").length, 3);
    // Each says what it was about, and not only that somebody read something.
    for (const e of of("approval.read"))
      assert.deepEqual([e.target, e.details.request_hash], [r.id, r.hash]);
    const [line] = of("approval.agreed");
    assert.deepEqual(
      [line!.actor_id, line!.target, line!.details.request_hash, line!.details.status],
      [maintainer.wire, r.id, r.hash, "agreed"],
    );
    // Neither the trail nor a log line has the content.
    for (const line of [...trail.map((e) => JSON.stringify(e)), ...s.lines, ...f.lines])
      assert.ok(!line.includes(secretive));
    // In the table it is sealed.
    const [{ sealed }] = (await run("SELECT sealed FROM policy.shown WHERE approval_id=$1", [
      internal("apr", r.id),
    ])) as [{ sealed: Buffer }];
    assert.ok(!sealed.includes(secretive));
    // Whoever has agreed can still refuse, and is not offered to agree once more.
    const later = (await place.as(maintainer)("GET", r.url)).json;
    assert.deepEqual([later.votes.length, later.you_can], [1, ["refuse"]]);
  });

  await t.test("the list can be asked for one state", async () => {
    const place = await s.scene(),
      maintainer = await place.member("project_maintainer");
    const [refused, open] = [await request(place), await request(place)];
    assert.equal((await vote(place, maintainer, refused, "refuse")).status, 200);
    const listed = async (query: string) => {
      const { status, json } = await place.as(maintainer)(
        "GET",
        place.org.url + "/approvals" + query,
      );
      assert.equal(status, 200, JSON.stringify(json));
      return json.data.map((a: { id: string }) => a.id);
    };
    assert.deepEqual(await listed(""), [refused.id, open.id]);
    assert.deepEqual(await listed("?status=refused"), [refused.id]);
    assert.deepEqual(await listed("?status=open"), [open.id]);
    assert.deepEqual(await listed("?status=agreed"), []);
  });

  await t.test("the record says exactly what the program will ask", async (t) => {
    const place = await s.scene();
    const all: Readonly<Record<string, Change>> = {
      "run.create": {},
      "run.resume": { action: "run.resume" },
      "run.settle": { action: "run.settle", principal_id: place.owner.wire },
      "workspace.create": { action: "workspace.create" },
      "folder.open": { action: "folder.open", principal_id: place.owner.wire },
    };
    for (const [action, change] of Object.entries(all))
      await t.test(action, async () => {
        const q = place.question(change),
          who = q.principal_id === place.owner.wire ? place.owner : place.person,
          { content = { command: { argv: ["make", "test"] } } } = q;
        const asked = await place.wants({ ...q, content } as Question, "development");
        assert.equal(asked.status, 200, JSON.stringify(asked.json));
        const call = prepare({
          action: q.action,
          request_hash: q.request_hash,
          ...(q.starts ? { starts: q.starts } : {}),
          ...(q.previous_attempt_id ? { previous_attempt_id: q.previous_attempt_id } : {}),
          tenant: { id: q.tenant_id, state: "active", kind: "managed" },
          project_id: q.project_id,
          subject: { type: "user", principal_id: who.wire },
          mode: actions[q.action].mode!,
          resources: [{ ...q.resource, tenant_id: q.tenant_id }],
          environment:
            q.project_id === null
              ? "none"
              : { class: "development", id: external("env", place.environments.development) },
          run: q.run_id ? { run_id: q.run_id, attempt_id: q.attempt_id! } : null,
          budget: "not_tracked",
        });
        assert.ok(!("refused" in call));
        assert.equal(asked.json.asked_hash, asking(call).hash);
        // And the program gets its permission with it.
        await s.permitted({ ...q, asked_id: asked.json.id } as Question);
      });
  });

  await t.test("asking says no before it writes anything", async (t) => {
    const other = await s.scene();
    const no: Readonly<Record<string, readonly [string, (p: Scene) => Promise<Answer> | Answer]>> =
      {
        "a content that is not the one of the hash": [
          "request.validation_failed",
          (p) => p.wants(p.question({ ...early, request_hash: "sha256:" + "1".repeat(64) })),
        ],
        "a run that begins and has a name already": [
          "request.validation_failed",
          async (p) => {
            const q = p.question(early);
            return p.as(p.person)(
              "POST",
              p.org.url + "/projects/" + q.project_id + "/asked-steps",
              {
                body: {
                  action: q.action,
                  resource: q.resource,
                  request_hash: q.request_hash,
                  content: q.content,
                  environment_id: null,
                  starts: "program",
                  attempt_id: q.attempt_id,
                },
              },
            );
          },
        ],
        "a content with more values than the API reads": [
          "request.validation_failed",
          (p) => p.wants(p.question({ ...early, content: long(600) })),
        ],
        "an environment of another project": [
          "resource.not_found",
          async (p) => {
            const [project, environment] = [uuid(), uuid()];
            await f.beyond(
              `INSERT INTO control.projects (id,tenant_id,organization_id,slug,name,created_by)
 VALUES ($1,$2,$3,$4,'Harbour',$5)`,
              [project, p.org.tenant, p.org.uuid, "p-" + project, p.owner.id],
            );
            await f.beyond(
              `INSERT INTO control.project_environments (id,tenant_id,project_id,name,class)
 VALUES ($1,$2,$3,'development','development')`,
              [environment, p.org.tenant, project],
            );
            return p.as(p.person)(
              "POST",
              p.org.url + "/projects/" + external("prj", p.project) + "/asked-steps",
              {
                body: {
                  ...pick(p.question(early)),
                  environment_id: external("env", environment),
                },
              },
            );
          },
        ],
        "an environment of another organization": [
          "resource.not_found",
          (p) =>
            p.as(p.person)(
              "POST",
              p.org.url + "/projects/" + external("prj", p.project) + "/asked-steps",
              {
                body: {
                  ...pick(p.question(early)),
                  environment_id: external("env", other.environments.staging),
                },
              },
            ),
        ],
        "a project of another organization": [
          "resource.not_found",
          (p) => p.wants(p.question({ ...early, project_id: external("prj", other.project) })),
        ],
        "an archived project": [
          "archived",
          async (p) => {
            await f.beyond("UPDATE control.projects SET status='archived' WHERE id=$1", [
              p.project,
            ]);
            return p.wants(p.question(early));
          },
        ],
        "settling without the role for it": [
          "auth.forbidden",
          (p) =>
            p.wants(p.question({ ...early, action: "run.settle", content: { result: "unknown" } })),
        ],
        "settling with an old second factor": [
          "auth.step_up_required",
          (p) =>
            p.wants(
              p.question({
                ...early,
                action: "run.settle",
                principal_id: p.owner.wire,
                content: { result: "unknown" },
              }),
              "staging",
              p.owner,
              { mfaAt: 1 },
            ),
        ],
        "a folder without the role for it": [
          "auth.forbidden",
          (p) => p.wants(p.question({ ...early, action: "folder.open" })),
        ],
        "only looking on in the project": [
          "auth.forbidden",
          async (p) => {
            const viewer = await p.member("project_viewer");
            return p.wants(p.question({ ...early, principal_id: viewer.wire }), "staging", viewer);
          },
        ],
        "somebody who is not in the organization": [
          "resource.not_found",
          (p) =>
            p.wants(
              p.question({ ...early, principal_id: other.person.wire }),
              "staging",
              other.person,
            ),
        ],
        "a session that has ended": [
          "auth.session_revoked",
          async (p) => {
            return p.wants(p.question(early), "staging", p.person, {
              via: "cookie",
              webSession: uuid(),
              csrf: "x",
            });
          },
        ],
      };
    for (const [what, [code, work]] of Object.entries(no))
      await t.test(what, async () => {
        const place = await s.scene();
        assert.equal(why(await work(place)), code);
        assert.deepEqual(
          await run("SELECT id FROM policy.asked WHERE tenant_id=$1", [place.org.tenant]),
          [],
        );
        assert.deepEqual(
          (await f.trail(place.org)).filter((e) => e.action === "step.asked"),
          [],
        );
      });
  });

  await t.test("a long command can be asked for as well", async () => {
    const place = await s.scene(),
      asked = await place.wants(place.question({ ...early, content: long(200) }));
    assert.equal(asked.status, 200, JSON.stringify(asked.json));
  });

  await t.test("what a run in an archived project left behind can still be settled", async () => {
    const place = await s.scene(),
      { owner } = place;
    await f.beyond("UPDATE control.projects SET status='archived' WHERE id=$1", [place.project]);
    const q = place.question({ action: "run.settle", principal_id: owner.wire });
    const content = { command: { argv: ["make", "test"] } };
    const asked = await place.wants({ ...q, content } as Question, "development", owner);
    assert.equal(asked.status, 200, JSON.stringify(asked.json));
    await s.permitted({ ...q, asked_id: asked.json.id } as Question);
  });

  await t.test("a record ends with the browser session in which somebody asked", async () => {
    const place = await s.scene(),
      { person } = place,
      webSession = uuid();
    await f.beyond(
      `INSERT INTO control.web_sessions
 (id,token_hash,session_id,user_id,access_expires_at,auth_time,idle_seconds,expires_at)
 VALUES ($1,$2,$3,$4,now()+interval '5 minutes',now(),900,now()+interval '100 seconds')`,
      [webSession, randomBytes(32), place.sessions.get(person.id), person.id],
    );
    const inBrowser = { via: "cookie", webSession, csrf: "x" } as const;
    const lasts = async (changes?: typeof inBrowser) => {
      const { status, json } = await place.wants(place.question(early), "staging", person, changes);
      assert.equal(status, 200, JSON.stringify(json));
      return Math.round((Date.parse(json.expires_at) - Date.parse(json.asked_at)) / 1000);
    };
    // A program with the person's token has no browser session, and gets the whole five minutes.
    assert.equal(await lasts(), 300);
    assert.ok(Math.abs((await lasts(inBrowser)) - 100) <= 2);
    // Nobody has used it for a while: then it ends even sooner.
    const idle = `UPDATE control.web_sessions SET idle_seconds=60,
 last_used_at=now()-$2*interval '1 second' WHERE id=$1`;
    await f.beyond(idle, [webSession, 30]);
    assert.ok(Math.abs((await lasts(inBrowser)) - 30) <= 2);
    await f.beyond(idle, [webSession, 60]);
    const late = await place.wants(place.question(early), "staging", person, inBrowser);
    assert.equal(why(late), "auth.session_revoked");
    // One that was ended, and one of somebody else.
    await f.beyond(
      `UPDATE control.web_sessions SET last_used_at=now(),ended_at=now(),end_reason='signed_out',
 tokens=NULL WHERE id=$1`,
      [webSession],
    );
    const ended = await place.wants(place.question(early), "staging", person, inBrowser);
    assert.equal(why(ended), "auth.session_revoked");
    const theirs = uuid();
    await f.beyond(
      `INSERT INTO control.web_sessions
 (id,token_hash,session_id,user_id,access_expires_at,auth_time,idle_seconds,expires_at)
 VALUES ($1,$2,$3,$4,now()+interval '5 minutes',now(),900,now()+interval '100 seconds')`,
      [theirs, randomBytes(32), place.sessions.get(place.owner.id), place.owner.id],
    );
    const borrowed = { ...inBrowser, webSession: theirs };
    const other = await place.wants(place.question(early), "staging", person, borrowed);
    assert.equal(why(other), "auth.session_revoked");
  });

  await t.test("the record says whether they had just used their second factor", async () => {
    const place = await s.scene();
    for (const [changes, fresh] of [
      [{}, true],
      [{ mfaAt: 1 }, false],
      [{ mfaAt: undefined }, false],
    ] as const) {
      const q = place.question(early),
        { json } = await place.wants(q, "staging", place.person, changes);
      assert.equal(json.mfa_fresh, fresh, JSON.stringify(json));
      const [kept] = await run("SELECT mfa_fresh FROM policy.asked WHERE id=$1", [
        internal("ask", json.id),
      ]);
      assert.equal(kept!.mfa_fresh, fresh);
    }
  });

  await t.test("nobody keeps more than a hundred records open", async () => {
    const place = await s.scene();
    await f.beyond(
      `INSERT INTO policy.asked
 (id,tenant_id,user_id,session_id,session_ref,mfa_fresh,asked_hash,expires_at)
 SELECT gen_random_uuid(),$1,$2,$3,$4,true,'sha256:'||repeat('0',64),now()+interval '2 minutes'
 FROM generate_series(1,99)`,
      [
        place.org.tenant,
        place.person.id,
        place.sessions.get(place.person.id),
        place.person.principal.sessionRef,
      ],
    );
    // What is over or used up does not count.
    for (const [ended, used] of [
      ["now()-interval '1 minute'", "NULL"],
      ["now()+interval '2 minutes'", "now()"],
    ])
      await f.beyond(
        `INSERT INTO policy.asked
 (id,tenant_id,user_id,session_id,session_ref,mfa_fresh,asked_hash,asked_at,expires_at,taken_by,used_at)
 SELECT gen_random_uuid(),tenant_id,user_id,session_id,session_ref,true,asked_hash,
  now()-interval '2 minutes',${ended},'att_'||repeat('0',26),${used}
 FROM policy.asked WHERE tenant_id=$1 AND used_at IS NULL LIMIT 50`,
        [place.org.tenant],
      );
    assert.equal((await place.wants(place.question(early))).status, 200);
    assert.equal(why(await place.wants(place.question(early))), "quota.exceeded");
    // Somebody else has their own hundred.
    const { owner } = place;
    const q = place.question({ ...early, principal_id: owner.wire });
    assert.equal((await place.wants(q, "staging", owner)).status, 200);
  });

  await t.test(
    "a request is there for whoever asked and whoever can agree, and for nobody else",
    async () => {
      const place = await s.scene(),
        other = await s.scene();
      const elsewhere = uuid();
      await f.beyond(
        `INSERT INTO control.projects (id,tenant_id,organization_id,slug,name,created_by)
 VALUES ($1,$2,$3,$4,'Another',$5)`,
        [elsewhere, place.org.tenant, place.org.uuid, "p-" + elsewhere, place.owner.id],
      );
      const people: Record<string, Person> = {
        asker: place.person,
        org_owner: place.owner,
        stranger: other.owner,
      };
      for (const role of ["org_admin", "security_admin", "billing_admin", "auditor", "member"])
        people[role] = await place.member(role);
      for (const role of [
        "project_admin",
        "project_maintainer",
        "project_developer",
        "project_viewer",
      ])
        people[role] = await place.member(role);
      // The same role in another project of the organization.
      const next = (people["project_admin elsewhere"] = await place.member("member"));
      await f.beyond(
        `INSERT INTO control.role_grants
 (id,tenant_id,organization_id,principal_id,role,scope_type,scope_id,granted_by,revision)
 VALUES ($1,$2,$3,$4,'project_admin','project',$5,$6,1)`,
        [uuid(), place.org.tenant, place.org.uuid, next.id, elsewhere, place.owner.id],
      );
      const r = await request(place);
      const missing = place.org.url + "/approvals/" + external("apr");
      const can = ["org_owner", "org_admin", "project_admin", "project_maintainer"];
      for (const [who, person] of Object.entries(people)) {
        const party = who === "asker" || can.includes(who),
          as = place.as(person);
        const got = await as("GET", r.url);
        assert.equal(got.status, party ? 200 : 404, who);
        if (!party) {
          const { correlation_id: _, ...same } = got.json,
            { correlation_id: __, ...none } = (await as("GET", missing)).json;
          assert.deepEqual(same, none, who);
        }
        const listed = await as("GET", place.org.url + "/approvals");
        if (who === "stranger") assert.equal(listed.status, 404);
        else {
          assert.equal(listed.status, 200, who + JSON.stringify(listed.json));
          assert.deepEqual(
            listed.json.data.map((i: { id: string }) => i.id),
            party ? [r.id] : [],
            who,
          );
          // A list leaves no line in the trail, so it says nothing about what the step is.
          for (const item of listed.json.data)
            assert.deepEqual(Object.keys(item).sort(), [
              "action",
              "asked_by",
              "expires_at",
              "id",
              "project_id",
              "status",
            ]);
        }
        if (party) continue;
        for (const choice of ["agree", "refuse", "withdraw"] as const)
          assert.equal((await vote(place, person, r, choice)).status, 404, who + " " + choice);
      }
      // Nor is it there under the address of another organization, for somebody who could agree to its requests.
      const theirs = other.org.url + "/approvals",
        there = { ...r, url: theirs + "/" + r.id },
        stranger = other.as(other.owner);
      assert.deepEqual((await stranger("GET", theirs)).json.data, []);
      assert.equal((await stranger("GET", there.url)).status, 404);
      for (const choice of ["agree", "refuse", "withdraw"] as const)
        assert.equal((await vote(other, other.owner, there, choice)).status, 404, choice);
      assert.deepEqual(
        await run("SELECT id FROM policy.votes WHERE tenant_id=$1", [place.org.tenant]),
        [],
      );
      // A program and an agent are no persons, also if somebody gives them the roles.
      const answers = [];
      for (const type of ["service", "agent"]) {
        const as = place.as(people.project_admin!, { type: type as "service" });
        for (const choice of ["agree", "refuse", "withdraw"])
          answers.push(
            (
              await as("POST", r.url + "/" + choice, {
                body: { request_hash: r.hash, ...(choice === "refuse" ? { reason: "No." } : {}) },
              })
            ).status,
          );
      }
      assert.ok(
        answers.every((status) => status === 403 || status === 404),
        answers.join(),
      );
      assert.deepEqual(
        await run("SELECT id FROM policy.votes WHERE tenant_id=$1", [place.org.tenant]),
        [],
      );
    },
  );

  await t.test("whoever asked cannot agree, whatever else they are", async () => {
    const place = await s.scene(),
      { owner } = place;
    const r = await request(place, {}, "staging", owner);
    for (const choice of ["agree", "refuse"] as const)
      assert.equal(why(await vote(place, owner, r, choice)), "policy.separation_of_duties");
    // Somebody who could agree and did not ask knows of the request, and still cannot take it back.
    const maintainer = await place.member("project_maintainer");
    const taken = await vote(place, maintainer, r, "withdraw");
    assert.deepEqual([taken.status, taken.code], [403, "auth.forbidden"]);
    assert.equal(await s.look(r.q, r.id), "open");
    assert.equal((await vote(place, owner, r, "withdraw")).json.status, "withdrawn");
    assert.equal(await s.look(r.q, r.id), "approval_withdrawn");
    assert.equal(await s.told(again(r.q)), "approval_withdrawn");
    assert.equal(why(await vote(place, maintainer, r, "agree")), "already_decided");
  });

  await t.test("one refusal ends it, also after somebody has agreed", async () => {
    const place = await s.scene(),
      one = await place.member("project_maintainer"),
      two = await place.member("project_admin");
    const r = await request(place);
    assert.equal((await vote(place, one, r, "agree")).json.status, "agreed");
    assert.equal(why(await vote(place, one, r, "agree")), "already_voted");
    assert.equal(await contents(r), 1);
    const refused = await vote(place, one, r, "refuse");
    assert.equal(refused.json.status, "refused", JSON.stringify(refused.json));
    assert.equal(await s.look(r.q, r.id), "approval_refused");
    for (const q of [again(r.q), now(r.q)]) assert.equal(await s.told(q), "approval_refused");
    for (const choice of ["agree", "refuse"] as const)
      assert.equal(why(await vote(place, two, r, choice)), "already_decided");
    assert.equal(why(await vote(place, place.person, r, "withdraw")), "already_decided");
    // The content is gone. The fingerprint, who voted, and how it ended stay for whoever may see them.
    assert.equal(await contents(r), 0);
    const { json } = await place.as(two)("GET", r.url);
    assert.deepEqual(
      [json.status, json.content_status, json.content, json.call, json.reasons, json.request_hash],
      ["refused", "deleted", null, null, [], r.hash],
    );
    assert.deepEqual(
      json.votes.map((v: Record<string, any>) => [v.by.user_id, v.choice, v.reason]),
      [
        [one.wire, "agree", null],
        [one.wire, "refuse", "Not on a Friday."],
      ],
    );
    assert.deepEqual(json.you_can, []);
    // The person can ask again, and that is another request.
    const next = await request(place);
    assert.notEqual(next.id, r.id);
  });

  await t.test("nobody agrees to something that they were not shown", async () => {
    const place = await s.scene(),
      one = await place.member("project_maintainer");
    const r = await request(place);
    const other = { ...r, hash: "sha256:" + "1".repeat(64) };
    for (const choice of ["agree", "refuse"] as const)
      assert.equal(why(await vote(place, one, other, choice)), "request_changed");
    // What is stored was changed, or cannot be opened: nothing is shown, and it can only be refused.
    const changes: Readonly<Record<string, string>> = {
      "another content": "UPDATE policy.shown SET sealed=$2 WHERE approval_id=$1",
      "somebody else's content": `UPDATE policy.shown SET sealed=(SELECT sealed FROM policy.shown
 WHERE approval_id<>$1 AND $2::bytea IS NOT NULL LIMIT 1) WHERE approval_id=$1`,
      "no content": "DELETE FROM policy.shown WHERE approval_id=$1 AND $2::bytea IS NOT NULL",
    };
    for (const [what, change] of Object.entries(changes)) {
      const mine = await request(place);
      await f.beyond(change, [internal("apr", mine.id), Buffer.alloc(80, 7)]);
      const { json } = await place.as(one)("GET", mine.url);
      assert.deepEqual(
        [json.content_status, json.content, json.you_can],
        ["unreadable", null, ["refuse"]],
        what,
      );
      assert.equal(why(await vote(place, one, mine, "agree")), "content_unavailable", what);
      assert.equal((await vote(place, one, mine, "refuse")).status, 200, what);
    }
    // A column says something else than the text to which somebody agrees.
    const mine = await request(place);
    await f.beyond("UPDATE policy.approvals SET approver_role='{project_maintainer}' WHERE id=$1", [
      internal("apr", mine.id),
    ]);
    const { json } = await place.as(one)("GET", mine.url);
    assert.deepEqual(
      [json.content_status, json.terms, json.expires_at],
      ["unreadable", null, null],
    );
    assert.equal(why(await vote(place, one, mine, "agree")), "content_unavailable");
  });

  await t.test(
    "the second factor belongs to whoever agrees, if the request wants one",
    async () => {
      const place = await s.scene(),
        admin = await place.member("project_admin");
      const long = { mfaAt: Math.floor(Date.now() / 1000) - 3600 };
      const production = await request(place, {}, "production");
      assert.equal(
        why(await vote(place, admin, production, "agree", long)),
        "auth.step_up_required",
      );
      const { json } = await place.as(admin, long)("GET", production.url);
      assert.deepEqual([json.terms.require_mfa_fresh, json.you_can], [true, ["agree", "refuse"]]);
      assert.equal((await vote(place, admin, production, "agree")).json.status, "agreed");
      // Refusing never waits for it.
      assert.equal((await vote(place, admin, production, "refuse", long)).json.status, "refused");
      const staging = await request(place);
      assert.equal((await vote(place, admin, staging, "agree", long)).json.status, "agreed");
      const kept = await run(
        "SELECT choice,mfa_fresh FROM policy.votes WHERE tenant_id=$1 ORDER BY voted_at",
        [place.org.tenant],
      );
      assert.deepEqual(
        kept.map((v) => [v.choice, v.mfa_fresh]),
        [
          ["agree", true],
          ["refuse", false],
          ["agree", false],
        ],
      );
    },
  );

  const two = {
    id: "two_of_them",
    reason: "Two people look at it first.",
    effect: "require_approval",
    when: { actions: ["run.create", "run.resume", "run.settle", "workspace.create"] },
    obligations: {
      approver_role: ["project_maintainer", "org_owner"],
      approver_count: 2,
      separation_of_duties: true,
      approval_valid_seconds: 900,
    },
  };
  // What the rule of the platform for staging asks for, with a sentence of its own.
  const alike = {
    ...two,
    id: "ours_as_well",
    reason: "Our own rule wants it, too.",
    obligations: {
      approver_role: ["project_maintainer", "project_admin", "org_admin", "org_owner"],
      approver_count: 1,
      separation_of_duties: true,
      approval_valid_seconds: 3600,
    },
  };
  await t.test("two people have to agree, and one of them twice is not two", async () => {
    const place = await s.scene();
    await place.rules([two]);
    const one = await place.member("project_maintainer");
    const r = await request(place, {}, "development");
    assert.equal((await vote(place, one, r, "agree")).json.status, "open");
    assert.equal(why(await vote(place, one, r, "agree")), "already_voted");
    // Also not in another session, and not with another role of theirs.
    await f.beyond(
      `UPDATE control.role_grants SET role='org_owner' WHERE principal_id=$1
 AND scope_type='organization'`,
      [one.id],
    );
    const votes = await Promise.all(
      Array.from({ length: 10 }, () => vote(place, one, r, "agree", { mfaAt: undefined })),
    );
    assert.ok(votes.every((v) => v.status !== 200));
    assert.equal(await s.look(r.q, r.id), "open");
    assert.equal((await vote(place, place.owner, r, "agree")).json.status, "agreed");
    assert.equal(await s.look(r.q, r.id), "agreed");
  });

  await t.test("many people at the same moment", async () => {
    const place = await s.scene();
    await place.rules([two]);
    const people = await Promise.all(
      Array.from({ length: 6 }, () => place.member("project_maintainer")),
    );
    const r = await request(place, {}, "development");
    const all = await Promise.all(people.map((who) => vote(place, who, r, "agree")));
    assert.deepEqual(
      all.map((a) => a.status),
      people.map(() => 200),
    );
    // One after the other: the first one leaves it open, and each later one finds it agreed.
    assert.deepEqual(all.map((a) => a.json.status).sort(), [
      "agreed",
      "agreed",
      "agreed",
      "agreed",
      "agreed",
      "open",
    ]);
    // Taking it back and refusing at the same moment: one of them ends it, and the other one hears that.
    for (let i = 0; i < 5; i++) {
      const next = await request(place, {}, "development");
      const [back, refused, agreed] = await Promise.all([
        vote(place, place.person, next, "withdraw"),
        vote(place, people[0]!, next, "refuse"),
        vote(place, people[1]!, next, "agree"),
      ]);
      assert.deepEqual([back.status, refused.status].sort(), [200, 409]);
      assert.ok(agreed.status === 200 || why(agreed) === "already_decided", why(agreed));
      const end = back.status === 200 ? "withdrawn" : "refused";
      assert.equal(await state(place, next), end);
      assert.equal(await contents(next), 0);
    }
  });

  await t.test("fifty questions at the same moment open one request", async () => {
    const place = await s.scene(),
      q = await ask(place);
    const all = await Promise.all(Array.from({ length: 50 }, () => s.send(again(q))));
    const ids = new Set(
      all.map((a) => (a.outcome === "needs_approval" ? a.approval?.approval_id : a.outcome)),
    );
    assert.equal(ids.size, 1, [...ids].join());
    assert.equal(
      (await run("SELECT id FROM policy.approvals WHERE tenant_id=$1", [place.org.tenant])).length,
      1,
    );
  });

  await t.test("a role or a session that is taken away is no vote, whoever is first", async (t) => {
    const taking: Readonly<Record<string, readonly [string, string]>> = {
      "the role": [
        "UPDATE control.role_grants SET revoked_at=now() WHERE principal_id=$1 AND scope_type='project'",
        "resource.not_found",
      ],
      "the account": [
        "UPDATE control.users SET status='disabled' WHERE id=$1",
        "auth.session_revoked",
      ],
      "the session": [
        "UPDATE control.auth_sessions SET revoked_at=now(),revoke_reason='signed_out' WHERE user_id=$1",
        "auth.session_revoked",
      ],
    };
    for (const [what, [change, code]] of Object.entries(taking))
      await t.test(what, async () => {
        const place = await s.scene(),
          one = await place.member("project_maintainer");
        const r = await request(place);
        // The change holds the organization, as the API does before it changes a role, and the vote waits for it.
        const answer = await meanwhile(
          f,
          place.org,
          () => vote(place, one, r, "agree"),
          () => f.beyond(change, [one.id]),
        );
        assert.equal(why(answer), code);
        assert.equal(await s.look(r.q, r.id), "open");
        assert.deepEqual(
          await run("SELECT id FROM policy.votes WHERE tenant_id=$1", [place.org.tenant]),
          [],
        );
      });
  });

  await t.test(
    "a vote and a question at the same moment do not wait for each other forever",
    async () => {
      const place = await s.scene(),
        one = await place.member("project_maintainer");
      for (let i = 0; i < 10; i++) {
        const r = await request(place);
        const [voted, told, changed] = await Promise.all([
          vote(place, one, r, "agree"),
          s.told(now(r.q)),
          // The owner changes a role in the organization meanwhile, which holds the organization.
          place.as(place.owner)("PATCH", place.org.url, {
            body: { name: "Seeded " + i },
            revision: i + 1,
          }),
        ]);
        assert.equal(voted.status, 200, JSON.stringify(voted.json));
        assert.ok(["approval_open", "approval_missing"].includes(told), told);
        assert.ok(changed.status < 500, JSON.stringify(changed.json));
      }
    },
  );

  await t.test("a role that is over, or has not begun, shows no request", async () => {
    const place = await s.scene(),
      r = await request(place);
    for (const change of [
      "revoked_at=now()",
      "valid_from=now()+interval '1 hour'",
      "valid_from=now()-interval '2 hours',valid_until=now()-interval '1 hour'",
    ]) {
      const one = await place.member("project_maintainer"),
        list = async () =>
          (await place.as(one)("GET", place.org.url + "/approvals")).json.data.map(
            (a: { id: string }) => a.id,
          );
      assert.deepEqual(await list(), [r.id]);
      await f.beyond(
        `UPDATE control.role_grants SET ${change} WHERE principal_id=$1 AND scope_type='project'`,
        [one.id],
      );
      assert.deepEqual(await list(), [], change);
      assert.equal((await place.as(one)("GET", r.url)).status, 404, change);
      assert.equal((await vote(place, one, r, "agree")).status, 404, change);
    }
  });

  await t.test("a vote that waited until the time was over does not count", async () => {
    const place = await s.scene(),
      one = await place.member("project_maintainer");
    const held = await s.root.connect();
    try {
      const pid = await undisturbed(held);
      const r = await request(place, {}, "staging", place.person, 5);
      // Only shortly before the end, because the API lets no statement wait for long.
      await passed(r, 1000);
      await held.query(noVotes);
      const voted = vote(place, one, r, "agree");
      await stops(pid, "af_app", voting, 4000);
      await passed(r);
      await held.query("COMMIT");
      assert.equal(why(await voted), "request_expired");
      assert.deepEqual(await run("SELECT id FROM policy.votes WHERE approval_id=$1", [r.uuid]), []);
      assert.equal(await state(place, r), "ended");
    } finally {
      held.release(true);
    }
  });

  await t.test("a vote that the time limit cancels leaves nothing behind", async (t) => {
    // Before it is written, and after that, when its transaction waits for the trail of the organization.
    const turn = "SELECT pg_advisory_xact_lock(hashtextextended($1,1))";
    for (const [where, statement, written] of [
      ["at the table", voting, false],
      ["at the trail", turn, true],
    ] as const)
      await t.test(where, async () => {
        const place = await s.scene(),
          one = await place.member("project_maintainer");
        const held = await s.root.connect();
        try {
          const pid = await undisturbed(held);
          const r = await request(place);
          const trail = async () =>
            (
              await run("SELECT action FROM control.audit_events WHERE tenant_id=$1 ORDER BY seq", [
                place.org.tenant,
              ])
            ).map((e) => e.action as string);
          const stored = async () =>
            (await run("SELECT id FROM policy.votes WHERE approval_id=$1", [r.uuid])).length;
          const before = await trail(),
            key = uuid();
          const agree = () =>
            place.as(one)("POST", r.url + "/agree", { key, body: { request_hash: r.hash } });
          await held.query(written ? "BEGIN" : noVotes);
          if (written) await held.query(turn, [place.org.tenant]);
          const cancelled = agree();
          const session = await stops(pid, "af_app", statement);
          // Whoever has written into a table keeps this lock until the end of the transaction.
          const locks = await run(
            `SELECT 1 FROM pg_locks WHERE pid=$1 AND relation='policy.votes'::regclass
 AND mode='RowExclusiveLock' AND granted`,
            [session],
          );
          assert.equal(locks.length, written ? 1 : 0);
          const no = await cancelled;
          assert.equal(no.code, "dependency.unavailable", JSON.stringify(no.json));
          await held.query("COMMIT");
          assert.equal(await stored(), 0);
          assert.deepEqual(await trail(), before);
          assert.equal(await contents(r), 1);
          assert.equal(await state(place, r), "open");
          // Reading it is on record as well.
          const looked = await trail();
          assert.deepEqual(looked, [...before, "approval.read"]);
          // Nothing was counted, so the same request can be sent again.
          assert.equal((await agree()).json.status, "agreed");
          assert.equal(await stored(), 1);
          assert.deepEqual(await trail(), [...looked, "approval.agreed"]);
        } finally {
          held.release(true);
        }
      });
  });

  await t.test("whoever takes a role away waits for the vote that came first", async () => {
    const place = await s.scene(),
      one = await place.member("project_maintainer");
    const r = await request(place);
    const held = await s.root.connect();
    try {
      const mine = await undisturbed(held);
      // Nobody can write a vote now, so this one stops after it has taken its locks.
      await held.query(noVotes);
      const voted = vote(place, one, r, "agree");
      const pid = await stops(mine, "af_app", voting);
      const gone = place.as(place.owner)("DELETE", place.org.url + "/members/" + one.wire);
      await stops(pid, "af_app");
      const told = s.told(now(r.q));
      await stops(pid, "af_policy");
      await held.query("COMMIT");
      // The vote was there first. The others go on after it, and none of them waits forever.
      assert.equal((await voted).json.status, "agreed");
      assert.equal((await gone).status, 204);
      assert.equal(await told, "approval_missing");
    } finally {
      held.release(true);
    }
    assert.equal((await place.as(one)("GET", r.url)).status, 404);
  });

  await t.test("a vote, a question and taking a role away at the same moment", async () => {
    const place = await s.scene();
    for (let i = 0; i < 8; i++) {
      const one = await place.member("project_maintainer"),
        r = await request(place);
      const [voted, told, gone] = await Promise.all([
        vote(place, one, r, "agree"),
        s.told(now(r.q)),
        place.as(place.owner)("DELETE", place.org.url + "/members/" + one.wire),
      ]);
      assert.equal(gone.status, 204, JSON.stringify(gone.json));
      assert.ok(["approval_open", "approval_missing"].includes(told), told);
      // Either order is right, and nothing in between.
      const counted = await run("SELECT id FROM policy.votes WHERE approval_id=$1", [r.uuid]);
      if (voted.status === 200) assert.equal(counted.length, 1);
      else assert.deepEqual([why(voted), counted], ["resource.not_found", []]);
    }
  });

  await t.test("when its time is over, it is over", async () => {
    const place = await s.scene(),
      one = await place.member("project_maintainer");
    const earlier = async (r: Request, seconds: number) => {
      await f.beyond(
        `WITH a AS (UPDATE policy.approvals SET opened_at=opened_at-$2*interval '1 second',
 expires_at=now()+$2*interval '0 second'+interval '1 second'*$3 WHERE id=$1 RETURNING id,expires_at)
 UPDATE policy.shown c SET expires_at=a.expires_at FROM a WHERE c.approval_id=a.id`,
        [internal("apr", r.id), 290, seconds],
      );
    };
    const r = await request(place);
    await earlier(r, 1);
    // One second before its end somebody can still agree, if what is shown fits. Here the text says another end.
    assert.equal(await state(place, r), "open");
    await new Promise((done) => setTimeout(done, 1100));
    assert.equal(await state(place, r), "ended");
    assert.equal(why(await vote(place, one, r, "refuse")), "request_expired");
    assert.equal(why(await vote(place, place.person, r, "withdraw")), "request_expired");
    assert.equal(await s.look(r.q, r.id), "approval_ended");
    for (const q of [again(r.q), now(r.q)]) assert.equal(await s.told(q), "approval_ended");
    // Until the relay comes by, the content is still there, and nobody is shown it any more.
    assert.equal(await contents(r), 1);
    assert.equal((await place.as(one)("GET", r.url)).json.content_status === "available", false);
    const open = await request(place);
    const removed = await forget(f.relayDb, quiet);
    assert.ok(removed["policy.shown"]! >= 1);
    assert.deepEqual([await contents(r), await contents(open)], [0, 1]);
    // Everything else stays.
    assert.equal(await state(place, r), "ended");
  });

  await t.test("what was said about a request stays when its content is gone", async () => {
    const place = await s.scene(),
      one = await place.member("project_maintainer"),
      two = await place.member("project_admin");
    const r = await request(place, {}, "staging", place.person, 6);
    assert.equal((await vote(place, one, r, "agree")).json.status, "agreed");
    assert.equal(await s.look(r.q, r.id), "agreed");
    await passed(r);
    assert.equal(await s.look(r.q, r.id), "approval_ended");
    assert.equal(why(await vote(place, two, r, "agree")), "request_expired");
    assert.equal(why(await vote(place, one, r, "refuse")), "request_expired");
    // The relay has not come by, and nobody is shown the content all the same.
    assert.equal(await contents(r), 1);
    const { json: seen } = await place.as(two)("GET", r.url);
    assert.deepEqual([seen.content_status, seen.call, seen.content], ["deleted", null, null]);
    // The relay deletes it as soon as it runs, and then once a minute.
    const stop = launch("coverage/src");
    try {
      await waitFor(async () => (await contents(r)) === 0, 15_000);
    } finally {
      await stop();
    }
    for (const who of [two, place.person]) {
      const { json } = await place.as(who)("GET", r.url);
      assert.deepEqual(
        [json.status, json.content_status, json.call, json.content, json.reasons, json.notes],
        ["ended", "deleted", null, null, [], []],
      );
      // The fingerprint of what they agreed to, who agreed and when, and when it ended.
      assert.deepEqual([json.request_hash, json.expires_at], [r.hash, r.expires_at]);
      assert.deepEqual(
        json.votes.map((v: Record<string, any>) => [v.by.user_id, v.choice]),
        [[one.wire, "agree"]],
      );
      assert.ok(Date.parse(json.votes[0].voted_at) < Date.parse(json.expires_at));
      assert.equal(json.terms.approver_count, 1);
      assert.deepEqual(json.you_can, []);
    }
  });

  await t.test("a run that is over takes its request along", async () => {
    const place = await s.scene(),
      one = await place.member("project_maintainer"),
      another = await s.program();
    const r = await request(place);
    // Only the program that asked can say so, only where it asked, and only about what it asked.
    const other = await s.scene();
    assert.equal(await s.over(r.q, { program: another }), "not_found");
    assert.equal(await s.over({ ...r.q, tenant_id: other.org.tenant_id }), "not_found");
    assert.equal(await s.over({ ...r.q, attempt_id: thing("att") }), "not_found");
    assert.equal(await s.over({ ...r.q, run_id: thing("run") }), "not_found");
    assert.equal(await s.look(r.q, r.id, { program: another }), "not_found");
    assert.equal(await s.look({ ...r.q, tenant_id: other.org.tenant_id }, r.id), "not_found");
    assert.equal(await s.look(r.q, r.id), "open");
    // Another program that asked about the same attempt speaks for itself only.
    await s.send(again(r.q), { program: another });
    assert.equal(await s.over(r.q, { program: another }), "noted");
    assert.equal(await s.look(r.q, r.id), "open");
    assert.equal(await s.told(again(r.q)), "needs_approval");
    // A program that has ended is not heard any more.
    await endProgram(f.admin, another.id);
    const { tenant_id, run_id, attempt_id } = r.q;
    const messages = {
      looks: { tenant_id, approval_id: r.id },
      endings: { tenant_id, run_id, attempt_id },
    };
    for (const to of ["looks", "endings"] as const) {
      const body = text({ schema_version: "1.0", ...messages[to] });
      assert.equal((await s.post(body, { program: another }, to)).status, 401, to);
    }
    assert.deepEqual([await s.over(r.q), await s.over(r.q)], ["noted", "noted"]);
    assert.equal(await s.look(r.q, r.id), "approval_withdrawn");
    assert.equal(why(await vote(place, one, r, "agree")), "request_over");
    assert.equal(await contents(r), 0);
    for (const q of [again(r.q), now(r.q)]) assert.equal(await s.told(q), "approval_withdrawn");
    // Another record for the same attempt changes nothing about that.
    const asked = await place.wants(r.q);
    assert.equal(await s.told(again(r.q, { asked_id: asked.json.id })), "approval_withdrawn");
    const ended = (await f.trail(place.org)).filter((e) => e.action === "policy.request_ended");
    assert.deepEqual(
      ended.map((e) => [e.actor_id, e.target]),
      [[s.broker.id, r.id]],
    );
    // Settling is another step with a request of its own, and what is over does not touch it.
    await place.rules([two]);
    const settle = place.question({
      ...early,
      action: "run.settle",
      principal_id: place.owner.wire,
      run_id: r.q.run_id,
      attempt_id: r.q.attempt_id,
      content: { result: "unknown" },
    });
    const wanted = await place.wants(settle, "development", place.owner);
    const answer = await s.send({ ...settle, asked_id: wanted.json.id } as Question);
    assert.ok(answer.outcome === "needs_approval" && answer.approval, JSON.stringify(answer));
    const mine = answer.approval.approval_id;
    assert.equal(await s.over(settle), "noted");
    assert.equal(await s.look(settle, mine), "open");
    // Nobody has asked to start or to resume this one, so there is nothing that could be over.
    const alone = place.question({
      ...early,
      action: "run.settle",
      principal_id: place.owner.wire,
    });
    const record = await place.wants(alone, "development", place.owner);
    await s.send({ ...alone, asked_id: record.json.id } as Question);
    assert.equal(await s.over(alone), "not_found");
    // Refused, so the owner asks once more, and that gives another request.
    const url = place.org.url + "/approvals/" + mine,
      { request_hash } = (await place.as(one)("GET", url)).json;
    const no = await place.as(one)("POST", url + "/refuse", {
      body: { request_hash, reason: "Wait." },
    });
    assert.equal(no.status, 200, JSON.stringify(no.json));
    const more = await place.wants(settle, "development", place.owner);
    const next = await s.send(again(settle, { asked_id: more.json.id }));
    assert.ok(next.outcome === "needs_approval" && next.approval);
    assert.notEqual(next.approval.approval_id, mine);
  });

  await t.test("a question and the message that its run is over wait for each other", async () => {
    const place = await s.scene(),
      q = await ask(place);
    const held = await s.root.connect();
    // Both hold the attempt before they look at anything, so whoever comes second sees what the first one did.
    const waits = async <T>(send: () => Promise<T>) => {
      await held.query("BEGIN");
      await holdAttempt(held, q.attempt_id!);
      const answer = send();
      await stops(await pidOf(held), "af_policy", "", 1500);
      await held.query("COMMIT");
      return answer;
    };
    try {
      assert.equal((await waits(() => s.send(q))).outcome, "needs_approval");
      assert.equal(await waits(() => s.over(q)), "noted");
    } finally {
      held.release(true);
    }
  });

  await t.test(
    "the message and a question at the same moment never leave a request open",
    async () => {
      const place = await s.scene();
      for (let i = 0; i < 15; i++) {
        const q = await ask(place);
        const [told, said] = await Promise.all([s.send(q), s.over(q)]);
        // Either the message came first and found nothing, or it ended what the question had opened.
        const ends = await run(
          `SELECT closed_as AS state FROM policy.approvals WHERE attempt_id=$1`,
          [q.attempt_id],
        );
        if (said === "noted")
          assert.ok(
            ends.every((r) => r.state === "run_ended"),
            told.outcome,
          );
        else
          assert.deepEqual(
            ends.map((r) => r.state),
            [null],
          );
        if (said === "not_found") assert.equal(await s.over(q), "noted");
        const after = await run(
          `SELECT closed_as AS state FROM policy.approvals WHERE attempt_id=$1`,
          [q.attempt_id],
        );
        assert.ok(after.every((r) => r.state === "run_ended"));
      }
    },
  );

  await t.test(
    "what somebody would agree to now is held against what they were shown",
    async (t) => {
      const changes: Readonly<Record<string, (p: Scene, r: Request) => Promise<unknown>>> = {
        "other rules": (p) =>
          p.rules([{ ...two, obligations: { ...two.obligations, approver_count: 1 } }]),
        // The same people have to agree, and they would read another reason.
        "one more reason": (p) => p.rules([alike]),
        "another class of the environment": (p) =>
          f.beyond("UPDATE control.project_environments SET class='production' WHERE id=$1", [
            p.environments.staging,
          ]),
      };
      for (const [what, change] of Object.entries(changes))
        await t.test(what, async () => {
          const place = await s.scene(),
            one = await place.member("project_maintainer");
          const r = await request(place);
          assert.equal((await vote(place, one, r, "agree")).json.status, "agreed");
          await change(place, r);
          const told = await s.told(again(r.q));
          // Another class is another step than the person asked for, and that is found first.
          if (what === "another class of the environment")
            return assert.equal(told, "asked_differs");
          assert.equal(told, "approval_outdated");
          assert.equal(await s.look(r.q, r.id), "approval_outdated");
          assert.equal(await contents(r), 0);
          assert.equal(await state(place, r), "outdated");
          assert.equal(why(await vote(place, one, r, "refuse")), "request_over");
        });
    },
  );

  await t.test("without the evidence, and with a secret in it, nobody is asked", async () => {
    const place = await s.scene();
    // Made here, so that nobody takes this file for one that holds a secret.
    const secret = "AKIA" + "ABCDEFGH".repeat(2);
    const q = await ask(place, { content: { command: { argv: ["env"], env: { KEY: secret } } } });
    assert.equal(await s.told(q), "secret_in_content");
    records.writable = false;
    try {
      assert.equal(await s.told(await ask(place)), "evidence_unavailable");
    } finally {
      records.writable = true;
    }
    assert.deepEqual(
      await run("SELECT id FROM policy.approvals WHERE tenant_id=$1", [place.org.tenant]),
      [],
    );
  });

  await t.test("nobody is asked in the last second of a record", async () => {
    const place = await s.scene(),
      q = await ask(place);
    await s.older(q, 299.3);
    assert.equal(await s.told(q), "asked_ended");
    assert.deepEqual(
      await run("SELECT id FROM policy.approvals WHERE tenant_id=$1", [place.org.tenant]),
      [],
    );
  });

  await t.test(
    "if nobody has to agree any more, the request ends with the permission",
    async () => {
      const place = await s.scene(),
        one = await place.member("project_maintainer");
      await place.rules([two]);
      const r = await request(place, {}, "development");
      await f.beyond("DELETE FROM policy.active_rules WHERE tenant_id=$1", [place.org.tenant]);
      await s.permitted(now(r.q));
      assert.equal(await s.look(r.q, r.id), "approval_outdated");
      assert.equal(await contents(r), 0);
      assert.equal(why(await vote(place, one, r, "agree")), "request_over");
    },
  );

  await t.test("a program that looks too often is told to wait", async () => {
    const place = await s.scene(),
      r = await request(place);
    const look = () =>
      s.message<{ outcome: string; code?: string }>("looks", {
        tenant_id: r.q.tenant_id,
        approval_id: r.id,
      });
    s.clock.ahead += 5000;
    assert.equal((await look()).outcome, "open");
    assert.equal((await look()).code, "too_many_questions");
    s.clock.ahead += 5000;
    assert.equal((await look()).outcome, "open");
    // It writes nothing.
    const before = await run("SELECT count(*) AS n FROM policy.questions");
    s.clock.ahead += 5000;
    await look();
    assert.deepEqual(await run("SELECT count(*) AS n FROM policy.questions"), before);
    // What cannot be read is no message. A mark for the order of the bytes is not part of its one spelling.
    const { tenant_id, run_id, attempt_id } = r.q,
      mark = Buffer.from([0xef, 0xbb, 0xbf]);
    for (const [to, value] of [
      ["looks", { tenant_id, approval_id: r.id }],
      ["endings", { tenant_id, run_id, attempt_id }],
    ] as const) {
      const body = Buffer.from(text({ schema_version: "1.0", ...value }));
      assert.equal((await s.post(Buffer.concat([mark, body]), {}, to)).status, 422, to);
    }
    assert.equal(await s.look(r.q, r.id), "open");
    for (const to of ["looks", "endings"] as const)
      for (const body of [
        text({}),
        text({ schema_version: "1.0" }),
        " " + text({ schema_version: "1.0" }),
      ])
        assert.equal((await s.post(body, {}, to)).status, 422, to + body);
    assert.equal((await s.post(text({}), { authorization: null }, "looks")).status, 401);
    assert.equal((await s.post(text({}), { authorization: null }, "endings")).status, 401);
  });
});
const long = (values: number) => ({
  command: { argv: Array.from({ length: values }, (_, i) => "part-" + i) },
});
const pick = ({ action, resource, request_hash, content, starts }: Question) => ({
  action,
  resource,
  request_hash,
  content,
  starts,
});
