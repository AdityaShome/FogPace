import { describe, expect, it, vi } from "vitest";
import { boundsParams, debounce, summaryLine, topRanked } from "./zones";

describe("zones helpers", () => {
  it("formats bounds", () => {
    expect(boundsParams({ south: 1.234567, west: 2, north: 3, east: 4 }, 5.4)).toEqual({ south: 1.2346, west: 2, north: 3, east: 4, zoom: 5 });
    expect(boundsParams({ south: 1, west: 2, north: 3, east: 4 }, 11, 6).hour).toBe(6);
  });
  it("ranks by hazard and limits", () => {
    const l = [{ id: "a", hazard: 0.1 }, { id: "b", hazard: 0.9 }, { id: "c", hazard: 0.5 }];
    expect(topRanked(l, 2).map((x) => x.id)).toEqual(["b", "c"]);
    expect(l[0].id).toBe("a");
  });
  it("summary line", () => {
    expect(summaryLine(1, 5.2)).toBe("Showing 1 junction (zoom 5)");
    expect(summaryLine(40, 11)).toBe("Showing 40 junctions (zoom 11)");
  });
  it("debounces", () => {
    vi.useFakeTimers();
    const f = vi.fn(); const d = debounce(f, 300);
    d(1); d(2); vi.advanceTimersByTime(299); expect(f).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2); expect(f).toHaveBeenCalledTimes(1); expect(f).toHaveBeenCalledWith(2);
    vi.useRealTimers();
  });
});
