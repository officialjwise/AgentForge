import { describe, expect, it } from "vitest";
import { ACCOUNT_ACTIONS, accountActionResult } from "@/lib/account-actions";

describe("account action results (S2)", () => {
  it("words each outcome of each action", () => {
    for (const action of Object.keys(ACCOUNT_ACTIONS)) {
      expect(accountActionResult(action, "completed")?.tone, action).toBe("success");
      expect(accountActionResult(action, "cancelled")?.title, action).toBe("Nothing changed");
      expect(accountActionResult(action, "failed")?.tone, action).toBe("warning");
    }
    expect(accountActionResult("update_email", "completed")?.title).toBe(
      "Your email address was changed",
    );
  });

  it("says nothing for an unknown action or status", () => {
    expect(accountActionResult("delete_everything", "completed")).toBeNull();
    expect(accountActionResult("update_email", "maybe")).toBeNull();
    expect(accountActionResult(null, null)).toBeNull();
  });

  it("ignores names every object inherits, which a crafted address could carry", () => {
    for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty"])
      expect(accountActionResult(name, "completed"), name).toBeNull();
  });
});
