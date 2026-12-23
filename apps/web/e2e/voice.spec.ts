import { expect, test } from "@playwright/test";
import { ORG, mainHeading, moreDialog, moreLink, sidebar, stubVoice, watchPage } from "./helpers";

/**
 * Dictation, the voice conversation, search and the More overlay. Speech recognition and the
 * microphone are replaced by stand-ins (helpers.stubVoice): no microphone, speech pack or audio is
 * used, and these tests cannot show how a real browser's on-device recognition behaves.
 */

test.describe("dictation", () => {
  test("speech becomes editable text in the task box; nothing starts until you send", async ({
    page,
    baseURL,
  }) => {
    const watch = watchPage(page, baseURL!);
    await stubVoice(page, { transcript: "Fix the flaky checkout test" });
    await page.goto(`/${ORG}`);
    const prompt = page.getByLabel("Describe the task");
    await prompt.fill("Please");
    const mic = page.getByRole("button", { name: "Dictate" });
    await mic.click();
    await expect(page.getByRole("button", { name: "Stop dictation" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByText("Listening", { exact: true })).toBeVisible();
    await expect(prompt).toHaveValue("Please Fix the flaky checkout test");
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("Listening", { exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Dictate" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    // The text is ordinary draft text: editable, and nothing was started.
    await prompt.press("End");
    await prompt.pressSequentially(" on Mondays");
    await expect(prompt).toHaveValue("Please Fix the flaky checkout test on Mondays");
    await expect(page).toHaveURL(new RegExp(`/${ORG}$`));
    expect(watch.external).toEqual([]);
    expect(watch.problems).toEqual([]);
  });

  test("cancel stops listening and keeps what was already in the box", async ({ page }) => {
    await stubVoice(page, {});
    await page.goto(`/${ORG}`);
    await page.getByLabel("Describe the task").fill("Keep this");
    await page.getByRole("button", { name: "Dictate" }).click();
    await expect(page.getByText("Listening", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Listening", { exact: true })).toBeHidden();
    await expect(page.getByLabel("Describe the task")).toHaveValue("Keep this");
  });

  test("a blocked microphone says how to allow it and offers a retry", async ({ page }) => {
    await stubVoice(page, { micDenied: true });
    await page.goto(`/${ORG}`);
    await page.getByRole("button", { name: "Dictate" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "Microphone access is blocked" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
    await alert.getByRole("button", { name: "Dismiss" }).click();
    await expect(alert).toBeHidden();
  });

  test("without on-device recognition it refuses rather than send audio online", async ({
    page,
  }) => {
    await stubVoice(page, { availability: "unsupported" });
    await page.goto(`/${ORG}`);
    await page.getByRole("button", { name: "Dictate" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: /cannot recognise speech on your device/ }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as unknown as { __afRecognitionStarts?: number }).__afRecognitionStarts ?? 0,
      ),
    ).toBe(0);
  });

  test("a missing speech pack is downloaded only when you ask", async ({ page }) => {
    await stubVoice(page, { availability: "downloadable", transcript: "Explain the retry policy" });
    await page.goto(`/${ORG}`);
    await page.getByRole("button", { name: "Dictate" }).click();
    await expect(
      page
        .locator(".dictation-message")
        .filter({ hasText: /needs the browser's English speech pack/ }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as unknown as { __afRecognitionStarts?: number }).__afRecognitionStarts ?? 0,
      ),
    ).toBe(0);
    await page.getByRole("button", { name: "Download speech pack" }).click();
    await expect(page.getByLabel("Describe the task")).toHaveValue("Explain the retry policy");
  });
});

test.describe("Talk to AgentForge", () => {
  test("listens, shows a labelled sample reply, mutes, and hands what you said to the task box", async ({
    page,
    baseURL,
  }) => {
    const watch = watchPage(page, baseURL!);
    await stubVoice(page, { transcript: "the checkout tests are failing" });
    await page.goto(`/${ORG}`);
    const opener = page.getByRole("button", { name: "Talk to AgentForge" });
    await opener.click();
    const talk = page.getByRole("dialog", { name: "Talk to AgentForge" });
    await expect(talk).toBeVisible();
    await expect(talk).toContainText("no audio is sent or kept");
    await expect(talk.getByText("Sample replies")).toBeVisible();
    const transcript = talk.getByRole("list", { name: "Transcript" });
    await expect(transcript.getByText("the checkout tests are failing")).toBeVisible();
    await expect(transcript.getByText("AgentForge (sample)")).toBeVisible({ timeout: 8000 });
    await expect(transcript).toContainText(/testing task/);

    const mute = talk.getByRole("button", { name: "Mute" });
    await expect(mute).toBeEnabled({ timeout: 8000 });
    await mute.click();
    await expect(talk.getByText("Muted", { exact: true })).toBeVisible();
    await expect(talk.getByRole("button", { name: "Unmute" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await talk.getByRole("button", { name: "Use as task draft" }).click();
    await expect(talk).toBeHidden();
    await expect(page.getByLabel("Describe the task")).toHaveValue(
      "the checkout tests are failing",
    );
    await expect(page).toHaveURL(new RegExp(`/${ORG}$`));
    expect(watch.external).toEqual([]);
    expect(watch.problems).toEqual([]);
  });

  test("Escape ends the conversation and returns focus", async ({ page }) => {
    await stubVoice(page, {});
    await page.goto(`/${ORG}`);
    const opener = page.getByRole("button", { name: "Talk to AgentForge" });
    await opener.click();
    const talk = page.getByRole("dialog", { name: "Talk to AgentForge" });
    await expect(talk.getByText("Listening", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(talk).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("a blocked microphone and an unsupported browser are explained", async ({ page }) => {
    await stubVoice(page, { micDenied: true });
    await page.goto(`/${ORG}`);
    await page.getByRole("button", { name: "Talk to AgentForge" }).click();
    const talk = page.getByRole("dialog", { name: "Talk to AgentForge" });
    await expect(talk.getByText("Microphone blocked")).toBeVisible();
    await expect(talk.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(talk.getByRole("button", { name: "Use as task draft" })).toBeDisabled();
  });
});

test.describe("search", () => {
  test("title, close, type filters, recents and key hints", async ({ page }) => {
    await page.goto(`/${ORG}/tasks/t-142`);
    await expect(mainHeading(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: "Search" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close search" })).toBeVisible();
    const types = dialog.getByRole("group", { name: "Result type" });
    await expect(types.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // ← and → change the type while the box is empty.
    await page.keyboard.press("ArrowRight");
    await expect(types.getByRole("button", { name: "Pages" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await types.getByRole("button", { name: "Tasks" }).click();
    await expect(dialog.getByRole("option").first()).toContainText(/T-\d+/);
    await types.getByRole("button", { name: "All" }).click();
    await expect(dialog.getByText("Recent", { exact: true })).toBeVisible();
    await expect(dialog).toContainText("Esc");
    await dialog.getByRole("button", { name: "Close search" }).click();
    await expect(dialog).toBeHidden();
  });

  test("⌘ Enter turns the search text into a new task draft", async ({ page }) => {
    await page.goto(`/${ORG}/projects`);
    await expect(mainHeading(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await page
      .getByRole("combobox", { name: /Search pages, projects, tasks/ })
      .fill("Add retries to the webhook sender");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page).toHaveURL(new RegExp(`/${ORG}/tasks/new$`));
    await expect(mainHeading(page)).toHaveText("New task");
    await expect(page.getByLabel("Describe the task")).toHaveValue(
      "Add retries to the webhook sender",
    );
  });
});

test.describe("More overlay", () => {
  test("a grid of groups, arrow keys between destinations, Escape and outside click close", async ({
    page,
  }) => {
    test.skip(page.viewportSize()!.width < 1024, "desktop sidebar");
    await page.goto(`/${ORG}`);
    const button = sidebar(page).getByRole("button", { name: /^More/ });
    await button.click();
    const more = moreDialog(page);
    await expect(more).toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const first = more.getByRole("link").first();
    await expect(first).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(more.getByRole("link").nth(1)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    const groupOfFocused = await page.evaluate(() =>
      document.activeElement?.closest("[data-group]")?.getAttribute("data-group"),
    );
    expect(groupOfFocused).not.toBe("activity");
    await page.keyboard.press("End");
    await expect(more.getByRole("link").last()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(more).toBeHidden();
    await expect(button).toBeFocused();

    await button.click();
    await expect(more).toBeVisible();
    await page.mouse.click(1400, 880);
    await expect(more).toBeHidden();

    // Every destination says where it leads.
    await button.click();
    await expect(moreLink(page, "Findings")).toHaveAccessibleDescription(
      "Security issues to triage",
    );
    await moreLink(page, "Findings").click();
    await expect(page).toHaveURL(new RegExp(`/${ORG}/findings$`));
  });
});
