import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createServer as createSecure, TLSSocket } from "node:tls";
import { mailbox, mime, quotedPrintable, words, type Letter } from "../src/mime.ts";
import { document, letter } from "../src/render.ts";
import { samples } from "../src/samples.ts";
import { MailError, Smtp, type SmtpOptions } from "../src/smtp.ts";

const base: Letter = {
  subject: "Hello",
  html: "<p>Hello</p>\n",
  text: "Hello\n",
  images: [],
  id: "test-1",
  from: { address: "no-reply@agentforge.test", name: "AgentForge" },
  to: { address: "ama.mensah@northwind.test", name: "Ama Mensah" },
  date: new Date("2026-12-22T14:05:00Z"),
};
const headers = (message: string) => message.slice(0, message.indexOf("\r\n\r\n"));
const decoded = (value: string) =>
  value
    .replace(/\r\n /g, " ")
    .replace(/\?= =\?/g, "?==?")
    .replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b: string) => Buffer.from(b, "base64").toString());
const unquoted = (value: string) =>
  Buffer.from(
    value
      .replace(/=\r\n/g, "")
      .replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))),
    "latin1",
  ).toString();

test("a message has the headers and parts a mailbox expects", () => {
  const d = document("organization.invitation", samples["organization.invitation"]!, {
    name: "Ama",
  });
  const message = mime({ ...base, ...letter(d) });
  const head = headers(message);
  assert.match(
    head,
    /^From: AgentForge <no-reply@agentforge\.test>\r\nTo: Ama Mensah <ama\.mensah@northwind\.test>/,
  );
  assert.match(decoded(head), /\r\nSubject: You’re invited to Northwind Labs on AgentForge\r\n/);
  assert.match(head, /\r\nDate: Tue, 22 Dec 2026 14:05:00 \+0000\r\n/);
  assert.match(head, /\r\nMessage-ID: <test-1@agentforge\.test>\r\n/);
  assert.match(head, /\r\nAuto-Submitted: auto-generated\r\n/);
  assert.match(head, /multipart\/alternative; boundary="af-[\w-]+"$/);
  const parts = message.split(/\r\n--af-[\w-]+(?:--)?\r\n/).slice(1);
  assert.deepEqual(parts.map((p) => /^Content-Type: ([a-z/]+)/.exec(p)?.[1]).filter(Boolean), [
    "text/plain",
    "multipart/related",
    "text/html",
    "image/png",
  ]);
  assert.equal(
    unquoted(parts[0]!.slice(parts[0]!.indexOf("\r\n\r\n") + 4)).trim(),
    letter(d).text.replaceAll("\n", "\r\n").trim(),
  );
  assert.match(message, /\r\nContent-ID: <mark@agentforge>\r\n/);
  // No line is longer than the format allows, and none ends without its carriage return.
  for (const line of message.split("\r\n"))
    assert.ok(line.length <= 78 && !/[\r\n]/.test(line), line);
  assert.match(message, /^[\x00-\x7f]*$/);
});
test("nothing can add a header or a recipient", () => {
  const attack = "x\r\nBcc: victim@evil.test\r\n\r\nbody";
  const message = mime({
    ...base,
    subject: attack,
    from: { ...base.from, name: attack },
    to: { ...base.to, name: attack },
    reply_to: { address: base.from.address, name: '"' + attack },
    headers: { "X-Tags": attack },
  });
  assert.doesNotMatch(headers(message), /^Bcc:/m);
  for (const wrong of [
    "a@b.test\r\nBcc: c@d.test",
    "a b@c.test",
    "<a@b.test>",
    "a@b.test>",
    "a,b@c.test",
    '"a"@b.test',
    "a@b@",
    "@b.test",
    "a@",
    "a@-b.test",
    "a@b..test",
    "ä@b.test",
    "a".repeat(65) + "@b.test",
  ])
    assert.equal(mailbox(wrong), undefined, wrong);
  assert.throws(() => mime({ ...base, to: { address: "a@b.test\r\nBcc: c@d.test" } }));
  assert.throws(() => mime({ ...base, headers: { "X\r\nBcc": "x" } }));
});
test("addresses and names outside ASCII", () => {
  assert.equal(mailbox("ama@münchen.test"), "ama@xn--mnchen-3ya.test");
  assert.equal(mailbox("ama+news@northwind.test"), "ama+news@northwind.test");
  const name = "Åsa Ünsal-Østergaard 🚀 and a rather long name that needs folding";
  assert.equal(decoded(words(name)), name);
  for (const word of words(name).split(" ")) assert.ok(word.length <= 62);
  assert.match(
    headers(mime({ ...base, to: { ...base.to, name: 'Mensah, "Ama"' } })),
    /\r\nTo: "Mensah, \\"Ama\\"" <ama/,
  );
  // A name that already looks encoded is encoded again, so it is shown as it was typed.
  const fake = "=?UTF-8?B?SGk=?=";
  assert.equal(decoded(words(fake)), fake);
});
test("quoted-printable keeps every character and ends no line with a space", () => {
  const value = "a=b \nÄ\t\n" + "x".repeat(200) + "\n.\n..dots\n" + "é".repeat(60);
  const out = quotedPrintable(value);
  assert.equal(unquoted(out), value.replaceAll("\n", "\r\n") + "\r\n");
  for (const line of out.split("\r\n")) assert.ok(line.length <= 76 && !/[ \t]$/.test(line));
});

// A mail server that follows a script. Each answer may depend on the command.
interface Script {
  readonly greeting?: string;
  readonly answers?: (command: string, secure: boolean) => string | undefined;
  readonly tls?: "implicit" | "starttls";
}
const folder = mkdtempSync(join(tmpdir(), "af-mail-"));
after(() => rmSync(folder, { recursive: true }));
const [key, cert, otherCert] = (() => {
  const make = (name: string) => {
    const at = (kind: string) => join(folder, name + "." + kind);
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "2",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost",
        "-keyout",
        at("key"),
        "-out",
        at("crt"),
      ],
      { stdio: "ignore" },
    );
    return [readFileSync(at("key"), "utf8"), readFileSync(at("crt"), "utf8")] as const;
  };
  const [k, c] = make("server");
  return [k, c, make("other")[1]] as const;
})();
async function serve(
  script: Script,
  use: (options: SmtpOptions, seen: string[], messages: string[]) => Promise<void>,
) {
  const seen: string[] = [],
    messages: string[] = [];
  const sockets = new Set<Socket>();
  const talk = (socket: Socket, secure: boolean) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    let buffer = "",
      data = false;
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      for (;;) {
        if (data) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          messages.push(buffer.slice(0, end + 2));
          buffer = buffer.slice(end + 5);
          data = false;
          socket.write((script.answers?.("END", secure) ?? "250 queued as 42") + "\r\n");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        seen.push(line);
        const verb = line.split(" ")[0]!;
        const answer =
          script.answers?.(line, secure) ??
          {
            EHLO: "250-localhost\r\n250 8BITMIME",
            MAIL: "250 ok",
            RCPT: "250 ok",
            DATA: "354 go",
            QUIT: "221 bye",
            STARTTLS: "220 go",
          }[verb] ??
          "500 what";
        if (answer === "silence") return;
        if (answer === "hang up") return void socket.destroy();
        socket.write(answer + "\r\n");
        if (verb === "DATA" && answer.startsWith("354")) data = true;
        if (verb === "STARTTLS" && answer.startsWith("220")) {
          socket.removeAllListeners("data");
          const secured = new TLSSocket(socket, { isServer: true, key, cert });
          return talk(secured, true);
        }
      }
    });
  };
  const start = (socket: Socket) => {
    talk(socket, script.tls === "implicit");
    socket.write((script.greeting ?? "220 localhost ready") + "\r\n");
  };
  const server: Server =
    script.tls === "implicit" ? createSecure({ key, cert }, start) : createServer(start);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    await use(
      { host: "localhost", port, security: "none", timeout: 400, total: 2000 },
      seen,
      messages,
    );
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((r) => server.close(r));
  }
}
const fails = (promise: Promise<void>, code: string, permanent: boolean) =>
  assert.rejects(promise, (e: unknown) => {
    assert.ok(e instanceof MailError, String(e));
    assert.equal(e.code, code);
    assert.equal(e.permanent, permanent);
    // Nothing in the error identifies the reader or the message.
    assert.doesNotMatch(e.message, /northwind|ama|Hello|secret/i);
    return true;
  });

test("a message arrives exactly as written, dots included", async () => {
  await serve({}, async (options, seen, messages) => {
    const text = "first\n.\n..second\n.third\n";
    await new Smtp({ ...options, name: "api.agentforge.test" }).send({ ...base, text });
    assert.deepEqual(seen, [
      "EHLO api.agentforge.test",
      "MAIL FROM:<no-reply@agentforge.test>",
      "RCPT TO:<ama.mensah@northwind.test>",
      "DATA",
      "QUIT",
    ]);
    const body = messages[0]!.replace(/^\.\./gm, ".");
    assert.ok(body.includes("\r\nfirst\r\n.\r\n..second\r\n.third\r\n"));
  });
});
test("a refusal says whether trying again can help", async () => {
  const cases: [string, string, string, boolean][] = [
    ["RCPT", "550 5.1.1 <ama.mensah@northwind.test> unknown", "recipient_refused", true],
    ["RCPT", "450 mailbox busy", "recipient_refused", false],
    ["END", "554 rejected as spam", "message_refused", true],
    ["END", "451 try later", "message_refused", false],
    ["DATA", "452 full", "message_refused", false],
    // A sender the server does not accept is a fault of the setup, not of this message.
    ["MAIL", "553 sender not allowed", "sender_refused", false],
    ["EHLO", "554 no", "greeting_refused", false],
  ];
  for (const [verb, answer, code, permanent] of cases)
    await serve({ answers: (c) => (c.startsWith(verb) ? answer : undefined) }, (options) =>
      fails(new Smtp(options).send(base), code, permanent),
    );
  await serve({ greeting: "421 busy" }, (o) =>
    fails(new Smtp(o).send(base), "server_unavailable", false),
  );
});
test("a server that stalls, hangs up or talks nonsense cannot hold the sender", async () => {
  const at = (verb: string, answer: string) => ({
    answers: (c: string) => (c.startsWith(verb) ? answer : undefined),
  });
  await serve(at("EHLO", "silence"), (o) => fails(new Smtp(o).send(base), "timeout", false));
  await serve(at("RCPT", "hang up"), (o) =>
    fails(new Smtp(o).send(base), "connection_closed", false),
  );
  await serve(at("EHLO", "hello there"), (o) =>
    fails(new Smtp(o).send(base), "protocol_error", false),
  );
  await serve(at("EHLO", "250-" + "x".repeat(70000)), (o) =>
    fails(new Smtp(o).send(base), "protocol_error", false),
  );
  // One answer after the other, each just in time: the limit for the whole delivery ends it.
  await serve(at("EHLO", Array(5).fill("250-more").join("\r\n")), (o) =>
    fails(new Smtp({ ...o, timeout: 5000, total: 300 }).send(base), "timeout", false),
  );
  await fails(
    new Smtp({ host: "127.0.0.1", port: 1, security: "none", timeout: 400 }).send(base),
    "connection_failed",
    false,
  );
  // After the message is accepted, a rude goodbye changes nothing.
  await serve(at("QUIT", "hang up"), (o) => new Smtp(o).send(base));
});
test("encryption is used or nothing is sent", async () => {
  const offer = (c: string, secure: boolean) =>
    c.startsWith("EHLO") && !secure ? "250-localhost\r\n250 STARTTLS" : undefined;
  await serve({ answers: offer }, async (o, seen, messages) => {
    await new Smtp({ ...o, security: "starttls", ca: cert }).send(base);
    assert.equal(messages.length, 1);
    assert.deepEqual(
      seen.map((l) => l.split(" ")[0]),
      ["EHLO", "STARTTLS", "EHLO", "MAIL", "RCPT", "DATA", "QUIT"],
    );
  });
  await serve({}, async (o, seen) => {
    await fails(
      new Smtp({ ...o, security: "starttls", ca: cert }).send(base),
      "tls_not_offered",
      false,
    );
    assert.deepEqual(
      seen.map((l) => l.split(" ")[0]),
      ["EHLO"],
    );
  });
  // A certificate nobody we trust has signed.
  for (const ca of [otherCert, undefined])
    await serve({ answers: offer }, async (o, _, messages) => {
      await fails(
        new Smtp({ ...o, security: "starttls", ...(ca ? { ca } : {}) }).send(base),
        "connection_failed",
        false,
      );
      assert.equal(messages.length, 0);
    });
  await serve({ tls: "implicit" }, async (o, _, messages) => {
    await new Smtp({ ...o, security: "tls", ca: cert }).send(base);
    assert.equal(messages.length, 1);
    await fails(new Smtp({ ...o, security: "tls" }).send(base), "connection_failed", false);
  });
});
test("words slipped in before the encryption began are not believed", async () => {
  await serve(
    {
      answers: (c, secure) =>
        secure ? undefined : c.startsWith("EHLO") ? "250 STARTTLS" : "220 go\r\n250 ok",
    },
    (o) =>
      fails(new Smtp({ ...o, security: "starttls", ca: cert }).send(base), "protocol_error", false),
  );
});
test("a password is sent over an encrypted connection only", async () => {
  const login = { user: "mailer", password: "secret" };
  await serve(
    { answers: (c) => (c.startsWith("EHLO") ? "250 AUTH PLAIN" : undefined) },
    async (o, seen) => {
      await fails(new Smtp({ ...o, ...login }).send(base), "password_without_tls", false);
      assert.equal(seen.length, 1);
    },
  );
  const ways = (offered: string) => (c: string) =>
    c.startsWith("EHLO")
      ? "250 " + offered
      : c.startsWith("AUTH PLAIN")
        ? Buffer.from(c.slice(11), "base64").toString() === "\0mailer\0secret"
          ? "235 ok"
          : "535 no"
        : c === "AUTH LOGIN"
          ? "334 VXNlcm5hbWU6"
          : c === Buffer.from("mailer").toString("base64")
            ? "334 UGFzc3dvcmQ6"
            : c === Buffer.from("secret").toString("base64")
              ? "235 ok"
              : undefined;
  for (const offered of ["AUTH LOGIN PLAIN", "AUTH LOGIN"])
    await serve({ tls: "implicit", answers: ways(offered) }, async (o, _, messages) => {
      await new Smtp({ ...o, ...login, security: "tls", ca: cert }).send(base);
      assert.equal(messages.length, 1);
    });
  // A wrong password is a fault of the setup: the message waits.
  await serve({ tls: "implicit", answers: ways("AUTH PLAIN") }, (o) =>
    fails(
      new Smtp({ ...o, user: "mailer", password: "wrong", security: "tls", ca: cert }).send(base),
      "login_refused",
      false,
    ),
  );
  await serve({ tls: "implicit" }, (o) =>
    fails(
      new Smtp({ ...o, ...login, security: "tls", ca: cert }).send(base),
      "login_not_offered",
      false,
    ),
  );
});
test("an address that cannot exist fails for good, before any connection", async () => {
  const nowhere = new Smtp({ host: "127.0.0.1", port: 1, security: "none" });
  await fails(
    nowhere.send({ ...base, to: { address: "ama mensah@x" } }),
    "recipient_invalid",
    true,
  );
});
