import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { APPROVALS } from "@/preview/fixtures";
import { PLANS } from "@/preview/fixtures-ops";

/**
 * No commercial price in the console. Prices are owner and legal decisions; they come later from
 * governed configuration and billing, never from code or fixtures. The synthetic invoice and
 * adjustment amounts in the test currency (DEC-1D-140, recorded in coordination records not yet published, preview only) are not prices and are not
 * checked here.
 */
// Vitest runs with the package (apps/admin) as its working directory.
const SRC = join(resolve(process.cwd()), "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("pricing", () => {
  it("records no price on any plan", () => {
    expect(PLANS.length).toBeGreaterThan(0);
    for (const plan of PLANS) expect(plan.seatPrice, plan.id).toBeNull();
  });

  it("records no price in any proposed change", () => {
    const priceFields = APPROVALS.flatMap((a) =>
      (a.change ?? [])
        .filter((c) => /price/i.test(c.field))
        .map((c) => ({ id: a.id, before: c.before, after: c.after })),
    );
    for (const f of priceFields) {
      expect(f.before, f.id).toBe("not recorded");
      expect(f.after, f.id).toBe("not recorded");
    }
  });

  it("assigns no number to a price anywhere in the source", () => {
    const assignment = /price\w*["']?\s*[:=]\s*["'`]?\s*[\d$€£¥]/i;
    const offenders = files(SRC).flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .map((line, i) => ({ where: `${relative(SRC, path)}:${i + 1}`, line }))
        .filter(({ line }) => assignment.test(line))
        .map(({ where }) => where),
    );
    expect(offenders).toEqual([]);
  });
});
