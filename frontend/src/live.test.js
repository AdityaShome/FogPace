import { describe, expect, it } from "vitest";
import { newSession, riderTip } from "./live";

describe("live helpers", () => {
  it("makes a fresh session id every time", () => {
    const a = newSession(), b = newSession();
    expect(a).toMatch(/^[0-9a-f]{24}$/);
    expect(a).not.toBe(b);
  });
  it("formats tooltips", () => {
    expect(riderTip({ label: "Rider 417", moving: true, speed_kmh: 23.6 })).toBe("Rider 417 - moving 24 km/h");
    expect(riderTip({ label: "Rider 417", moving: false, speed_kmh: 0 })).toBe("Rider 417 - stopped");
    expect(riderTip({ label: "Rider 9", moving: false, simulated: true })).toContain("simulated");
  });
});
