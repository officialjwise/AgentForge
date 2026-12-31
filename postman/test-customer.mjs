// What a run of the customer collection needs besides its requests: the accounts, and what somebody
// does in a browser, at a clock or on the other side of the platform between two steps.
import { Page, random } from "../infrastructure/identity/pages.mjs";
import * as temporary from "../infrastructure/identity/test/people.mjs";
import { bodies } from "./customer.mjs";
import { change, compiled, questioned } from "./programs.mjs";
import { address, provisioning, returned, tokens, values } from "./sign-in.mjs";

// These need the evidence store, or a cookie that only a browser has. Workflows cover them.
export const withheld = ["listEvidence", "listTimeline", "listCustody", "pendingInvitation"];
// Whoever may read what a request of the reference asks for.
const readers = [
  [/\/verifications/, "adam"],
  [/\/cases/, "sara"],
  [/\/audit/, "audrey"],
];
const id = (prefix, value) => compiled("src/common/ids").internal(prefix, value);

export async function prepare({ customers, colleagues, guest, settings }, environment) {
  Object.assign(environment, await values(customers));
  Object.assign(environment, await provisioning(settings.PROVISIONER_CLIENT_ID));
  const pat = await customers.visit(await guest("pat", { app: 1 }));
  Object.assign(environment, await tokens("pat", pat));
  // One token that is about to end, so the collection has to renew it by itself.
  const former = environment.token_adam;
  environment.ends_adam = "1";

  const hooks = {
    // The pages of the identity provider, and the link in the email.
    async register(environment) {
      const email = temporary.address("postman");
      const page = await new Page().open(environment.run_page);
      const who = { firstName: "Efua", lastName: "Asante", email };
      await page.submit("kc-register-form", who);
      await temporary.registered(email);
      await page.open(await temporary.linkSentTo(email));
      const password = random();
      const twice = { "password-new": password, "password-confirm": password };
      await page.submit("kc-passwd-update-form", twice);
      if (!page.left) throw Error("The registration did not come back: " + page.title);
      Object.assign(environment, returned(page));
    },
    // A minute that nobody wants to wait for.
    minute: ({ run_invitation_id }) =>
      change(
        "UPDATE control.invitations SET sent_at=sent_at-interval '1 minute' WHERE id=$1",
        id("inv", run_invitation_id),
      ),
    // Support asks for access, in the staff's own application.
    async support({ run_org_id }) {
      const sunny = await colleagues.visit(address("sunny"));
      await sunny.ask("POST", "/admin/v1/support/access", {
        organization_id: run_org_id,
        purpose: "The projects page stays empty since a role was changed.",
        minutes: 30,
      });
    },
    // The runtime asks whether the step may be that max has just asked for.
    async program(environment) {
      const { environment_id: _, ...step } = bodies.askForStep;
      environment.run_approval_id = await questioned({
        ...step,
        tenant_id: environment.run_tenant_id,
        project_id: environment.run_project_id,
        principal_id: environment.run_user_id,
        asked_id: environment.run_asked_step_id,
      });
    },
  };
  return {
    hooks,
    before({ request: { url } }, environment) {
      const [, name] = readers.find(([path]) => path.test(url.raw)) ?? [, "olivia"];
      environment.access_token = environment["token_" + name];
    },
    after: ({ token_adam }) => (token_adam === former ? ["The collection renewed no token"] : []),
  };
}

// The part that belongs to the evidence store: it confirms a scope, and it has records.
export const evidence = (store) => ({
  async evidence({ run_evidence_case_id, run_tenant_id }) {
    await change(
      "UPDATE control.cases SET registered_revision=scope_revision WHERE id=$1",
      id("case", run_evidence_case_id),
    );
    for (let i = 0; i < 5; i++) store.add(run_tenant_id);
  },
});
