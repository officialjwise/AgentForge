// Builds a message of the catalogue for one reader, and renders any document.
import { readFileSync } from "node:fs";
import { catalogue, check, entry, type Entry } from "./catalogue.ts";
import type { Audience, Document, Link } from "./document.ts";
import { format, joiner, plain, type Translate } from "./format.ts";
import { html } from "./html.ts";
import { templates } from "./templates.ts";
import { text } from "./text.ts";

export interface Rendered {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}
export interface Image {
  readonly id: string;
  readonly type: string;
  readonly content: Buffer;
}
export interface Message extends Rendered {
  readonly images: readonly Image[];
}
export interface Setting {
  // For example "Local development". Leave it out in production.
  readonly environment?: string;
  readonly links?: readonly Link[];
}
export interface Recipient {
  readonly name?: string | null;
  readonly time_zone?: string | null;
  readonly language?: string | null;
}
const markId = "mark@agentforge";
const picture = 'width="28" height="28" alt=""';
// The image travels inside the message, so nothing is loaded when somebody opens it.
const attached = `<img src="cid:${markId}" ${picture} style="display:block;border:0;width:28px;height:28px">`;
// The same drawing for places that cannot attach a file. Programs that do not draw it show nothing
// there, and the name AgentForge stands beside it as text.
export const drawn =
  '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 32 32" aria-hidden="true" style="display:block"><rect width="32" height="32" rx="7" fill="#111216"/><rect x="0.5" y="0.5" width="31" height="31" rx="6.5" fill="none" stroke="#ffffff" stroke-opacity="0.12"/><path fill="#ededf0" d="M14.15 7h3.7l6.65 17.5h-3.85L16 12.05 11.35 24.5H7.5z"/><rect x="14.4" y="17.2" width="3.2" height="3.2" rx="0.8" fill="#8f80ff"/></svg>';
let mark: Image | undefined;
const image = () =>
  (mark ??= {
    id: markId,
    type: "image/png",
    content: readFileSync(new URL("../assets/mark.png", import.meta.url)),
  });

// Values go in last and in one pass, so a value that looks like {role} stays as it is.
export const fill = (sentence: string, values: Readonly<Record<string, string | undefined>> = {}) =>
  sentence.replace(/\{([a-z_]+)\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw Error("No value for {" + name + "}");
    return value;
  });
// English is the only language so far. A translation is a table from the English sentence to the
// translated one; a sentence without one stays English.
const translations: Readonly<Record<string, Readonly<Record<string, string>>>> = {};
export function translator(language: string): Translate {
  const table = translations[language] ?? {};
  return (sentence, values) => fill(table[sentence] ?? sentence, values);
}
const subjectLimit = 160;
const headline = (value: string) => {
  const line = value.replaceAll(joiner, "");
  return [...line].length > subjectLimit
    ? [...line].slice(0, subjectLimit - 1).join("") + "…"
    : line;
};
// Fills a template with words that are ready to show.
export function assemble(
  e: Entry,
  values: Readonly<Record<string, string>>,
  t: Translate,
  greeting: string,
  setting: Setting = {},
  audience: Audience = e.audience,
): Document {
  const template = templates[e.key];
  if (!template) throw Error("No template for " + e.key);
  const { greeting: greets, ...content } = template(values, t, audience);
  return {
    audience,
    family: e.family,
    subject: headline(t(e.subject, values)),
    preheader: t(e.preview, values),
    ...(greets === false ? {} : { greeting }),
    ...content,
    ...(setting.environment ? { environment: setting.environment } : {}),
    ...(setting.links?.length ? { links: setting.links } : {}),
  };
}
export function document(
  key: string,
  values: Readonly<Record<string, unknown>>,
  to: Recipient = {},
  setting: Setting = {},
): Document {
  const e = entry(key);
  check(e, values);
  const language = translations[to.language ?? ""] ? to.language! : "en";
  const t = translator(language);
  const reader = { language, time_zone: to.time_zone ?? "UTC", t };
  const words: Record<string, string> = {};
  for (const { name, type } of e.variables) {
    const value = values[name] ?? undefined;
    if (value === undefined) continue;
    try {
      words[name] = format(type, value, reader);
    } catch {
      throw Error(key + ": " + name + " is not a valid " + type);
    }
  }
  const name = to.name ? plain(to.name) : "";
  const greeting = name ? t("Hi {name},", { name }) : t("Hi,");
  return { ...assemble(e, words, t, greeting, setting), language };
}
// A complete page with the mark drawn inside, for previews.
export const render = (d: Document): Rendered => ({
  subject: d.subject,
  html: html(d, drawn),
  text: text(d),
});
// The same for sending: the mark is an attached image, which more programs show.
export const letter = (d: Document): Message => ({
  subject: d.subject,
  html: html(d, attached),
  text: text(d),
  images: [image()],
});
export const active = new Set(catalogue.filter((e) => e.status === "active").map((e) => e.key));
