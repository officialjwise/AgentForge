// Synthetic people for one test run, and what they do on Keycloak's pages.
import { admin, variables } from "../cli.mjs";
import { totp } from "../totp.mjs";
import { issuer, Page, random, start } from "./pages.mjs";

export const kc = admin();
const inbox = `http://localhost:${process.env.MAIL_UI_PORT ?? "58025"}/api/v1`;
export const customer = {
  realm: "agentforge-customer",
  id: "forge-web",
  key: "OIDC_CLIENT_KEY",
  redirect: `${variables.WEB_ORIGIN}/api/v1/auth/callback`,
};
export const staff = {
  realm: "agentforge-staff",
  id: "forge-admin-console",
  key: "STAFF_OIDC_CLIENT_KEY",
  redirect: `${variables.ADMIN_ORIGIN}/admin/v1/auth/callback`,
};
const secret = "ABCDEFGHJKLMNPQRSTUV";
// Keycloak accepts a code once. The next one is valid a little early.
export const code = (value = secret, ahead = 0) => totp(value, Date.now() + ahead * 30000);
export const run = random()
  .slice(0, 8)
  .toLowerCase()
  .replace(/[^a-z0-9]/g, "x");
const made = [];
export const address = (name, client = customer) =>
  `${name}.${run}@${client === staff ? "staff.agentforge.test" : "northwind.test"}`;

export async function account(name, { client = customer, app = false, steps = [] } = {}) {
  const email = address(name, client);
  const password = random();
  const credentials = [{ type: "password", value: password, temporary: false }];
  if (app)
    credentials.push({
      type: "otp",
      userLabel: "Work phone",
      secretData: JSON.stringify({ value: secret }),
      credentialData: JSON.stringify({
        subType: "totp",
        digits: 6,
        counter: 0,
        period: 30,
        algorithm: "HmacSHA1",
      }),
    });
  const { id } = await kc.post(`/${client.realm}/users`, {
    username: email,
    email,
    emailVerified: true,
    enabled: true,
    firstName: "Ama",
    lastName: "Mensah",
    requiredActions: steps,
    credentials,
  });
  const path = `/${client.realm}/users/${id}`;
  made.push(path);
  return { email, password, path };
}
// Someone who registered on the pages has to be found before they can be removed.
export async function registered(email, client = customer) {
  const found = await kc.get(
    `/${client.realm}/users?exact=true&email=${encodeURIComponent(email)}`,
  );
  const path = `/${client.realm}/users/${found[0].id}`;
  made.push(path);
  return path;
}
export const remove = () => Promise.all(made.splice(0).map((path) => kc.del(path)));

export async function signIn(who, client = customer, query = {}) {
  const page = await start(client, query);
  return page.submit("kc-form-login", { username: who.email, password: who.password });
}
export async function linkSentTo(email) {
  for (let i = 0; i < 60; i++) {
    const query = encodeURIComponent("to:" + email);
    const { messages } = await (await fetch(`${inbox}/search?query=${query}`)).json();
    if (messages[0]) {
      const mail = await (await fetch(`${inbox}/message/${messages[0].ID}`)).json();
      return /https?:\/\/[^\s<>"]+action-token[^\s<>"]+/.exec(mail.Text)[0];
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("No message arrived");
}
export async function forgotPassword(email) {
  const page = await (await start(customer)).follow(/reset-credentials/);
  await page.submit("kc-reset-password-form", { username: email });
  return page;
}
export { issuer, Page };
