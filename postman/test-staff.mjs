// What a run of the staff collection needs besides its requests: the accounts, and what somebody does
// in a browser, in the background or on the customer's side between two steps.
import { setTimeout as delay } from "node:timers/promises";
import { enter } from "../infrastructure/environment/visitor.mjs";
import { Page } from "../infrastructure/identity/pages.mjs";
import * as temporary from "../infrastructure/identity/test/people.mjs";
import { change } from "./programs.mjs";
import { accounts, address, returned, session, staffValues } from "./sign-in.mjs";

// These need the ticket that workflow 9 gets.
export const withheld = [
  "getDelegatedAccess",
  "getDelegatedOrganization",
  "listDelegatedTeams",
  "listDelegatedProjects",
  "getDelegatedProject",
];
// Asks again until the relay has done its part.
async function until(what, done) {
  for (const end = Date.now() + 30000; Date.now() < end; await delay(500)) if (await done()) return;
  throw Error(what + " did not happen within 30 seconds");
}

export async function prepare({ customers, arriving, guest, spare }, environment) {
  // A change takes a second factor from the last five minutes, so everybody signs in now.
  const here = arriving();
  Object.assign(environment, await staffValues(here));
  Object.assign(environment, session("spare", await here.visit(spare)));
  // Workflow 8 takes away everything with which this customer signs in.
  environment.customer_email = await guest("kojo", { app: 1 });
  await customers.visit(environment.customer_email);
  for (const [email, apps] of [
    [address("sunny"), 1],
    [spare, 2],
  ]) {
    const visitor = await here.visit(email);
    await until("Reading the authenticators of " + email, async () => {
      const { json } = await visitor.ask("GET", "/admin/v1/me/authenticators");
      return json.data.length === apps;
    });
  }
  // On the provider's pages, in a browser that nobody has used yet.
  const signIn = async (environment, email) => {
    const page = await new Page().open(environment.run_page);
    Object.assign(environment, returned(await enter(page, email, accounts[email])));
  };

  const hooks = {
    // Somebody whom nobody has given a role.
    async newcomer(environment) {
      await signIn(environment, await guest("kofi", { client: temporary.staff, app: 1 }));
      environment.run_newcomer = "yes";
    },
    // Five minutes that nobody wants to wait for.
    wait: () =>
      change(
        `UPDATE platform.web_sessions SET mfa_at=mfa_at-interval '5 minutes' WHERE id=(
 SELECT s.id FROM platform.web_sessions s JOIN platform.users u ON u.id=s.user_id
 WHERE u.email=$1 AND s.ended_at IS NULL ORDER BY s.created_at DESC LIMIT 1)`,
        address("sam"),
      ),
    // The provider knows that the five minutes never were. In a new browser it asks for everything.
    confirm: (environment) => signIn(environment, address("sam")),
    // The relay does at the identity provider what was approved here.
    async settled({ run_approval_id }) {
      const petra = await here.visit(address("petra"));
      await until("What was approved", async () => {
        const { json } = await petra.ask("GET", "/admin/v1/approvals/" + run_approval_id);
        if (!["approved", "executed"].includes(json.state)) throw Error("It became " + json.state);
        return json.state === "executed";
      });
    },
    // It finds that somebody can still have a link open, and puts the next one off.
    async held({ run_approval_id }) {
      const pavel = await here.visit(address("pavel"));
      const about = `/admin/v1/audit/entries?outcome=held&authority=${run_approval_id}`;
      await until("Putting the link off", async () => {
        const { json } = await pavel.ask("GET", about);
        return json.data.length > 0;
      });
    },
    // The customer agrees, in the customers' application.
    async consent({ run_org_id, run_grant_id }) {
      const hana = await customers.visit(address("hana"));
      await hana.ask("POST", `/api/v1/orgs/${run_org_id}/support-access/${run_grant_id}/grant`);
    },
  };
  return {
    hooks,
    // The relay made accounts that have to go again: for whom workflow 4 invited, and for whom workflow 8
    // reset.
    async after({ run, customer_email }) {
      const made = [
        [`postman-${run}@staff.agentforge.test`, temporary.staff],
        [customer_email, temporary.customer],
      ].map(([email, realm]) =>
        temporary.registered(email, realm).then(
          () => [],
          () => [`Nobody made an account for ${email}`],
        ),
      );
      return (await Promise.all(made)).flat();
    },
  };
}
