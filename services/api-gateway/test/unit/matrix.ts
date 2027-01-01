import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv/dist/2020";
import fc from "fast-check";
import contract from "@agentforge/contracts/authz/decision.v1.schema.json";
import source from "@agentforge/contracts/authz/permission-matrix.v1.json";
import askers from "@agentforge/contracts/policy/askers.v1.json";
import { external } from "../../src/common/ids";
import {
  authorize,
  load,
  matrix,
  permissions,
  roleNames,
  type Decision,
  type Facts,
  type Reason,
} from "../../src/authz/engine";
import {
  authority,
  conditional,
  consequential,
  gives,
  personal,
  privileged,
  serviceMay,
} from "../authority";
const roles: readonly string[] = Object.values(roleNames).flat();
const actions = Object.keys(matrix.actions);
const at = 1800000000;
// A request to agree to a step that names every role it can.
const naming = ["project_maintainer", "project_admin", "security_admin", "org_admin", "org_owner"];
const request = (asked_by: readonly string[], changes: Partial<Facts["approval"]> = {}) => ({
  approval: { asked_by, approver_role: naming, mfa: true, ...changes },
});
const grant = (role: string) => ({ role, valid_from: at - 60, valid_until: null });
// Every fact a condition could ask about is in order.
const facts = (held: readonly string[], changes: Partial<Facts> = {}): Facts => ({
  now: at,
  principal: { type: "user", id: "me" },
  tenant_active: true,
  // Each role in the kind of organization it exists in.
  governance: held.includes(personal) ? "personal" : "managed",
  grants: held.map(grant),
  mfa_at: at - 10,
  mfa_required: "privileged_roles",
  mfa_max_age: 900,
  project: { visibility: "organization" },
  environment_class: "development",
  requested_by: "someone else",
  ...request(["someone else"]),
  personal_owner: "caller",
  target: { principal_id: "someone else", roles: [] },
  ...changes,
});
// Two actions exclude each other: one is for the person whose workspace it was, the other for the
// time after that person has gone.
const inOrder = (held: readonly string[], action: string, changes: Partial<Facts> = {}) =>
  facts(held, {
    ...(asks("that person is gone", action) ? { personal_owner: "gone" } : {}),
    ...(asks(asker, action) || asks(party, action) ? request(["me", "someone else"]) : {}),
    ...changes,
  });
const asker = "whoever asked for the step",
  party = "whoever asked for the step or can agree to it",
  named = "one of the roles that the request names";
const asks = (condition: string, action: string) => conditional[condition]!.includes(action);
const oversight = ["org_owner", "org_admin", "security_admin", "auditor"];
const unknownRole = (action: string): Reason =>
  asks("role in the case", action) ? "case_membership_required" : "role_not_permitted";
interface Toggle {
  readonly name: string;
  readonly change: (role: string) => Partial<Facts>;
  // What the change does to someone whose role permits the action. Undefined: nothing.
  readonly effect: (role: string, action: string) => Reason | undefined;
}
const always = (reason: Reason) => () => reason;
// The request in these facts wants a second factor, unless something else is said.
const recent = (action: string) =>
  asks("recent second factor", action) ||
  asks("recent second factor if the request wants one", action);
// What somebody who did not ask can do with a request. They need one of the roles that it names.
const outside = (role: string, action: string, names = naming): Reason | undefined =>
  asks(asker, action) || ((asks(party, action) || asks(named, action)) && !names.includes(role))
    ? "role_not_permitted"
    : undefined;
const together = (action: string) => asks("managed organization", action);
// Whose workspace it was does not matter to anybody else's actions.
const former = (action: string, caller: Reason | undefined, gone: Reason | undefined) =>
  asks("asked by that person", action)
    ? caller
    : asks("that person is gone", action)
      ? gone
      : undefined;
const guardian = (role: string) => role === "org_owner" || role === "security_admin";
const looking = (role: string, action: string): Reason | undefined =>
  asks("that person, an owner or a security administrator", action) && !guardian(role)
    ? "role_not_permitted"
    : undefined;
const self = "nobody changes their own role or gives more than they may";
const toggles: readonly Toggle[] = [
  {
    name: "organization suspended",
    change: () => ({ tenant_active: false }),
    effect: always("tenant_suspended"),
  },
  { name: "no role", change: () => ({ grants: [] }), effect: always("no_grant") },
  {
    name: "role ended this second",
    change: (role) => ({ grants: [{ ...grant(role), valid_until: at }] }),
    effect: always("grant_expired"),
  },
  {
    name: "role starts next second",
    change: (role) => ({ grants: [{ ...grant(role), valid_from: at + 1 }] }),
    effect: always("grant_expired"),
  },
  {
    name: "second factor exactly 15 minutes ago",
    change: () => ({ mfa_at: at - 900 }),
    effect: () => undefined,
  },
  {
    name: "second factor a second too old",
    change: () => ({ mfa_at: at - 901 }),
    effect: (_, action) => (recent(action) ? "mfa_required" : undefined),
  },
  {
    name: "second factor in the future",
    change: () => ({ mfa_at: at + 61 }),
    effect: (_, action) => (recent(action) ? "mfa_required" : undefined),
  },
  {
    name: "no second factor",
    change: () => ({ mfa_at: undefined }),
    effect: (role, action) =>
      recent(action) || (privileged.includes(role) && consequential(action))
        ? "mfa_required"
        : undefined,
  },
  {
    name: "no second factor where everyone needs one",
    change: () => ({ mfa_at: undefined, mfa_required: "everyone" }),
    effect: always("mfa_required"),
  },
  {
    name: "about oneself",
    change: () => ({ target: { principal_id: "me", roles: [] } }),
    effect: (_, action) => (asks(self, action) ? "self_change" : undefined),
  },
  {
    name: "own request",
    change: () => ({ requested_by: "me", ...request(["someone else", "me"]) }),
    effect: (_, action) =>
      asks("someone else asked", action) ? "approver_is_requester" : undefined,
  },
  {
    name: "requester unknown",
    change: () => ({ requested_by: undefined, approval: undefined }),
    effect: (role, action) =>
      asks("someone else asked", action) ? "approver_is_requester" : outside(role, action, []),
  },
  {
    name: "nobody counts as having asked for the step",
    change: () => request([]),
    effect: (role, action) =>
      asks(named, action) ? "approver_is_requester" : outside(role, action, []),
  },
  {
    name: "somebody else asked for the step",
    change: () => request(["someone else"]),
    effect: outside,
  },
  {
    name: "the request names another role",
    change: (role) =>
      request(["someone else"], { approver_role: naming.filter((r) => r !== role) }),
    effect: (role, action) => outside(role, action, []),
  },
  {
    name: "an old second factor, and the request wants none",
    change: () => ({ mfa_at: at - 901, ...request(["someone else"], { mfa: false }) }),
    effect: (role, action) =>
      outside(role, action) ?? (asks("recent second factor", action) ? "mfa_required" : undefined),
  },
  {
    name: "the person whose workspace it was is somebody else",
    change: () => ({ personal_owner: "member" }),
    effect: (role, action) =>
      looking(role, action) ?? former(action, "not_personal_owner", "personal_owner_present"),
  },
  {
    name: "the person whose workspace it was is gone",
    change: () => ({ personal_owner: "gone" }),
    effect: (role, action) =>
      looking(role, action) ?? former(action, "not_personal_owner", undefined),
  },
  {
    name: "the person whose workspace it was is the caller",
    change: () => ({ personal_owner: "caller" }),
    effect: (_, action) => former(action, undefined, "personal_owner_present"),
  },
  {
    name: "it never was a personal workspace",
    change: () => ({ personal_owner: undefined }),
    effect: (role, action) =>
      looking(role, action) ?? former(action, "not_personal_owner", "personal_owner_present"),
  },
  {
    name: "private project",
    change: () => ({ project: { visibility: "private" } }),
    effect: (role, action) =>
      asks("private project", action) && !oversight.includes(role) && !role.startsWith("project_")
        ? "role_not_permitted"
        : undefined,
  },
  {
    name: "production",
    change: () => ({ environment_class: "production" }),
    effect: (role, action) =>
      asks("production environment", action) && role === "project_maintainer"
        ? "role_not_permitted"
        : undefined,
  },
  {
    name: "production with an old second factor",
    change: () => ({ environment_class: "production", mfa_at: at - 901 }),
    effect: (role, action) =>
      asks("production environment", action)
        ? role === "project_maintainer"
          ? "role_not_permitted"
          : "mfa_required"
        : recent(action)
          ? "mfa_required"
          : undefined,
  },
  {
    name: "nothing there",
    change: () => ({
      missing: true,
      target: undefined,
      project: undefined,
      requested_by: undefined,
      approval: undefined,
      personal_owner: undefined,
      environment_class: undefined,
    }),
    effect: looking,
  },
];

test("permission matrix", async (t) => {
  let cases = 0;
  const given = new Map<string, { action: string; decision: Decision }>();
  const decide = (action: string, f: Facts) => {
    cases++;
    const decision = authorize(matrix, action, f);
    given.set(decision.reason_code + decision.obligations.join(), { action, decision });
    return decision;
  };
  await t.test("the hand-written table covers the same roles and actions", () => {
    assert.deepEqual(Object.keys(authority).sort(), [...roles].sort());
    assert.deepEqual([...new Set(Object.values(authority).flatMap((s) => [...s]))].sort(), actions);
    for (const list of Object.values(conditional))
      for (const a of list) assert.ok(actions.includes(a), a);
    assert.deepEqual([...matrix.privileged_roles].sort(), [...privileged].sort());
    assert.deepEqual([...matrix.service_actions].sort(), serviceMay);
  });
  await t.test("every role against every action", () => {
    for (const role of roles)
      for (const action of actions) {
        const d = decide(action, inOrder([role], action));
        const may = authority[role]!.has(action);
        const otherwise =
          role === personal && together(action) ? "personal_workspace" : unknownRole(action);
        assert.deepEqual(
          [d.effect, d.reason_code],
          may ? ["allow", "allowed"] : ["deny", otherwise],
          role + " " + action,
        );
        assert.equal(d.policy_version, matrix.policy_version);
        assert.deepEqual(
          d.obligations,
          may && action === "evidence.read_metadata" ? ["redact"] : [],
        );
      }
  });
  await t.test("every condition, one at a time, for every role and action", () => {
    for (const { name, change, effect } of toggles)
      for (const role of roles)
        for (const action of actions) {
          const d = decide(action, inOrder([role], action, change(role)));
          const at = `${name}: ${role} ${action}`;
          if (authority[role]!.has(action))
            assert.equal(d.reason_code, effect(role, action) ?? "allowed", at);
          // No change of circumstances helps someone whose role does not permit the action.
          else assert.equal(d.effect, "deny", at);
        }
  });
  await t.test("the governance of an organization decides who it is for", () => {
    for (const role of roles)
      for (const action of actions) {
        const may = authority[role]!.has(action);
        // One person alone lets nobody in, however many roles they have.
        const alone = decide(action, inOrder([role], action, { governance: "personal" }));
        if (together(action)) assert.equal(alone.reason_code, "personal_workspace", action);
        else assert.equal(alone.effect === "allow", may, role + " " + action);
        // The role of that person counts for nothing where others govern too.
        const managed = decide(action, inOrder([role], action, { governance: "managed" }));
        assert.equal(managed.effect === "allow", may && role !== personal, role + " " + action);
        // A value that nobody knows has the rights of neither.
        const unknown = decide(
          action,
          inOrder([role], action, { governance: "shared" as Facts["governance"] }),
        );
        assert.equal(
          unknown.effect === "allow",
          may && role !== personal && !together(action),
          role + " " + action,
        );
      }
  });
  await t.test("whoever may ask for a step is whoever the process for decisions lets ask", () => {
    const [ask, settle, folder] = ["step.ask", "step.settle", "step.folder"].map((a) =>
      [...matrix.actions[a]!.allow].sort(),
    );
    for (const [step, { organization, project }] of Object.entries(askers.actions))
      assert.deepEqual(
        [...organization, ...project].sort(),
        step === "run.settle" ? settle : step === "folder.open" ? folder : ask,
        step,
      );
  });
  await t.test("no program can ask for a step, see a request or say anything about one", () => {
    for (const action of actions.filter((a) => /^(approval|step)\./.test(a)))
      for (const id of ["me", "robot"]) {
        const f = facts(roles, {
          principal: { type: "service", id },
          service_actions: actions,
          ...request(["someone else"]),
        });
        assert.equal(decide(action, f).reason_code, "service_not_permitted", action);
      }
  });
  await t.test("every role that could be given or taken away", () => {
    for (const role of roles)
      for (const action of conditional[self]!)
        for (const target of roles)
          for (const mfa_at of [at - 10, at - 901]) {
            const d = decide(
              action,
              facts([role], { mfa_at, target: { principal_id: "someone else", roles: [target] } }),
            );
            const needsRecent =
              recent(action) ||
              (asks("recent second factor for a privileged role", action) &&
                privileged.includes(target));
            const expected: Reason = !authority[role]!.has(action)
              ? role === personal && together(action)
                ? "personal_workspace"
                : "role_not_permitted"
              : !gives[role]?.includes(target)
                ? "role_not_grantable"
                : needsRecent && mfa_at < at - 900
                  ? "mfa_required"
                  : "allowed";
            assert.equal(d.reason_code, expected, `${role} ${action} ${target}`);
          }
    // A change of role takes one away and gives another. Both must be the actor's to give.
    const swap = facts(["org_admin"], {
      target: { principal_id: "someone else", roles: ["security_admin", "member"] },
    });
    assert.equal(decide("member.manage", swap).reason_code, "role_not_grantable");
  });
  await t.test("two roles together permit what either permits", () => {
    for (const a of roles)
      for (const b of roles)
        for (const action of actions) {
          const alone = [a, b].includes(personal);
          assert.equal(
            decide(action, inOrder([a, b], action)).effect === "allow",
            (authority[a]!.has(action) || authority[b]!.has(action)) &&
              !(alone && together(action)),
            `${a} + ${b} ${action}`,
          );
        }
  });
  await t.test("a service does only what it was given, and never enters a private project", () => {
    for (const action of actions)
      for (const given of [[], [action], actions])
        for (const tenant_active of [true, false])
          for (const project of [undefined, "organization", "private"] as const) {
            const d = decide(
              action,
              facts(roles, {
                principal: { type: "service", id: "robot" },
                service_actions: given,
                tenant_active,
                project: project && { visibility: project },
              }),
            );
            const may = serviceMay.includes(action) && given.length > 0 && project !== "private";
            assert.equal(
              d.reason_code,
              !tenant_active ? "tenant_suspended" : may ? "allowed" : "service_not_permitted",
              action,
            );
          }
  });
  await t.test("whoever may create a program may do everything a program can be allowed", () => {
    const { allow } = matrix.actions["service_identity.manage"]!;
    for (const role of allow)
      for (const action of matrix.service_actions)
        assert.ok(authority[role]!.has(action), role + " " + action);
  });
  await t.test("losing a role never permits more, whatever the circumstances", async () => {
    const optional = <T>(value: fc.Arbitrary<T>) => fc.option(value, { nil: undefined });
    const role = fc.constantFrom(...roles);
    const anything = fc.record({
      tenant_active: fc.boolean(),
      mfa_at: optional(fc.integer({ min: at - 2000, max: at + 200 })),
      mfa_required: fc.constantFrom("privileged_roles" as const, "everyone" as const),
      project: optional(
        fc.record({ visibility: fc.constantFrom("organization" as const, "private" as const) }),
      ),
      environment_class: optional(fc.constantFrom("development", "production")),
      governance: fc.constantFrom("personal" as const, "managed" as const),
      personal_owner: optional(
        fc.constantFrom("caller" as const, "member" as const, "gone" as const),
      ),
      requested_by: optional(fc.constantFrom("me", "someone else")),
      approval: optional(
        fc.record({
          asked_by: fc.subarray(["me", "someone else"]),
          approver_role: fc.subarray(naming),
          mfa: fc.boolean(),
        }),
      ),
      target: optional(
        fc.record({
          principal_id: optional(fc.constantFrom("me", "someone else")),
          roles: fc.array(role, { maxLength: 2 }),
        }),
      ),
      missing: fc.boolean(),
    });
    const grants = fc.uniqueArray(
      fc.record({
        role,
        valid_from: fc.integer({ min: at - 5, max: at + 5 }),
        valid_until: fc.option(fc.integer({ min: at - 5, max: at + 5 })),
      }),
      { minLength: 1, maxLength: 5, selector: (g) => g.role },
    );
    await fc.assert(
      fc.property(fc.constantFrom(...actions), anything, grants, fc.nat(), (action, f, held, i) => {
        const all = facts([], { ...f, grants: held });
        const fewer = { ...all, grants: held.filter((_, n) => n !== i % held.length) };
        const more = decide(action, all);
        if (decide(action, fewer).effect === "allow") assert.equal(more.effect, "allow");
        // The same facts give the same decision.
        assert.deepEqual(decide(action, all), more);
      }),
      { numRuns: 20000 },
    );
  });
  await t.test("the list of permissions shown to a client is the same table", () => {
    const handovers = actions.filter((a) => a.startsWith("case.handover."));
    // What nobody can do in an organization of this kind, whatever their role.
    const situations: [
      Pick<Facts, "governance" | "personal_owner">,
      (role: string) => readonly string[],
    ][] = [
      // An ordinary organization.
      [{ governance: "managed" }, () => ["organization.convert", ...handovers]],
      // The caller's own personal workspace.
      [
        { governance: "personal", personal_owner: "caller" },
        () => [
          ...conditional["managed organization"]!,
          ...handovers,
          ...actions.filter((a) => a.startsWith("approval.")),
        ],
      ],
      // One that used to be the caller's personal workspace.
      [
        { governance: "managed", personal_owner: "caller" },
        () => ["organization.convert", "case.handover.recover"],
      ],
      // One that used to be somebody else's.
      [
        { governance: "managed", personal_owner: "member" },
        (role) => [
          "organization.convert",
          "case.handover.request",
          ...(guardian(role) ? [] : ["case.handover.read"]),
        ],
      ],
    ];
    for (const [kind, hidden] of situations) {
      for (const role of roles) {
        const nothing = role === personal && kind.governance !== "personal";
        const expected = [...authority[role]!].filter((a) => !nothing && !hidden(role).includes(a));
        assert.deepEqual(permissions(matrix, [role], kind), expected.sort(), role);
      }
      assert.deepEqual(permissions(matrix, [], kind), []);
    }
  });
  await t.test("a matrix with a mistake stops the process", () => {
    const broken: [RegExp, (m: any) => void][] = [
      [
        /unknown role org_ownr in member\.read/,
        (m) => m.actions["member.read"].allow.push("org_ownr"),
      ],
      [/repeated role/, (m) => m.actions["member.read"].allow.push("member")],
      [/nobody may/, (m) => (m.actions["member.read"].allow = [])],
      [/unknown condition mfa/, (m) => m.actions["member.read"].conditions.push("mfa")],
      [/action name/, (m) => (m.actions["Member"] = m.actions["member.read"])],
      [/unknown service action/, (m) => m.service_actions.push("member.reed")],
      [/roles/, (m) => m.roles.organization.push("superuser")],
      [/unknown role/, (m) => (m.grantable.superuser = [])],
      [/policy_version/, (m) => (m.policy_version = "2")],
      [/record/, (m) => (m.actions["member.read"].record = "never")],
    ];
    for (const [message, breakIt] of broken) {
      const copy = structuredClone(source);
      breakIt(copy);
      assert.throws(() => load(copy), message);
    }
    assert.throws(() => authorize(matrix, "member.reed", facts(["org_owner"])), /Unknown action/);
  });
  await t.test("every kind of decision seen above fits the contract others read", () => {
    const ajv = new Ajv({ strictTypes: false }),
      fits = ajv.compile(contract);
    const { reason_code, obligations } = contract.properties;
    const kinds = [...given.values()].map(({ decision }) => decision);
    assert.deepEqual([...new Set(kinds.map((d) => d.reason_code))].sort(), reason_code.examples);
    assert.deepEqual([...new Set(kinds.flatMap((d) => d.obligations))], obligations.items.examples);
    for (const { action, decision } of given.values()) {
      const resource = { type: "case", id: external("case"), tenant_id: external("tnt") };
      const document = { decision_id: external("pdc"), action, resource, ...decision };
      assert.ok(fits(document), ajv.errorsText(fits.errors));
    }
  });
  t.diagnostic(`${cases} decisions checked`);
});
