import { describe, expect, it } from "vitest";
import { analyzeFrame, combine, LEVEL_TO_VIS } from "./fogDetect";

const W = 96, H = 72;
function frame(fn) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = fn(x, y);
    data.set([r, g, b, 255], (y * W + x) * 4);
  }
  return { data, width: W, height: H };
}
const noise = (x, y, a) => ((x * 7 + y * 13) % 5) * a;
// detailed daylight-like scene: wide brightness range, fine texture, deep shadows
const sharpScene = (x, y) => {
  const t = ((x * 37 + y * 91) % 17) / 16;                 // deterministic texture
  const v = ((x >> 2) + (y >> 2)) % 2 ? 30 + 90 * t : 140 + 110 * t;
  return [v, v * 0.8, v * 0.6];
};

describe("fog detection from a frame", () => {
  it("flat bright grey haze is dense fog", () => {
    const r = analyzeFrame(frame((x, y) => [200 + noise(x, y, 1), 202 + noise(x, y, 1), 206]));
    expect(r.level).toBe("dense");
    expect(LEVEL_TO_VIS[r.level]).toBe("lt50");
  });

  it("a sharp, dark-shadowed colourful scene is clear", () => {
    const r = analyzeFrame(frame(sharpScene));
    expect(r.level).toBe("clear");
  });

  it("washed-out but with some structure is between the two", () => {
    const r = analyzeFrame(frame((x, y) => { const v = 150 + (((x >> 4) + (y >> 4)) % 2 ? 30 : 0); return [v, v, v + 4]; }));
    expect(["light", "dense"]).toContain(r.level);
    expect(r.score).toBeGreaterThan(0.35);
  });

  it("a dark frame is unreliable, not 'clear'", () => {
    const r = analyzeFrame(frame(() => [8, 8, 10]));
    expect(r.level).toBe("unreliable");
    expect(r.score).toBeNull();
  });

  it("combines frames by median so one outlier does not decide", () => {
    const hazy = analyzeFrame(frame(() => [200, 201, 205]));
    const sharp = analyzeFrame(frame(sharpScene));
    expect(combine([hazy, hazy, sharp]).level).toBe("dense");
    expect(combine([sharp, sharp, hazy]).level).toBe("clear");
  });
});
