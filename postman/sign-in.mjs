// Signs the synthetic accounts in at the local identity stack and writes a private copy of the local
// environment, with what their browsers and programs hold and the IDs of the example data.
//   pnpm postman:sign-in          for the customer collection
//   pnpm postman:sign-in staff    for the staff collection
// Everybody signs in on the provider's pages, with the second factor where the account has one.
// Customers get access tokens of forge-cli, the public client for command lines. They live for five
// minutes, and the collection renews them for as long as the sign-in lasts. Staff get a session only,
// because no token opens the administration.
import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { base as provider } from "../infrastructure/identity/cli.mjs";
import { arrive, exchange, start } from "../infrastructure/identity/pages.mjs";
import { realms } from "../infrastructure/identity/provision.mjs";
import { users } from "../infrastructure/identity/store.mjs";
import { read, root } from "../infrastructure/environment/local.mjs";
import { browsers, staff as application } from "../infrastructure/environment/visitor.mjs";
import { environments, people, staff } from "./environments.mjs";
import { send } from "./run.mjs";

const [customers] = realms();
// Everybody in both realm files, with their password and their app.
export const accounts = Object.assign({}, ...Object.values(users(realms())));
export const address = (name) =>
  Object.keys(accounts).find((email) => email.startsWith(name + "."));
const client = (id, rest) => ({ realm: customers.realm, id, ...rest });
const cli = client("forge-cli", { redirect: "http://127.0.0.1/callback" });
const provisioner = client("svc-dev-provisioner", { key: "DEV_PROVISIONER_KEY" });

// Requests to a running API, for the browsers of visitor.mjs.
export const running =
  (api) =>
  async ({ method, url, headers, body }) => {
    const all = { ...headers, ...(body && { "Content-Type": "application/json" }) };
    const answer = await send({
      method,
      url: api + url,
      headers: Object.entries(all),
      ...(body && { body: JSON.stringify(body) }),
    });
    const values = (name) =>
      answer.headers.filter((h) => h.key.toLowerCase() === name).map((h) => h.value);
    return {
      status: answer.status,
      location: values("location")[0],
      cookies: values("set-cookie"),
      json: answer.text ? JSON.parse(answer.text) : undefined,
    };
  };
const ending = (tokens) => String(Date.now() + tokens.expires_in * 1000);
// Tokens for the command line, from the sign-in that a browser already has.
export async function tokens(name, visitor) {
  const got = await arrive(cli, await start(cli, {}, visitor.page));
  return {
    ["token_" + name]: got.access_token,
    ["refresh_" + name]: got.refresh_token,
    ["ends_" + name]: ending(got),
  };
}
export const session = (name, { session: { cookie, csrf } }) => ({
  ["session_" + name]: cookie,
  ["csrf_" + name]: csrf,
});
// What the browser brings back from the provider, for the request that gives it to the API.
export const returned = ({ left }) => ({
  run_code: left.searchParams.get("code"),
  run_state: left.searchParams.get("state"),
});
const lost = (command) => Error("The example data is missing. Run: " + command);

// Everything the customer collection needs to know about the people and the example data.
export async function values({ visit, another }) {
  const signed = {};
  for (const name of people) signed[name] = await visit(address(name));
  const { olivia, sara, max, ivy } = signed;
  const org = (await olivia.all("/api/v1/me/organizations")).find(
    (o) => o.slug === "northwind-labs",
  );
  if (!org) throw lost("pnpm db:seed");
  const url = "/api/v1/orgs/" + org.id;
  const members = await olivia.all(url + "/members");
  const member = (name) => members.find((m) => m.email === address(name)).user_id;
  const project = (await olivia.all(url + "/projects")).find((p) => p.slug === "storefront");
  const [environment] = await olivia.all(`${url}/projects/${project.id}/environments`);
  const [team] = await olivia.all(url + "/teams");
  const [invitation] = await olivia.all(url + "/invitations");
  const [example] = await sara.all(url + "/cases");
  const own = (await max.all("/api/v1/me/sessions")).find((s) => s.current);
  const all = {
    org_id: org.id,
    tenant_id: (await olivia.ask("GET", url)).json.tenant_id,
    user_id: member("max"),
    user_olivia_id: member("olivia"),
    user_sara_id: member("sara"),
    project_id: project.id,
    environment_id: environment.id,
    team_id: team.id,
    invitation_id: invitation.id,
    case_id: example.id,
    session_id: own.id,
    ...session("max", max),
    ...session("max_second", await another(address("max"))),
    ...session("ivy", ivy),
  };
  for (const name of people) Object.assign(all, await tokens(name, signed[name]));
  return { ...all, access_token: all.token_olivia };
}

// The same for the staff collection. The reference uses pavel, who can read everything and change
// nothing. What has not happened yet has no ID and keeps the one of the template.
export async function staffValues({ visit, another }) {
  const signed = {};
  for (const name of staff) signed[name] = await visit(address(name));
  const { pavel, sunny } = signed;
  const { json: me } = await pavel.ask("GET", "/admin/v1/me");
  if (!me.roles.length) throw lost("pnpm db:seed staff");
  const list = async (url) => (await pavel.ask("GET", "/admin/v1" + url)).json.data;
  const newest = async (name, url) => {
    const [found] = await list(url);
    return found ? { [name]: found.id } : {};
  };
  const [org] = await list("/organizations?q=northwind-labs");
  if (!org) throw lost("pnpm db:seed");
  const [colleague] = await list("/staff?q=" + address("rene"));
  const { json: configuration } = await pavel.ask("GET", "/admin/v1/configuration");
  const allowed = configuration.owner_decisions.find((d) => d.name === "emergency_access");
  const all = {
    ...session("pavel", pavel),
    org_id: org.id,
    staff_id: colleague.id,
    role_grant_id: colleague.roles[0].id,
    session_id: (await list("/me/sessions")).find((s) => s.current).id,
    ...(await newest("user_id", "/users?q=" + address("max"))),
    ...(await newest("approval_id", "/approvals?limit=1")),
    ...(await newest("review_id", "/reviews?limit=1")),
    ...(await newest("audit_id", "/audit/entries?limit=1")),
    ...(await newest("export_id", "/audit/exports?limit=1")),
    ...(await newest("finding_id", "/audit/findings?limit=1")),
    ...(await newest("notice_id", "/notices?limit=1")),
    ...(await newest("grant_id", "/support/access?limit=1")),
    ...(await newest("recovery_id", "/recoveries?limit=1")),
    emergency_access: allowed.value ? "yes" : "",
    ...session("sunny_second", await another(address("sunny"))),
  };
  for (const name of staff) Object.assign(all, session(name, signed[name]));
  return { ...all, session: all.session_pavel, csrf: all.csrf_pavel };
}

// The service that may create tenants, if the API was told about it.
export async function provisioning(setting) {
  if (setting !== provisioner.id) return {};
  const got = await exchange(provisioner, { grant_type: "client_credentials" });
  return { token_provisioner: got.access_token };
}

// What the command does for each collection.
const commands = {
  customer: {
    who: people,
    async values({ base_url }, env) {
      return {
        ...(await values(browsers(running(base_url), env.WEB_ORIGIN, accounts))),
        ...(await provisioning(env.PROVISIONER_CLIENT_ID)),
        web_origin: env.WEB_ORIGIN,
      };
    },
    ends: "The sign-ins end after 30 minutes without use.",
  },
  staff: {
    who: staff,
    async values({ base_url }, env) {
      const here = browsers(running(base_url), env.ADMIN_ORIGIN, accounts, application);
      return { ...(await staffValues(here)), console_origin: env.ADMIN_ORIGIN };
    },
    ends: "The sign-ins end after 15 minutes without use, and changes need a second factor from the last five minutes.",
  },
};
if (process.argv[1] === import.meta.filename) {
  const [which = "customer", ...more] = process.argv.slice(2);
  if (more.length || !Object.hasOwn(commands, which))
    throw Error("Usage: pnpm postman:sign-in, or pnpm postman:sign-in staff");
  const command = commands[which];
  const template = environments[which + "-local"];
  const given = Object.fromEntries(template.values.map((v) => [v.key, v.value]));
  const env = { ...read(root + ".env"), ...process.env };
  if (!given.issuer.startsWith(provider + "/"))
    throw Error("The identity stack has another address");
  const ready = `${given.base_url}/readyz`;
  const running = await send({ method: "GET", url: ready }).catch(() => undefined);
  if (running?.status !== 200)
    throw Error(`No API is ready at ${given.base_url}. Run: pnpm backend:dev`);
  const all = await command.values(given, env);
  const folder = root + "postman/private/";
  const file = `${folder}${which}-local.postman_environment.json`;
  const signed = {
    ...template,
    id: template.id.replace(/^.{8}/, "a11ce000"),
    name: template.name + ", signed in",
    values: template.values.map((v) => ({ ...v, value: all[v.key] ?? v.value })),
  };
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(file + ".next", JSON.stringify(signed, null, 2) + "\n", { mode: 0o600 });
  renameSync(file + ".next", file);
  chmodSync(file, 0o600);
  console.log(`Signed in ${command.who.join(", ")}.
Import this file into Postman and choose "${signed.name}":
  ${file}
It opens the synthetic accounts of this machine and nothing else. Do not share the file, or its
values inside Postman. ${command.ends} Then run this again.`);
}
