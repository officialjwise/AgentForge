// Every role and every operation, asked over HTTP and compared with the approved matrix. The file is
// read here on its own, so a mistake in the engine shows as well.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import file from "@agentforge/contracts/authz/platform-matrix.v1.json";
import { operations } from "../../src/admin/app.module";
import { Desk } from "../../src/admin/authz/desk";
import type { Role, Source, Verb } from "../../src/admin/authz/engine";
import type { Call } from "../../src/api/http";
import { unsafe, type Operation } from "../../src/api/operation";
import { context } from "../../src/common/correlation/context";
import type { Asker } from "../integration/asking";
import { quiet } from "../integration/setup";
import { bodyOf, send, unknownId } from "../integration/world";
import { bureau, id, shared, type Colleague } from "./staff";
const { roles, rows, actions }: Source = file;
const governed = (operations as readonly Operation[]).filter((op) => op.duty);
const changing = governed.filter((op) => unsafe(op.method));
// What each change asks of the matrix. Every other change needs one of the three verbs in doing.
const doing: readonly Verb[] = ["change", "execute", "propose"];
const asks: Readonly<Record<string, readonly Verb[]>> = {
  approve: ["approve"],
  reject: ["approve"],
  // Whoever has asked for something can take it back.
  cancel: ["approve", "propose"],
  completeReview: ["change"],
  closePlatformFinding: ["change"],
  requestSupportAccess: ["consent"],
  issueSupportTicket: ["consent"],
  endSupportAccess: ["execute", "own"],
  // Changes nothing and says what a change would do.
  previewPlatformSetting: ["read"],
};
function permits(op: Operation, role: string) {
  return [op.duty!].flat().some((action) => {
    const { row, cells = rows.find((r) => r.row === row)!.cells } = actions[action]!;
    const verbs = cells[role] ?? [];
    if (!unsafe(op.method)) return verbs.length > 0;
    return (asks[op.id] ?? doing).some((v) => verbs.includes(v));
  });
}
async function office(t: TestContext) {
  const f = await bureau();
  t.after(async () => {
    await f.reset();
    // What was announced here is not for the tests that follow.
    await f.root.query("DELETE FROM control.notices");
    await f.close();
  });
  return f;
}
// A valid request about something that does not exist.
function about(op: Operation, as: Asker) {
  const { params = {} } = op;
  const body = bodyOf(op) as Record<string, unknown> | undefined;
  // It is about an organization or about a person.
  if (op.id === "openDataRequest") delete body!.organization_id;
  return send(
    op,
    as,
    Object.fromEntries(Object.entries(params).map(([k, s]) => [k, unknownId(s)])),
    body,
  );
}

test("every role can ask over HTTP for what the approved matrix gives it, and for nothing else", async (t) => {
  const f = await office(t);
  let asked = 0;
  for (const role of [undefined, ...(Object.keys(roles) as Role[])]) {
    const who = await f.colleague(role ? [role] : [], "Somebody " + (role ?? "without a role"));
    for (const op of governed) {
      const a = await about(op, who.as);
      const may = !!role && permits(op, role);
      assert.equal(
        a.code !== "auth.forbidden",
        may,
        `${op.id} as ${role}: ${a.status} ${JSON.stringify(a.json)?.slice(0, 200)}`,
      );
      asked++;
    }
  }
  t.diagnostic(`${governed.length} operations, ${asked} requests`);
});

test("no change is made with a second factor that is too old or too weak", async (t) => {
  const f = await office(t);
  const window = 300;
  for (const op of changing) {
    const role = (Object.keys(roles) as Role[]).find((r) => permits(op, r));
    assert.ok(role, op.id);
    const who = await f.colleague([role]);
    const at = f.clock.seconds;
    // It says what would, and changes nothing.
    const looks = op.id === "previewPlatformSetting";
    for (const [mfaAt, acr] of [
      [at - window - 1, "phr"],
      [undefined, "phr"],
      [at, "mfa"],
    ] as const) {
      const a = await about(op, who.session({ mfaAt, acr }));
      if (looks) assert.notEqual(a.code, "auth.step_up_required", op.id);
      else {
        assert.deepEqual([a.status, a.code], [401, "auth.step_up_required"], op.id);
        assert.match(
          String(a.headers["www-authenticate"]),
          new RegExp(`acr_values="phr".*max_age="${window}"`),
        );
      }
    }
    // Shortly before that it still counts. The unit test tries the second itself.
    const a = await about(op, who.session({ mfaAt: f.clock.seconds - window + 10 }));
    assert.notEqual(a.code, "auth.step_up_required", op.id);
  }
  t.diagnostic(`${changing.length} operations`);
});

test("a change that does not say what it takes is closed to whoever may only look", async (t) => {
  const f = await office(t);
  const desk = new Desk(f.db, { ...shared, cursor: id.cursor }, id.factor, quiet, f.clock.now);
  // An operation that nobody has written yet.
  const ask = (who: Colleague, method: string) => {
    const op = { id: "syntheticOperation", method, duty: "notice.publish" };
    const call = { op, principal: who.principal, ctx: context({}), params: {}, query: {} };
    return desk
      .run(call as unknown as Call, () => Promise.resolve("done"))
      .then(
        (reply) => reply.body,
        (e: { code?: string }) => e.code,
      );
  };
  const auditor = await f.colleague(["platform_auditor"]),
    infra = await f.colleague(["infrastructure_administrator"]);
  assert.equal(await ask(auditor, "GET"), "done");
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(await ask(auditor, method), "auth.forbidden", method);
    assert.equal(await ask(infra, method), "done", method);
  }
});
