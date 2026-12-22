// An invitation on its whole way: queued by the API, handed to the local inbox by the delivery
// worker, and accepted with the link in the message (`pnpm identity:start` first).
import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { Smtp } from "@agentforge/email";
import { Vault } from "../../src/common/crypto";
import { delivery } from "../../src/config/config";
import { Courier } from "../../src/mail/courier";
import { cfg, id, quiet, setup } from "../integration/setup";
interface Received {
  readonly subject: string;
  readonly from: string;
  readonly text: string;
  readonly html: string;
  readonly link?: string;
}
const PATH = "/api/v1/invitations/";

test("an invitation by email", async (t) => {
  const people = pathToFileURL(resolve("../../infrastructure/identity/test/people.mjs")).href;
  const letters: (email: string) => Promise<Received[]> = (await import(people)).letters;
  const f = await setup();
  t.after(f.close);
  const { server, sender } = delivery({ ...process.env, MAIL_DELIVERY: "smtp" })!;
  const vault = new Vault(cfg.mailSecrets);
  const courier = new Courier(f.relayDb, vault, new Smtp(server), sender, quiet);
  // Other tests leave messages in the queue. The ones to this address go first.
  const receive = async (email: string) => {
    for (const { id: message } of await f.mails(email)) {
      const first = "UPDATE control.mail_messages SET available_at=to_timestamp(0) WHERE id=$1";
      await f.relayDb.query(first, [message]);
      assert.equal(await courier.step(), true);
    }
    assert.deepEqual(await f.mails(email), []);
    return letters(email);
  };
  const owner = await f.person("Ama Mensah"),
    guest = await f.person("Kofi Boateng");
  const org = await f.organization(owner);
  const body = { email: guest.email, role: "auditor" };
  const made = await owner.as("POST", org.url + "/invitations", { body });
  assert.equal(made.status, 201);

  const [letter, ...more] = await receive(guest.email);
  assert.deepEqual(more, []);
  assert.equal(letter!.subject, `You’re invited to ${org.name} on AgentForge`);
  assert.equal(letter!.from, sender.from.address);
  const day = new Date(made.json.expires_at).toLocaleDateString("en-GB", {
    dateStyle: "long",
    timeZone: "UTC",
  });
  for (const content of [letter!.text, letter!.html])
    for (const part of ["Ama Mensah", org.name, "Auditor", day, sender.setting.environment!])
      assert.ok(content.includes(part), part);
  assert.ok(letter!.link!.startsWith(id.webOrigin + "/auth/invitation#token="));

  const link = { token: new URL(letter!.link!).hash.slice("#token=".length) };
  const seen = await f.ask(undefined, "POST", PATH + "lookup", { body: link });
  assert.deepEqual([seen.status, seen.json.id], [200, made.json.id]);
  const headers = { cookie: String(seen.headers["set-cookie"]).split(";")[0]! };
  const accepted = await guest.as("POST", PATH + "accept", { headers, body: {} });
  assert.deepEqual([accepted.status, accepted.json.role], [200, "auditor"]);
  assert.equal((await f.ask(undefined, "POST", PATH + "lookup", { body: link })).status, 404);

  const [news] = await receive(owner.email);
  assert.equal(news!.subject, `Your invitation to ${org.name} was accepted`);
  for (const part of ["Kofi Boateng", "Auditor", `${id.webOrigin}/${org.slug}/members`])
    assert.ok(news!.text.includes(part), part);
});
