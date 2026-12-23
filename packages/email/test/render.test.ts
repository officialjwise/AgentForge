import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogue } from "../src/catalogue.ts";
import type { Block, Document } from "../src/document.ts";
import {
  format,
  joiner,
  plain,
  webAddress,
  type Reader,
  type VariableType,
} from "../src/format.ts";
import { escape } from "../src/html.ts";
import { active, document, letter, render, translator } from "../src/render.ts";
import { reader, samples } from "../src/samples.ts";
import { tones } from "../src/tokens.ts";
// The names the web application shows for the same roles.
import { ORG_ROLE_LABELS } from "../../../apps/web/src/lib/roles.ts";

const designed = catalogue.filter((e) => e.status !== "design_only");
const english: Reader = { language: "en", time_zone: "Africa/Accra", t: translator("en") };
const sample = (key: string, change: Record<string, unknown> = {}) => ({
  ...samples[key],
  ...change,
});
// Every element that is opened is closed, in the right order.
function balanced(page: string) {
  const open: string[] = [];
  const markup = page.replace(/<!--[\s\S]*?-->/g, "").replace(/<style>[\s\S]*?<\/style>/g, "");
  for (const [, end, name, rest] of markup.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/g)) {
    if (/^(meta|img|br)$/.test(name!) || rest!.endsWith("/")) continue;
    if (!end) open.push(name!);
    else assert.equal(open.pop(), name, "closes " + name);
  }
  assert.deepEqual(open, []);
}
// The words a reader of the HTML part sees.
const visible = (page: string) =>
  page
    .replace(/^[\s\S]*?<body/, "<body")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<div style="display:none[\s\S]*?<\/div>/, "")
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&middot;", " ")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ");
const strings = (d: Document) =>
  d.blocks.flatMap((b: Block): string[] => {
    switch (b.type) {
      case "text":
        return [b.text];
      case "button":
      case "link":
        return [b.label];
      case "steps":
        return [...b.items];
      case "facts":
        return b.rows.flatMap(({ label, value }) => [label, value]);
      case "notice":
        return [...(b.title ? [b.title] : []), b.text];
      case "status":
        return [b.label];
      default:
        return [];
    }
  });

for (const e of designed) {
  test(`${e.id} ${e.key}: says the same in HTML and in text, and loads nothing`, () => {
    const d = document(e.key, samples[e.key]!, reader, { environment: "Local development" });
    const { subject, html, text } = render(d);
    balanced(html);
    const page = visible(html);
    for (const s of [d.heading, d.reason, ...(d.greeting ? [d.greeting] : []), ...strings(d)]) {
      assert.ok(page.includes(s.replace(/\s+/g, " ")), "HTML lacks: " + s);
      assert.ok(text.includes(s), "text lacks: " + s);
    }
    for (const b of d.blocks)
      if (b.type === "button") {
        assert.ok(html.includes(`href="${escape(b.url)}"`));
        assert.ok(text.includes(b.url));
      }
    assert.ok(subject.length <= 160 && !/[\r\n{}]/.test(subject), subject);
    assert.doesNotMatch(html + text, /undefined|\[object|\bnull\b|NaN|Invalid Date/);
    // No script, no form, no remote image, font or style, and no invisible picture that reports back.
    assert.doesNotMatch(
      html,
      /<(script|form|iframe|link|object|video)\b|@import|@font-face|url\(/i,
    );
    assert.doesNotMatch(html, /\ssrc="(?!cid:)/);
    for (const [, target] of html.matchAll(/href="([^"]*)"/g))
      assert.match(target!, /^https:\/\/[a-z]+\.agentforge\.test\//);
    // Gmail cuts messages off after about 100 KB and ignores long style blocks.
    assert.ok(Buffer.byteLength(html) < 40_000);
    assert.ok(/<style>\n([\s\S]*?)<\/style>/.exec(html)![1]!.length < 8000);
  });
}
test("a hostile value stays text", () => {
  const attack = `<script>alert(1)</script><a href="https://evil.example/x">"'& {link} {role}`;
  for (const e of designed) {
    const change = Object.fromEntries(
      e.variables.filter((v) => v.type === "text" && !v.values).map((v) => [v.name, attack]),
    );
    const d = document(e.key, sample(e.key, change), { ...reader, name: attack });
    const { html, text, subject } = render(d);
    balanced(html);
    assert.doesNotMatch(html, /<script|<a href="https:\/\/evil/i, e.key);
    assert.doesNotMatch(subject, /[\r\n]/);
    // A value is never filled in a second time.
    if (Object.keys(change).length) assert.ok(text.includes("{link} {role}"), e.key);
  }
});
test("a name cannot put a link, a line break or reversed text into a message", () => {
  assert.equal(plain("Win at evil.example now"), `Win at evil.${joiner}example now`);
  assert.equal(plain("kofi@northwind.test"), "kofi@northwind.test");
  assert.equal(plain("Version 1.2 of 3.x"), "Version 1.2 of 3.x");
  assert.equal(plain("a\r\nBcc: b\u202ec\u0000d"), "a Bcc: b c d");
  assert.equal([...plain("x".repeat(1000))].length, 300);
  const d = document(
    "organization.invitation",
    sample("organization.invitation", { organization: "evil.example" }),
  );
  assert.equal(d.subject, "You’re invited to evil.example on AgentForge");
  assert.ok(d.heading.includes(joiner));
});
test("the message to an unverified address names nobody", () => {
  for (const key of ["account.verify_email", "account.email_change"]) {
    const { html, text } = render(
      document(key, samples[key]!, { name: "Buy now at evil.example" }),
    );
    assert.doesNotMatch(html + text, /Buy now/);
  }
});
test("optional values can be missing", () => {
  for (const e of designed) {
    const given = Object.fromEntries(
      e.variables.filter((v) => v.required).map((v) => [v.name, samples[e.key]![v.name]]),
    );
    const { html, text } = render(document(e.key, given));
    assert.doesNotMatch(html + text, /undefined|\{[a-z_]+\}/, e.key);
  }
  assert.match(render(document("account.welcome", samples["account.welcome"]!)).text, /^Hi,$/m);
});
test("a missing or wrong value stops the message without repeating it", () => {
  assert.throws(() => document("organization.invitation", {}), /link is missing/);
  assert.throws(
    () => document("account.welcome", { link: "javascript:alert(1)" }),
    (e: Error) => e.message === "account.welcome: link is not a valid url",
  );
  assert.throws(
    () => document("account.welcome", { link: "http://app.example/secret" }),
    (e: Error) => !e.message.includes("secret"),
  );
  assert.throws(() => document("account.session_ended", { sessions: "2", time: "now" }));
});
test("links lead to https addresses, or to this machine", () => {
  assert.equal(
    webAddress("https://app.agentforge.test/a#t=1"),
    "https://app.agentforge.test/a#t=1",
  );
  assert.equal(webAddress("http://localhost:3200/"), "http://localhost:3200/");
  for (const wrong of [
    "http://app.example/",
    "ftp://a.test/",
    "https://me:pw@a.test/",
    "/path",
    "",
  ])
    assert.throws(() => webAddress(wrong), wrong);
});
test("a value is shown the way its reader expects", () => {
  const at = "2026-12-22T14:05:00.000Z";
  const show = (type: VariableType, value: unknown, change: Partial<Reader> = {}) =>
    format(type, value, { ...english, ...change });
  assert.equal(show("datetime", at), "22 December 2026 at 14:05 GMT");
  assert.equal(
    show("datetime", at, { time_zone: "Asia/Tokyo" }),
    "22 December 2026 at 23:05 GMT+9",
  );
  assert.equal(show("datetime", at, { time_zone: "Not/AZone" }), "22 December 2026 at 14:05 UTC");
  assert.equal(show("date", at), "22 December 2026");
  assert.equal(show("duration", 1800), "30 minutes");
  assert.equal(show("duration", 3600), "1 hour");
  assert.equal(show("duration", 604800), "7 days");
  assert.equal(show("duration", 5400), "90 minutes");
  assert.equal(show("number", 12500), "12,500");
  assert.equal(show("money", { minor: 129900, currency: "USD" }), "$1,299.00");
  assert.equal(show("money", { minor: 500, currency: "JPY" }), "¥500");
  for (const [type, wrong] of [
    ["text", ""],
    ["text", 5],
    ["datetime", "yesterday"],
    ["duration", 59],
    ["number", NaN],
    ["money", { minor: 1.5, currency: "USD" }],
    ["role", "superuser"],
    ["role", "constructor"],
  ] as const)
    assert.throws(() => show(type, wrong), type);
});
test("a role has the name the web application shows", () => {
  for (const [id, label] of Object.entries(ORG_ROLE_LABELS))
    assert.equal(format("role", id, english), label);
});
test("an address is printed only when somebody could read it", () => {
  const long = "https://app.agentforge.test/?token=" + "x".repeat(200);
  const page = render(document("account.password_reset", { link: long, link_expiry: 1800 })).html;
  assert.equal(page.split(long).length, 2);
  assert.doesNotMatch(page, /Or open this address/);
});
test("the sent form carries the mark as an attachment, the preview form draws it", () => {
  const d = document("account.welcome", samples["account.welcome"]!);
  const { html, images } = letter(d);
  assert.match(html, /<img src="cid:mark@agentforge" width="28" height="28" alt=""/);
  assert.deepEqual(
    images.map(({ id, type, content }) => [id, type, content.subarray(1, 4).toString()]),
    [["mark@agentforge", "image/png", "PNG"]],
  );
  assert.match(render(d).html, /<svg /);
});
test("staff messages look different from customer messages", () => {
  const d = document("approval.requested", samples["approval.requested"]!, reader);
  assert.match(render(d).html, />Staff<\/span>/);
  assert.match(render(d).text, /AgentForge platform administration/);
  assert.doesNotMatch(
    render(document("account.welcome", samples["account.welcome"]!)).html,
    />Staff</,
  );
});
test("the bar keeps the meaning of the message for staff too", () => {
  const bar = (key: string) =>
    /<td height="4"[^>]*background-color:(#\w{6})/.exec(
      render(document(key, samples[key]!, reader)).html,
    )![1];
  assert.equal(bar("approval.requested"), tones.light.pending.rule);
  assert.equal(bar("staff.role_changed"), tones.light.security.rule);
  assert.equal(bar("staff.invitation"), tones.light.brand.rule);
});
test("only messages that something sends count as active", () => {
  assert.ok(active.has("organization.invitation"));
  assert.ok(!active.has("account.suspicious_sign_in"));
});

const frame: Omit<Document, "blocks"> = {
  audience: "customer",
  family: "billing",
  subject: "Example",
  preheader: "Example",
  heading: "Example",
  reason: "Example",
};
const page = (...blocks: Block[]) => render({ ...frame, blocks });
test("the blocks later messages need follow their design", () => {
  const { html, text } = page(
    { type: "progress", label: "Storage", value: 7.2, max: 10, value_text: "7.2 GB of 10 GB" },
    {
      type: "progress",
      label: "Seats",
      value: 12,
      max: 10,
      tone: "danger",
      value_text: "12 of 10, over the limit",
    },
    { type: "progress", label: "Runs", value: 0, max: 10, value_text: "0 of 10" },
    {
      type: "metrics",
      items: [
        { label: "Passed", value: "12" },
        { label: "Failed", value: "3 failed", tone: "danger" },
      ],
    },
    { type: "amount", label: "Total", value: "$12.00", note: "Taxes included" },
    {
      type: "table",
      columns: [{ label: "Item" }, { label: "Price", align: "right" }],
      rows: [["Seats", "$12.00"]],
      total: ["Total", "$12.00"],
    },
    { type: "code", label: "Output", text: "a  b\n<c>" },
    { type: "notice", tone: "critical", title: "Critical", text: "Read this." },
    { type: "link", label: "Details", url: "https://app.agentforge.test/x" },
    { type: "divider" },
  );
  balanced(html);
  assert.match(html, /<td width="72%" height="8"/);
  // Never longer than the bar, and no sliver for nothing.
  assert.match(html, /<td width="100%" height="8"[^>]*>&nbsp;<\/td><\/tr>/);
  assert.equal(html.match(/height="8"/g)!.length, 4);
  assert.match(html, /<th scope="col" align="right"/);
  assert.match(html, /&lt;c&gt;/);
  for (const line of [
    "Storage: 7.2 GB of 10 GB",
    "Failed: 3 failed",
    "Total: $12.00\nTaxes included",
    "Item: Seats\nPrice: $12.00",
    "Details:\nhttps://app.agentforge.test/x",
  ])
    assert.ok(text.includes(line), line);
});
test("a reading that is not known never becomes a bar", () => {
  for (const [value, max] of [
    [NaN, 10],
    [1, 0],
    [1, NaN],
  ] as const)
    assert.throws(() => page({ type: "progress", label: "x", value, max, value_text: "x" }));
});
test("right-to-left languages turn the page around", () => {
  assert.match(render({ ...frame, blocks: [], language: "ar" }).html, /<html lang="ar" dir="rtl"/);
});
