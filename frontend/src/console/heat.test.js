import { describe, expect, it } from "vitest";
import { boundsOf, colorAt, heatPixels, idw, norm, squareRing, toPoints } from "./heat";

const pts = [{ lat: 13.0, lng: 77.5, v: 0 }, { lat: 13.0, lng: 77.7, v: 1 }];

describe("heat gradient", () => {
  it("is exact on a point and in between elsewhere", () => {
    expect(idw(pts, 13.0, 77.5).v).toBe(0);
    const mid = idw(pts, 13.0, 77.6).v;
    expect(mid).toBeGreaterThan(0.4); expect(mid).toBeLessThan(0.6);
  });
  it("goes green to red for hazard", () => {
    expect(colorAt("hazard", 0)).toEqual([22, 163, 74]);
    expect(colorAt("hazard", 1)).toEqual([220, 38, 38]);
  });
  it("ends purple for very high pollution and clamps values", () => {
    expect(colorAt("pm25", 1)).toEqual([126, 34, 206]);
    expect(norm("pm25", 500)).toBe(1); expect(norm("pm25", -5)).toBe(0);
  });
  it("skips junctions without a value", () => {
    expect(toPoints([{ lat: 1, lng: 1, pm25: null }, { lat: 2, lng: 2, pm25: 80 }], "pm25")).toHaveLength(1);
  });
  it("fades to transparent far from any point", () => {
    const b = boundsOf(pts, 0.3);
    const px = heatPixels(pts, b, 20, 20, "hazard");
    expect(px[3]).toBe(0);                                        // corner, far away
    expect(Math.max(...px.filter((_, i) => i % 4 === 3))).toBeGreaterThan(80);
  });
  it("makes a closed square", () => {
    const r = squareRing(13, 77.6);
    expect(r).toHaveLength(5); expect(r[0]).toEqual(r[4]);
  });
});
