import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { catalogue } from "../src/catalogue.ts";
import type { Audience } from "../src/document.ts";
import { senders, theme } from "../src/keycloak.ts";

const root = fileURLToPath(new URL("../../../infrastructure/identity/themes/", import.meta.url));
const audiences: readonly Audience[] = ["customer", "staff"];
const messages = (file: string) =>
  new Map(
    file
      .split("\n")
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)] as const),
  );
// The messages Keycloak itself looks up; every other key must appear in a template.
const looked = /^(requiredAction\..+|[a-zA-Z]+Subject)$/;

for (const audience of audiences) {
  const files = theme(audience);
  const pages = [...files].filter(([path]) => path.endsWith(".ftl"));
  const words = messages(files.get("messages/messages_en.properties")!);

  test(`${audience}: the files in the repository are the generated ones`, () => {
    const folder = join(root, "agentforge-" + audience, "email");
    const present = readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => relative(folder, join(f.parentPath, f.name)));
    assert.deepEqual(present.sort(), [...files.keys()].sort());
    for (const [path, content] of files)
      assert.equal(readFileSync(join(folder, path), "utf8"), content, path + ": pnpm mail:themes");
  });
  test(`${audience}: every message a template asks for exists, and no other`, () => {
    const used = new Set<string>();
    for (const [path, content] of pages) {
      assert.doesNotMatch(content, /[\ue000-\uf8ff]/, path + " still holds a placeholder");
      assert.doesNotMatch(content, /undefined|\[object/, path);
      for (const [, key] of content.matchAll(/msg\("([^"]+)"/g)) used.add(key!);
      // Every message is given as many values as it has places for.
      for (const [, key, args] of content.matchAll(
        /msg\("(af\.[^"]+)"((?:, [^,()]+(?:\([^()]*\))?)*)\)/g,
      )) {
        const places = new Set([...words.get(key!)!.matchAll(/\{(\d)\}/g)].map((m) => m[1]));
        assert.equal(args!.split(", ").length - 1, places.size, `${path}: ${key}`);
      }
    }
    for (const key of used) if (key !== "requiredAction.") assert.ok(words.has(key), key);
    for (const key of words.keys()) assert.ok(used.has(key) || looked.test(key), key + " unused");
    // MessageFormat would drop a straight quotation mark and the text after it.
    for (const [key, value] of words) assert.doesNotMatch(value, /'/, key);
  });
  test(`${audience}: HTML is escaped by the template language, text is not`, () => {
    for (const [path, content] of pages) {
      assert.match(
        content,
        path.startsWith("html/")
          ? /^<#ftl output_format="HTML">/
          : /^<#ftl output_format="plainText">/,
      );
      // Nothing may switch the escaping off again.
      assert.doesNotMatch(content, /\?no_esc|<#noautoesc|kcSanitize|<#noescape/, path);
    }
  });
  test(`${audience}: each message exists as HTML and as text`, () => {
    const names = (kind: string) =>
      pages
        .filter(([path]) => path.startsWith(kind + "/"))
        .map(([path]) => path.slice(5))
        .sort();
    assert.deepEqual(names("html"), names("text"));
  });
  test(`${audience}: no remote resource and no address of ours is written into a template`, () => {
    for (const [path, content] of pages) {
      const addresses = [...content.matchAll(/https?:\/\/[^\s"'<>)]+/g)]
        .map((m) => m[0])
        .filter((a) => !a.startsWith("http://www.w3.org/"));
      assert.deepEqual(addresses, [], path);
      assert.doesNotMatch(content, /<img|<script|<link|@import|url\(/, path);
    }
  });
}
test("the staff messages do not speak to customers, and the other way round", () => {
  const all = (a: Audience) => [...theme(a).values()].join("\n");
  assert.match(all("staff"), /platform security/);
  assert.doesNotMatch(all("customer"), /platform security/);
});
test("what the catalogue leaves to the identity provider is what its themes send", () => {
  const owned = catalogue.filter((e) => e.owner === "keycloak" && e.status !== "design_only");
  assert.deepEqual([...senders.keys()].sort(), owned.map((e) => e.key).sort());
  for (const e of catalogue) assert.ok(e.owner === "keycloak" || !senders.has(e.key), e.key);
});
test("a customer message exists for every file Keycloak would otherwise send in its own look", () => {
  // The events the realms announce by email, and the actions they offer.
  for (const name of [
    "email-verification",
    "password-reset",
    "executeActions",
    "identity-provider-link",
    "email-update-confirmation",
    "event-update_credential",
    "event-remove_credential",
    "event-user_disabled_by_temporary_lockout",
  ])
    assert.ok(existsSync(join(root, "agentforge-customer/email/html", name + ".ftl")), name);
});
