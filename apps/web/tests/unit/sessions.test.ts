import { describe, expect, it } from "vitest";
import { sessionClients } from "@/components/settings/panels/personal";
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
    expect(current.clients.some((c) => c.includes("CLI"))).toBe(true);
    expect(sessions.filter((s) => s.clients.every((c) => c.includes("CLI")))).toEqual([]);
  });

  it("names the clients in words, and says when none is known", () => {
    expect(sessionClients({ clients: ["Chrome", "Forge CLI"] })).toBe("Chrome and Forge CLI");
    expect(sessionClients({ clients: ["Edge"] })).toBe("Edge");
    expect(sessionClients({ clients: [] })).toBe("Unknown client");
  });
});
