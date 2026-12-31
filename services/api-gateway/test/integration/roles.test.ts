// The permission matrix, as a caller meets it: every operation, for every role, over HTTP. The
// expected answers come from the hand-written table, not from the matrix the gateway reads.
import assert from "node:assert/strict";
import test from "node:test";
import type { Operation } from "../../src/api/operation";
import { operations } from "../../src/app.module";
import { matrix, roleNames } from "../../src/authz/engine";
import { internal } from "../../src/common/ids";
import { authority, conditional, consequential, personal, privileged } from "../authority";
import { issuer } from "../issuer";
import { parties, setup, type Person } from "./setup";
import { syntheticStore } from "./synthetic-evidence";
import { assigned, bodyOf, requested, send, wanted, world, type World } from "./world";
const inside = (operations as readonly Operation[]).filter((op) => op.action);
const inCases = inside.filter((op) => op.path.includes("/cases"));
const isCaseRole = (role: string) => (roleNames.case as readonly string[]).includes(role);
// The role of a personal workspace exists only there. personal.test.ts covers it.
const caseRoles = roleNames.case.filter((r) => r !== personal);
// Who learns which cases from the time of a personal workspace wait: these, and that person.
const guardian = (role: string) => role === "org_owner" || role === "security_admin";
const looking = conditional["that person, an owner or a security administrator"]!;
const may = (role: string, op: Operation) =>
  (authority[role]!.has(op.action!) || (isCaseRole(role) && authority.member!.has(op.action!))) &&
  (!looking.includes(op.action!) || guardian(role));

test("roles over HTTP", async (t) => {
  // Service identities get their credentials from a provider.
  const idp = await issuer(parties);
  const f = await setup({ issuer: idp, named: true, store: syntheticStore() });
  t.after(() => f.close());
  let cases = 0;
  // Somebody with exactly one role: in the organization, or in the case and otherwise a member.
  async function enter(w: World, role: string) {
    const who = await f.signedIn(await f.person());
    await f.join(w, who, isCaseRole(role) ? "member" : role);
    if (isCaseRole(role)) await assigned(f, w, who, role);
    return who;
  }
  // The world in which an operation can succeed at all.
  const scene = (op: Operation) =>
    world(f, {
      converted: op.historical,
      gone: op.id === "requestCaseRecovery",
      agreed: op.id === "revokeSupportAccess",
    });
  async function attempt(op: Operation, w: World, who: Person, as = who.as) {
    cases++;
    // Only one's own request can be taken back, and whoever asked for a step can look at the request about it.
    const ids =
      op.id === "cancelExport"
        ? { ...w.ids, export_id: await wanted(f, w, who) }
        : op.id === "getStepApproval" || op.id === "withdrawApproval"
          ? { ...w.ids, approval_id: (await requested(f, { ...w, project: projectOf(w) }, who)).id }
          : w.at(op);
    // And only one's own former workspace can be handed over.
    if (op.id === "requestCaseHandover") await formerly(w, who);
    return send(op, as, ids, wellFormed(op, w));
  }
  const formerly = (w: World, who: Person) =>
    f.beyond("UPDATE control.personal_workspaces SET owner_id=$2 WHERE organization_id=$1", [
      w.uuid,
      who.id,
    ]);
  // The lead of a case has to be somebody who is there.
  const wellFormed = (op: Operation, w: World) => {
    const body = bodyOf(op);
    if (!body || typeof body !== "object") return body;
    if ("lead_id" in body) return { ...body, lead_id: w.member.wire };
    // A vote names what the voter was shown.
    if (op.path.includes("{approval_id}")) return { ...body, request_hash: w.request_hash };
    return body;
  };
  const projectOf = (w: World) => internal("prj", w.ids.project_id!)!;
  // A second case or project of the same organization.
  async function another(w: World, place: "case" | "project", historical = false) {
    const scope = {
      purpose: "exercise",
      source_ids: ["other"],
      ...(historical ? { ingested_from: "2020-01-15T00:00:00Z" } : {}),
    };
    const made = await w.owner.as("POST", `${w.url}/${place}s`, {
      body:
        place === "case"
          ? { title: "Other", scope }
          : { name: "Other", slug: "other", visibility: "private" },
    });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    return { ...w.ids, [place + "_id"]: made.json.id as string };
  }
  await t.test("every operation lets in exactly the roles that may do it", async () => {
    for (const op of inside)
      for (const role of roleNames.organization) {
        const w = await scene(op);
        const a = await attempt(op, w, await enter(w, role));
        const at = `${op.id} as ${role}: ${a.status} ${a.code ?? ""}`;
        // Someone who may not see a case is not told that it exists.
        const seeing = op.historical ? guardian(role) : authority[role]!.has("case.read");
        // Nor is somebody who neither asked for a step nor could agree to it told of the request.
        const hidden =
          op.path.includes("{approval_id}") || (op.path.includes("{case_id}") && !seeing);
        if (may(role, op)) {
          assert.equal(a.status, op.status, at);
          continue;
        }
        if (hidden) assert.deepEqual([a.status, a.code], [404, "resource.not_found"], at);
        else assert.deepEqual([a.status, a.code], [403, "auth.forbidden"], at);
        // The trail knows better: what was refused, and about which case or project.
        const [entry, ...more] = await f.trail(w);
        const place = /\{(case|project|approval)_id\}/.exec(op.path)?.[1];
        // An entry about a request also says which step it is about, by its fingerprints.
        const { action, operation, ...rest } = entry.details;
        assert.equal(rest.request_hash, place === "approval" ? w.request_hash : undefined, at);
        if (place !== "approval") assert.deepEqual(rest, {}, at);
        assert.deepEqual(
          [entry.action, entry.outcome, entry.target_type, entry.target, action, operation, more],
          [
            "access.denied",
            "denied",
            place ?? "operation",
            place ? w.at(op)[place + "_id"] : op.id,
            op.action,
            place ? op.id : undefined,
            [],
          ],
          at,
        );
      }
  });
  await t.test("and exactly the roles in a case", async () => {
    for (const op of inCases)
      for (const role of caseRoles) {
        const w = await world(f);
        const a = await attempt(op, w, await enter(w, role));
        const at = `${op.id} as ${role}: ${a.status} ${a.code ?? ""}`;
        if (may(role, op)) assert.equal(a.status, op.status, at);
        else assert.deepEqual([a.status, a.code], [403, "auth.forbidden"], at);
      }
  });
  await t.test("a role in one case is none in another", async () => {
    for (const op of inCases.filter((o) => o.path.includes("{case_id}"))) {
      const w = await world(f),
        who = await enter(w, "case_lead");
      const a = await send(op, who.as, await another(w, "case"));
      assert.deepEqual([a.status, a.code], [404, "resource.not_found"], op.id);
      cases++;
    }
  });
  await t.test("a role in one project is none in another", async () => {
    for (const op of inside.filter((o) => o.path.includes("{project_id}"))) {
      const w = await world(f),
        who = await enter(w, "member");
      await assigned(f, w, who, "project_admin");
      const a = await send(op, who.as, await another(w, "project"));
      assert.deepEqual([a.status, a.code], [404, "resource.not_found"], op.id);
      cases++;
    }
  });
  // People and evidence are not in one place only: a person can work in several, and the store
  // knows which evidence a case may see.
  await t.test("anything else is found in its own case or project and in no other", async () => {
    const address = /\{(case|project)_id\}.*\{(?!user_id|evidence_id)\w+\}/;
    for (const op of inside) {
      const place = address.exec(op.path)?.[1] as "case" | "project" | undefined;
      if (!place) continue;
      const w = await scene(op),
        ids = await another(w, place, op.historical);
      // Somebody with every right in both. Only one's own request can be taken back, and nobody
      // decides about their own.
      const who = op.historical
        ? await enter(w, "security_admin")
        : op.id === "cancelExport"
          ? w.member
          : w.owner;
      if (place === "case" && !op.historical) await assigned(f, { ...w, ids }, who, "case_lead");
      const a = await send(op, who.as, ids);
      assert.deepEqual([a.status, a.code], [404, "resource.not_found"], op.id);
      // Nothing happened to it, so the right address still works.
      assert.equal((await send(op, who.as, w.at(op))).status, op.status, op.id);
      cases += 2;
    }
  });
  await t.test("a change made for another version is refused", async () => {
    for (const op of inside.filter((o) => o.revision)) {
      const w = await world(f);
      const a = await send(op, w.owner.as, w.ids, bodyOf(op), 2);
      assert.deepEqual([a.status, a.code], [412, "precondition.failed"], op.id);
      assert.equal((await send(op, w.owner.as, w.ids)).status, op.status, op.id);
      cases += 2;
    }
  });
  await t.test("a privileged role without a second factor can look and not touch", async () => {
    for (const op of inside)
      for (const role of privileged) {
        if (role === personal || !authority[role]!.has(op.action!)) continue;
        const w = await scene(op),
          who = await enter(w, role);
        const a = await attempt(op, w, who, who.session({ mfaAt: undefined }));
        const at = op.id + " as " + role;
        if (consequential(op.action!)) {
          assert.deepEqual([a.status, a.code], [401, "auth.step_up_required"], at);
          assert.match(String(a.headers["www-authenticate"]), /acr_values="mfa", max_age="900"$/);
        } else assert.equal(a.status, op.status, at);
      }
  });
  await t.test(
    "whatever is always recorded leaves an entry, whatever is not leaves none",
    async () => {
      for (const op of inside) {
        const role = [...roleNames.organization, ...caseRoles].find((r) => may(r, op))!;
        const w = await scene(op),
          who = await enter(w, role);
        const a = await attempt(op, w, who);
        assert.equal(a.status, op.status, op.id + " " + JSON.stringify(a.json));
        const trail = await f.trail(w);
        const { record } = matrix.actions[op.action!]!;
        assert.equal(trail.length, record === "always" ? 1 : 0, op.id);
        for (const e of trail) {
          assert.deepEqual([e.actor_id, e.outcome], [who.wire, "allowed"]);
          assert.match(e.decision_id, /^pdc_/);
          assert.equal(e.policy_version, matrix.policy_version);
          // An entry about something in a case says which case.
          if (op.path.includes("{case_id}")) assert.equal(e.target, w.at(op).case_id, op.id);
        }
      }
    },
  );
  t.diagnostic(`${inside.length} operations, ${cases} requests`);
});
