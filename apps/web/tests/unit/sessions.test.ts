import { describe, expect, it } from "vitest";
import { clientLabel, sessionLabel } from "@/components/settings/panels/personal";
import { loadPreviewSeed } from "@/data/preview";

// Synthetic preview seed; the shape follows 3B's AccountSession (no address, no location).
describe("account sessions in the preview", () => {
  const { sessions } = loadPreviewSeed();

  it("carry no address or location, which the server never records", () => {
    for (const s of sessions) {
      expect(Object.keys(s).filter((k) => /address|location|ip/i.test(k))).toEqual([]);
      expect(JSON.stringify(s)).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\./);
    }
  });

  it("list a command line inside the browser session that approved it, not as its own row", () => {
    const current = sessions.find((s) => s.current)!;
    expect(current.clients).toContain("forge-cli");
    expect(
      sessions.filter((s) => s.clients.length > 0 && s.clients.every((c) => c === "forge-cli")),
    ).toEqual([]);
  });

  it("maps client identifiers to words, and never breaks on one it doesn't know", () => {
    expect(clientLabel("forge-web")).toBeNull();
    expect(clientLabel("forge-cli")).toBe("Forge CLI");
    expect(clientLabel("forge-vscode")).toBe("Another AgentForge app");
    expect(clientLabel("")).toBe("Another AgentForge app");
  });

  it("names a session by its device, then the other apps signed in through it", () => {
    expect(sessionLabel({ device: "Chrome on macOS", clients: ["forge-web", "forge-cli"] })).toBe(
      "Chrome on macOS · with Forge CLI",
    );
    expect(sessionLabel({ device: "Firefox on Linux", clients: ["forge-web"] })).toBe(
      "Firefox on Linux",
    );
    expect(sessionLabel({ device: null, clients: ["forge-web"] })).toBe("Unknown device");
    expect(
      sessionLabel({
        device: "Edge on Windows",
        clients: ["forge-web", "forge-ide", "forge-vscode", "forge-cli"],
      }),
    ).toBe("Edge on Windows · with Another AgentForge app and Forge CLI");
    expect(sessionLabel({ device: null, clients: [] })).toBe("Unknown device");
  });

  it("never shows a raw identifier", () => {
    for (const s of sessions) expect(sessionLabel(s)).not.toMatch(/forge-/);
  });
});
