// What the administration decides with. The approved matrix is read here on its own, and every role,
// action and condition is compared with what the engine says.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import file from "@agentforge/contracts/authz/platform-matrix.v1.json";
import {
  abilities,
  actions,
  apart,
  decide,
  elevated,
  load,
  roles,
  rules,
  type Action,
  type Asked,
  type Source,
  type Verb,
} from "../../src/admin/authz/engine";
import { labelled } from "../../src/admin/authz/labels";
import { operations } from "../../src/admin/app.module";
import { concerning } from "../../src/admin/trails";
const source: Source = file;
const at = 1800000000,
  window = 300;
const asked = (held: readonly string[], factorAt: number | undefined = at): Asked => ({
  roles: held,
  now: at,
  factorAt,
  window,
});
const verbs = Object.keys(file.verbs) as Verb[];
const quiet = ["read", "own"];
// The class and the cells of an action as the file has them, without the engine.
function entry(id: string) {
  const action = source.actions[id]!;
  const row = action.row && source.rows.find((r) => r.row === action.row);
  const { class: of, cells } = row || action;
  return { of: of!, cells: cells! };
}
test("every role, action and condition is decided as the approved matrix says", () => {
  // When the second factor was used, and whether that is recent enough for a change.
  const factors: readonly (readonly [number | undefined, boolean])[] = [
    [undefined, false],
    [at - window - 1, false],
    [at - window, true],
    [at, true],
    // The provider's clock runs a little ahead.
    [at + 5, true],
  ];
  let decided = 0;
  assert.deepEqual(actions, Object.keys(source.actions));
  for (const action of actions)
    for (const role of Object.keys(source.roles))
      for (const verb of verbs)
        for (const [factor, recent] of factors)
          for (const looking of [false, true]) {
            const { of, cells } = entry(action);
            const may = of !== "D" && (cells[role] ?? []).includes(verb);
            const d = decide(action, [verb], { ...asked([role]), factorAt: factor }, looking);
            const reason =
              of === "D"
                ? "prohibited"
                : !may
                  ? "role_not_permitted"
                  : looking || recent || quiet.includes(verb)
                    ? "allowed"
                    : "step_up_required";
            const about = [action, role, verb, factor, looking].join(" ");
            assert.deepEqual(
              [d.reason, d.effect, d.class, d.role],
              [reason, reason === "allowed" ? "allow" : "deny", of, may ? role : undefined],
              about,
            );
            decided++;
          }
  assert.equal(decided, 50 * 9 * verbs.length * 10);
});
test("several roles together allow what each of them allows, and nothing more", async () => {
  const known = Object.keys(source.roles);
  await fc.assert(
    fc.property(
      fc.constantFrom(...actions),
      fc.subarray([...known, "org_owner", "somebody"]),
      fc.subarray(verbs, { minLength: 1 }),
      (action, held, wanted) => {
        const { of, cells } = entry(action);
        const may =
          of !== "D" && wanted.some((v) => held.some((r) => (cells[r] ?? []).includes(v)));
        const d = decide(action, wanted, asked(held));
        assert.equal(d.effect === "allow", may);
        if (!held.length) assert.equal(d.reason, of === "D" ? "prohibited" : "no_grant");
        if (may) assert.ok(cells[d.role!]!.includes(d.verb!) && wanted.includes(d.verb!));
        const shown = abilities(held).find((a) => a.action === action);
        assert.equal(
          !!shown,
          held.some((r) => (cells[r] ?? []).length > 0),
        );
      },
    ),
    { numRuns: 5000 },
  );
});
test("taking a role away never allows more", () => {
  const may = (action: Action, held: readonly string[], wanted: Verb[], factorAt?: number) =>
    decide(action, wanted, { ...asked(held), factorAt }).effect === "allow";
  // One role can only hide what another one allows when a request is about more than one verb.
  for (const action of actions)
    for (const kept of roles)
      for (const wanted of verbs.flatMap((one) => verbs.map((two) => [one, two])))
        for (const factorAt of [undefined, at])
          if (may(action, [kept], wanted, factorAt))
            for (const gone of roles)
              assert.ok(
                may(action, [gone, kept], wanted, factorAt),
                [action, gone, kept, ...wanted].join(" "),
              );
});
// Every decision that somebody carries out or requests is about a customer or it is not. Whoever adds
// one has to say which, because a customer finds what concerns them in their own trail.
test("every governed decision is known to concern customers or not to", () => {
  const others: readonly Action[] = [
    "staff.appoint",
    "staff.elevate",
    "staff.reinstate",
    "staff.reinstate.elevated",
    "staff.suspend",
    "staff.sessions.revoke",
    "staff.grant.revoke",
    "staff.authenticators.reset",
    // A ticket opens nothing by itself. Every read with it stands in the customer's trail.
    "support.ticket.issue",
    "policy.tighten",
    "policy.broaden",
    "flag.sensitive.change",
    "maintenance.start",
    "audit.export",
    "recovery.cancel",
  ];
  const governed = actions.filter((a) => ["A", "B", "C", "consent"].includes(rules[a].class));
  assert.deepEqual([...others, ...concerning].sort(), [...governed].sort());
});
test("nobody holds roles together that the owner has separated", () => {
  for (const one of roles)
    for (const two of roles) {
      const pair = [one, two];
      const separated =
        one !== two &&
        (pair.includes("platform_auditor") ||
          (pair.includes("finance_administrator") && pair.includes("super_administrator")));
      assert.equal(apart([one], two), separated, pair.join(" "));
    }
  assert.ok(apart(["customer_support_agent", "finance_administrator"], "super_administrator"));
  assert.ok(!apart([], "platform_auditor"));
  assert.deepEqual(
    [...elevated],
    ["platform_owner", "super_administrator", "security_administrator"],
  );
});
test("a matrix with something unknown in it stops the process", () => {
  const changed = (row: Partial<Source["rows"][number]>, more: Partial<Source> = {}): Source => ({
    policy_version: "test",
    roles: { owner: {} },
    rows: [{ row: 1, title: "", class: "A", phase: "3C", cells: { owner: ["execute"] }, ...row }],
    actions: { "thing.do": { row: 1 } },
    ...more,
  });
  assert.deepEqual(load(changed({}))["thing.do"], { class: "A", cells: { owner: ["execute"] } });
  for (const wrong of [
    changed({ class: "E" }),
    changed({ cells: { owner: [] } }),
    changed({ cells: { owner: ["erase"] } }),
    changed({ cells: { nobody: ["execute"] } }),
    // Class A is carried out at once, so nobody approves it. Class C is never carried out alone.
    changed({ cells: { owner: ["approve"] } }),
    changed({ class: "C", cells: { owner: ["execute"] } }),
    changed({ class: "B", cells: { owner: ["change"] } }),
    changed({ class: "D", cells: { owner: ["read"] } }),
    changed({ class: "read", cells: { owner: ["change"] } }),
    changed({}, { actions: { "thing.do": { row: 2 } } }),
    changed({}, { actions: { "thing.do": { class: "A" } } }),
    // Nothing becomes routine by itself.
    changed({ class: "routine", cells: { owner: ["change"] } }),
  ])
    assert.throws(() => load(wrong), /^Error: Platform matrix: thing\.do/);
});
// FR-ADM-007: a grant, a wider policy, access to what customers own or the end of a containment.
test("nothing weighty can be made routine, whatever the file says", () => {
  const weighty = actions.filter((a) => ["B", "C", "D", "consent"].includes(rules[a].class));
  assert.ok(weighty.includes("staff.appoint") && weighty.includes("organization.reinstate"));
  for (const action of weighty) {
    const { cells } = entry("notice.publish");
    const from = { ...source, actions: { [action]: { class: "routine", cells } } };
    assert.throws(() => load(from), /routine$/, action);
  }
});
test("an operation that can change something and has no label stops the process", () => {
  assert.equal(labelled(operations), operations);
  const swapped = (id: string, duty: string | readonly string[] | undefined) =>
    operations.map((o) => {
      const { duty: _, ...rest } = o;
      return o.id !== id ? o : { ...rest, ...(duty === undefined ? {} : { duty }) };
    });
  for (const { id, method, duty } of operations)
    if (method !== "GET" && duty && id !== "previewPlatformSetting") {
      assert.throws(() => labelled(swapped(id, undefined)), /needs a label$/, id);
      // The label of an operation that only reads would let it change something without any rule.
      assert.throws(() => labelled(swapped(id, "staff.read")), /needs a label$/, id);
      assert.throws(() => labelled(swapped(id, [duty].flat().concat("staff.read"))), /label$/, id);
    }
  assert.throws(() => labelled(swapped("suspendStaff", "staff.erase")), /unknown action/);
  // An exception that nothing uses any more would wait for whatever takes its name.
  assert.throws(() => labelled(operations.filter((o) => o.id !== "signOutStaff")), /signOutStaff$/);
});
