// Queued messages on their way out, with the real queue. The mail server is a list in this process
// that can also refuse; packages/email tests the conversation with a server.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { document, letter, MailError, type Letter, type Transport } from "@agentforge/email";
import { token, Vault } from "../../src/common/crypto";
import { uuid } from "../../src/common/ids";
import { delivery } from "../../src/config/config";
import { pool, scoped } from "../../src/db/transaction";
import { Courier } from "../../src/mail/courier";
import { Mailer } from "../../src/mail/queue";
import { forget, tidy } from "../../src/outbox/housekeeping";
import { cfg, id, quiet, setup, sink, worker, type Person } from "./setup";
const { sender } = delivery({ ...process.env, MAIL_DELIVERY: "smtp" })!;
const vault = new Vault(cfg.mailSecrets),
  mailer = new Mailer(vault, id.webOrigin);
const values = { sessions: 2, time: "2026-12-22T14:05:00.000Z" };
class Post implements Transport {
  readonly letters: Letter[] = [];
  answer: (letter: Letter) => void | Promise<void> = () => undefined;
  async send(letter: Letter) {
    await this.answer(letter);
    this.letters.push(letter);
  }
}
interface Row {
  status: string;
  attempts: number;
  last_error_code: string | null;
  payload: Buffer | null;
  finished: boolean;
  wait: number;
}

// What the relay runs goes through a connection of its own, so that its plans are checked too.
async function start(t: TestContext) {
  const f = await setup(),
    relay = pool(worker);
  t.after(async () => {
    await relay.end();
    await f.close();
  });
  return { ...f, relay };
}

test("delivering email", async (t) => {
  const f = await start(t);
  const lines: string[] = [];
  const log = sink((line) => lines.push(line));
  const courier = (post: Transport, { secrets = vault, db = f.relay, now = Date.now } = {}) =>
    new Courier(db, secrets, post, sender, log, now);
  const row = async (message: string) => {
    const { rows } = await f.relayDb.query<Row>(
      `SELECT status,attempts,last_error_code,payload,finished_at IS NOT NULL AS finished,
 extract(epoch FROM available_at-now())::float8 AS wait FROM control.mail_messages WHERE id=$1`,
      [message],
    );
    return rows[0]!;
  };
  // Other suites leave messages in the queue. These go first, in the order they were written, also
  // before what an interrupted run has put in front.
  const due = async (...messages: string[]) => {
    const front = -Date.now() / 1000;
    for (const [i, message] of messages.entries())
      await f.relayDb.query(
        "UPDATE control.mail_messages SET available_at=to_timestamp($2) WHERE id=$1",
        [message, front + i / 1e5],
      );
  };
  async function queued(who: Person, extra: { template?: string; expires?: Date } = {}) {
    const message = await scoped(f.db, cfg, { actor: who.id }, (tx) =>
      mailer.send(tx, {
        template: "account.session_ended",
        user: who.id,
        event: randomUUID(),
        to: { email: who.email, name: who.name, time_zone: "Africa/Accra" },
        values,
        ...extra,
      }),
    );
    await due(message!);
    return message!;
  }

  await t.test("a message arrives as it was written, once", async () => {
    const who = await f.person("Akosua Agyeman"),
      post = new Post();
    const message = await queued(who);
    assert.equal(await courier(post).step(), true);
    const [sent, ...more] = post.letters;
    assert.deepEqual(more, []);
    const { id: name, from, to, ...content } = sent!;
    assert.deepEqual([name, to], [message, { address: who.email, name: who.name }]);
    assert.deepEqual(from, {
      address: "no-reply@agentforge.test",
      name: "AgentForge (local development)",
    });
    assert.deepEqual(
      content,
      letter(
        document(
          "account.session_ended",
          values,
          { name: who.name, time_zone: "Africa/Accra" },
          { environment: "Local development" },
        ),
      ),
    );
    // Nothing of it stays behind.
    const { wait: _, ...after } = await row(message);
    assert.deepEqual(after, {
      status: "sent",
      attempts: 1,
      last_error_code: null,
      payload: null,
      finished: true,
    });
  });
  await t.test("one event never writes to the same person twice", async () => {
    const who = await f.person(),
      event = randomUUID();
    const notice = { template: "account.session_ended", event, values };
    await scoped(f.db, cfg, { actor: who.id }, async (tx) => {
      await mailer.notify(tx, who.id, notice);
      await mailer.notify(tx, who.id, notice);
    });
    assert.equal((await f.mails(who.email)).length, 1);
  });
  await t.test("only a confirmed address of an active account gets a notice", async () => {
    const notify = (who: Person) =>
      scoped(f.db, cfg, { actor: who.id }, (tx) =>
        mailer.notify(tx, who.id, {
          template: "account.session_ended",
          event: randomUUID(),
          values,
        }),
      );
    for (const state of ["email_verified=true", "email_verified=false", "status='disabled'"]) {
      const who = await f.person();
      await f.beyond("UPDATE control.users SET " + state + " WHERE id=$1", [who.id]);
      await notify(who);
      assert.equal(
        (await f.mails(who.email)).length,
        state === "email_verified=true" ? 1 : 0,
        state,
      );
    }
  });
  await t.test("nobody gets more than twenty notices of one kind in an hour", async () => {
    const who = await f.person();
    await scoped(f.db, cfg, { actor: who.id }, async (tx) => {
      for (let i = 0; i < 25; i++)
        await mailer.notify(tx, who.id, {
          template: "account.session_ended",
          event: randomUUID(),
          values,
        });
      await mailer.notify(tx, who.id, {
        template: "account.welcome",
        event: "created",
        values: { link: mailer.to("") },
      });
    });
    const kinds = (await f.mails(who.email)).map((m) => m.template);
    assert.equal(kinds.filter((k) => k === "account.session_ended").length, 20);
    assert.ok(kinds.includes("account.welcome"));
  });
  await t.test("a message the server cannot take now is tried again later", async () => {
    const who = await f.person(),
      post = new Post(),
      worker = courier(post);
    const message = await queued(who);
    post.answer = () => {
      throw new MailError("message_refused", false, 451);
    };
    await worker.step();
    const waiting = await row(message);
    assert.deepEqual(
      [waiting.status, waiting.attempts, waiting.last_error_code, waiting.finished],
      ["queued", 1, "message_refused", false],
    );
    assert.ok(waiting.payload);
    assert.ok(waiting.wait > 0 && waiting.wait <= 2, String(waiting.wait));
    // Each time it waits longer, and it stays the same message.
    await due(message);
    await worker.step();
    assert.ok((await row(message)).wait > 2);
    post.answer = () => undefined;
    await due(message);
    await worker.step();
    assert.deepEqual(
      post.letters.map((l) => l.id),
      [message],
    );
    const done = await row(message);
    assert.deepEqual([done.status, done.attempts, done.last_error_code], ["sent", 3, null]);
  });
  await t.test("a server that does not answer holds all mail back for a moment", async () => {
    let now = Date.now();
    const post = new Post(),
      worker = courier(post, { now: () => now });
    const messages = [await queued(await f.person()), await queued(await f.person())];
    await due(...messages);
    let asked = 0;
    post.answer = () => {
      asked++;
      throw new MailError("connection_failed");
    };
    assert.equal(await worker.step(), true);
    // The second message is not even tried.
    assert.equal(await worker.step(), false);
    assert.equal(asked, 1);
    assert.equal((await row(messages[1]!)).attempts, 0);
    // The pause grows while the server stays away, up to a minute.
    for (const seconds of [1, 2, 4, 8, 16, 32, 60, 60]) {
      now += seconds * 1000 - 1;
      assert.equal(await worker.step(), false, String(seconds));
      now += 1;
      await due(...messages);
      assert.equal(await worker.step(), true, String(seconds));
    }
    now += 60000;
    post.answer = () => undefined;
    await due(...messages);
    assert.deepEqual([await worker.step(), await worker.step()], [true, true]);
    assert.deepEqual(post.letters.map((l) => l.id).sort(), [...messages].sort());
  });
  await t.test("a refused address is given up and holds up nobody else", async () => {
    const who = await f.person("Kwame Ofori"),
      post = new Post(),
      worker = courier(post);
    const message = await queued(who),
      other = await queued(await f.person());
    await due(message, other);
    post.answer = (l) => {
      if (l.id === message) throw new MailError("recipient_refused", true, 550);
    };
    lines.length = 0;
    assert.deepEqual([await worker.step(), await worker.step()], [true, true]);
    const failed = await row(message);
    assert.deepEqual(
      [failed.status, failed.last_error_code, failed.payload, failed.finished],
      ["failed", "recipient_refused", null, true],
    );
    assert.equal((await row(other)).status, "sent");
    assert.deepEqual(worker.metrics.failed, 1);
    // The log says what happened and to which message, not to whom.
    const [entry, ...more] = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    assert.deepEqual(more, []);
    assert.deepEqual(
      [entry!.event, entry!.message_id, entry!.template, entry!.last_error_code, entry!.reply],
      ["mail.failed", message, "account.session_ended", "recipient_refused", 550],
    );
    for (const secret of [who.email, "Kwame", "Ofori"]) assert.ok(!lines.join("").includes(secret));
  });
  await t.test("after a hundred attempts nobody tries again", async () => {
    const message = await queued(await f.person()),
      post = new Post();
    post.answer = () => {
      throw new MailError("message_refused", false, 451);
    };
    await f.relayDb.query("UPDATE control.mail_messages SET attempts=99 WHERE id=$1", [message]);
    await courier(post).step();
    const { status, attempts, last_error_code } = await row(message);
    assert.deepEqual([status, attempts, last_error_code], ["failed", 100, "message_refused"]);
  });
  await t.test("nothing is sent after its time", async () => {
    const post = new Post(),
      worker = courier(post);
    const late = await queued(await f.person(), { expires: new Date(Date.now() - 1000) });
    await worker.step();
    assert.deepEqual(
      [(await row(late)).status, (await row(late)).last_error_code],
      ["failed", "expired"],
    );
    // What kept it from leaving in time is worth more than "expired".
    const held = await queued(await f.person());
    await f.relayDb.query(
      "UPDATE control.mail_messages SET last_error_code='connection_failed' WHERE id=$1",
      [held],
    );
    await f.beyond("UPDATE control.mail_messages SET expires_at=now() WHERE id=$1", [held]);
    await worker.step();
    assert.equal((await row(held)).last_error_code, "connection_failed");
    assert.deepEqual(post.letters, []);
  });
  await t.test("content that cannot be read or shown stays for whoever repairs it", async () => {
    const who = await f.person(),
      post = new Post();
    const message = await queued(who);
    // The secret was replaced and the former one was not kept.
    const next = token();
    await courier(post, { secrets: new Vault([next]) }).step();
    assert.equal((await row(message)).last_error_code, "content_unreadable");
    await due(message);
    await courier(post, { secrets: new Vault([next, ...cfg.mailSecrets]) }).step();
    assert.equal((await row(message)).status, "sent");
    // A design that nothing sends yet, one that does not exist, and one without its values.
    for (const template of ["account.suspicious_sign_in", "account.no_such", "account.welcome"]) {
      const odd = await queued(who, { template });
      await courier(post).step();
      const { status, last_error_code } = await row(odd);
      assert.deepEqual([status, last_error_code], ["queued", "content_invalid"], template);
    }
    assert.equal(post.letters.length, 1);
  });
  await t.test("a message that is withdrawn while it leaves stays withdrawn", async () => {
    const who = await f.person(),
      post = new Post();
    const message = await queued(who);
    post.answer = () => scoped(f.db, cfg, { actor: who.id }, (tx) => mailer.cancel(tx, message));
    await courier(post).step();
    assert.equal((await row(message)).status, "cancelled");
  });
  await t.test(
    "a crash after the server's answer repeats the message, never loses it",
    async () => {
      const post = new Post(),
        message = await queued(await f.person());
      // The database is gone when the worker wants to write down that the message left.
      let calls = 0;
      const db = {
        query: (...args: Parameters<typeof f.relayDb.query>) => {
          if (++calls === 2) throw Error("Connection lost");
          return f.relayDb.query(...args);
        },
      } as unknown as typeof f.relayDb;
      await assert.rejects(courier(post, { db }).step(), /Connection lost/);
      // Meanwhile nobody else takes it.
      const { status, wait } = await row(message);
      assert.equal(status, "queued");
      assert.ok(wait > 55 && wait <= 60, String(wait));
      await due(message);
      await courier(post).step();
      assert.deepEqual(
        post.letters.map((l) => l.id),
        [message, message],
      );
      assert.equal((await row(message)).status, "sent");
    },
  );
  await t.test("several workers share the queue without sending anything twice", async () => {
    const who = await f.person(),
      post = new Post();
    const messages: string[] = [];
    for (let i = 0; i < 12; i++) messages.push(await queued(who));
    await due(...messages);
    const workers = Array.from({ length: 4 }, () => courier(post));
    for (let i = 0; i < 3; i++) await Promise.all(workers.map((w) => w.step()));
    assert.deepEqual(post.letters.map((l) => l.id).sort(), [...messages].sort());
  });
});

test("housekeeping", async (t) => {
  const f = await start(t);
  const who = await f.person();
  const count = async (from: string, key: unknown) =>
    (await f.beyond("SELECT count(*)::int AS n FROM control." + from + "=$1", [key]))[0]!.n;
  // Each row by the table it is in, and how to find it there.
  const old: [from: string, key: unknown][] = [],
    young: [from: string, key: unknown][] = [];
  await t.test("rows of every age", async () => {
    for (const [days, list] of [
      [31, old],
      [29, young],
    ] as const) {
      const message = await scoped(f.db, cfg, { actor: who.id }, (tx) =>
        mailer.send(tx, {
          template: "account.session_ended",
          user: who.id,
          event: randomUUID(),
          to: { email: who.email },
          values,
        }),
      );
      await f.beyond(
        `UPDATE control.mail_messages SET status='sent',payload=NULL,finished_at=now()-$2*interval '1 day'
 WHERE id=$1`,
        [message, days],
      );
      list.push(["mail_messages WHERE id", message]);
      const org = await f.organization(who);
      await f.beyond(
        "UPDATE control.outbox_events SET published_at=now()-$2*interval '1 day' WHERE tenant_id=$1",
        [org.tenant, days],
      );
      list.push(["outbox_events WHERE tenant_id", org.tenant]);
      const session = uuid(),
        browser = uuid(),
        key = randomUUID();
      await f.beyond(
        `INSERT INTO control.auth_sessions (id,user_id,issuer,sid_hash,client_id,first_seen_at,last_seen_at)
 VALUES ($1,$2,'https://issuer.test/realm',sha256($3),'forge-web',now()-interval '40 days',now()-$4*interval '1 day')`,
        [session, who.id, Buffer.from(session), days],
      );
      await f.beyond(
        `INSERT INTO control.web_sessions
 (id,token_hash,session_id,user_id,access_expires_at,auth_time,idle_seconds,expires_at)
 VALUES ($1,sha256($2),$3,$4,now(),now(),1800,now()-$5*interval '1 day')`,
        [browser, Buffer.from(browser), session, who.id, days - 23],
      );
      await f.beyond(
        `INSERT INTO control.idempotency_keys
 (scope_key,idem_key,request_hash,response_status,response_body,expires_at)
 VALUES ('fixture',$1,sha256('x'),200,'{}',now()+$2*interval '1 minute')`,
        [key, 30 - days],
      );
      list.push(
        ["auth_sessions WHERE id", session],
        ["web_sessions WHERE id", browser],
        ["idempotency_keys WHERE idem_key", key],
      );
    }
    // Never delivered, however old: somebody has to look at it.
    const org = await f.organization(who);
    await f.beyond(
      `UPDATE control.outbox_events SET dead_lettered_at=now()-interval '90 days',
 occurred_at=now()-interval '90 days' WHERE tenant_id=$1`,
      [org.tenant],
    );
    young.push(["outbox_events WHERE tenant_id", org.tenant]);
    const waiting = await f.organization(who);
    young.push(["outbox_events WHERE tenant_id", waiting.tenant]);
  });
  await t.test("whatever runs as the relay, a younger row cannot be removed", async () => {
    for (const [from, key] of young) {
      const before = await count(from, key);
      assert.ok(before > 0, from);
      // The relay cannot even look for a key it may not remove.
      const { rowCount } = await f.relayDb.query("DELETE FROM control." + from + "=$1", [key]);
      assert.deepEqual([from, rowCount, await count(from, key)], [from, 0, before]);
    }
  });
  await t.test("what is old enough goes, and only that", async () => {
    // What an approver was shown goes sooner than the rest, so it has a turn of its own.
    const removed = { ...(await tidy(f.relay, quiet)), ...(await forget(f.relay, quiet)) };
    // Whatever this role may remove has a statement here, and nothing else has one.
    const mine = await f.beyond(
      `SELECT table_schema||'.'||table_name AS name FROM information_schema.table_privileges
 WHERE grantee='af_relay' AND privilege_type='DELETE' ORDER BY 1`,
    );
    assert.deepEqual(
      Object.keys(removed).sort(),
      mine.map((r) => r.name),
    );
    for (const [from, key] of old) assert.equal(await count(from, key), 0, from);
    for (const [from, key] of young) assert.ok((await count(from, key)) > 0, from);
  });
});
