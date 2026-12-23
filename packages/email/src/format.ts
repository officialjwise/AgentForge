// Turns the values a service queued into the words a reader sees, in the reader's language and
// time zone.
export const variableTypes = [
  "text",
  "url",
  "datetime",
  "date",
  "duration",
  "number",
  "money",
  "role",
] as const;
export type VariableType = (typeof variableTypes)[number];
// The English sentence is the key of its translation. {name} stands for a value.
export type Translate = (
  sentence: string,
  values?: Readonly<Record<string, string | undefined>>,
) => string;
export interface Reader {
  readonly language: string;
  readonly time_zone: string;
  readonly t: Translate;
}
// The same names the web application shows.
export const roles: Readonly<Record<string, string>> = {
  org_owner: "Owner",
  org_admin: "Admin",
  security_admin: "Security analyst",
  billing_admin: "Billing manager",
  auditor: "Auditor",
  member: "Member",
  project_admin: "Project admin",
  project_maintainer: "Project maintainer",
  project_developer: "Project developer",
  project_viewer: "Project viewer",
};
const longest = 300;
// Control characters, marks that turn the reading direction around, and private-use characters,
// which the generator of the identity provider's themes uses for its placeholders.
const unseen =
  /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff\ue000-\uf8ff]+/gu;
const address = /^[^\s@]+@[^\s@]+$/;
export const joiner = "\u2060";
// Names come from other people. Mail programs turn "example.com" inside a name into a link, which
// would let anyone put a link into a message we send. An invisible joiner after the dot stops that.
export function plain(value: string): string {
  const line = value.replace(unseen, " ").replace(/\s+/g, " ").trim();
  const cut = [...line].length > longest ? [...line].slice(0, longest - 1).join("") + "…" : line;
  return address.test(cut) ? cut : cut.replace(/(?<=[\p{L}\p{N}_-])\.(?=\p{L}{2})/gu, "." + joiner);
}
const local = /^(localhost|127\.0\.0\.1|\[::1\])$/;
// A message links to our own application only, over TLS. Plain HTTP works on this machine alone.
export function webAddress(value: string): string {
  const url = new URL(value);
  if (url.username || url.password) throw Error("The address carries credentials");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local.test(url.hostname)))
    throw Error("The address does not use https");
  return url.href;
}
function zone(value: string): string {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}
// English dates name the month, so no reader takes the day for the month.
const dates = (language: string) => (language === "en" ? "en-GB" : language);
const units = [
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
] as const;
export function format(type: VariableType, value: unknown, reader: Reader): string {
  const { language, time_zone, t } = reader;
  const wrong = () => Error("Expected a value of type " + type);
  const moment = () => {
    const at = new Date(typeof value === "string" || value instanceof Date ? value : NaN);
    if (Number.isNaN(at.getTime())) throw wrong();
    return at;
  };
  const day = {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: zone(time_zone),
  } as const;
  switch (type) {
    case "text": {
      if (typeof value !== "string") throw wrong();
      const text = plain(value);
      if (!text) throw wrong();
      return text;
    }
    case "url":
      if (typeof value !== "string") throw wrong();
      return webAddress(value);
    case "datetime":
      return new Intl.DateTimeFormat(dates(language), {
        ...day,
        hour: "2-digit",
        minute: "2-digit",
        timeZoneName: "short",
      }).format(moment());
    case "date":
      return new Intl.DateTimeFormat(dates(language), day).format(moment());
    case "duration": {
      // Seconds, shown in the largest unit that divides them.
      if (!Number.isInteger(value) || (value as number) < 60) throw wrong();
      const seconds = value as number;
      const [unit, size] = units.find(([, s]) => seconds % s === 0) ?? units[2];
      return new Intl.NumberFormat(language, {
        style: "unit",
        unit,
        unitDisplay: "long",
      }).format(Math.floor(seconds / size));
    }
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) throw wrong();
      return new Intl.NumberFormat(language).format(value);
    case "money": {
      const { minor, currency } = (value ?? {}) as { minor?: unknown; currency?: unknown };
      if (!Number.isInteger(minor) || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency))
        throw wrong();
      const shape = new Intl.NumberFormat(language, { style: "currency", currency });
      const digits = shape.resolvedOptions().maximumFractionDigits ?? 2;
      return shape.format((minor as number) / 10 ** digits);
    }
    case "role": {
      const label = typeof value === "string" && Object.hasOwn(roles, value) && roles[value];
      if (!label) throw wrong();
      return t(label);
    }
  }
}
