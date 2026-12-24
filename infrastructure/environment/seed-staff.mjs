// The synthetic staff with the roles that the realm file announces, for trying the administration out
// and for the staff's Postman collection. A command of its own, because it cannot be undone: a platform
// that ever had an owner is not bootstrapped again, so `pnpm admin:bootstrap` refuses afterwards.
//
// An appointment takes two people who hold a role already, and on an empty platform nobody does. So
// the owners and the super administrator get theirs directly in the local database, and the audit trail
// says so. No program of the platform can do that. Everybody else is appointed as in real life: the
// super administrator asks and an owner agrees.
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { base } from "../identity/cli.mjs";
import { realms } from "../identity/provision.mjs";
import { users } from "../identity/store.mjs";
import { root } from "./local.mjs";
import { browsers, inside, staff } from "./visitor.mjs";

const require = createRequire(root + "services/api-gateway/package.json");
const gateway = (file) => require(`./dist/${file}.js`);
const [, realm] = realms();
export const colleagues = realm.users.map(({ email, application_role }) => ({
  email,
  role: application_role.split(" ")[0],
}));
const withRole = (role) => colleagues.filter((c) => c.role === role);
const [owner] = withRole("platform_owner");
const [administrator] = withRole("super_administrator");
const first = [...withRole("platform_owner"), administrator];
const reason = "Synthetic staff for trying the administration out.";

// Only `pnpm services:start` and the tests write this into a database, and only into the local one.
async function local(env) {
  const { configuration } = gateway("config/config");
  const db = gateway("db/transaction").pool(configuration(env, "owner"));
  try {
    const { rows } = await db.query("SELECT current_setting('agentforge.local',true) AS said");
    return rows[0].said === "on";
  } finally {
    await db.end();
  }
}

// The administration API inside this process, and browsers in which the synthetic staff are signed in.
export async function open(env) {
  const { administration, deployed, staff: settings, stageOf } = gateway("config/config");
  if (deployed(stageOf(env))) throw Error("Synthetic staff are for development and tests only");
  const id = settings(env);
  const here = `${base}/realms/${realm.realm}`;
  // Their passwords are typed into the pages at this address.
  if (id.issuer !== here) throw Error(`Synthetic staff are for the local Keycloak, ${here}, only`);
  if (id.factor !== "second_factor")
    throw Error("Synthetic staff have an app and no passkey. They need STAFF_FACTOR=second_factor");
  if (!(await local(env)))
    throw Error("This database does not say that it is a local one. Run: pnpm services:start");
  const quiet = gateway("common/logging").logger();
  quiet.level = "error";
  const app = await gateway("admin/app.module").createAdministration(
    { ...administration(env), rate: 1e6, callerRate: 1e6, visitorRate: 1e6 },
    id,
    { log: quiet },
  );
  await app.init();
  const accounts = users(realms())[realm.realm];
  const { visit, forget, signOut } = browsers(inside(app), id.webOrigin, accounts, staff);
  return {
    visit,
    forget,
    async close() {
      await signOut();
      await app.close();
    },
  };
}

// Writes roles that nobody approved, with the password of the tables' owner. The database refuses the
// same from every server process.
async function directly(env, list) {
  const { configuration } = gateway("config/config");
  const { pool, transaction } = gateway("db/transaction");
  const { append } = gateway("admin/audit");
  const { governing } = gateway("admin/authz/desk");
  const { version } = gateway("admin/authz/engine");
  const { endAlone } = gateway("admin/authz/operators");
  const { give } = gateway("admin/ceremony/ceremony");
  const { context } = gateway("common/correlation/context");
  const { internal } = gateway("common/ids");
  const db = pool(configuration(env, "owner"));
  const { request_id: correlation_id } = context({});
  try {
    await transaction(db, async (tx) => {
      await tx.query(governing);
      const [{ now }] = (await tx.query("SELECT now()")).rows;
      for (const { id, role } of list) {
        await give({ tx, now }, internal("stf", id), role, "bootstrap", reason);
        await append(
          tx,
          {
            actor_type: "system",
            actor_id: "example-data",
            action: "example_data.appoint",
            outcome: "allowed",
            policy_version: version,
            target_type: "staff",
            target: id,
            reason,
            details: { role },
            correlation_id,
          },
          now,
        );
      }
      // Two owners can decide now, so nobody decides alone any more.
      await endAlone(tx, now, correlation_id);
    });
  } finally {
    await db.end();
  }
}

// Gives everybody the role that they lack, and `others` theirs. Whoever got one through the API has to
// sign in again.
export async function appoint({ visit, forget }, env, log = () => {}, others = []) {
  const made = [];
  const add = ({ email, role }) => {
    made.push(email);
    log(`${email} as ${role}`);
  };
  const me = async ({ email, role }) => {
    const { json } = await (await visit(email)).ask("GET", "/admin/v1/me");
    return { id: json.id, email, role, held: json.roles.some((r) => r.role === role) };
  };
  const lacking = [];
  for (const colleague of first) {
    const found = await me(colleague);
    if (!found.held) lacking.push(found);
  }
  if (lacking.length) {
    await directly(env, lacking);
    lacking.forEach(add);
  }
  const asks = await visit(administrator.email);
  const agrees = await visit(owner.email);
  const known = new Map((await asks.all("/admin/v1/staff")).map((s) => [s.email, s]));
  for (const colleague of [...colleagues.filter((c) => !first.includes(c)), ...others]) {
    const { email, role } = colleague;
    if (known.get(email)?.roles.some((r) => r.role === role)) continue;
    // Somebody is known to the platform from their first sign-in on.
    const id = known.get(email)?.id ?? (await me(colleague)).id;
    const { json } = await asks.ask("POST", `/admin/v1/staff/${id}/grants`, {
      role,
      reason,
      ...(role === "security_administrator" && {
        expires_at: new Date(Date.now() + 80 * 86400000).toISOString(),
      }),
    });
    await agrees.ask("POST", `/admin/v1/approvals/${json.approval_id}/approve`, {});
    forget(email);
    add(colleague);
  }
  // Their former sessions ended, and the provider gives the time of a sign-in in whole seconds. One
  // from the same second would count as a former one.
  if (made.length) await delay(1100 - (Date.now() % 1000));
  return made;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const world = await open(process.env);
  try {
    const made = await appoint(world, process.env, (what) => console.log("  Appointed " + what));
    console.log(
      made.length
        ? "\nThe synthetic staff have their roles. The platform has owners now, so `pnpm admin:bootstrap` refuses from here on."
        : "The synthetic staff had their roles. Nothing was changed.",
    );
    console.log("Accounts and their roles: pnpm identity:users");
  } finally {
    await world.close();
  }
}
