// Two example organizations with every role and one personal workspace, for trying things out and for
// the Postman collections.
// Everything goes through the real sign-in pages and the public API, so people could have made the
// same by hand. What exists stays as it is: run again, this adds only what is missing.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { base } from "../identity/cli.mjs";
import { realms } from "../identity/provision.mjs";
import { users } from "../identity/store.mjs";
import { root } from "./local.mjs";
import { Visitor } from "./visitor.mjs";

const require = createRequire(root + "services/api-gateway/package.json");
const gateway = (file) => require(`./dist/${file}.js`);
const [realm] = realms();
const at = (name) => realm.users.find((u) => u.email.startsWith(name + ".")).email;

// Who belongs to an organization, and as what, is in the realm file. The first person listed opens
// the organization and prepares everything except the case, which is a security matter.
export const examples = [
  {
    name: "Northwind Labs",
    slug: "northwind-labs",
    teams: [
      {
        name: "Platform",
        description: "Builds and runs the shared services.",
        members: ["adam", "max"],
      },
    ],
    projects: [
      {
        name: "Storefront",
        slug: "storefront",
        description: "The shop that customers see.",
        visibility: "organization",
        environments: ["development", "staging", "production"],
        members: { adam: "project_maintainer", max: "project_developer" },
      },
      {
        name: "Payroll",
        slug: "payroll",
        description: "Private: only its members know that it exists.",
        visibility: "private",
        environments: ["development"],
        members: { ben: "project_viewer" },
      },
    ],
    cases: [
      {
        by: "sara",
        title: "Unexpected sign-ins on the build server",
        description: "An exercise with synthetic data.",
        scope: { purpose: "exercise", source_ids: ["example-build-server"] },
        members: { adam: "case_investigator", audrey: "case_viewer" },
      },
    ],
    invitations: { ivy: "member" },
  },
  {
    name: "Harbor Systems",
    slug: "harbor-systems",
    projects: [
      {
        name: "Fleet tracker",
        slug: "fleet-tracker",
        visibility: "organization",
        environments: ["development"],
        members: { noor: "project_developer" },
      },
    ],
  },
];
// Somebody who also works alone. In their own workspace they open cases without a second person.
const alone = {
  by: "olivia",
  title: "My own build machine",
  scope: { purpose: "exercise", source_ids: ["example-own-machine"] },
};

// The customer API inside this process, and browsers in which the synthetic accounts are signed in.
export async function open(env) {
  const { configuration, identity } = gateway("config/config");
  const id = identity(env);
  const local = `${base}/realms/${realm.realm}`;
  // The passwords of the synthetic accounts are typed into the pages at this address.
  if (id.issuer !== local) throw Error(`Example data is for the local Keycloak, ${local}, only`);
  const quiet = gateway("common/logging").logger();
  quiet.level = "error";
  const app = await gateway("app.module").createApp(
    { ...configuration(env), rate: 1e6, callerRate: 1e6, visitorRate: 1e6 },
    id,
    { log: quiet },
  );
  await app.init();
  const send = async ({ body, ...request }) => {
    const answer = await app.inject({ ...request, ...(body && { payload: body }) });
    return {
      status: answer.statusCode,
      location: answer.headers.location,
      cookies: [answer.headers["set-cookie"] ?? []].flat(),
      json: answer.body ? answer.json() : undefined,
    };
  };
  const accounts = users(realms())[realm.realm];
  const here = new Map();
  return {
    async visit(email) {
      if (!here.has(email))
        here.set(email, await new Visitor(send, id.webOrigin).signIn(email, accounts[email]));
      return here.get(email);
    },
    async close() {
      await Promise.all([...here.values()].map((v) => v.signOut().catch(() => {})));
      await app.close();
    },
  };
}

export async function seed({ visit }, log = () => {}) {
  const made = [];
  const add = (what) => {
    made.push(what);
    log(what);
  };
  const post = async (by, url, body, what) => {
    const { json } = await by.ask("POST", url, body);
    add(what);
    return json;
  };
  // Adds the people that a team, project or case lacks.
  const join = async (by, url, wanted, ids, what) => {
    const present = (await by.all(url)).map((m) => m.user_id);
    for (const [name, role] of wanted) {
      const user = ids.get(at(name));
      if (!user || present.includes(user)) continue;
      await by.ask("PUT", `${url}/${user}`, role && { role });
      add(`${at(name)} in ${what}${role ? " as " + role : ""}`);
    }
  };
  for (const { name, slug, teams = [], projects = [], cases = [], ...rest } of examples) {
    const people = realm.users.filter((u) => u.group === name);
    const lead = await visit(people[0].email);
    const org =
      (await lead.all("/api/v1/me/organizations")).find((o) => o.slug === slug) ??
      (await post(lead, "/api/v1/orgs", { name, slug }, `the organization ${name}`));
    const url = "/api/v1/orgs/" + org.id;
    const waiting = async (email) =>
      (await lead.all(url + "/invitations")).some(
        (i) => i.email === email && i.status === "pending",
      );
    const known = new Map((await lead.all(url + "/members")).map((m) => [m.email, m.user_id]));
    for (const { email, application_role } of people) {
      if (known.has(email)) continue;
      const role = application_role.split(" ")[0];
      if (!(await waiting(email))) await lead.ask("POST", url + "/invitations", { email, role });
      const guest = await visit(email);
      const { id: invitation_id } = (await guest.all("/api/v1/me/invitations")).find(
        (i) => i.organization_name === name,
      );
      await guest.ask("POST", "/api/v1/invitations/accept", { invitation_id });
      add(`${email} in ${name} as ${role}`);
    }
    const ids = new Map((await lead.all(url + "/members")).map((m) => [m.email, m.user_id]));

    const presentTeams = teams.length ? await lead.all(url + "/teams") : [];
    for (const { members, ...team } of teams) {
      const { id: team_id } =
        presentTeams.find((t) => t.name === team.name) ??
        (await post(lead, url + "/teams", team, `the team ${team.name}`));
      const list = members.map((m) => [m]);
      await join(lead, `${url}/teams/${team_id}/members`, list, ids, `the team ${team.name}`);
    }
    const presentProjects = await lead.all(url + "/projects");
    for (const { members, environments, ...project } of projects) {
      const what = `the project ${project.name}`;
      const { id: project_id } =
        presentProjects.find((p) => p.slug === project.slug) ??
        (await post(lead, url + "/projects", project, what));
      const inside = `${url}/projects/${project_id}`;
      const present = (await lead.all(inside + "/environments")).map((e) => e.name);
      for (const kind of environments)
        if (!present.includes(kind))
          await post(
            lead,
            inside + "/environments",
            { name: kind, class: kind },
            `the environment ${kind} in ${project.name}`,
          );
      await join(lead, inside + "/members", Object.entries(members), ids, what);
    }
    for (const { by, members, ...body } of cases) {
      const officer = await visit(at(by));
      const what = `the case ${body.title}`;
      const { id: case_id } =
        (await officer.all(url + "/cases")).find((c) => c.title === body.title) ??
        (await post(officer, url + "/cases", body, what));
      const list = Object.entries(members);
      await join(officer, `${url}/cases/${case_id}/members`, list, ids, what);
    }
    for (const [guest, role] of Object.entries(rest.invitations ?? {})) {
      const email = at(guest);
      if (!ids.has(email) && !(await waiting(email)))
        await post(
          lead,
          url + "/invitations",
          { email, role },
          `an open invitation for ${email} to ${name}`,
        );
    }
  }
  const { by, ...own } = alone,
    owner = await visit(at(by));
  let home = (await owner.all("/api/v1/me/organizations")).find((o) => o.governance === "personal");
  if (!home) {
    ({ json: home } = await owner.ask("PUT", "/api/v1/me/personal-workspace"));
    add(`the personal workspace of ${at(by)}`);
  }
  const url = `/api/v1/orgs/${home.id}/cases`;
  if (!(await owner.all(url)).some((c) => c.title === own.title))
    await post(owner, url, own, `the case ${own.title}`);
  return made;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const world = await open(process.env);
  try {
    const made = await seed(world, (what) => console.log("  Added " + what));
    console.log(
      made.length ? "\nExample data is complete." : "Example data was complete. Nothing was added.",
    );
    console.log("Accounts and their roles: pnpm identity:users");
  } finally {
    await world.close();
  }
}
