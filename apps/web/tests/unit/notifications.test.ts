import { describe, expect, it } from "vitest";
import { collectUpdates, initiallyUnread, type UpdateItem } from "@/components/workspace/Inbox";
import { loadPreviewSeed, settingRegistry } from "@/data/preview";
import { can } from "@/preview/capabilities";
import { scope } from "@/preview/context";
import { orgHref } from "@/preview/routes";
import type { PreviewRole } from "@/preview/types";
import { buildSearchIndex, searchSettings, settingAlsoRequires } from "@/preview/settings-nav";

// Synthetic preview seed only; nothing here reaches a backend or sends a message.
function contextFor(role: PreviewRole) {
  const data = loadPreviewSeed();
  const org = data.organizations.find((o) => o.slug === "northwind")!;
  return {
    data,
    org,
    scoped: scope(data, org.id, "populated"),
    can: (c: Parameters<typeof can>[1]) => can(role, c),
    href: (p: string) => orgHref("northwind", p),
  };
}

describe("inbox updates (design draft)", () => {
  it("collects review decisions, test runs, deployments and new members, newest first", () => {
    const ctx = contextFor("owner");
    const items = collectUpdates(ctx, {});
    expect(new Set(items.map((i) => i.category))).toEqual(
      new Set(["code", "deployments", "organization"]),
    );
    expect(items.length).toBeLessThanOrEqual(20);
    const times = items.map((i) => i.at);
    expect(times).toEqual([...times].sort((a, b) => b.localeCompare(a)));
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
  });

  it("leaves out what the person did themselves", () => {
    const ctx = contextFor("owner");
    const me = ctx.data.users.find((u) => u.id === ctx.data.currentUserId)!;
    // Decisions record who decided as display text: the person's name, or "You" for one made in
    // the preview. Synthetic decisions of both forms, newer than everything else in the seed.
    const review = ctx.scoped.reviews[0]!;
    review.decisions.push({
      by: me.name,
      decision: "approved",
      at: "2099-01-01T00:00:00Z",
      note: "",
    });
    review.decisions.push({
      by: "You",
      decision: "changes_requested",
      at: "2099-01-02T00:00:00Z",
      note: "",
    });
    const items = collectUpdates(ctx, {});
    expect(items.some((i) => i.at.startsWith("2099-"))).toBe(false);
    expect(items.some((i) => i.id === `join-${me.id}`)).toBe(false);
    expect(items.some((i) => i.tag.endsWith(`by ${me.name}`))).toBe(false);
  });

  it("names the person who decided a review", () => {
    const ctx = contextFor("owner");
    const other = ctx.data.users.find((u) => u.id !== ctx.data.currentUserId)!;
    ctx.scoped.reviews[0]!.decisions.push({
      by: other.name,
      decision: "approved",
      at: "2099-01-01T00:00:00Z",
      note: "",
    });
    const item = collectUpdates(ctx, {}).find((i) => i.at === "2099-01-01T00:00:00Z");
    expect(item?.tag).toBe(`Approved by ${other.name}`);
    for (const i of collectUpdates(ctx, {})) expect(i.tag).not.toMatch(/\bSomeone\b|by u-/);
  });

  it("links only inside the organization, never with a token", () => {
    for (const i of collectUpdates(contextFor("owner"), {})) {
      expect(i.href.startsWith("/northwind/")).toBe(true);
      expect(i.href).not.toMatch(/token|#|\?/);
    }
  });

  it("shows deployments only to roles that can view them", () => {
    expect(can("billing", "deployments.view")).toBe(false);
    expect(
      collectUpdates(contextFor("billing"), {}).some((i) => i.category === "deployments"),
    ).toBe(false);
    expect(collectUpdates(contextFor("owner"), {}).some((i) => i.category === "deployments")).toBe(
      true,
    );
  });

  it("drops a category turned off in Settings and keeps the others", () => {
    const ctx = contextFor("owner");
    const all = collectUpdates(ctx, {});
    const withoutCode = collectUpdates(ctx, { "notifications.me.category.code": "off" });
    expect(withoutCode.some((i) => i.category === "code")).toBe(false);
    expect(withoutCode.some((i) => i.category === "organization")).toBe(
      all.some((i) => i.category === "organization"),
    );
    // "In app only" still shows in the inbox.
    expect(collectUpdates(ctx, { "notifications.me.category.code": "app" })).toEqual(all);
  });

  it("starts updates from the last day unread and older ones read", () => {
    const now = "2026-06-10T12:00:00Z";
    const item = (id: string, at: string): UpdateItem => ({
      id,
      label: id,
      href: "/northwind/tests/x",
      tag: "Tests passed",
      tone: "success",
      at,
      category: "code",
    });
    const unread = initiallyUnread(
      [
        item("new", "2026-06-10T09:00:00Z"),
        item("edge", "2026-06-09T12:00:01Z"),
        item("old", "2026-06-09T11:59:59Z"),
      ],
      now,
    );
    expect([...unread].sort()).toEqual(["edge", "new"]);
  });
});

describe("notification preferences by category (design draft)", () => {
  const categories = settingRegistry.filter((d) => d.key.startsWith("notifications.me.category."));

  it("has six personal categories with the same three choices", () => {
    expect(categories.map((d) => d.key.split(".").pop())).toEqual([
      "organization",
      "agentRuns",
      "code",
      "deployments",
      "security",
      "billing",
    ]);
    for (const d of categories) {
      expect(d.section).toBe("personal-notifications");
      expect(d.permittedScopes).toEqual(["user"]);
      expect(d.allowed).toEqual(["both", "app", "off"]);
    }
  });

  it("offers no switch for messages that are always sent", () => {
    for (const d of settingRegistry)
      expect(d.key).not.toMatch(
        /\.(mandatory|always|accountSecurity|signIn|staffAccess|paymentFailed)\b/i,
      );
  });

  it("hides the billing category from people who can't see Billing", () => {
    expect(settingAlsoRequires("notifications.me.category.billing")).toBe("billing");
    expect(settingAlsoRequires("notifications.me.category.code")).toBeNull();
    const index = buildSearchIndex();
    const found = (visible: (id: string) => boolean) =>
      searchSettings(index, "billing and usage", visible).map((r) => r.key);
    expect(found(() => true)).toContain("notifications.me.category.billing");
    expect(found((id) => id !== "billing")).not.toContain("notifications.me.category.billing");
  });
});
