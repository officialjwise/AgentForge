import { describe, expect, it } from "vitest";
import catalogue from "../catalogue.v1.json" with { type: "json" };

/**
 * The notification catalogue is design-owned data that the backend reads. These checks hold the
 * rules the design depends on, so a later edit cannot quietly break them.
 */
type Template = (typeof catalogue.templates)[number];
const T: Template[] = catalogue.templates;
const V = catalogue.vocabulary;
const PLACEHOLDER = /\{([a-z_]+)(?::(date|time|datetime|money|number))?\}/g;
const names = (s: string) => [...s.matchAll(PLACEHOLDER)].map((m) => m[1]!);

describe("notification catalogue v1", () => {
  it("lists EM-001 to EM-100 once each, in order", () => {
    expect(T.map((t) => t.id)).toEqual(Array.from({ length: 100 }, (_, i) => `EM-${String(i + 1).padStart(3, "0")}`));
  });

  it("uses only the declared vocabulary", () => {
    for (const t of T) {
      expect(V.template_status, t.id).toContain(t.template_status);
      expect(V.backend_status, t.id).toContain(t.backend_status);
      expect(V.sensitivity, t.id).toContain(t.sensitivity);
      expect(V.layout_family, t.id).toContain(t.layout_family);
      for (const c of Object.values(t.channels)) expect(V.channel, t.id).toContain(c);
    }
  });

  it("claims no implementation yet: every template is a design draft, and nothing is integrated or verified", () => {
    for (const t of T) {
      expect(t.template_status, t.id).toBe("design_draft");
      expect(["not_started", "planned"], t.id).toContain(t.backend_status);
    }
  });

  it("every placeholder in a subject or preview is a required variable (an optional one may be missing)", () => {
    for (const t of T) for (const n of [...names(t.subject), ...names(t.preview_text)]) expect(t.required_variables, `${t.id} ${n}`).toContain(n);
  });

  it("every action names a URL variable the owning service provides; no template invents a destination", () => {
    for (const t of T) {
      if (!t.primary_action) continue;
      expect(t.required_variables, t.id).toContain(t.primary_action.url_variable);
      expect(t.primary_action.url_variable, t.id).toMatch(/_url$/);
      expect(t.primary_action.url_source, t.id).toBeTruthy();
      for (const n of names(t.primary_action.label)) expect(t.required_variables, `${t.id} label ${n}`).toContain(n);
    }
  });

  it("a variant points to an independent template", () => {
    const byId = new Map(T.map((t) => [t.id, t]));
    for (const t of T) {
      if (t.kind === "independent") expect(t.variant_of, t.id).toBeNull();
      else expect(byId.get(t.variant_of ?? "")?.kind, `${t.id} -> ${t.variant_of}`).toBe("independent");
    }
  });

  it("mandatory notifications cannot be switched off: no optional channel", () => {
    for (const t of T.filter((x) => x.mandatory)) for (const [ch, v] of Object.entries(t.channels)) expect(["mandatory", "none"], `${t.id} ${ch}`).toContain(v);
    for (const t of T.filter((x) => !x.mandatory)) expect(Object.values(t.channels), t.id).not.toContain("mandatory");
  });

  it("account-security messages are mandatory", () => {
    for (const t of T.filter((x) => x.category === "account_security")) expect(t.mandatory, t.id).toBe(true);
  });

  it("no subject or preview carries a link, a token or a full address", () => {
    for (const t of T) for (const n of [...names(t.subject), ...names(t.preview_text)]) expect(n, t.id).not.toMatch(/_url$|token|^email$|address(?!_masked)/);
  });

  it("restricted (case) messages name no case subject: only the case reference, counts, kinds and times", () => {
    const allowed = /^(case_reference|organization_name|incident_reference|item_count|severity|severity_label|project_name|finding_id|custody_event_label|actor_display_name|requester_display_name|assigner_display_name|check_kind_label|warning_kind_label|finding_category_label|[a-z_]+_at)$/;
    for (const t of T.filter((x) => x.sensitivity === "restricted")) for (const n of [...t.required_variables, ...t.optional_variables]) if (n !== "action_url") expect(n, t.id).toMatch(allowed);
  });

  it("e-mail never decides: approval and rollback actions open the app, they do not approve", () => {
    for (const t of T) if (t.primary_action) expect(t.primary_action.label, t.id).not.toMatch(/^(Approve|Reject|Deny|Roll back|Deploy|Export)\b/);
  });

  it("billing amounts are typed money values, never a bare number beside a currency", () => {
    for (const t of T.filter((x) => x.category === "billing_subscriptions")) {
      expect(`${t.subject} ${t.preview_text}`, t.id).not.toMatch(/\{[a-z_]+\} \{currency\}/);
      expect(t.localization, t.id).toMatch(/ISO 4217/);
    }
  });

  it("usage alerts are never sent from an unknown reading", () => {
    const em047 = T.find((t) => t.id === "EM-047")!;
    expect(em047.required_variables).toEqual(expect.arrayContaining(["reading", "limit_kind"]));
    expect(em047.dedupe).toMatch(/Never sent when the reading is unknown or unavailable/);
  });

  it("templates that replace or absorb another say so, and the other exists", () => {
    const ids = new Set(T.map((t) => t.id));
    for (const t of T) for (const ref of (t.dedupe ?? "").match(/EM-\d{3}/g) ?? []) expect(ids.has(ref), `${t.id} mentions ${ref}`).toBe(true);
  });
});
