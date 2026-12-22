import { expect, test } from "@playwright/test";
import type { RoleId } from "../src/domain/roles";
import { documentOverflow, openAs, overflowCulprits } from "./support";

/** No horizontal page overflow at the brief's widths. Data grids scroll inside their own region. */
const WIDTHS = [320, 390, 768, 1024, 1280, 1440, 1920];
const ROUTES: { role: RoleId; path: string }[] = [
  { role: "platform_owner", path: "/" },
  { role: "platform_owner", path: "/approvals" },
  { role: "platform_owner", path: "/approvals/APR-1051" },
  { role: "super_admin", path: "/staff" },
  { role: "support_agent", path: "/organizations?org=org-kestrel" },
  { role: "platform_owner", path: "/configuration" },
  { role: "platform_auditor", path: "/audit" },
  { role: "infra_admin", path: "/infrastructure" },
  { role: "security_admin", path: "/security" },
  { role: "finance_admin", path: "/finance" },
  { role: "ai_ops_admin", path: "/ai-operations" },
  { role: "support_agent", path: "/support?ticket=SUP-2031" },
  { role: "platform_owner", path: "/recovery" },
];

test.describe.configure({ mode: "serial" });

for (const width of WIDTHS) {
  test(`no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const { role, path } of ROUTES) {
      await openAs(page, role, path);
      const overflow = await documentOverflow(page);
      const culprits = overflow ? (await overflowCulprits(page)).join(", ") : "";
      expect(overflow, `${path} at ${width}px ${culprits}`).toBe(0);
    }
    for (const path of ["/auth/sign-in", "/auth/bootstrap"]) {
      await page.goto(path);
      expect(await documentOverflow(page), `${path} at ${width}px`).toBe(0);
    }
  });
}
