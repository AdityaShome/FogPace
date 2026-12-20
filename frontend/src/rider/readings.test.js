import { describe, expect, it } from "vitest";
import { chartPath, pushReading, trend } from "./readings";

describe("live readings helpers", () => {
  it("keeps newest last, caps the length and ignores a repeated timestamp", () => {
    let h = [];
    for (let i = 1; i <= 5; i++) h = pushReading(h, { ts: i }, 3);
    expect(h.map((r) => r.ts)).toEqual([3, 4, 5]);
    expect(pushReading(h, { ts: 5 }, 3)).toBe(h);
  });
  it("sees rising, falling and steady", () => {
    expect(trend([10, 11, 12, 20, 24, 28])).toBe("rising");
    expect(trend([60, 58, 55, 40, 35, 30])).toBe("falling");
    expect(trend([50, 50.2, 49.9, 50.1, 50, 50.3])).toBe("steady");
  });
  it("needs a few readings and skips missing values", () => {
    expect(trend([1, 2, 3])).toBeNull();
    expect(trend([null, null, 5, 6])).toBeNull();
  });
  it("builds a chart path and survives a flat line", () => {
    const c = chartPath([1, 2, 3, 2], 300, 70);
    expect(c.line.startsWith("M")).toBe(true); expect(c.max).toBeCloseTo(3); expect(c.min).toBeCloseTo(1);
    expect(chartPath([5, 5, 5], 300, 70).line).toContain("L");
    expect(chartPath([5], 300, 70)).toBeNull();
  });
});
