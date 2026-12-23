// Decides what a member of staff may do. The matrix file is the only source: a role, a class or an
// action that it does not know stops the process at the start, and whatever it does not allow is
// denied. No decision looks at a feature flag or at anything the console sends.
import source from "@agentforge/contracts/authz/platform-matrix.v1.json";
export type Role = keyof typeof source.roles;
export type Action = keyof typeof source.actions;
export type Verb =
  "read" | "change" | "execute" | "propose" | "approve" | "consent" | "rotate" | "own";
// read and consent change nothing. request: the class of the action that the request is about.
export type Class = "read" | "routine" | "A" | "B" | "C" | "D" | "consent" | "request";
type Cells = Readonly<Partial<Record<Role, readonly Verb[]>>>;
export interface Rule {
  readonly class: Class;
  readonly cells: Cells;
}
interface Row {
  readonly row: number;
  readonly title: string;
  readonly class: string;
  readonly phase: string;
  readonly cells: Readonly<Record<string, readonly string[]>>;
}
export interface Source {
  readonly policy_version: string;
  readonly roles: Readonly<Record<string, unknown>>;
  readonly rows: readonly Row[];
  readonly actions: Readonly<
    Record<
      string,
      {
        readonly row?: number;
        readonly class?: string;
        readonly cells?: Readonly<Record<string, readonly string[]>>;
      }
    >
  >;
}
const verbs: ReadonlySet<string> = new Set<Verb>([
  "read",
  "change",
  "execute",
  "propose",
  "approve",
  "consent",
  "rotate",
  "own",
]);
const classes: ReadonlySet<string> = new Set<Class>([
  "read",
  "routine",
  "A",
  "B",
  "C",
  "D",
  "consent",
  "request",
]);
// Which verbs may stand in the cells of a class. An auditor's "read" and somebody's "own" can stand
// anywhere: they let nobody change anything.
const fitting: Readonly<Record<Class, readonly Verb[]>> = {
  read: ["read", "own"],
  routine: ["read", "own", "change", "propose"],
  A: ["read", "own", "execute", "propose", "rotate", "consent"],
  B: ["read", "own", "propose", "approve"],
  C: ["read", "own", "propose", "approve"],
  D: [],
  consent: ["read", "own", "consent"],
  request: ["approve"],
};
// What one role may do on its own authority. A grant, a wider policy, money, a release, what belongs to
// customers and the return of what was stopped can never be that (section 4 of the record), so whatever
// is routine stands here by name.
const ordinary: ReadonlySet<string> = new Set([
  "authenticator.manage",
  "diagnostics.read",
  "flag.change",
  "maintenance.end",
  "notice.publish",
  "notice.withdraw",
  "review.complete",
]);
export function load(from: Source): Readonly<Record<string, Rule>> {
  const rules: Record<string, Rule> = {};
  for (const [id, action] of Object.entries(from.actions)) {
    const { class: name, cells } =
      action.row === undefined ? action : (from.rows.find((r) => r.row === action.row) ?? {});
    if (name === undefined || !cells || !classes.has(name)) throw Error("Platform matrix: " + id);
    if (name === "routine" && !ordinary.has(id)) throw Error("Platform matrix: " + id + " routine");
    for (const [role, allowed] of Object.entries(cells))
      if (
        !(role in from.roles) ||
        !allowed.length ||
        !allowed.every((v) => verbs.has(v) && fitting[name as Class].includes(v as Verb))
      )
        throw Error("Platform matrix: " + id + " " + role);
    rules[id] = { class: name as Class, cells: cells as Cells };
  }
  return rules;
}
export const version = source.policy_version;
export const rules = load(source) as Readonly<Record<Action, Rule>>;
export const roles = Object.keys(source.roles) as Role[];
export const elevated: ReadonlySet<string> = new Set(source.elevated_roles);
export const actions = Object.keys(rules) as Action[];
export const isRole = (value: string): value is Role => (roles as string[]).includes(value);
// Which roles somebody cannot hold together. The bootstrap may declare the second pair for a sole
// founder, and it stays on the list of what has to be reviewed.
export function apart(held: readonly string[], role: Role): boolean {
  const others = held.filter((r) => r !== role);
  return source.exclusions.some(({ roles: pair }) =>
    pair.includes("*")
      ? others.length > 0 && (pair.includes(role) || others.some((r) => pair.includes(r)))
      : pair.includes(role) && others.some((r) => pair.includes(r)),
  );
}
export type Reason =
  "allowed" | "no_grant" | "role_not_permitted" | "prohibited" | "step_up_required";
export interface Decision {
  readonly effect: "allow" | "deny";
  readonly reason: Reason;
  readonly class: Class;
  // What the matrix lets this person do about the action, and the role that does.
  readonly verb: Verb | undefined;
  readonly role: Role | undefined;
}
export interface Asked {
  // The roles somebody holds at this moment.
  readonly roles: readonly string[];
  // Seconds since the epoch.
  readonly now: number;
  // When the second factor was last used, and how long that counts for a change.
  readonly factorAt: number | undefined;
  readonly window: number;
}
export const reading: ReadonlySet<Verb> = new Set<Verb>(["read", "own"]);
// The first of the wanted verbs that one of the roles has. Roles count in the order of the
// catalogue, so the same person always acts in the same role.
export function allowed(action: Action, held: readonly string[], wanted: readonly Verb[]) {
  const { cells } = rules[action];
  for (const verb of wanted)
    for (const role of roles)
      if (held.includes(role) && cells[role]?.includes(verb)) return { verb, role };
  return undefined;
}
export function decide(
  action: Action,
  wanted: readonly Verb[],
  a: Asked,
  // Nothing is changed, whatever the verb would allow.
  looking = false,
): Decision {
  const { class: of } = rules[action];
  const no = (reason: Reason): Decision => ({
    effect: "deny",
    reason,
    class: of,
    verb: undefined,
    role: undefined,
  });
  if (of === "D") return no("prohibited");
  if (!a.roles.length) return no("no_grant");
  const best = allowed(action, a.roles, wanted);
  if (!best) return no("role_not_permitted");
  // Everything that changes something needs the second factor again. A second in the future is a
  // clock that runs ahead, and no reason to refuse.
  const recent = looking || (a.factorAt !== undefined && a.now - a.factorAt <= a.window);
  // Without it, whoever may also just look can still do that. Another role takes nothing away.
  const found = allowed(action, a.roles, recent ? wanted : wanted.filter((v) => reading.has(v)));
  if (!found) return { ...no("step_up_required"), ...best };
  return { effect: "allow", reason: "allowed", class: of, ...found };
}
// What somebody can do, for showing and hiding controls. The server decides every request again.
export const abilities = (held: readonly string[]) =>
  actions.flatMap((action) => {
    const can = [
      ...new Set(
        roles.filter((r) => held.includes(r)).flatMap((r) => rules[action].cells[r] ?? []),
      ),
    ];
    return can.length ? [{ action, class: rules[action].class, can }] : [];
  });
