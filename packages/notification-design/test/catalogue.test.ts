import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import catalogue from "../catalogue.v1.json" with { type: "json" };

/**
 * The notification catalogue in the registry's shape (the e-mail package's catalogue.v1.json):
 * the runtime reads the top-level fields and ignores `design`, which is design-owned. These checks
 * hold the rules the design depends on, so a later edit cannot quietly break them.
 */
type Entry = (typeof catalogue.templates)[number];
type Action = { label: string; url_variable: string; url_source: string; route_hint?: string };
const T: Entry[] = catalogue.templates;
const V = catalogue.vocabulary;
const PLACEHOLDER = /\{([a-z_]+)\}/g;
const names = (s: string) => [...s.matchAll(PLACEHOLDER)].map((m) => m[1]!);
const required = (t: Entry) => t.variables.filter((v) => v.required).map((v) => v.name);
const declared = (t: Entry) => t.variables.map((v) => v.name);
const action = (t: Entry) => t.design.primary_action as Action | null;

/**
 * Forge Web's real routes, read from its route table so a renamed page fails here. A route's
 * `pattern` may sit on the object's first line or on a line of its own (Prettier decides), so the
 * match takes either form; the count check below catches a parser that stops finding them.
 */
const webSrc = new URL("../../../apps/web/src/preview/", import.meta.url);
const orgPatterns = [
  ...readFileSync(new URL("routes.ts", webSrc), "utf8").matchAll(
    /^\s*(?:\{ )?pattern: "([^"]*)"/gm,
  ),
].map((m) => m[1]!);
const authSteps = [
  ...readFileSync(new URL("auth-steps.ts", webSrc), "utf8").matchAll(/^\s+"([a-z-]+)",?$/gm),
].map((m) => m[1]!);
const accountSections = ["profile", "preferences", "sessions", "organizations"];

function routeExists(hint: string): boolean {
  const path = hint.split("#")[0]!.split(" ")[0]!;
  const parts = path.split("/").slice(1);
  if (parts[0] === "auth") return parts.length === 2 && authSteps.includes(parts[1]!);
  if (parts[0] === "account") return parts.length === 2 && accountSections.includes(parts[1]!);
  if (parts[0] !== "{organization_slug}") return false;
  const rest = parts.slice(1);
  return orgPatterns.some((p) => {
    const segs = p === "" ? [] : p.split("/");
    return (
      segs.length === rest.length &&
      segs.every((s, i) => (s.startsWith(":") ? /^\{[a-z_]+\}$/.test(rest[i]!) : s === rest[i]))
    );
  });
}

describe("notification catalogue v1 (registry shape)", () => {
  it("reads Forge Web's routes (the drift check below depends on it)", () => {
    expect(orgPatterns).toEqual(
      expect.arrayContaining(["", "members", "tasks/:task", "billing/invoices"]),
    );
    // One pattern per route object: a parser that misses a reformatted entry fails here.
    const routeObjects = readFileSync(new URL("routes.ts", webSrc), "utf8").match(/\bscreen: "/g);
    expect(orgPatterns).toHaveLength(routeObjects?.length ?? -1);
    expect(authSteps).toEqual(
      expect.arrayContaining(["sign-in", "invitation", "recover", "select-organization"]),
    );
  });

  it("covers EM-001 to EM-100 in order; a number may carry several messages, each with its own key", () => {
    const ids = T.map((t) => t.id);
    expect([...new Set(ids)]).toEqual(
      Array.from({ length: 100 }, (_, i) => `EM-${String(i + 1).padStart(3, "0")}`),
    );
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(T.map((t) => t.key)).size).toBe(T.length);
    for (const t of T) expect(t.key, t.id).toMatch(/^[a-z]+\.[a-z0-9_]+$/);
  });

  it("EM-033 to EM-100 match the registry, which holds them as design_only", () => {
    const registry = JSON.parse(
      readFileSync(new URL("../../email/src/catalogue.v1.json", import.meta.url), "utf8"),
    ) as { templates: Record<string, unknown>[] };
    const shared = [
      "id",
      "key",
      "name",
      "category",
      "purpose",
      "audience",
      "recipient",
      "sensitivity",
      "channels",
      "owner",
      "trigger",
      "status",
      "dependency",
      "subject",
      "preview",
      "variables",
    ];
    const later = T.filter((t) => Number(t.id.slice(3)) >= 33);
    expect(later).toHaveLength(68);
    for (const t of later) {
      const r = registry.templates.find((e) => e.key === t.key);
      expect(r, t.key).toBeDefined();
      expect(r!.status, t.key).toBe("design_only");
      expect(r!.family, t.key).toBe(t.design.layout_family);
      const mine = t as unknown as Record<string, unknown>;
      for (const f of shared) expect(r![f], `${t.key} ${f}`).toEqual(mine[f]);
    }
  });

  it("uses only the declared vocabulary", () => {
    for (const t of T) {
      expect(V.sensitivity, t.key).toContain(t.sensitivity);
      expect(V.status, t.key).toContain(t.status);
      expect(["customer", "staff"], t.key).toContain(t.audience);
      for (const v of t.variables) expect(V.variable_type, `${t.key} ${v.name}`).toContain(v.type);
      expect(V["design.layout_family"], t.key).toContain(t.design.layout_family);
      expect(V["design.classification"], t.key).toContain(t.design.classification);
      expect(V["design.template_status"], t.key).toContain(t.design.template_status);
      expect(V["design.backend_status"], t.key).toContain(t.design.backend_status);
      for (const c of Object.values(t.design.delivery))
        expect(V["design.delivery"], t.key).toContain(c);
    }
  });

  it("claims no implementation: nothing is active, every design is a draft, and nothing is integrated or verified", () => {
    for (const t of T) {
      expect(["prepared", "design_only"], t.key).toContain(t.status);
      expect(t.design.template_status, t.key).toBe("design_draft");
      expect(["not_started", "planned"], t.key).toContain(t.design.backend_status);
    }
  });

  it("channels match the design's delivery", () => {
    for (const t of T)
      expect(t.channels, t.key).toEqual(
        Object.entries(t.design.delivery)
          .filter(([, v]) => v !== "none")
          .map(([c]) => c),
      );
  });

  it("variables are declared once each, and every placeholder in a subject or preview is required", () => {
    for (const t of T) {
      expect(new Set(declared(t)).size, t.key).toBe(t.variables.length);
      for (const n of [...names(t.subject), ...names(t.preview)])
        expect(required(t), `${t.key} ${n}`).toContain(n);
    }
  });

  it("no subject or preview carries a link, a token, an address or a format marker", () => {
    for (const t of T) {
      expect(`${t.subject} ${t.preview}`, t.key).not.toMatch(/https?:|\{[a-z_]+:[a-z]+\}/);
      for (const n of [...names(t.subject), ...names(t.preview)]) {
        expect(t.variables.find((v) => v.name === n)?.type, `${t.key} ${n}`).not.toBe("url");
        expect(n, t.key).not.toMatch(/token|^email$|address|^link/);
      }
    }
  });

  it("every action uses a URL variable the owning service provides; no template invents a destination", () => {
    for (const t of T) {
      const pa = action(t);
      if (!pa) continue;
      expect(
        t.variables.find((x) => x.name === pa.url_variable),
        `${t.key} ${pa.url_variable}`,
      ).toMatchObject({ type: "url", required: true });
      expect(pa.url_source, t.key).toBeTruthy();
      for (const n of names(pa.label)) expect(required(t), `${t.key} label ${n}`).toContain(n);
    }
  });

  it("every route hint names a route Forge Web has", () => {
    for (const t of T) {
      const hint = action(t)?.route_hint;
      if (hint) expect(routeExists(hint), `${t.key} ${hint}`).toBe(true);
    }
  });

  it("a link message (one-time token) goes only to the address, never into the app", () => {
    for (const t of T.filter((x) => x.sensitivity === "link")) {
      expect(t.channels, t.key).toEqual(["email"]);
      expect(
        t.variables.some((v) => v.type === "url" && v.required),
        t.key,
      ).toBe(true);
    }
  });

  it("an invitation link carries its token only in the fragment", () => {
    expect(action(T.find((t) => t.key === "organization.invitation")!)?.route_hint).toMatch(
      /^\/auth\/invitation#token=/,
    );
  });

  it("mandatory notifications cannot be switched off: no optional channel", () => {
    for (const t of T.filter((x) => x.design.mandatory))
      for (const [ch, v] of Object.entries(t.design.delivery))
        expect(["mandatory", "none"], `${t.key} ${ch}`).toContain(v);
    for (const t of T.filter((x) => !x.design.mandatory))
      expect(Object.values(t.design.delivery), t.key).not.toContain("mandatory");
  });

  it("account-security messages are mandatory and marked security or link", () => {
    for (const t of T.filter((x) => x.category === "account_security")) {
      expect(t.design.mandatory, t.key).toBe(true);
      expect(["security", "link"], t.key).toContain(t.sensitivity);
    }
  });

  it("a variant points to an independent entry", () => {
    const independent = new Set(T.filter((t) => t.design.kind === "independent").map((t) => t.id));
    for (const t of T) {
      if (t.design.kind === "independent") expect(t.design.variant_of, t.key).toBeNull();
      else
        expect(
          independent.has(t.design.variant_of ?? ""),
          `${t.key} -> ${t.design.variant_of}`,
        ).toBe(true);
    }
  });

  it("restricted (case) messages name no case subject: only the case reference, counts, kinds and times", () => {
    const allowed =
      /^(first_name|link|organization|case_reference|incident_reference|item_count|severity|severity_label|project_name|finding_id|custody_event_label|changed_by|requester|assigned_by|check_kind_label|warning_kind_label|finding_category_label|[a-z_]+_at)$/;
    for (const t of T.filter((x) => x.design.classification === "restricted"))
      for (const n of declared(t)) expect(n, t.key).toMatch(allowed);
  });

  it("e-mail never decides: approval and rollback actions open the app, they do not approve", () => {
    for (const t of T) {
      const pa = action(t);
      if (pa)
        expect(pa.label, t.key).not.toMatch(/^(Approve|Reject|Deny|Roll back|Deploy|Export)\b/);
    }
  });

  it("billing amounts are typed money values, never a number beside a currency", () => {
    for (const t of T.filter((x) => x.category === "billing_subscriptions")) {
      expect(declared(t), t.key).not.toContain("currency");
      for (const v of t.variables.filter((x) => /^amount|_amount$/.test(x.name)))
        expect(v.type, `${t.key} ${v.name}`).toBe("money");
      expect(t.design.localization, t.key).toMatch(/ISO 4217/);
    }
  });

  it("usage alerts are never sent from an unknown reading", () => {
    const em047 = T.find((t) => t.id === "EM-047")!;
    expect(required(em047)).toEqual(expect.arrayContaining(["reading", "limit_kind"]));
    expect(em047.design.dedupe).toMatch(/Never sent when the reading is unknown or unavailable/);
  });

  it("entries that replace or absorb another say so, and the other exists", () => {
    const ids = new Set(T.map((t) => t.id));
    for (const t of T)
      for (const ref of `${t.design.dedupe ?? ""} ${t.trigger}`.match(/EM-\d{3}/g) ?? [])
        expect(ids.has(ref), `${t.key} mentions ${ref}`).toBe(true);
  });
});
