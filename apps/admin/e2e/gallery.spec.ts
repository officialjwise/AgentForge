import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { RoleId } from "../src/domain/roles";
import { openAs } from "./support";

/**
 * Private screenshot gallery (3E acceptance). Writes outside the repository only:
 *   AF_ADMIN_GALLERY_DIR=<private review folder> pnpm gallery
 * Optional AF_ADMIN_GALLERY_BEFORE points at an earlier capture for before-and-after pairs.
 * Every image is labelled with origin, commit, viewport, theme and state in manifest.json.
 */
const OUT = process.env.AF_ADMIN_GALLERY_DIR;
const BEFORE = process.env.AF_ADMIN_GALLERY_BEFORE;

type Action =
  "palette" | "settings" | "preview" | "notifications" | "drawer" | "account" | "collapsed";
interface Shot {
  name: string;
  path: string;
  role?: RoleId;
  theme?: "dark" | "light";
  size?: [number, number];
  full?: boolean;
  action?: Action;
  state?: string;
  /** File name in the "before" capture to pair with. */
  before?: string;
}

const DASHBOARDS: [RoleId, string][] = [
  ["platform_owner", "owner"],
  ["super_admin", "super"],
  ["infra_admin", "infra"],
  ["security_admin", "security"],
  ["finance_admin", "finance"],
  ["ai_ops_admin", "ai-ops"],
  ["release_manager", "release"],
  ["support_agent", "support"],
  ["platform_auditor", "auditor"],
];

const SHOTS: Shot[] = [
  ...DASHBOARDS.flatMap(([role, slug]): Shot[] => [
    {
      name: `home-${slug}`,
      path: "/",
      role,
      full: true,
      state: "dashboard",
      before:
        role === "platform_owner"
          ? "owner-home_1440.png"
          : role === "super_admin"
            ? "super-home_1440.png"
            : undefined,
    },
    { name: `home-${slug}-light`, path: "/", role, theme: "light", full: true, state: "dashboard" },
  ]),
  {
    name: "home-owner-mobile",
    path: "/",
    role: "platform_owner",
    size: [390, 844],
    full: true,
    state: "dashboard",
    before: "owner-home_390.png",
  },
  {
    name: "home-owner-tablet",
    path: "/",
    role: "platform_owner",
    size: [768, 1024],
    full: true,
    state: "dashboard",
  },
  {
    name: "sidebar-collapsed",
    path: "/",
    role: "platform_owner",
    action: "collapsed",
    state: "icon rail",
  },
  {
    name: "command-palette",
    path: "/",
    role: "platform_owner",
    action: "palette",
    state: "search results",
  },
  {
    name: "settings",
    path: "/",
    role: "platform_owner",
    action: "settings",
    state: "settings dialog",
  },
  {
    name: "preview-tools",
    path: "/",
    role: "platform_owner",
    action: "preview",
    state: "persona selector (preview only)",
  },
  {
    name: "notifications",
    path: "/",
    role: "platform_owner",
    action: "notifications",
    state: "notifications",
  },
  {
    name: "account-menu",
    path: "/",
    role: "platform_owner",
    action: "account",
    state: "account menu",
  },
  {
    name: "drawer-mobile",
    path: "/",
    role: "platform_owner",
    size: [390, 844],
    action: "drawer",
    state: "navigation drawer",
  },
  {
    name: "approvals",
    path: "/approvals",
    role: "platform_owner",
    state: "queue",
    before: "approvals_1440.png",
  },
  {
    name: "approvals-mobile",
    path: "/approvals",
    role: "platform_owner",
    size: [390, 844],
    full: true,
    before: "approvals_390.png",
  },
  {
    name: "approval-detail",
    path: "/approvals/APR-1051",
    role: "platform_owner",
    full: true,
    before: "approval-detail_1440.png",
  },
  {
    name: "approval-own-proposal",
    path: "/approvals/APR-1053",
    role: "finance_admin",
    full: true,
    state: "self-approval refused",
  },
  { name: "staff", path: "/staff", role: "super_admin", full: true, before: "staff_1440.png" },
  {
    name: "organizations",
    path: "/organizations",
    role: "support_agent",
    full: true,
    before: "organizations_1440.png",
  },
  {
    name: "organization-detail",
    path: "/organizations?org=org-orbit",
    role: "platform_owner",
    full: true,
    state: "suspended organization",
  },
  {
    name: "configuration",
    path: "/configuration",
    role: "platform_owner",
    full: true,
    before: "configuration_1440.png",
  },
  {
    name: "configuration-mobile",
    path: "/configuration",
    role: "platform_owner",
    size: [390, 844],
    full: true,
    before: "configuration_390.png",
  },
  {
    name: "configuration-detail",
    path: "/configuration/managed.spending.limit.platform",
    role: "finance_admin",
    full: true,
    before: "config-detail_1440.png",
  },
  {
    name: "configuration-history",
    path: "/configuration/security.policy.egress.default?tab=history",
    role: "security_admin",
    full: true,
    state: "revision history",
  },
  {
    name: "configuration-compare",
    path: "/configuration/security.policy.egress.default?tab=compare",
    role: "security_admin",
    full: true,
    state: "compare",
  },
  {
    name: "configuration-secret",
    path: "/configuration/ai.provider.alpha.credential",
    role: "security_admin",
    full: true,
    state: "secret never shown",
  },
  {
    name: "configuration-owner-decision",
    path: "/configuration/admin.breakGlass.maxDuration",
    role: "platform_owner",
    full: true,
    state: "open owner decision",
  },
  { name: "audit", path: "/audit", role: "platform_auditor", full: true, before: "audit_1440.png" },
  {
    name: "audit-own-records",
    path: "/audit",
    role: "release_manager",
    full: true,
    state: "own records only",
  },
  {
    name: "infrastructure",
    path: "/infrastructure",
    role: "infra_admin",
    full: true,
    before: "infrastructure_1440.png",
  },
  { name: "incident", path: "/infrastructure/incidents/INC-0142", role: "infra_admin", full: true },
  {
    name: "security",
    path: "/security",
    role: "security_admin",
    full: true,
    before: "security_1440.png",
  },
  { name: "security-event", path: "/security/events/SEC-5521", role: "security_admin", full: true },
  {
    name: "ai-operations",
    path: "/ai-operations",
    role: "ai_ops_admin",
    full: true,
    before: "ai-operations_1440.png",
  },
  { name: "releases", path: "/releases", role: "release_manager", full: true },
  {
    name: "finance",
    path: "/finance",
    role: "finance_admin",
    full: true,
    before: "finance_1440.png",
  },
  {
    name: "finance-domain-cost",
    path: "/finance",
    role: "infra_admin",
    full: true,
    state: "own domain cost only",
  },
  { name: "support", path: "/support", role: "support_agent", full: true },
  { name: "support-ticket", path: "/support?ticket=SUP-2027", role: "support_agent", full: true },
  { name: "delegated-access", path: "/access", role: "security_admin", full: true },
  { name: "recovery", path: "/recovery", role: "platform_owner", full: true },
  { name: "walkthroughs", path: "/walkthroughs", role: "platform_owner", full: true },
  {
    name: "denied",
    path: "/finance",
    role: "release_manager",
    full: true,
    state: "permission denied",
  },
  {
    name: "state-loading",
    path: "/approvals?state=loading",
    role: "platform_owner",
    state: "loading",
  },
  { name: "state-empty", path: "/approvals?state=empty", role: "platform_owner", state: "empty" },
  { name: "state-error", path: "/approvals?state=error", role: "platform_owner", state: "error" },
  { name: "state-stale", path: "/infrastructure?state=stale", role: "infra_admin", state: "stale" },
  {
    name: "state-unavailable",
    path: "/infrastructure?state=unavailable",
    role: "infra_admin",
    state: "unavailable",
  },
  {
    name: "state-light-security",
    path: "/security",
    role: "security_admin",
    theme: "light",
    full: true,
  },
  {
    name: "tablet-infrastructure",
    path: "/infrastructure",
    role: "infra_admin",
    size: [768, 1024],
    full: true,
  },
  { name: "mobile-finance", path: "/finance", role: "finance_admin", size: [390, 844], full: true },
  ...[
    "sign-in",
    "step-up",
    "expired",
    "denied",
    "suspended",
    "signed-out",
    "bootstrap",
    "recovery",
  ].flatMap((f): Shot[] => [
    { name: `auth-${f}`, path: `/auth/${f}`, state: "staff authentication walkthrough" },
  ]),
  { name: "auth-sign-in-light", path: "/auth/sign-in", theme: "light" },
  { name: "auth-sign-in-mobile", path: "/auth/sign-in", size: [390, 844], full: true },
];

async function act(page: Page, action?: Action) {
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  if (action === "palette") {
    await page.keyboard.press(`${mod}+k`);
    await page.keyboard.type("north");
  }
  if (action === "settings") await page.keyboard.press(`${mod}+Comma`);
  if (action === "preview") await page.getByRole("button", { name: /^Preview tools/ }).click();
  if (action === "notifications")
    await page.getByRole("button", { name: /^Notifications/ }).click();
  if (action === "drawer") await page.getByRole("button", { name: "Open navigation" }).click();
  if (action === "account")
    await page
      .getByRole("button", { name: /^Account:/ })
      .first()
      .click();
  if (action) await page.waitForTimeout(250);
}

test.describe.configure({ mode: "serial" });

test("capture the private gallery", async ({ page, baseURL }) => {
  test.skip(!OUT, "Set AF_ADMIN_GALLERY_DIR to a private folder outside the repository.");
  test.setTimeout(15 * 60_000);
  const commit = execSync("git rev-parse --short HEAD").toString().trim();
  const dir = OUT!;
  mkdirSync(join(dir, "after"), { recursive: true });
  const manifest: Record<string, unknown>[] = [];
  for (const shot of SHOTS) {
    const [w, h] = shot.size ?? [1440, 900];
    await page.setViewportSize({ width: w, height: h });
    if (shot.role)
      await openAs(page, shot.role, shot.path, {
        theme: shot.theme,
        collapsed: shot.action === "collapsed",
      });
    else {
      await page.goto("/");
      await page.evaluate(
        (t) => window.localStorage.setItem("af-admin-prefs", JSON.stringify({ "ui.theme": t })),
        shot.theme ?? "dark",
      );
      await page.goto(shot.path);
    }
    await expect(page.locator("body")).toBeVisible();
    await page.waitForTimeout(300);
    await act(page, shot.action === "collapsed" ? undefined : shot.action);
    const file = `after/${shot.name}.png`;
    await page.screenshot({ path: join(dir, file), fullPage: Boolean(shot.full) });
    let before: string | undefined;
    if (BEFORE && shot.before && existsSync(join(BEFORE, shot.before))) {
      mkdirSync(join(dir, "before"), { recursive: true });
      before = `before/${shot.before}`;
      copyFileSync(join(BEFORE, shot.before), join(dir, before));
    }
    manifest.push({
      name: shot.name,
      file,
      before,
      origin: baseURL,
      route: shot.path,
      commit,
      viewport: `${w}x${h}`,
      theme: shot.theme ?? "dark",
      persona: shot.role ?? "signed out (walkthrough)",
      state: shot.state ?? (shot.action ? shot.action : "default"),
      fullPage: Boolean(shot.full),
      data: "synthetic fixture preview; nothing measured",
    });
  }
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  const esc = (s: unknown) =>
    String(s ?? "").replace(
      /[&<>"]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
    );
  const cards = manifest
    .map(
      (
        m,
      ) => `<figure><figcaption><strong>${esc(m.name)}</strong> · ${esc(m.route)} · ${esc(m.persona)} · ${esc(m.viewport)} · ${esc(m.theme)} · ${esc(m.state)}</figcaption>
<div class="pair">${m.before ? `<a href="${esc(m.before)}"><img loading="lazy" src="${esc(m.before)}" alt="Before: ${esc(m.name)}"><span>before</span></a>` : ""}<a href="${esc(m.file)}"><img loading="lazy" src="${esc(m.file)}" alt="${esc(m.name)}"><span>${m.before ? "after" : ""}</span></a></div></figure>`,
    )
    .join("\n");
  writeFileSync(
    join(dir, "index.html"),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>3E staff console gallery ${esc(commit)}</title>
<style>body{font:14px/1.5 system-ui;margin:24px;background:#111;color:#ddd}figure{margin:0 0 32px}figcaption{margin-bottom:8px}.pair{display:flex;gap:12px;align-items:flex-start}.pair a{flex:1;color:#aaa;text-decoration:none}.pair img{width:100%;border:1px solid #333}</style></head>
<body><h1>Staff console (3E) · private gallery</h1><p>Commit ${esc(commit)} · origin ${esc(baseURL)} · isolated fixture preview, synthetic data, simulated decisions. Not evidence of server enforcement.</p>
${cards}</body></html>`,
  );
});
