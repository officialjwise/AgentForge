import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { token } from "../../src/common/crypto";
import { internal, uuid } from "../../src/common/ids";
import { limits } from "../../src/config/config";
import { now } from "../fixtures";
import {
  cfg,
  id,
  meanwhile,
  setup,
  type Answer,
  type Asker,
  type Person,
  type Setup,
} from "./setup";
import { scoped } from "../../src/db/transaction";
const PATH = "/api/v1/invitations/";
const linkOf = (value: unknown) => /#token=([\w-]{43})$/.exec(String(value))![1]!;
const invite = (by: Asker, org: { url: string }, email: string, role = "member", key?: string) =>
  by("POST", org.url + "/invitations", { body: { email, role }, ...(key ? { key } : {}) });
// The token inside the newest message to an address.
async function tokenFor(f: Setup, email: string) {
  const sent = await f.mails(email, "organization.invitation");
  return linkOf(sent.at(-1)!.values.link);
}
const cookieOf = (a: Answer) => {
  const [value] = a.headers["set-cookie"] as string[];
  return /^(__Host-af_invitation=[^;]*)(.*)$/.exec(value!)!.slice(1, 3) as [string, string];
};
const plain = ({ correlation_id: _, ...rest }: Record<string, unknown>) => rest;
// Changes an invitation in ways that only time does.
const age = (f: Setup, org: { tenant: string }, id: string, set: string) =>
  scoped(f.db, cfg, { tenant: org.tenant }, (tx) =>
    tx.query("UPDATE control.invitations SET " + set + " WHERE id=$1", [internal("inv", id)]),
  );
const audit = async (f: Setup, org: { tenant: string }, action: string) =>
  (await f.trail(org)).filter((e) => e.action === action);

test("invitations", async (t) => {
  const f = await setup();
  t.after(f.close);
  const owner = await f.person("Ama Mensah");
  const org = await f.organization(owner);
  const fresh = async (name?: string, extra?: Parameters<Setup["person"]>[1]) =>
    f.person(name, extra);

  await t.test("the link travels by email only", async () => {
    const guest = await fresh("Kofi Boateng");
    const key = randomUUID();
    const made = await invite(owner.as, org, guest.email.toUpperCase(), "auditor", key);
    assert.equal(made.status, 201);
    assert.equal(made.json.email, guest.email);
    assert.equal(made.json.status, "pending");
    assert.equal(made.json.delivery, "queued");
    assert.deepEqual(made.json.invited_by, { user_id: owner.wire, name: "Ama Mensah" });
    const days = (Date.parse(made.json.expires_at) - Date.now()) / 86400000;
    assert.ok(days > 6.99 && days <= 7, String(days));
    const again = await invite(owner.as, org, guest.email.toUpperCase(), "auditor", key);
    assert.equal(again.headers["idempotent-replayed"], "true");
    assert.deepEqual(again.json, made.json);
    const sent = await f.mails(guest.email);
    assert.equal(sent.length, 1);
    assert.deepEqual(Object.keys(sent[0]!.values).sort(), [
      "expires_at",
      "invited_by",
      "link",
      "organization",
      "role",
    ]);
    assert.equal(sent[0]!.values.expires_at, made.json.expires_at);
    const secret = linkOf(sent[0]!.values.link);
    assert.ok(String(sent[0]!.values.link).startsWith(id.webOrigin + "/auth/invitation#token="));
    const listed = await owner.as("GET", org.url + "/invitations?status=pending");
    for (const text of [JSON.stringify([made.json, listed.json]), f.lines.join("")])
      assert.ok(!text.includes(secret));
    const [entry] = await audit(f, org, "invitation.created");
    assert.equal(entry.target, made.json.id);
    // The trail outlives the invitation, so it names the invitation and never the address.
    assert.ok(!JSON.stringify(entry).includes(guest.email));
    const twice = await invite(owner.as, org, guest.email);
    assert.deepEqual([twice.code, twice.json.reason], ["resource.conflict", "already_invited"]);
    const self = await invite(owner.as, org, owner.email);
    assert.deepEqual([self.code, self.json.reason], ["resource.conflict", "already_member"]);
  });
  await t.test("a visitor reads it, signs in and accepts it", async () => {
    const guest = await fresh("Yaw Darko");
    const { json: made } = await invite(owner.as, org, guest.email);
    const body = { token: await tokenFor(f, guest.email) };
    const seen = await f.ask(undefined, "POST", PATH + "lookup", { body });
    assert.deepEqual(seen.json, {
      id: made.id,
      organization_name: org.name,
      inviter_name: "Ama Mensah",
      role: "member",
      email: guest.email,
      expires_at: made.expires_at,
      member_of: null,
    });
    const [cookie, attributes] = cookieOf(seen);
    assert.match(attributes, /; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=3600$/);
    assert.ok(!cookie.includes(body.token));
    // From here on the cookie stands for the link.
    const headers = { cookie };
    const pending = await guest.as("GET", PATH + "pending", { headers });
    assert.deepEqual(pending.json, seen.json);
    const mine = await guest.as("GET", "/api/v1/me/invitations");
    assert.deepEqual(mine.json.data, [seen.json]);
    const key = randomUUID();
    const accepted = await guest.as("POST", PATH + "accept", { headers, body: {}, key });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.json.id, org.id);
    assert.equal(accepted.json.role, "member");
    assert.match(cookieOf(accepted).join(""), /^__Host-af_invitation=;.*Max-Age=0$/);
    const again = await guest.as("POST", PATH + "accept", { headers, body: {}, key });
    assert.equal(again.headers["idempotent-replayed"], "true");
    assert.deepEqual(again.json, accepted.json);
    assert.equal((await guest.as("GET", org.url)).json.role, "member");
    assert.deepEqual((await guest.as("GET", "/api/v1/me/invitations")).json.data, []);
    const { json: list } = await owner.as("GET", org.url + "/invitations?status=accepted");
    assert.deepEqual(
      list.data.map((i: { id: string }) => i.id),
      [made.id],
    );
    const granted = (await f.events(org, "membership.granted")).at(-1)!;
    assert.deepEqual(granted.data, {
      organization_id: org.id,
      user_id: guest.wire,
      role: "member",
      granted_by: owner.wire,
    });
    const news = await f.mails(owner.email, "organization.invitation_accepted");
    assert.deepEqual(news.at(-1)!.values, {
      organization: org.name,
      member: "Yaw Darko",
      role: "member",
      link: id.webOrigin + "/" + org.slug + "/members",
    });
  });
  await t.test("every link that does not work gets the same answer", async () => {
    const guest = await fresh();
    const spent: Record<string, string> = { unknown: token() };
    const prepare = async (state: string) => {
      const address = uuid() + "@example.test";
      const { json } = await invite(owner.as, org, address);
      spent[state] = await tokenFor(f, address);
      return json.id as string;
    };
    await age(f, org, await prepare("expired"), "expires_at=now()-interval '1 second'");
    const revoked = await prepare("revoked");
    assert.equal((await owner.as("DELETE", org.url + "/invitations/" + revoked)).status, 204);
    const joined = await fresh();
    await invite(owner.as, org, joined.email);
    spent.accepted = await tokenFor(f, joined.email);
    const ok = await joined.as("POST", PATH + "accept", { body: { token: spent.accepted } });
    assert.equal(ok.status, 200);
    const refused = await fresh();
    await invite(owner.as, org, refused.email);
    spent.declined = await tokenFor(f, refused.email);
    const no = await refused.as("POST", PATH + "decline", { body: { token: spent.declined } });
    assert.equal(no.status, 204);
    const answers: unknown[] = [];
    for (const value of Object.values(spent))
      for (const [who, operation] of [
        [undefined, "lookup"],
        [guest.id, "accept"],
        [guest.id, "decline"],
      ] as const) {
        const r = await f.ask(who, "POST", PATH + operation, { body: { token: value } });
        assert.equal(r.status, 404);
        assert.equal(r.headers["set-cookie"], undefined);
        answers.push(plain(r.json));
      }
    for (const a of answers) assert.deepEqual(a, answers[0]);
    // Only the organization's own trail says why.
    const reasons = (await audit(f, org, "invitation.refused")).map((e) => [
      e.reason_code,
      e.actor_type,
      e.outcome,
    ]);
    for (const state of ["expired", "revoked", "accepted", "declined"]) {
      const found = reasons.filter(([why]) => why === "invitation_" + state);
      assert.deepEqual(
        found.map(([, type]) => type),
        ["system", "user", "user"],
        state,
      );
      assert.ok(found.every(([, , outcome]) => outcome === "denied"));
    }
    for (const value of Object.values(spent)) assert.ok(!f.lines.join("").includes(value));
  });
  await t.test("only the invited, confirmed address can answer", async () => {
    const address = uuid() + "@example.test";
    const { json: made } = await invite(owner.as, org, address);
    const body = { token: await tokenFor(f, address) };
    const other = await fresh();
    const unconfirmed = await fresh("Efua Owusu", { email: address, verified: false });
    for (const operation of ["accept", "decline"]) {
      const wrong = await other.as("POST", PATH + operation, { body });
      assert.deepEqual(
        [wrong.status, wrong.code, wrong.json.reason],
        [403, "auth.forbidden", "invitation_account_mismatch"],
      );
      const early = await unconfirmed.as("POST", PATH + operation, { body });
      assert.deepEqual(
        [early.status, early.code, early.json.reason],
        [403, "auth.forbidden", "email_unverified"],
      );
      // Knowing the ID is not knowing the link.
      const guessed = { invitation_id: made.id };
      for (const who of [other, unconfirmed])
        assert.equal((await who.as("POST", PATH + operation, { body: guessed })).status, 404);
    }
    assert.deepEqual((await unconfirmed.as("GET", "/api/v1/me/invitations")).json.data, []);
    const confirmed = await fresh("Efua Owusu", { email: address.toUpperCase() });
    const accepted = await confirmed.as("POST", PATH + "accept", {
      body: { invitation_id: made.id },
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
  });
  await t.test("a forged, moved or missing cookie finds nothing", async () => {
    const guest = await fresh();
    await invite(owner.as, org, guest.email);
    const [cookie] = cookieOf(
      await f.ask(undefined, "POST", PATH + "lookup", {
        body: { token: await tokenFor(f, guest.email) },
      }),
    );
    const flipped = cookie.slice(0, -4) + (cookie.endsWith("AAAA") ? "BBBB" : "AAAA");
    for (const headers of [{}, { cookie: flipped }, { cookie: cookie + "; " + cookie }])
      for (const [method, operation] of [
        ["GET", "pending"],
        ["POST", "accept"],
        ["POST", "decline"],
      ] as const) {
        const r = await guest.as(method, PATH + operation, {
          headers: headers as Record<string, string>,
          ...(method === "POST" ? { body: {} } : {}),
        });
        assert.equal(r.status, 404);
      }
  });
  await t.test("someone who already belongs there is told so", async () => {
    const guest = await fresh();
    const { json: made } = await invite(owner.as, org, guest.email);
    const body = { token: await tokenFor(f, guest.email) };
    await f.join(org, guest, "member");
    const seen = await guest.as("POST", PATH + "lookup", { body });
    assert.deepEqual(seen.json.member_of, { id: org.id, slug: org.slug });
    // A visitor who is not signed in as them learns nothing about that.
    const visitor = await f.ask(undefined, "POST", PATH + "lookup", { body });
    assert.equal(visitor.json.member_of, null);
    const r = await guest.as("POST", PATH + "accept", { body });
    assert.deepEqual([r.code, r.json.reason], ["resource.conflict", "already_member"]);
    assert.ok(!JSON.stringify(r.json).includes(org.slug));
    assert.equal((await owner.as("DELETE", org.url + "/invitations/" + made.id)).status, 204);
  });
  await t.test("withdrawn at the moment somebody accepts it", async () => {
    const guest = await fresh();
    const { json: made } = await invite(owner.as, org, guest.email);
    const body = { token: await tokenFor(f, guest.email) };
    const late = await meanwhile(
      f,
      org,
      () => guest.as("POST", PATH + "accept", { body }),
      (tx) =>
        tx.query(
          "UPDATE control.invitations SET status='revoked',decided_at=now(),decided_by=$2 WHERE id=$1",
          [internal("inv", made.id), owner.id],
        ),
    );
    assert.deepEqual([late.status, late.code], [404, "resource.not_found"]);
    assert.equal((await guest.as("GET", org.url)).status, 404);
  });
  await t.test("sending again replaces the link", async () => {
    const guest = await fresh();
    const { json: made } = await invite(owner.as, org, guest.email);
    const first = await tokenFor(f, guest.email);
    const url = org.url + "/invitations/" + made.id;
    const early = await owner.as("POST", url + "/resend");
    assert.equal(early.status, 429);
    const wait = Number(early.headers["retry-after"]);
    assert.ok(wait > 50 && wait <= 60, String(wait));
    await age(f, org, made.id, "sent_at=now()-interval '61 seconds'");
    const sent = await owner.as("POST", url + "/resend");
    assert.equal(sent.status, 202);
    assert.equal(sent.json.send_count, 2);
    assert.equal(sent.json.revision, made.revision + 1);
    // The former message was still waiting, so it is withdrawn and never arrives.
    const waiting = await f.mails(guest.email, "organization.invitation");
    assert.equal(waiting.length, 1);
    const second = linkOf(waiting[0]!.values.link);
    assert.notEqual(second, first);
    const lookup = (value: string) =>
      f.ask(undefined, "POST", PATH + "lookup", { body: { token: value } });
    assert.equal((await lookup(first)).status, 404);
    assert.equal((await lookup(second)).status, 200);
    // An expired invitation comes back to life the same way.
    await age(
      f,
      org,
      made.id,
      "sent_at=now()-interval '61 seconds',expires_at=now()-interval '1 second'",
    );
    const { json: before } = await owner.as("GET", org.url + "/invitations?status=expired");
    assert.ok(before.data.some((i: { id: string }) => i.id === made.id));
    assert.equal((await owner.as("POST", url + "/resend")).json.status, "pending");
    assert.equal((await owner.as("DELETE", url)).status, 204);
    assert.equal((await owner.as("DELETE", url)).status, 204);
    assert.equal((await owner.as("POST", url + "/resend")).code, "resource.conflict");
    assert.deepEqual(await f.mails(guest.email), []);
  });
  await t.test("one address gets at most five an hour, from everyone together", async () => {
    const address = uuid() + "@example.test";
    for (let i = 0; i < 5; i++) {
      const place = await f.organization(await fresh());
      const by = await f.person();
      await f.join(place, by, "org_admin");
      assert.equal((await invite(by.as, place, address)).status, 201);
    }
    const r = await invite(owner.as, org, address);
    assert.equal(r.status, 429);
    assert.equal(r.code, "rate_limit.exceeded");
    const wait = Number(r.headers["retry-after"]);
    assert.ok(Number.isInteger(wait) && wait > 3500 && wait <= 3600, String(wait));
  });
  await t.test("nobody invites above what they may give", async () => {
    const admin = await fresh();
    await f.join(org, admin, "org_admin");
    const member = await fresh();
    await f.join(org, member, "member");
    const to = () => uuid() + "@example.test";
    for (const role of ["org_owner", "security_admin", "billing_admin"])
      assert.equal((await invite(admin.as, org, to(), role)).code, "policy.self_elevation", role);
    assert.equal((await invite(member.as, org, to())).code, "auth.forbidden");
    const stale = admin.session({ mfaAt: now() - 901 });
    assert.equal((await invite(stale, org, to(), "org_admin")).code, "auth.step_up_required");
    assert.equal((await invite(stale, org, to(), "member")).status, 201);
    // An admin can neither send nor withdraw what only an owner may give.
    const { json: made } = await invite(owner.as, org, to(), "security_admin");
    const url = org.url + "/invitations/" + made.id;
    assert.equal((await admin.as("DELETE", url)).code, "policy.self_elevation");
    assert.equal((await admin.as("POST", url + "/resend")).code, "policy.self_elevation");
  });
  await t.test("losing a role withdraws the invitations it allowed", async () => {
    const admin = await fresh("Abena Sarpong");
    await f.join(org, admin, "org_admin");
    const guest = await fresh();
    const { json: made } = await invite(admin.as, org, guest.email);
    const body = { token: await tokenFor(f, guest.email) };
    const changed = await owner.as("PATCH", org.url + "/members/" + admin.wire, {
      body: { role: "member" },
      revision: 1,
    });
    assert.equal(changed.status, 200);
    assert.equal((await guest.as("POST", PATH + "accept", { body })).status, 404);
    const { json } = await owner.as("GET", org.url + "/invitations?status=revoked");
    assert.ok(json.data.some((i: { id: string }) => i.id === made.id));
    assert.deepEqual(await f.mails(guest.email), []);
    const notice = await f.mails(admin.email, "member.role_changed");
    const { time, ...values } = notice[0]!.values;
    assert.ok(Math.abs(Date.now() - Date.parse(String(time))) < 60000);
    assert.deepEqual(values, {
      organization: org.name,
      role: "member",
      former_role: "org_admin",
      by: "Ama Mensah",
    });
  });
  await t.test("a smaller role keeps the invitations that it allows as well", async () => {
    const admin = await fresh();
    await f.join(org, admin, "org_owner");
    const send = async (role: string) => {
      const made = await invite(admin.as, org, (await fresh()).email, role);
      assert.equal(made.status, 201, JSON.stringify(made.json));
      return made.json.id as string;
    };
    const large = await send("security_admin"),
      small = await send("member");
    const changed = await owner.as("PATCH", org.url + "/members/" + admin.wire, {
      body: { role: "org_admin" },
      revision: 1,
    });
    assert.equal(changed.status, 200);
    assert.equal((await f.trail(org)).at(-1).details.invitations_withdrawn, 1);
    const { json } = await owner.as("GET", org.url + "/invitations?limit=100");
    const status = (id: string) => json.data.find((i: { id: string }) => i.id === id).status;
    assert.deepEqual([status(large), status(small)], ["revoked", "pending"]);
  });
  await t.test("coming back starts a new membership with a higher revision", async () => {
    const guest = await fresh();
    const enter = async () => {
      await invite(owner.as, org, guest.email);
      const body = { token: await tokenFor(f, guest.email) };
      assert.equal((await guest.as("POST", PATH + "accept", { body })).status, 200);
      return (await owner.as("GET", org.url + "/members/" + guest.wire)).json;
    };
    const first = await enter();
    assert.equal(first.revision, 1);
    assert.equal((await guest.as("POST", org.url + "/leave")).status, 204);
    const second = await enter();
    // An editor who still holds the first version cannot change the new membership by accident.
    assert.equal(second.revision, 2);
    assert.ok(second.joined_at > first.joined_at);
  });
});

test("seats", async (t) => {
  const f = await setup();
  t.after(f.close);
  await t.test("members and open invitations count when inviting", async () => {
    const owner = await f.person();
    const org = await f.seeded(owner, { seats: 2 });
    const { json: made } = await invite(owner.as, org, uuid() + "@example.test");
    const full = await invite(owner.as, org, uuid() + "@example.test");
    assert.deepEqual([full.status, full.code], [403, "entitlement.limit_reached"]);
    await owner.as("DELETE", org.url + "/invitations/" + made.id);
    assert.equal((await invite(owner.as, org, uuid() + "@example.test")).status, 201);
  });
  await t.test("two people race for the last seat: one gets it", async () => {
    const owner = await f.person();
    const org = await f.seeded(owner, { seats: 3 });
    const guests: Person[] = [await f.person("Kofi Boateng"), await f.person("Efua Owusu")];
    const tokens: string[] = [];
    for (const g of guests) {
      assert.equal((await invite(owner.as, org, g.email)).status, 201);
      tokens.push(await tokenFor(f, g.email));
    }
    // Someone else takes one of the two seats that were free when both were invited.
    await f.join(org, await f.person(), "member");
    const accept = (i: number) =>
      guests[i]!.as("POST", PATH + "accept", { body: { token: tokens[i]! } });
    const answers = await Promise.all([accept(0), accept(1)]);
    const loser = answers.findIndex((a) => a.status !== 200);
    assert.equal(answers[1 - loser]!.status, 200);
    assert.deepEqual(
      [answers[loser]!.status, answers[loser]!.code],
      [403, "entitlement.limit_reached"],
    );
    assert.equal((await owner.as("GET", org.url + "/members")).json.data.length, 3);
    // The invitation stays open, so the refused person can try again once a seat is free.
    assert.equal((await guests[1 - loser]!.as("POST", org.url + "/leave")).status, 204);
    assert.equal((await accept(loser)).status, 200);
  });
  await t.test("the application cannot raise its own limits", async () => {
    const org = await f.seeded(await f.person(), { seats: 2 });
    for (const sql of [
      "UPDATE control.tenant_entitlements SET seat_limit=NULL",
      "DELETE FROM control.tenant_entitlements",
    ])
      await assert.rejects(
        scoped(f.db, cfg, { tenant: org.tenant }, (tx) => tx.query(sql)),
        { code: "42501" },
      );
  });
  await t.test("200 open invitations are the most", async () => {
    const owner = await f.person();
    const org = await f.seeded(owner);
    await scoped(f.db, cfg, { tenant: org.tenant }, (tx) =>
      tx.query(
        `INSERT INTO control.invitations
 (id,tenant_id,organization_id,email,role,token_hash,expires_at,created_by)
 SELECT gen_random_uuid(),$1,$2::uuid,n||'@example.test','member',sha256(convert_to($2::text||n,'UTF8')),now()+interval '1 day',$3
 FROM generate_series(1,$4::int) n`,
        [org.tenant, org.uuid, owner.id, limits.pendingInvitations],
      ),
    );
    const r = await invite(owner.as, org, uuid() + "@example.test");
    assert.deepEqual([r.status, r.code], [429, "quota.exceeded"]);
  });
});
