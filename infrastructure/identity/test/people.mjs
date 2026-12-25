// Synthetic people for one test run, and what they do on Keycloak's pages.
import { admin, variables } from "../cli.mjs";
import { totp } from "../totp.mjs";
import { issuer, Page, random, start } from "../pages.mjs";

export const kc = admin();
const inbox = `http://localhost:${process.env.MAIL_UI_PORT ?? "58025"}/api/v1`;
export const customer = {
  realm: "agentforge-customer",
  id: "forge-web",
  key: "OIDC_CLIENT_KEY",
  redirect: `${variables.WEB_ORIGIN}/api/v1/auth/callback`,
  mail: "northwind.test",
};
export const staff = {
  realm: "agentforge-staff",
  id: "forge-admin-console",
  key: "STAFF_OIDC_CLIENT_KEY",
  redirect: `${variables.ADMIN_ORIGIN}/admin/v1/auth/callback`,
  mail: "staff.agentforge.test",
};
export const secret = "ABCDEFGHJKLMNPQRSTUV";
// Keycloak accepts a code once. The next one is valid a little early.
export const code = (value = secret, ahead = 0) => totp(value, Date.now() + ahead * 30000);
export const run = random()
  .slice(0, 8)
  .toLowerCase()
  .replace(/[^a-z0-9]/g, "x");
const made = [];
export const address = (name, { mail = customer.mail } = customer) => `${name}.${run}@${mail}`;

// `app` is the number of authenticator apps. All of them show the same codes. Somebody who was only
// `invited` has nothing to sign in with yet, and nobody knows whether the address is theirs.
export async function account(
  name,
  { client = customer, app = 0, steps = [], invited = false } = {},
) {
  const email = address(name, client);
  const password = random();
  const credentials = [{ type: "password", value: password, temporary: false }];
  for (const userLabel of ["Work phone", "Old phone"].slice(0, +app))
    credentials.push({
      type: "otp",
      userLabel,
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
    emailVerified: !invited,
    enabled: true,
    firstName: "Ama",
    lastName: "Mensah",
    requiredActions: steps,
    credentials: invited ? [] : credentials,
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
// Some are gone already: a reset by the administration gives somebody another account.
export const remove = () =>
  Promise.all([...new Set(made.splice(0))].map((path) => kc.del(path, undefined, [404])));

export async function signIn(who, client = customer, query = {}) {
  const page = await start(client, query);
  return page.submit("kc-form-login", { username: who.email, password: who.password });
}
// The messages an address has received, newest first. It waits until there are as many as expected.
// The link is kept apart, so a failing test never prints one that works.
export async function letters(email, expected = 1) {
  const query = encodeURIComponent("to:" + email);
  for (let i = 0; ; i++) {
    const { messages } = await (await fetch(`${inbox}/search?query=${query}`)).json();
    if (messages.length >= expected || i === 60)
      return Promise.all(
        messages.map(async ({ ID }) => {
          const { Subject, From, Text, HTML } = await (
            await fetch(`${inbox}/message/${ID}`)
          ).json();
          const link = /https?:\/\/[^\s<>"]+(action-token\?|#token=)[^\s<>"]+/.exec(Text)?.[0];
          const hide = (body) =>
            body
              .replaceAll("\r\n", "\n")
              .replace(/(action-token\?|#token=)[^\s<>"]+/g, "$1[hidden]");
          const letter = {
            subject: Subject,
            from: From.Address,
            text: hide(Text),
            html: hide(HTML),
          };
          return Object.defineProperty(letter, "link", { value: link, enumerable: false });
        }),
      );
    await new Promise((r) => setTimeout(r, 250));
  }
}
export async function linkSentTo(email) {
  for (let i = 0; i < 60; i++) {
    const link = (await letters(email)).map((l) => l.link).find(Boolean);
    if (link) return link;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("No message arrived");
}
// An administrator asks somebody for these steps, and the page behind the link takes them one by one.
export async function sendLink(who, client, steps) {
  await kc.put(`${who.path}/execute-actions-email?client_id=${client.id}`, steps);
  return linkSentTo(who.email);
}
export async function openLink(link) {
  const page = await new Page().open(link);
  return page.follow(/action-token/);
}
// With what somebody can sign in.
export const factors = async ({ path }) =>
  (await kc.get(path + "/credentials")).map((c) => c.type).sort();
export async function forgotPassword(email) {
  const page = await (await start(customer)).follow(/reset-credentials/);
  await page.submit("kc-reset-password-form", { username: email });
  return page;
}
export { issuer, Page };
