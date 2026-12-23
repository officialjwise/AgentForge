import { expect, test } from "@playwright/test";
import { IDENTITY_PROVIDERS } from "../src/preview/identity-providers";
import { ORG, OWN_ORG, mainHeading, openAccountMenu, watchPage } from "./helpers";

/**
 * Sign in and Create account: a split layout, providers from typed configuration, and a sample
 * hand-off that can be cancelled, can fail and can be retried. Nothing leaves the browser and no
 * field asks for a credential.
 */

test("providers come from configuration, GitHub and Google first, two columns on desktop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/auth/sign-in");
  const group = page.getByRole("group", { name: "Continue with a provider" });
  const buttons = group.getByRole("button");
  await expect(buttons).toHaveCount(IDENTITY_PROVIDERS.length);
  await expect(buttons.nth(0)).toHaveText("Continue with GitHub");
  await expect(buttons.nth(1)).toHaveText("Continue with Google");
  const [a, b] = await Promise.all([buttons.nth(0).boundingBox(), buttons.nth(1).boundingBox()]);
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
  expect(b!.x).toBeGreaterThan(a!.x);
  // Brand panel on the left, form column 400–440 px on the right.
  await expect(page.getByRole("complementary", { name: "About AgentForge" })).toBeVisible();
  const form = await page.locator(".auth-panel").boundingBox();
  expect(form!.width).toBeGreaterThanOrEqual(400);
  expect(form!.width).toBeLessThanOrEqual(440);
  expect(form!.x).toBeGreaterThan(1440 / 3);
});

test("GitHub and Google only: GitHub's own mark follows the theme, Google's is a neutral placeholder", async ({
  page,
}) => {
  await page.goto("/auth/sign-in");
  const group = page.getByRole("group", { name: "Continue with a provider" });
  await expect(group.getByRole("button")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Apple|Microsoft/ })).toHaveCount(0);
  const github = group.locator('button[data-provider="github"]');
  const shown = github.locator("img:visible");
  await expect(shown).toHaveCount(1);
  // Decorative: the button's text names the provider.
  await expect(shown).toHaveAttribute("alt", "");
  expect(
    await shown.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    "GitHub mark loaded",
  ).toBe(true);
  // Dark theme: the white Invertocat; light theme: the black one (GitHub's own files).
  await expect(shown).toHaveAttribute("src", /github-invertocat-white\.svg$/);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  await expect(github.locator("img:visible")).toHaveAttribute(
    "src",
    /github-invertocat-black\.svg$/,
  );
  // Google's rules allow its G only in a button built to Google's specification: no image here.
  const google = group.locator('button[data-provider="google"]');
  await expect(google).toHaveAccessibleName(/Continue with Google/);
  await expect(google.locator("img")).toHaveCount(0);
  await expect(google.locator(".provider-placeholder")).toBeVisible();
});

test("phone: compact header, form first, brand panel hidden", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/auth/sign-up");
  await expect(page.getByRole("complementary", { name: "About AgentForge" })).toBeHidden();
  await expect(page.locator(".auth-compact-brand")).toBeVisible();
  await expect(mainHeading(page)).toHaveText("Create your account");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("pending, cancel, error, retry and return to the saved page (regression)", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  await page.goto(`/auth/sign-in?return=${encodeURIComponent(`/${ORG}/reviews/r-51`)}`);
  await expect(page.getByText(`/${ORG}/reviews/r-51`)).toBeVisible();

  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Opening GitHub to sign in" }),
  ).toBeVisible();
  const sample = page.getByRole("group", { name: "GitHub" });
  await expect(sample).toBeVisible();
  await expect(sample.getByText("Not a real GitHub page")).toBeVisible();
  await expect(sample.locator("input")).toHaveCount(0);

  await sample.getByRole("button", { name: "Cancel at the provider" }).click();
  await expect(page.getByText("Nothing was changed. You are still signed out.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try GitHub again" })).toBeFocused();
  await page.getByRole("button", { name: "Try GitHub again" }).click();
  await page.getByRole("button", { name: "Simulate a provider error" }).click();
  await expect(page.getByText(/GitHub didn.t finish/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toBeFocused();
  await page.getByRole("button", { name: "Choose another method" }).click();
  await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeFocused();

  await page.getByRole("button", { name: "Continue with Google" }).click();
  await page.getByRole("button", { name: "Approve sign-in (sample)" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/reviews/r-51$`));
  expect(watch.external).toEqual([]);
  expect(watch.problems).toEqual([]);
});

test("the second step keeps the destination", async ({ page }) => {
  await page.goto(`/auth/sign-in?return=${encodeURIComponent(`/${ORG}/logs`)}`);
  await page.getByRole("button", { name: "Continue with company SSO" }).click();
  await page.getByRole("link", { name: "Ask for a second step (sample)" }).click();
  await expect(mainHeading(page)).toHaveText("Second sign-in step");
  await page.getByRole("button", { name: /security key or passkey/ }).click();
  await page.getByRole("button", { name: "Simulate failure" }).click();
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("button", { name: /authenticator app/ }).click();
  await page.getByRole("button", { name: "Simulate success" }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/logs$`));
});

test("create account → verify → choose an organization, with the destination kept", async ({
  page,
}) => {
  await page.goto(`/auth/sign-up?return=${encodeURIComponent(`/${ORG}/projects`)}`);
  await page.getByRole("button", { name: "Sign up with GitHub" }).click();
  await page.getByRole("button", { name: "Finish at the provider (sample)" }).click();
  await expect(mainHeading(page)).toHaveText("Check your inbox");
  await page.getByRole("button", { name: "I opened the link (sample)" }).click();
  await expect(mainHeading(page)).toHaveText("Choose an organization");
  await page.getByRole("link", { name: /Northwind Labs/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${ORG}/projects$`));
});

test("choose an organization lists invitations apart; create an organization validates, with Back and Cancel", async ({
  page,
}) => {
  await page.goto("/auth/select-organization");
  // Two organizations, the personal workspace (owner decision P1) and the new account's own one.
  const yours = page.getByRole("list", { name: "Your organizations" });
  await expect(yours.getByRole("link")).toHaveCount(4);
  await expect(yours.getByRole("link", { name: /Personal workspace/ })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Invitations" }).getByRole("link", { name: /Orbit Freight/ }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Create an organization" }).click();
  await expect(mainHeading(page)).toHaveText("Create an organization");
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByText("Use 2 to 60 characters.")).toBeVisible();
  await expect(page.getByLabel("Organization name")).toBeFocused();
  await page.getByLabel("Organization name").fill("Northwind");
  await page.getByLabel("Address").fill("northwind");
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByText("This address is taken. Choose another.")).toBeVisible();

  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(mainHeading(page)).toHaveText("Choose an organization");
  await page.getByRole("link", { name: "Create an organization" }).click();
  await page.getByRole("link", { name: "Organizations" }).click();
  await expect(mainHeading(page)).toHaveText("Choose an organization");

  await page.getByRole("link", { name: "Create an organization" }).click();
  await page.getByLabel("Organization name").fill("Lantern Robotics");
  await expect(page.getByLabel("Address")).toHaveValue("lantern-robotics");
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page).toHaveURL(/\/lantern-robotics$/);
});

test("after signing out, Back to the workspace preview stays signed out (regression)", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  await page.goto(`/${ORG}`);
  await openAccountMenu(page);
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/auth\/signed-out$/);
  await page.getByRole("link", { name: "Back to the workspace preview" }).click();
  // The workspace URL shows the signed-out entry, not a workspace: the session did not come back.
  await expect(page).toHaveURL(new RegExp(`/${OWN_ORG}$`));
  await expect(mainHeading(page)).toHaveText(/You.re signed out/);
  await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
    "href",
    `/auth/sign-in?return=%2F${OWN_ORG}`,
  );
  // Chromium reports a preload nobody used a few seconds after load: wait past that, then expect none.
  await page.waitForTimeout(4000);
  expect(watch.problems).toEqual([]);
  expect(watch.external).toEqual([]);
});

test("an invitation link that can't be used looks the same whatever the reason (regression)", async ({
  page,
}) => {
  // Public redemption answers 404 for unknown, expired, withdrawn and used invitations alike, so the
  // screen must not tell them apart or name the organization.
  await page.addInitScript(() => localStorage.setItem("af-web-preview-sample", "on"));
  const generic = async (what: string) => {
    await expect(mainHeading(page), what).toHaveText("This invitation can’t be used");
    await expect(page.locator("main"), what).not.toContainText(
      /Northwind|Orbit Freight|@|You already joined|This invitation expired|was withdrawn|Join /,
    );
  };
  await page.goto("/auth/invitation/no-such-link");
  await generic("unknown link");
  await page.goto("/auth/invitation/expired-sample");
  await generic("expired invitation");
  await page.goto("/auth/invitation/withdrawn-sample");
  await generic("withdrawn invitation");

  // Used: accept the sample invitation, then come back to its link in the same session.
  await page.goto("/auth/invitation/orbit-sample");
  await expect(mainHeading(page)).toHaveText("Join Orbit Freight");
  await page.getByRole("button", { name: "Accept and join (simulated)" }).click();
  await expect(page).toHaveURL(/\/orbit$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/auth\/invitation\/orbit-sample$/);
  await generic("used invitation");
});

test("an invitation token in the link fragment leaves the address bar at once and is never sent", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("af-web-preview-sample", "on"));
  const urls: string[] = [];
  const referers: string[] = [];
  page.on("request", (r) => {
    // A fragment is never part of an HTTP request; Playwright may still report it on the
    // navigation's URL, so only what goes on the wire is checked.
    urls.push(r.url().split("#")[0]!);
    const ref = r.headers()["referer"];
    if (ref) referers.push(ref);
  });
  const res = await page.goto("/auth/invitation#token=orbit-sample");
  expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(mainHeading(page)).toHaveText("Join Orbit Freight");
  await expect.poll(() => page.url()).not.toContain("#");
  expect(new URL(page.url()).pathname).toBe("/auth/invitation");
  const stored = await page.evaluate(
    () =>
      JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie,
  );
  expect(stored).not.toContain("orbit-sample");
  for (const u of [...urls, ...referers]) expect(u, u).not.toContain("orbit-sample");
  const hrefs = await page
    .locator("a[href]")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  for (const h of hrefs) expect(h, h).not.toContain("orbit-sample");
});

test("sign-in methods follow discovery: email only, Google, GitHub, both, unavailable", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  const methods = async () =>
    (await page.locator(".provider-choices button").allTextContents()).map((t) => t.trim());
  const cases: [string, string[]][] = [
    ["email", ["Continue with email"]],
    ["google", ["Continue with Google", "Continue with email"]],
    ["github", ["Continue with GitHub", "Continue with email"]],
    ["social", ["Continue with GitHub", "Continue with Google", "Continue with email"]],
    ["unavailable", ["Try again"]],
  ];
  for (const [providers, expected] of cases) {
    await page.goto(`/auth/sign-in?providers=${providers}`);
    await expect(mainHeading(page)).toHaveText("Sign in to AgentForge");
    await expect.poll(methods, providers).toEqual(expected);
    await expect(page.locator('input[type="password"]'), providers).toHaveCount(0);
  }
  await expect(page.getByText("Sign-in options can’t be loaded")).toBeVisible();
  // A single social provider takes the full width of the form.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/auth/sign-in?providers=google");
  const [btn, form] = await Promise.all([
    page.getByRole("button", { name: "Continue with Google" }).boundingBox(),
    page.locator(".provider-choices").boundingBox(),
  ]);
  expect(Math.abs(btn!.width - form!.width)).toBeLessThan(2);
  expect(watch.external).toEqual([]);
  expect(watch.problems).toEqual([]);
});

test("email and Google hand-offs can be cancelled and can fail, without a session", async ({
  page,
}) => {
  for (const [providers, button, name] of [
    ["email", "Continue with email", "AgentForge sign-in"],
    ["google", "Continue with Google", "Google"],
  ] as const) {
    await page.goto(`/auth/sign-in?providers=${providers}`);
    await page.getByRole("button", { name: button }).click();
    const sample = page.getByRole("group", { name });
    await expect(sample.getByText(`Not a real ${name} page`)).toBeVisible();
    await expect(sample.locator("input")).toHaveCount(0);
    await sample.getByRole("button", { name: "Cancel at the provider" }).click();
    await expect(page.getByText("Nothing was changed. You are still signed out.")).toBeVisible();
    await page.getByRole("button", { name: `Try ${name} again` }).click();
    await page.getByRole("button", { name: "Simulate a provider error" }).click();
    await expect(page.getByText(new RegExp(`${name} didn.t finish`))).toBeVisible();
    await page.getByRole("button", { name: "Choose another method" }).click();
    await expect(page.getByRole("button", { name: button })).toBeFocused();
  }
});

test("connecting GitHub or Google: the provider's mark alone, only the realm's scopes named, a sample hand-off", async ({
  page,
  baseURL,
}) => {
  const watch = watchPage(page, baseURL!);
  for (const [query, name, shared, notShared] of [
    ["", "GitHub", "Your GitHub profile and email addresses", "your repositories"],
    [
      "?provider=google",
      "Google",
      "Your name, email address and profile picture",
      "your Gmail, Drive or Calendar",
    ],
  ] as const) {
    await page.goto(`/auth/connect-provider${query}`);
    await expect(mainHeading(page)).toHaveText(`Connect ${name}`);
    // The provider's mark alone, never paired with AgentForge's; decorative, the heading names it.
    const marks = page.locator(".link-marks");
    await expect(marks).toHaveAttribute("aria-hidden", "true");
    await expect(marks.locator(".link-mark")).toHaveCount(1);
    // AgentForge's mark is an inline SVG; the provider's mark is an image or a placeholder.
    await expect(marks.locator("svg")).toHaveCount(0);
    const logos = marks.locator(".provider-mark img");
    if (name === "GitHub") {
      // GitHub's own white and black files, one shown per theme.
      await expect(logos).toHaveCount(2);
      const shown = marks.locator(".provider-mark img:visible");
      await expect(shown).toHaveCount(1);
      expect(await shown.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    } else {
      await expect(logos).toHaveCount(0);
      await expect(marks.locator(".provider-placeholder")).toBeVisible();
    }
    const summary = page.locator(".link-summary");
    await expect(summary).toContainText(`${name} account`);
    await expect(summary).toContainText(shared);
    await expect(
      page.getByText(`AgentForge gets no access to ${notShared} this way.`),
    ).toBeVisible();
    await expect(page.locator("main input")).toHaveCount(0);

    // Cancelled at the provider: nothing connected, and it can be tried again.
    await page.getByRole("button", { name: `Continue to ${name}` }).click();
    const sample = page.getByRole("group", { name });
    await expect(sample.getByText(`Not a real ${name} page`)).toBeVisible();
    await sample.getByRole("button", { name: "Cancel at the provider" }).click();
    await expect(page.getByText("Nothing was connected.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();

    // A provider error says so; a retry can then succeed.
    await page.getByRole("button", { name: "Simulate a provider error" }).click();
    await expect(page.getByText(new RegExp(`${name} didn.t finish`))).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("button", { name: "Allow (sample)" }).click();
    await expect(page.getByText(`${name} connected (sample)`)).toBeVisible();
  }
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/select-organization$/);
  expect(watch.external).toEqual([]);
  expect(watch.problems).toEqual([]);
});

test("every signed-out screen shows a visible Sample badge above its heading", async ({ page }) => {
  for (const path of [
    "/auth/sign-in",
    "/auth/sign-up",
    "/auth/verify-email",
    "/auth/recover",
    "/auth/mfa",
    "/auth/mfa-recovery",
    "/auth/invitation",
    "/auth/select-organization",
    "/auth/create-organization",
    "/auth/access-denied",
    "/auth/session-expired",
    "/auth/signed-out",
    "/auth/connect-provider?provider=github",
    "/auth/connect-provider?provider=google",
  ]) {
    await page.goto(path);
    const heading = page.locator("#main .auth-heading").first();
    const badge = heading.locator(".auth-sample");
    await expect(badge, path).toBeVisible();
    await expect(badge, path).toHaveText("Sample");
    // Above the title, so it is seen first.
    const [b, h] = await Promise.all([badge.boundingBox(), heading.locator("h1").boundingBox()]);
    expect(b!.y, path).toBeLessThan(h!.y);
  }
});
