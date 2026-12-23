// Writes a message in the format mail servers carry (RFC 5322, 2045 to 2047 and 2387).
import { randomBytes } from "node:crypto";
import { domainToASCII } from "node:url";
import type { Message } from "./render.ts";

export interface Address {
  readonly address: string;
  readonly name?: string;
}
export interface Letter extends Message {
  readonly from: Address;
  readonly to: Address;
  readonly reply_to?: Address;
  // Stays the same when delivery is tried again, so a mailbox can recognize a second copy.
  readonly id: string;
  readonly date?: Date;
  readonly headers?: Readonly<Record<string, string>>;
}
const localPart = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/;
const hostName =
  /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
// The address as a mail server takes it, or undefined. No quoting, no comments and no other
// character that could end the command it is part of.
export function mailbox(value: string): string | undefined {
  const at = value.lastIndexOf("@");
  const local = value.slice(0, at),
    host = domainToASCII(value.slice(at + 1));
  return at > 0 && localPart.test(local) && hostName.test(host) ? local + "@" + host : undefined;
}
const clean = (value: string) => value.replace(/[\u0000-\u0020\u007f]+/g, " ").trim();
// Text outside ASCII goes into encoded words, cut between characters and short enough to share a
// line with the header's name. Readers ignore the space between two of them.
export function words(value: string): string {
  const line = clean(value);
  if (/^[\x20-\x7e]*$/.test(line) && !line.includes("=?")) return line;
  const parts: string[] = [];
  let part = "";
  for (const c of line) {
    if (Buffer.byteLength(part + c) > 36) {
      parts.push(part);
      part = "";
    }
    part += c;
  }
  parts.push(part);
  return parts.map((p) => "=?UTF-8?B?" + Buffer.from(p).toString("base64") + "?=").join(" ");
}
function named({ address, name }: Address): string {
  const box = mailbox(address);
  if (!box) throw Error("Not a deliverable address");
  const label = name && clean(name);
  if (!label) return box;
  const plain = /^[A-Za-z0-9 !#$%&'*+/=?^_`{|}~-]+$/.test(label);
  const ascii = /^[\x20-\x7e]+$/.test(label);
  return (
    (plain && !label.includes("=?")
      ? label
      : ascii
        ? '"' + label.replace(/["\\]/g, "\\$&") + '"'
        : words(label)) + ` <${box}>`
  );
}
// Folds a long header at its spaces.
function header(name: string, value: string): string {
  if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(name)) throw Error("Not a header name");
  let line = name + ":",
    out = "";
  for (const word of value.split(" ")) {
    if (line.length + word.length + 1 > 76 && line !== name + ":") {
      out += line + "\r\n";
      line = "";
    }
    line += " " + word;
  }
  return out + line;
}
export function quotedPrintable(value: string): string {
  let out = "",
    line = "";
  const add = (piece: string) => {
    if (line.length + piece.length > 75) {
      out += line + "=\r\n";
      line = "";
    }
    line += piece;
  };
  for (const text of value.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n")) {
    const bytes = Buffer.from(text);
    for (const [i, b] of bytes.entries()) {
      const blank = b === 0x20 || b === 0x09;
      const raw = blank ? i < bytes.length - 1 : b > 0x20 && b < 0x7f && b !== 0x3d;
      add(raw ? String.fromCharCode(b) : "=" + b.toString(16).toUpperCase().padStart(2, "0"));
    }
    out += line + "\r\n";
    line = "";
  }
  return out;
}
const base64 = (content: Buffer) =>
  content.toString("base64").replace(/.{76}(?=.)/g, "$&\r\n") + "\r\n";
export function mime(l: Letter): string {
  const from = mailbox(l.from.address);
  if (!from) throw Error("Not a deliverable sender");
  const boundary = () => "af-" + randomBytes(18).toString("base64url");
  const outer = boundary(),
    inner = boundary();
  const part = (type: string, encoding: string, body: string, extra: readonly string[] = []) =>
    ["Content-Type: " + type, "Content-Transfer-Encoding: " + encoding, ...extra, "", body].join(
      "\r\n",
    );
  const page = part("text/html; charset=utf-8", "quoted-printable", quotedPrintable(l.html));
  const related = l.images.length
    ? [
        `Content-Type: multipart/related; type="text/html";\r\n boundary="${inner}"`,
        "",
        ...[
          page,
          ...l.images.map(({ id, type, content }) =>
            part(type, "base64", base64(content), [
              `Content-ID: <${id}>`,
              "Content-Disposition: inline",
            ]),
          ),
        ].map((p) => "--" + inner + "\r\n" + p),
        "--" + inner + "--",
        "",
      ].join("\r\n")
    : page;
  return [
    header("From", named(l.from)),
    header("To", named(l.to)),
    ...(l.reply_to ? [header("Reply-To", named(l.reply_to))] : []),
    header("Subject", words(l.subject)),
    header("Date", (l.date ?? new Date()).toUTCString().replace("GMT", "+0000")),
    header("Message-ID", `<${l.id}@${from.slice(from.lastIndexOf("@") + 1)}>`),
    "MIME-Version: 1.0",
    // Asks other systems not to answer with an absence note.
    "Auto-Submitted: auto-generated",
    "X-Auto-Response-Suppress: All",
    ...Object.entries(l.headers ?? {}).map(([name, value]) => header(name, words(value))),
    `Content-Type: multipart/alternative; boundary="${outer}"`,
    "",
    "--" + outer,
    part("text/plain; charset=utf-8", "quoted-printable", quotedPrintable(l.text)),
    "--" + outer,
    related,
    "--" + outer + "--",
    "",
  ].join("\r\n");
}
