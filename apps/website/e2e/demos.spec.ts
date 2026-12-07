import { expect, test, type Page } from "@playwright/test";
import { publicPaths } from "./helpers";

/** Records every non-GET request, so a demo can prove it changes only local state. */
function watchWrites(page: Page) {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && r.method() !== "HEAD") writes.push(`${r.method()} ${r.url()}`);
  });
  return writes;
}

test("every preview region on every route is described by its visible label (FR-WEB-007)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  let total = 0;
  for (const path of publicPaths) {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const regions = await page.locator("[data-preview-region]").evaluateAll((els) =>
      els.map((el) => {
        const labelId = el.getAttribute("aria-describedby") ?? "";
        const label = labelId ? document.getElementById(labelId) : null;
        return {
          name: el.getAttribute("aria-label") ?? "",
          label: label?.textContent ?? "",
          labelVisible: label ? label.getBoundingClientRect().height > 0 : false,
          inside: label ? el.contains(label) : false,
        };
      }),
    );
    for (const r of regions) {
      expect(r.name, `${path}: region has a name`).not.toBe("");
      expect(r.label, `${path} "${r.name}": label text`).toMatch(
        /^(Concept preview|Illustrative demo)/,
      );
      expect(r.inside, `${path} "${r.name}": label inside the region`).toBe(true);
      expect(r.labelVisible, `${path} "${r.name}": label visible`).toBe(true);
    }
    total += regions.length;
  }
  expect(total, "preview regions found across the site").toBeGreaterThanOrEqual(19);
});

test("the site sets no cookies", async ({ page, context }) => {
  for (const path of ["/", "/pricing", "/product/forensics", "/docs/api"]) {
    await page.goto(path);
  }
  expect(await context.cookies()).toEqual([]);
});

test("Forge IDE demo: chapters seek and the approval stays local", async ({ page }) => {
  const writes = watchWrites(page);
  await page.goto("/");
  const chapters = page.getByRole("list", { name: "Demo chapters" });
  await chapters.getByRole("button", { name: /Approve/ }).click();
  const request = page.getByRole("group", { name: "Approval request (illustrative)" });
  await expect(request).toBeVisible();
  await request.getByRole("button", { name: "Deny" }).click();
  await expect(request.getByRole("status")).toContainText("Denied in this demo");
  await chapters.getByRole("button", { name: /Approve/ }).click();
  await page
    .getByRole("group", { name: "Approval request (illustrative)" })
    .getByRole("button", { name: "Approve" })
    .click();
  await expect(page.getByRole("status").filter({ hasText: "Approved in this demo" })).toBeVisible();
  expect(writes).toEqual([]);
});

test("design studio steps and the comparison slider work", async ({ page }) => {
  await page.goto("/");
  const steps = page.getByRole("list", { name: "Design studio steps" });
  await steps.getByRole("button", { name: /Refine UI/ }).click();
  await expect(steps.getByRole("button", { name: /Refine UI/ })).toHaveAttribute(
    "aria-current",
    "step",
  );
  const slider = page.getByRole("slider", { name: /Compare/ });
  await slider.fill("20");
  await expect(slider).toHaveValue("20");
  await steps.getByRole("button", { name: /Model data/ }).click();
  await expect(page.getByRole("slider", { name: /Compare/ })).toHaveCount(0);
});

test("pipeline output tabs follow the tabs pattern", async ({ page }) => {
  await page.goto("/product/devsecops");
  const tablist = page.getByRole("tablist", { name: "Pipeline output" });
  const terminal = tablist.getByRole("tab", { name: "Terminal" });
  await terminal.focus();
  await page.keyboard.press("End");
  const evidence = tablist.getByRole("tab", { name: /Evidence/ });
  await expect(evidence).toHaveAttribute("aria-selected", "true");
  await expect(evidence).toBeFocused();
  await expect(page.getByText(/Coverage gap: no runtime sensor/)).toBeVisible();
  await page.keyboard.press("Home");
  await expect(terminal).toHaveAttribute("aria-selected", "true");
});

test("project workspace views follow the tabs pattern and send nothing", async ({ page }) => {
  const writes = watchWrites(page);
  await page.goto("/product/projects");
  const tablist = page.getByRole("tablist", { name: "Project workspace views" });
  const board = tablist.getByRole("tab", { name: "Board" });
  await expect(page.getByRole("group", { name: "Blocked: 1 tasks" })).toContainText("STK-34");
  await board.focus();
  await page.keyboard.press("ArrowRight");
  await expect(tablist.getByRole("tab", { name: "Timeline" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("region", { name: "Project timeline" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tabpanel").getByText("Approval needed")).toBeVisible();
  await page.keyboard.press("End");
  const summary = tablist.getByRole("tab", { name: "Summary" });
  await expect(summary).toBeFocused();
  await expect(
    page.getByRole("tabpanel").getByText(/Generated from 14 linked records/),
  ).toBeVisible();
  expect(writes).toEqual([]);
});

test("the governed tool call shows its checks, approval, result and a refusal", async ({
  page,
}) => {
  await page.goto("/product/integrations");
  const demo = page.getByRole("group", { name: "ForgeMCP tool call" });
  for (const text of [
    "Identity",
    "Scope",
    "Arguments",
    "Policy",
    "Approved by",
    "Pull request #214 opened",
    "Agents cannot deploy to production",
  ]) {
    await expect(demo.getByText(text).first()).toBeVisible();
  }
  await expect(demo.locator("img")).toHaveCount(0);
});

test("the release demo rolls back in local state only", async ({ page }) => {
  const writes = watchWrites(page);
  await page.goto("/product/deploy");
  const demo = page.getByRole("group", { name: "ForgeDeploy release" });
  await expect(
    demo.getByRole("list", { name: "Release pipeline" }).getByRole("listitem"),
  ).toHaveCount(9);
  await demo.getByRole("button", { name: "Roll back to 1.3.2" }).click();
  await expect(demo.getByText("Rolled back in this demo")).toBeVisible();
  await expect(demo.getByText("live again")).toBeVisible();
  await demo.getByRole("button", { name: "Reset demo" }).click();
  await expect(demo.getByRole("button", { name: "Roll back to 1.3.2" })).toBeEnabled();
  await expect(demo.getByText(/No real infrastructure is involved/)).toBeVisible();
  expect(writes).toEqual([]);
});

test("forensic views label simulated data and filters change the case table", async ({ page }) => {
  await page.goto("/product/forensics");
  const views = page.getByRole("tablist", { name: "Forensic readiness views" });
  await expect(page.getByText("Simulated telemetry")).toBeVisible();
  await page.getByRole("button", { name: /^node 4240/ }).click();
  await expect(page.getByText(/vitest run · pid 4240/)).toBeVisible();

  await views.getByRole("tab", { name: /Investigation/ }).click();
  await expect(page.getByText("Synthetic case", { exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: /Synthetic case records/ });
  const before = await table.locator("tbody tr").count();
  await page.getByRole("button", { name: /ForgeSensor/ }).click();
  await expect(page.getByRole("button", { name: /ForgeSensor/ })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  expect(await table.locator("tbody tr").count()).toBeLessThan(before);
  await page.getByRole("button", { name: "Star ev_7a10" }).click();
  await expect(page.getByRole("button", { name: "Star ev_7a10" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await views.getByRole("tab", { name: /Provenance/ }).click();
  await expect(page.getByRole("tab", { name: /Provenance/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("footer covers every group and invents no social accounts", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("navigation", { name: "Footer" });
  for (const group of [
    "Product",
    "Forge IDE",
    "AI Agents",
    "Cloud Platform",
    "Security and Forensics",
    "Developers",
    "Documentation",
    "API and SDK",
    "Resources",
    "Blog and Changelog",
    "Enterprise",
    "Pricing",
    "Support",
    "Company",
    "Privacy and Legal",
    "System Status",
  ]) {
    await expect(footer.getByRole("list", { name: group, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("list", { name: "Social accounts" })).toHaveCount(0);
  await expect(page.getByRole("contentinfo").getByText("No monitored services yet")).toBeVisible();
});

test.describe("with motion allowed", () => {
  test.use({ reducedMotion: "no-preference" });

  test("long-running demos can be paused and resumed", async ({ page }) => {
    await page.goto("/");
    for (const subject of [
      "project workspace demo",
      "design studio demo",
      "Forge IDE demo",
      "tool call demo",
      "release demo",
      "pipeline demo",
      "multi-device story",
    ]) {
      const pause = page.getByRole("button", { name: `Pause the ${subject}` });
      await pause.scrollIntoViewIfNeeded();
      await pause.click();
      await expect(page.getByRole("button", { name: `Play the ${subject}` })).toBeVisible();
      await page.getByRole("button", { name: `Play the ${subject}` }).click();
      await expect(page.getByRole("button", { name: `Pause the ${subject}` })).toBeVisible();
    }
  });

  test("scroll reveals end visible", async ({ page }) => {
    await page.goto("/");
    const heading = page.getByRole("heading", { name: "Not another code generator." });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading.locator("xpath=..")).toHaveAttribute("data-revealed", "");
    await expect
      .poll(async () => heading.evaluate((el) => getComputedStyle(el.parentElement!).opacity))
      .toBe("1");
  });
});

test("under reduced motion demos show a complete static state", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^Pause the / })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Approval request (illustrative)" })).toBeVisible();
});
