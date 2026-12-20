import { describe, expect, it } from "vitest";
import { LOOP, distM, newRide, pastRoute, placesPassed, routeStats, stepRide } from "./rideSim";

describe("demo ride", () => {
  it("builds a past route that ends now, 10 s apart, inside Bengaluru", () => {
    const now = 1_800_000_000_000;
    const { points } = pastRoute(now, 45, 10);
    expect(points).toHaveLength(270);
    expect(points.at(-1).ts).toBe(now);
    expect(points[1].ts - points[0].ts).toBe(10_000);
    expect(points.every((p) => p.lat > 12.9 && p.lat < 13.1 && p.lng > 77.5 && p.lng < 77.7)).toBe(true);
  });
  it("moves at city speeds and stops at junctions", () => {
    const { points } = pastRoute(Date.now(), 45, 10);
    const st = routeStats(points);
    expect(st.km).toBeGreaterThan(3); expect(st.km).toBeLessThan(25);
    expect(st.maxKmh).toBeLessThan(45); expect(st.avgKmh).toBeGreaterThan(10);
    expect(st.stops).toBeGreaterThan(2);
    expect(st.minutes).toBeCloseTo(44.8, 0);
  });
  it("keeps running from where the past route ended, with no jump", () => {
    const { ride, points } = pastRoute(Date.now(), 10, 10);
    const last = points.at(-1);
    const next = stepRide(ride, 12);
    expect(distM(last, next)).toBeLessThan(400);
  });
  it("is repeatable and wraps round the loop", () => {
    const a = newRide(0), b = newRide(0);
    const seen = new Set();
    for (let i = 0; i < 900; i++) { stepRide(a, 12); stepRide(b, 12); seen.add(a.atSeg); }
    expect(a.s).toBe(b.s);
    expect(seen.size).toBe(LOOP.length);            // went all the way round, so it wraps
  });
  it("lists the places passed in order without repeats", () => {
    const { points } = pastRoute(Date.now(), 45, 10);
    const names = placesPassed(points, LOOP).map((p) => p.name);
    expect(names[0]).toBe("Hebbal Flyover");
    expect(names.length).toBeGreaterThan(2);
    expect(names.every((n, i) => n !== names[i - 1])).toBe(true);
  });
  it("handles empty input", () => {
    expect(routeStats([]).km).toBe(0);
    expect(placesPassed([], LOOP)).toEqual([]);
  });
});
