import { describe, expect, it } from "vitest";
import { compactNumber, niceTicks } from "@/components/ui/charts";

describe("chart axes", () => {
  it("uses round steps that cover the largest value", () => {
    expect(niceTicks(13220, 3)).toEqual([0, 5000, 10000, 15000]);
    expect(niceTicks(71)).toEqual([0, 20, 40, 60, 80]);
    expect(niceTicks(9, 4)).toEqual([0, 5, 10]);
    expect(niceTicks(0).at(-1)).toBe(1);
  });

  it("never leaves the largest value above the top tick", () => {
    for (const v of [1, 3, 7, 19, 99, 101, 999, 1234, 48213, 1_000_001]) {
      const ticks = niceTicks(v);
      expect(ticks[0]).toBe(0);
      expect(ticks.at(-1)!, String(v)).toBeGreaterThanOrEqual(v);
      expect(ticks.length, String(v)).toBeLessThanOrEqual(7);
    }
  });

  it("shortens axis labels; exact values stay in tooltips and the table", () => {
    expect(compactNumber(15000)).toBe("15k");
    expect(compactNumber(2500)).toBe("2.5k");
    expect(compactNumber(2_500_000)).toBe("2.5M");
    expect(compactNumber(40)).toBe("40");
    expect(compactNumber(0.25)).toBe("0.25");
  });
});
