// Hands a message to a mail server (RFC 5321, 3207 and 4954). One connection per message.
//
// A failure is permanent only when the server refuses this recipient or this message for good. A
// wrong password or an unreachable server is a fault of the setup, and the message can wait for its
// repair. Errors carry a short code and the server's number, never its text: servers repeat
// addresses in their answers, and those must not reach a log.
import { connect as plain, isIP, type Socket } from "node:net";
import { connect as secure, TLSSocket } from "node:tls";
import { mailbox, mime, type Letter } from "./mime.ts";

export interface SmtpOptions {
  readonly host: string;
  readonly port: number;
  // tls: encrypted from the first byte. starttls: the connection is encrypted before anything is
  // sent, or nothing is sent. none: for a mail catcher on this machine.
  readonly security: "none" | "starttls" | "tls";
  readonly user?: string;
  readonly password?: string;
  // How this client introduces itself.
  readonly name?: string;
  // Longest wait for one answer, and for the whole delivery.
  readonly timeout?: number;
  readonly total?: number;
  // Certificate authority for a server with a private certificate.
  readonly ca?: string;
}
export interface Transport {
  send(letter: Letter): Promise<void>;
}
export class MailError extends Error {
  readonly code: string;
  readonly permanent: boolean;
  readonly reply: number | undefined;
  constructor(code: string, permanent = false, reply?: number) {
    super("Mail delivery failed: " + code + (reply ? " (" + reply + ")" : ""));
    this.code = code;
    this.permanent = permanent;
    this.reply = reply;
  }
}
interface Reply {
  readonly code: number;
  readonly lines: readonly string[];
}
const limit = 65536;
const final = new Set(["recipient_refused", "message_refused"]);

class Conversation {
  private received = "";
  private failure: MailError | undefined;
  private wake: (() => void) | undefined;
  private socket: Socket;
  private readonly timeout: number;
  constructor(socket: Socket, timeout: number) {
    this.socket = socket;
    this.timeout = timeout;
    this.watch(socket);
  }
  private watch(socket: Socket) {
    socket.setTimeout(this.timeout, () => this.fail("timeout"));
    socket.on("data", (chunk: Buffer) => {
      this.received += chunk.toString("latin1");
      if (this.received.length > limit) this.fail("protocol_error");
      this.wake?.();
    });
    socket.on("error", () => this.fail("connection_failed"));
    socket.on("close", () => this.fail("connection_closed"));
  }
  fail(code: string) {
    this.failure ??= new MailError(code);
    this.socket.destroy();
    this.wake?.();
  }
  private async line(): Promise<string> {
    for (;;) {
      const end = this.received.indexOf("\r\n");
      if (end >= 0) {
        const line = this.received.slice(0, end);
        this.received = this.received.slice(end + 2);
        return line;
      }
      if (this.failure) throw this.failure;
      await new Promise<void>((resolve) => (this.wake = resolve));
    }
  }
  async reply(): Promise<Reply> {
    const lines: string[] = [];
    for (;;) {
      const m = /^([2-5]\d\d)(?:([ -])(.*))?$/.exec(await this.line());
      if (!m) throw new MailError("protocol_error");
      lines.push(m[3] ?? "");
      if (m[2] !== "-") return { code: Number(m[1]), lines };
    }
  }
  write(data: string) {
    if (this.failure) throw this.failure;
    this.socket.write(data, "utf8");
  }
  async command(line: string, expected: readonly number[], code: string): Promise<Reply> {
    this.write(line + "\r\n");
    return this.expect(expected, code);
  }
  async expect(expected: readonly number[], code: string): Promise<Reply> {
    const reply = await this.reply();
    if (expected.includes(reply.code)) return reply;
    // A 4xx answer means "later", a 5xx answer "never".
    throw new MailError(code, final.has(code) && reply.code >= 500, reply.code);
  }
  async encrypt(options: { host: string; ca?: string }): Promise<void> {
    // Anything the server said before the encryption began could have been put there by somebody
    // on the way, so it must not be taken for an answer afterwards.
    if (this.received) throw new MailError("protocol_error");
    const raw = this.socket;
    raw.removeAllListeners("data").removeAllListeners("close").removeAllListeners("error");
    raw.setTimeout(0);
    const socket = secure({ ...tls(options), socket: raw });
    this.socket = socket;
    this.watch(socket);
    await this.ready(socket, "secureConnect");
  }
  async ready(socket: Socket, event: "connect" | "secureConnect"): Promise<void> {
    await new Promise<void>((resolve) => {
      socket.once(event, resolve);
      socket.once("close", resolve);
    });
    if (this.failure) throw this.failure;
    if (socket instanceof TLSSocket && !socket.authorized) throw new MailError("tls_failed");
  }
  end() {
    this.failure ??= new MailError("connection_closed");
    this.socket.end();
    this.socket.destroy();
  }
}
const tls = ({ host, ca }: { host: string; ca?: string }) => ({
  ...(isIP(host) ? {} : { servername: host }),
  ...(ca ? { ca } : {}),
  minVersion: "TLSv1.2" as const,
});

export class Smtp implements Transport {
  private readonly options: SmtpOptions;
  constructor(options: SmtpOptions) {
    this.options = options;
  }
  async send(letter: Letter): Promise<void> {
    const from = mailbox(letter.from.address),
      to = mailbox(letter.to.address);
    if (!from) throw new MailError("sender_invalid");
    if (!to) throw new MailError("recipient_invalid", true);
    const message = mime(letter);
    const { host, port, security, user, password, ca } = this.options;
    const { name = "localhost", timeout = 10000, total = 30000 } = this.options;
    const authority = ca === undefined ? { host } : { host, ca };
    const socket =
      security === "tls" ? secure({ ...tls(authority), host, port }) : plain({ host, port });
    const talk = new Conversation(socket, timeout);
    const deadline = setTimeout(() => talk.fail("timeout"), total);
    try {
      await talk.ready(socket, security === "tls" ? "secureConnect" : "connect");
      await talk.expect([220], "server_unavailable");
      const greet = async () =>
        (await talk.command("EHLO " + name, [250], "greeting_refused")).lines.map((l) =>
          l.toUpperCase(),
        );
      let offers = await greet();
      if (security === "starttls") {
        if (!offers.includes("STARTTLS")) throw new MailError("tls_not_offered");
        await talk.command("STARTTLS", [220], "tls_not_offered");
        await talk.encrypt(authority);
        offers = await greet();
      }
      if (user !== undefined && password !== undefined) {
        // A password never crosses an unencrypted connection.
        if (security === "none") throw new MailError("password_without_tls");
        const ways = offers.find((o) => o.startsWith("AUTH "))?.split(" ") ?? [];
        const encoded = (value: string) => Buffer.from(value).toString("base64");
        if (ways.includes("PLAIN"))
          await talk.command(
            "AUTH PLAIN " + encoded("\0" + user + "\0" + password),
            [235],
            "login_refused",
          );
        else if (ways.includes("LOGIN")) {
          await talk.command("AUTH LOGIN", [334], "login_refused");
          await talk.command(encoded(user), [334], "login_refused");
          await talk.command(encoded(password), [235], "login_refused");
        } else throw new MailError("login_not_offered");
      }
      await talk.command("MAIL FROM:<" + from + ">", [250], "sender_refused");
      await talk.command("RCPT TO:<" + to + ">", [250, 251], "recipient_refused");
      await talk.command("DATA", [354], "message_refused");
      // A line that holds only a dot ends the message, so a dot at the start of a line is doubled.
      talk.write(message.replace(/^\./gm, "..") + ".\r\n");
      await talk.expect([250], "message_refused");
      // The message is accepted. Whatever happens to the goodbye changes nothing.
      await talk.command("QUIT", [221], "goodbye").catch(() => undefined);
    } finally {
      clearTimeout(deadline);
      talk.end();
    }
  }
}
